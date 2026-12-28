import { readIdentityEnvelope, serializeIdentityRecord, type Identity, type SessionSnapshot } from '../userStore.js'
import type { StoragePort, StorageWrite } from '../../types/index.js'
import type { EventSequenceSnapshot } from '../dataStore/index.js'
import { EventQueue, type QueueEntry } from '../queue.js'

export const GIO_STORAGE_PREFIX = 'gio:v1:'

export type StorageKeys = Readonly<{
  identity: string
  session: string
  meta: string
  queue: string
}>

/** 为同一数据源生成身份、会话、序号和队列的独立存储键。 */
export function storageKeys(dataSourceId: string, mini?: Readonly<{ target: string; appId: string; accountId: string }>): StorageKeys {
  const prefix = mini === undefined ? `${GIO_STORAGE_PREFIX}${dataSourceId}:`
    : `gio:mp:v1:${[mini.target, mini.appId, mini.accountId, dataSourceId].map(value => encodeURIComponent(value)).join(':')}:`
  return { identity: `${prefix}identity`, session: `${prefix}session`, meta: `${prefix}meta`, queue: `${prefix}queue:v1` }
}

type PendingWrite<Value> = {
  value: Value
  result: Promise<StorageWrite>
  resolve: (result: StorageWrite) => void
}

/** 每个键独占一个写入槽位；新快照合并到唯一待写项，避免乱序回退与无界 Promise 链。 */
class LatestStorageWriter<Value = string> {
  private writing = false
  private pending: PendingWrite<Value> | null = null

  /** 注入当前键的编码写入过程与落盘后同步回调，键之间不互相等待。 */
  public constructor(
    private readonly commit: (value: Value) => Promise<StorageWrite>,
    private readonly onCommitted?: (value: Value, result: StorageWrite) => void,
  ) {}

  /** 当前是否存在正在进行或排队中的写入，供上层判断是否能安全跳过同值落盘。 */
  public active(): boolean {
    return this.writing || this.pending !== null
  }

  /** 捕获不可变值；同一待写批次共用最终最新快照的写入结果。 */
  public persist(value: Value): Promise<StorageWrite> {
    if (this.pending !== null) {
      this.pending.value = value
      return this.pending.result
    }
    let resolveResult: (result: StorageWrite) => void = () => undefined
    const result = new Promise<StorageWrite>(resolve => { resolveResult = resolve })
    const next = { value, result, resolve: resolveResult }
    if (this.writing) this.pending = next
    else {
      this.writing = true
      void this.write(next)
    }
    return result
  }

  /** 当前写入无论成功或失败，都继续处理最新待写值。 */
  private async write(next: PendingWrite<Value>): Promise<void> {
    try {
      const result = await this.commit(next.value)
      this.onCommitted?.(next.value, result)
      next.resolve(result)
    } catch { next.resolve({ kind: 'failed' }) }
    const pending = this.pending
    this.pending = null
    if (pending !== null) void this.write(pending)
    else this.writing = false
  }
}

type VersionedStateRead<Value> =
  | Readonly<{ kind: 'restored'; value: Value }>
  | Readonly<{ kind: 'missing' | 'corrupt' | 'unavailable' }>

/** 读取并校验 v1 无过期时间的状态信封，损坏时仅清理当前键。 */
async function readVersionedState<Value>(
  storage: StoragePort,
  key: string,
  validate: (value: unknown) => value is Value,
): Promise<VersionedStateRead<Value>> {
  const read = await storage.read('state', key)
  if (read.kind === 'missing') return { kind: 'missing' }
  if (read.kind === 'unavailable') return { kind: 'unavailable' }
  if (read.kind === 'corrupt') {
    await storage.remove('state', key)
    return { kind: 'corrupt' }
  }
  if (read.kind !== 'value') return { kind: 'unavailable' }
  try {
    const parsed: unknown = JSON.parse(read.value)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('state_record_corrupt')
    const record = parsed as Readonly<Record<string, unknown>>
    if (record.version !== 1 || record.expiresAt !== null || !validate(record.value)) throw new Error('state_record_corrupt')
    return { kind: 'restored', value: record.value }
  } catch {
    await storage.remove('state', key)
    return { kind: 'corrupt' }
  }
}

export type IdentityHydration = Readonly<{
  identity: Identity
  source: 'restored' | 'legacy' | 'generated' | 'corrupt' | 'unavailable'
}>

export type StoredIdentityRead =
  | Readonly<{ kind: 'restored' | 'legacy'; identity: Identity }>
  | Readonly<{ kind: 'missing' | 'corrupt' | 'unavailable' }>

export type DeviceIdFactory = () => string

