import type { StorageArea, StorageRead, StorageWrite } from '../types/index.js'
import { asRecord, utf8ByteLength } from '../utils/tools.js'

/** iOS NSUserDefaults 镜像队列的字节上限，仅保护常见离线积压，避免占用偏好设置内存。 */
export const IOS_BACKUP_QUEUE_MAX_BYTES = 64 * 1024

/** 通过 iOS Native.js 调用系统 cfprefsd 托管的 NSUserDefaults，规避 wxstorage.plist 异步防抖落盘在强杀时丢失或截断。 */
function withIosUserDefaults<Result>(
  run: (invoke: (...args: unknown[]) => unknown, ios: Record<string, unknown>, defaults: unknown) => Result,
): { ok: true; value: Result } | { ok: false } {
  try {
    const ios = asRecord(asRecord((globalThis as Record<string, unknown>).plus)?.ios)
    const invoke = ios?.invoke
    if (ios === null || ios === undefined || typeof invoke !== 'function') return { ok: false }
    const defaults = invoke.call(ios, 'NSUserDefaults', 'standardUserDefaults')
    if (defaults === undefined || defaults === null) return { ok: false }
    try { return { ok: true, value: run(invoke as (...args: unknown[]) => unknown, ios, defaults) } }
    finally { if (typeof ios.deleteObject === 'function') ios.deleteObject.call(ios, defaults) }
  } catch {
    return { ok: false }
  }
}

/** 读取 iOS NSUserDefaults 中的镜像字符串，不可用或为空时区分桥接可用性。 */
function readIosBackup(key: string): { available: false } | { available: true; value: string | null } {
  const result = withIosUserDefaults((invoke, ios, defaults) => invoke.call(ios, defaults, 'stringForKey:', key))
  if (!result.ok) return { available: false }
  return { available: true, value: typeof result.value === 'string' && result.value.length > 0 ? result.value : null }
}

/** 将关键状态镜像写入 iOS NSUserDefaults，宿主不支持时静默跳过。 */
function writeIosBackup(key: string, value: string): boolean {
  return withIosUserDefaults((invoke, ios, defaults) => { invoke.call(ios, defaults, 'setObject:forKey:', value, key) }).ok
}

/** 同步移除 iOS NSUserDefaults 中的镜像键，避免已清理记录被误恢复。 */
function removeIosBackup(key: string): boolean {
  return withIosUserDefaults((invoke, ios, defaults) => { invoke.call(ios, defaults, 'removeObjectForKey:', key) }).ok
}

/** O(1) 字符长度边界剪枝，仅在 21.8 KiB–64 KiB 区间执行逐字符 UTF-8 统计。 */
function withinQueueMirrorLimit(value: string): boolean {
  if (value.length > IOS_BACKUP_QUEUE_MAX_BYTES) return false
  if (value.length * 3 <= IOS_BACKUP_QUEUE_MAX_BYTES) return true
  return utf8ByteLength(value) <= IOS_BACKUP_QUEUE_MAX_BYTES
}

/** 解析带 v1 版本信封的 JSON 对象，过滤截断或格式损坏文本。 */
function parseVersionedObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed = asRecord(JSON.parse(raw))
    return parsed?.version === 1 ? parsed : null
  } catch {
    return null
  }
}