/** 调用内部设备标识工厂创建匿名身份，拒绝空标识。 */
function generatedIdentity(factory: DeviceIdFactory): Identity {
  const deviceId = factory()
  if (typeof deviceId !== 'string' || deviceId.length === 0) throw new Error('device_id_factory_returned_empty')
  return { deviceId, userId: null, userKey: null }
}

/** 恢复一份身份记录，损坏清理仅限本 SDK 当前命名空间的键，并维护单调修订号用于跨存储仲裁。 */
export class IdentityPersistence {
  private revision = 0
  private pendingRevision = 0
  private readonly writer = new LatestStorageWriter<Identity>(
    (identity) => {
      const nextRevision = this.revision === Number.MAX_SAFE_INTEGER ? 1 : this.revision + 1
      this.pendingRevision = nextRevision
      return this.storage.write('state', this.key, serializeIdentityRecord(identity, this.dataSourceId, nextRevision))
    },
    (_identity, result) => {
      if (result.kind === 'ok') {
        this.revision = this.pendingRevision === 1 && this.revision === Number.MAX_SAFE_INTEGER
          ? 1
          : Math.max(this.revision, this.pendingRevision)
      }
    },
  )
  /** 绑定数据源命名空间、宿主存储和设备标识工厂。 */
  public constructor(
    private readonly storage: StoragePort,
    private readonly key: string,
    private readonly dataSourceId: string,
    private readonly deviceIdFactory: DeviceIdFactory,
    private readonly legacyIdentity?: () => Identity | null,
  ) {}

  /** 读取并校验持久身份；不可用或缺失时不生成新设备标识，供冷启动重试与运行期无损恢复复用。 */
  public async recoverStored(): Promise<StoredIdentityRead> {
    const read = await this.storage.read('state', this.key)
    if (read.kind === 'missing') {
      let legacy: Identity | null | undefined
      try { legacy = this.legacyIdentity?.() } catch { legacy = null }
      if (legacy != null) {
        await this.persist(legacy)
        return { kind: 'legacy', identity: legacy }
      }
      return { kind: 'missing' }
    }
    if (read.kind === 'unavailable') return { kind: 'unavailable' }
    if (read.kind === 'corrupt') {
      await this.storage.remove('state', this.key)
      return { kind: 'corrupt' }
    }
    if (read.kind !== 'value') return { kind: 'unavailable' }

    const decoded = readIdentityEnvelope(read.value, this.dataSourceId)
    if (decoded.kind === 'corrupt') {
      await this.storage.remove('state', this.key)
      return { kind: 'corrupt' }
    }
    if (decoded.revision > this.revision) this.revision = decoded.revision
    return { kind: 'restored', identity: decoded.identity }
  }

  /** 恢复有效身份；缺失或损坏时生成新身份，损坏清理仅限当前键。 */
  public async hydrate(): Promise<IdentityHydration> {
    const stored = await this.recoverStored()
    if (stored.kind === 'restored' || stored.kind === 'legacy') return { identity: stored.identity, source: stored.kind }
    if (stored.kind === 'unavailable') return { identity: generatedIdentity(this.deviceIdFactory), source: 'unavailable' }
    return this.generateAndPersist(stored.kind === 'corrupt' ? 'corrupt' : 'generated')
  }

  /** 按当前身份信封编码后写入对应存储键，单调推进修订号。 */
  public persist(identity: Identity): Promise<StorageWrite> {
    return this.writer.persist({ ...identity })
  }

  /** 首次生成身份后尽力持久化，使下次冷启动可恢复；写入失败不阻塞初始化。 */
  private async generateAndPersist(source: 'generated' | 'corrupt'): Promise<IdentityHydration> {
    const identity = generatedIdentity(this.deviceIdFactory)
    try {
      await this.persist(identity)
    } catch {
      // 写入失败不阻塞初始化，下次启动按实际存储结果重新恢复。
    }
    return { identity, source }
  }
}

export type SessionHydration = Readonly<{ snapshot: SessionSnapshot | null; source: 'restored' | 'missing' | 'corrupt' | 'unavailable' }>

/** 校验非空会话标识及有效后台时间，拒绝不完整的缓存结构。 */
function validSessionSnapshot(value: unknown): value is SessionSnapshot {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Readonly<Record<string, unknown>>
  return typeof record.sessionId === 'string' && record.sessionId.length > 0
    && (record.lastCloseTime === null || (typeof record.lastCloseTime === 'number' && Number.isFinite(record.lastCloseTime) && record.lastCloseTime >= 0))
}

/** 将会话快照封装为带版本的持久记录。 */
function encodeSession(snapshot: SessionSnapshot): string {
  return JSON.stringify({ version: 1, expiresAt: null, value: snapshot })
}

/** 会话故障与身份、序号记录隔离，不执行大范围宿主存储清理，并跳过同快照的重复落盘。 */
export class SessionPersistence {
  private lastPersisted: string | null = null
  private readonly writer = new LatestStorageWriter<string>(
    encoded => this.storage.write('state', this.key, encoded),
    (encoded, result) => { if (result.kind === 'ok') this.lastPersisted = encoded },
  )
  /** 绑定会话专属存储键，使会话故障与其他状态隔离。 */
  public constructor(private readonly storage: StoragePort, private readonly key: string) {}

  /** 恢复合法会话信封，损坏时仅删除当前会话记录并返回空快照。 */
  public async hydrate(): Promise<SessionHydration> {
    const result = await readVersionedState(this.storage, this.key, validSessionSnapshot)
    if (result.kind === 'restored') {
      this.lastPersisted = encodeSession(result.value)
      return { snapshot: result.value, source: 'restored' }
    }
    return { snapshot: null, source: result.kind }
  }

  /** 先验证会话快照，再写入带版本的记录；非法值不修改存储，与上次已落盘一致时跳过写入。 */
  public persist(snapshot: SessionSnapshot): Promise<StorageWrite> {
    if (!validSessionSnapshot(snapshot)) return Promise.resolve({ kind: 'failed', message: 'invalid_session_snapshot' })
    const encoded = encodeSession(snapshot)
    if (!this.writer.active() && this.lastPersisted === encoded) return Promise.resolve({ kind: 'ok' })
    return this.writer.persist(encoded)
  }

}

export type MetaHydration = Readonly<{ snapshot: EventSequenceSnapshot; source: 'restored' | 'missing' | 'corrupt' | 'unavailable' }>

/** 确认全局序号为非负安全整数。 */
function validMetaSnapshot(value: unknown): value is EventSequenceSnapshot {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const sequence = (value as Record<string, unknown>).eventSequenceId
  return typeof sequence === 'number' && Number.isSafeInteger(sequence) && sequence >= 0
}

/** 独立持久化全局序号，避免身份或会话故障导致编号重置，并跳过无序号推进的重复写入。 */
export class MetaPersistence {
  private lastPersisted: number | null = null
  private readonly writer = new LatestStorageWriter<number>(
    eventSequenceId => this.storage.write('state', this.key, JSON.stringify({ version: 1, expiresAt: null, value: { eventSequenceId } })),
    (eventSequenceId, result) => { if (result.kind === 'ok') this.lastPersisted = eventSequenceId },
  )
  /** 绑定事件序号专属存储键。 */
  public constructor(private readonly storage: StoragePort, private readonly key: string) {}

  /** 独立恢复事件序号；缺失或不可用时从零开始，损坏时清理当前键。 */
  public async hydrate(): Promise<MetaHydration> {
    const result = await readVersionedState(this.storage, this.key, validMetaSnapshot)
    if (result.kind === 'restored') {
      this.lastPersisted = result.value.eventSequenceId
      return { snapshot: result.value, source: 'restored' }
    }
    if (result.kind === 'missing' || result.kind === 'corrupt') this.lastPersisted = 0
    return { snapshot: { eventSequenceId: 0 }, source: result.kind }
  }

  /** 只持久化合法且较上次已落盘值发生变化的序号快照，避免无事件产出的生命周期触发冗余写入。 */
  public persist(snapshot: EventSequenceSnapshot): Promise<StorageWrite> {
    if (!validMetaSnapshot(snapshot)) return Promise.resolve({ kind: 'failed', message: 'invalid_meta_snapshot' })
    if (!this.writer.active() && this.lastPersisted === snapshot.eventSequenceId) return Promise.resolve({ kind: 'ok' })
    return this.writer.persist(snapshot.eventSequenceId)
  }

}

type PersistedQueue = Readonly<{ version: 1; revision: number; entries: readonly QueueEntry[] }>

export type QueueHydration = 'restored' | 'missing' | 'corrupt' | 'unavailable'

/** 初步检查队列信封的版本、修订号和条目数组，具体事件由队列继续验证。 */
function validRecord(value: unknown): value is PersistedQueue {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Readonly<Record<string, unknown>>
  return record.version === 1 && typeof record.revision === 'number' && Number.isSafeInteger(record.revision)
    && record.revision >= 0 && Array.isArray(record.entries)
}

/** 将队列快照及其修订号编码到同一 JSON 信封。 */
function encodeQueue(revision: number, entries: string): string {
  return `{"version":1,"revision":${revision},"entries":${entries}}`
}

/** 合并写入所需的最小定时器端口。 */
export type QueuePersistenceThrottle = Readonly<{
  setTimeout: (callback: () => void, delayMs: number) => unknown
  clearTimeout: (handle: unknown) => void
  delayMs: number
}>

/** App 队列默认的合并写入窗口：突发事件只整队写一次，且写入不在业务调用栈内同步执行。 */
export const APP_QUEUE_PERSIST_DELAY_MS = 1_000