/** 提取非负安全整数计数，用于比较主备快照的新旧修订版本。 */
function safeCounter(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

/** 校验镜像信封的关键结构字段，防止残缺的 v1 对象遮蔽主存储或掩盖桥接未就绪状态。 */
function validBackupEnvelope(area: StorageArea, key: string, obj: Record<string, unknown>): boolean {
  if (area === 'queue') return safeCounter(obj.revision) !== null && Array.isArray(obj.entries)
  if (key.endsWith(':meta')) return obj.expiresAt === null && safeCounter(asRecord(obj.value)?.eventSequenceId) !== null
  return obj.expiresAt === null && typeof obj.cipher === 'string' && asRecord(obj.value) !== null
}

/** 主备记录不一致时仅在备份结构合法且版本更新（或主记录结构损坏）时采用 iOS 镜像。 */
function preferIosBackup(area: StorageArea, key: string, primary: string, backup: string): boolean {
  const backupObj = parseVersionedObject(backup)
  if (backupObj === null || !validBackupEnvelope(area, key, backupObj)) return false
  const primaryObj = parseVersionedObject(primary)
  if (primaryObj === null || !validBackupEnvelope(area, key, primaryObj)) return true
  if (area === 'queue') return safeCounter(backupObj.revision)! > safeCounter(primaryObj.revision)!
  if (key.endsWith(':meta')) {
    return safeCounter(asRecord(backupObj.value)?.eventSequenceId)! > safeCounter(asRecord(primaryObj.value)?.eventSequenceId)!
  }
  const backupRev = safeCounter(backupObj.revision)
  const primaryRev = safeCounter(primaryObj.revision)
  if (backupRev !== null || primaryRev !== null) return (backupRev ?? 0) > (primaryRev ?? 0)
  return true
}

/** iOS NSUserDefaults 镜像协作者：只依赖通用 v1 计数信封完成主备仲裁，不反向依赖 core 模块。 */
export class IosStorageMirror {
  /** 仅记录本进程已确认无镜像（读取为空或已成功删除）的队列键，避免大队列重复跨桥删除且不残留跨进程旧备份。 */
  private readonly knownUnmirroredQueueKeys = new Set<string>()

  /** 镜像身份、序号与有界队列，跳过高频会话快照。 */
  public shouldMirror(area: StorageArea, key: string): boolean {
    return area === 'queue' || !key.endsWith(':session')
  }

  /** 读取时对比主存储与 iOS 镜像：主备完全一致时零解析直接返回，缺失或落后时自愈回写主存储。 */
  public reconcileRead(area: StorageArea, key: string, primary: StorageRead, healPrimary: (value: string) => void): StorageRead {
    if (!this.shouldMirror(area, key)) return primary
    const backup = readIosBackup(key)
    if (!backup.available) return primary
    if (backup.value === null) {
      if (area === 'queue') this.knownUnmirroredQueueKeys.add(key)
      return primary
    }
    if (area === 'queue') this.knownUnmirroredQueueKeys.delete(key)
    if (primary.kind !== 'value') {
      const backupObj = parseVersionedObject(backup.value)
      if (backupObj === null || !validBackupEnvelope(area, key, backupObj)) return primary
      healPrimary(backup.value)
      return { kind: 'value', value: backup.value }
    }
    if (primary.value === backup.value) return primary
    if (preferIosBackup(area, key, primary.value, backup.value)) {
      healPrimary(backup.value)
      return { kind: 'value', value: backup.value }
    }
    return primary
  }

  /** 写入后同步更新镜像；队列超过 64 KiB 时清理旧镜像，并在确认无镜像后跳过后续冗余跨桥删除。 */
  public mirrorWrite(area: StorageArea, key: string, value: string, primaryResult: StorageWrite): void {
    if (!this.shouldMirror(area, key)) return
    if (area === 'queue') {
      if (primaryResult.kind !== 'ok') return
      if (withinQueueMirrorLimit(value)) {
        if (writeIosBackup(key, value)) this.knownUnmirroredQueueKeys.delete(key)
      } else if (!this.knownUnmirroredQueueKeys.has(key)) {
        if (removeIosBackup(key)) this.knownUnmirroredQueueKeys.add(key)
      }
      return
    }
    if (primaryResult.kind === 'ok' || primaryResult.kind === 'failed') {
      writeIosBackup(key, value)
    }
  }

  /** 删除键时同步清理镜像，避免损坏或已清理记录被重启误恢复。 */
  public mirrorRemove(area: StorageArea, key: string): void {
    if (!this.shouldMirror(area, key)) return
    if (area === 'queue' && this.knownUnmirroredQueueKeys.has(key)) return
    if (removeIosBackup(key) && area === 'queue') this.knownUnmirroredQueueKeys.add(key)
  }
}