/** 串行写入并合并尚未开始的快照；内存最多保留一份在写和一份待写内容。 */
export class QueuePersistence {
  private revision = 0
  private pendingRevision = 0
  private persistedStateRevision: number | null = null
  private readonly writer = new LatestStorageWriter<Readonly<{ stateRevision: number; entries: () => string }>>(
    (snapshot) => {
      const nextRevision = this.revision === Number.MAX_SAFE_INTEGER ? 1 : this.revision + 1
      this.pendingRevision = nextRevision
      return this.storage.write('queue', this.key, encodeQueue(nextRevision, snapshot.entries()))
    },
    (snapshot, result) => {
      if (result.kind === 'ok') {
        this.revision = this.pendingRevision === 1 && this.revision === Number.MAX_SAFE_INTEGER
          ? 1
          : Math.max(this.revision, this.pendingRevision)
        this.persistedStateRevision = snapshot.stateRevision
      }
    },
  )
  private scheduled: { handle: unknown; queue: EventQueue } | null = null

  /** 绑定队列存储键，并建立按顺序执行的写入链；提供 throttle 时 request 在窗口结束后合并写入。 */
  public constructor(private readonly storage: StoragePort, private readonly key: string, private readonly throttle?: QueuePersistenceThrottle) {}

  /** 请求持久化：队列未发生新变更时直接跳过；有 throttle 时窗口内多次请求只写一次最新快照。 */
  public request(queue: EventQueue): void {
    if (this.scheduled === null && !this.writer.active() && this.persistedStateRevision === queue.stateRevision()) return
    if (this.throttle === undefined || this.throttle.delayMs <= 0) { void this.persist(queue); return }
    if (this.scheduled !== null) { this.scheduled.queue = queue; return }
    const scheduled: { handle: unknown; queue: EventQueue } = { handle: undefined, queue }
    this.scheduled = scheduled
    scheduled.handle = this.throttle.setTimeout(() => {
      if (this.scheduled !== scheduled) return
      this.scheduled = null
      void this.persist(scheduled.queue)
    }, this.throttle.delayMs)
  }

  /** 立即写入尚在合并窗口内或存在未落盘变更的快照，用于进入后台等可能被系统挂起或回收的时刻。 */
  public flush(queue?: EventQueue): Promise<StorageWrite> | null {
    const scheduled = this.scheduled
    if (scheduled === null && queue === undefined) return null
    if (scheduled === null && queue !== undefined && !this.writer.active() && this.persistedStateRevision === queue.stateRevision()) return null
    if (scheduled !== null) {
      this.scheduled = null
      try { this.throttle?.clearTimeout(scheduled.handle) } catch { /* 定时器取消失败时由已清空的标记阻止重复写入。 */ }
    }
    return this.persist(queue ?? scheduled!.queue)
  }

  /** 是否存在尚未写入的合并请求。 */
  public pending(): boolean { return this.scheduled !== null }

  /** 完整校验后恢复队列与修订号，损坏记录仅在本键范围内清理。 */
  public async hydrate(queue: EventQueue, persistCleaned = true): Promise<QueueHydration> {
    const read = await this.storage.read('queue', this.key)
    if (read.kind === 'missing') {
      if (persistCleaned) this.persistedStateRevision = queue.stateRevision()
      return 'missing'
    }
    if (read.kind === 'unavailable') return 'unavailable'
    if (read.kind === 'corrupt') {
      await this.storage.remove('queue', this.key)
      if (persistCleaned) this.persistedStateRevision = queue.stateRevision()
      return 'corrupt'
    }
    if (read.kind !== 'value') return 'unavailable'
    try {
      const parsed: unknown = JSON.parse(read.value)
      if (!validRecord(parsed) || !queue.restore(parsed.entries)) throw new Error('queue_record_corrupt')
      this.revision = parsed.revision
      // 部分条目无效或超出容量时，立即写回清理后的快照，下次启动不再重复校验这些条目。
      if (queue.lastRestoreDropped() > 0) {
        if (persistCleaned) void this.persist(queue)
      } else if (persistCleaned) {
        this.persistedStateRevision = queue.stateRevision()
      }
      return 'restored'
    } catch {
      await this.storage.remove('queue', this.key)
      if (persistCleaned) this.persistedStateRevision = queue.stateRevision()
      return 'corrupt'
    }
  }

  /** 捕获不可变条目快照，仅在实际写入时编码；合并掉的中间快照不重复编码整队列。 */
  public persist(queue: EventQueue): Promise<StorageWrite> {
    return this.writer.persist({ stateRevision: queue.stateRevision(), entries: queue.captureSerializedEntries() })
  }

  /** 读取最近一次成功持久化的队列修订号。 */
  public currentRevision(): number {
    return this.revision
  }
}
