import { afterEach, describe, expect, it, vi } from 'vitest'

import { serializeIdentityRecord } from '../../src/core/userStore.js'
import { AppStoragePort, IOS_BACKUP_QUEUE_MAX_BYTES, type AppStorageApi } from '../../src/platform/uni.js'

/** 创建同步存储宿主替身，供端口的成功与失败分类验证。 */
function api(overrides: Partial<AppStorageApi> = {}): AppStorageApi {
  return {
    getStorageSync: () => undefined,
    setStorageSync: () => undefined,
    removeStorageSync: () => undefined,
    ...overrides,
  }
}

/** 构造模拟 iOS Native.js NSUserDefaults 的全局 plus 替身，统计对象释放次数。 */
function stubIosUserDefaults(backing = new Map<string, string>()) {
  const handle = { kind: 'NSUserDefaults' }
  let deleted = 0
  vi.stubGlobal('plus', {
    ios: {
      invoke: (target: unknown, selector: string, arg1?: unknown, arg2?: unknown) => {
        if (target === 'NSUserDefaults' && selector === 'standardUserDefaults') return handle
        if (target === handle && selector === 'stringForKey:') return backing.get(String(arg1)) ?? null
        if (target === handle && selector === 'setObject:forKey:') {
          backing.set(String(arg2), String(arg1))
          return undefined
        }
        if (target === handle && selector === 'removeObjectForKey:') {
          backing.delete(String(arg1))
          return undefined
        }
        throw new Error(`unexpected_selector:${selector}`)
      },
      deleteObject: (target: unknown) => {
        if (target === handle) deleted += 1
      },
    },
  })
  return { backing, deleted: () => deleted }
}

describe('AppStoragePort', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([new Error('permission denied'), 'host error'])('写入和删除失败 %s 不向调用方抛错', async (error) => {
    const storage = new AppStoragePort(api({ setStorageSync: () => { throw error }, removeStorageSync: () => { throw error } }))
    const failure = { kind: 'failed', message: error instanceof Error ? error.message : undefined }
    await expect(storage.write('state', 'identity', 'value')).resolves.toEqual(failure)
    await expect(storage.remove('state', 'identity')).resolves.toEqual(failure)
  })

  it('is a persistent queue adapter and preserves string-only boundary values', async () => {
    const storage = new AppStoragePort(api({ getStorageSync: () => '{"version":1}' }))
    expect(storage.persistentQueue).toBe(true)
    await expect(storage.read('state', 'gio:v1:a:identity')).resolves.toStrictEqual({ kind: 'value', value: '{"version":1}' })
    await expect(new AppStoragePort(api({ getStorageSync: () => 1 })).read('state', 'key')).resolves.toStrictEqual({ kind: 'corrupt', message: 'storage_value_not_string' })
  })

  it('normalizes missing and host read failures', async () => {
    await expect(new AppStoragePort(api({ getStorageSync: () => '' })).read('state', 'key')).resolves.toStrictEqual({ kind: 'missing' })
    await expect(new AppStoragePort(api({ getStorageSync: () => { throw new Error('blocked') } })).read('state', 'key')).resolves.toStrictEqual({ kind: 'unavailable', message: 'blocked' })
  })

  it('maps writes/removes, including a capacity failure', async () => {
    const calls: string[] = []
    const storage = new AppStoragePort(api({
      setStorageSync: (key, value) => { calls.push(`${key}:${value}`) },
      removeStorageSync: (key) => { calls.push(`remove:${key}`) },
    }))
    await expect(storage.write('queue', 'key', 'value')).resolves.toStrictEqual({ kind: 'ok' })
    await expect(storage.remove('queue', 'key')).resolves.toStrictEqual({ kind: 'ok' })
    expect(calls).toStrictEqual(['key:value', 'remove:key'])
    await expect(new AppStoragePort(api({ setStorageSync: () => { throw new Error('storage quota full') } })).write('queue', 'key', 'value')).resolves.toStrictEqual({ kind: 'quota', message: 'storage quota full' })
  })

  it('iOS 下镜像关键状态到 NSUserDefaults，跳过 session，并在 wxstorage 丢失或损坏时自愈回写', async () => {
    const primary = new Map<string, unknown>()
    const ios = stubIosUserDefaults()
    const port = new AppStoragePort(api({
      getStorageSync: (key) => primary.get(key),
      setStorageSync: (key, value) => { primary.set(key, value) },
      removeStorageSync: (key) => { primary.delete(key) },
    }))

    const identityKey = 'gio:v1:source:identity'
    const metaKey = 'gio:v1:source:meta'
    const sessionKey = 'gio:v1:source:session'
    const queueKey = 'gio:v1:source:queue:v1'
    const identityVal = serializeIdentityRecord({ deviceId: 'dev-1', userId: 'u-1', userKey: 'k-1' }, 'source')
    const metaVal = JSON.stringify({ version: 1, expiresAt: null, value: { eventSequenceId: 181 } })
    const sessionVal = JSON.stringify({ version: 1, expiresAt: null, value: { sessionId: 's-1', lastCloseTime: 100 } })
    const queueVal = JSON.stringify({ version: 1, revision: 4, entries: [] })

    await port.write('state', identityKey, identityVal)
    await port.write('state', metaKey, metaVal)
    await port.write('state', sessionKey, sessionVal)
    await port.write('queue', queueKey, queueVal)

    expect(ios.backing.has(sessionKey)).toBe(false)
    expect(ios.backing.get(identityKey)).toBe(identityVal)
    expect(ios.backing.get(metaKey)).toBe(metaVal)
    expect(ios.backing.get(queueKey)).toBe(queueVal)
    expect(ios.deleted()).toBeGreaterThan(0)

    // 模拟强杀导致 wxstorage 丢失、非字符串损坏或 JSON 截断
    primary.clear()
    primary.set(metaKey, '{truncated')
    primary.set(queueKey, 123)

    await expect(port.read('state', identityKey)).resolves.toStrictEqual({ kind: 'value', value: identityVal })
    await expect(port.read('state', metaKey)).resolves.toStrictEqual({ kind: 'value', value: metaVal })
    await expect(port.read('queue', queueKey)).resolves.toStrictEqual({ kind: 'value', value: queueVal })
    // 自愈后已回写主存储
    expect(primary.get(identityKey)).toBe(identityVal)
    expect(primary.get(metaKey)).toBe(metaVal)
    expect(primary.get(queueKey)).toBe(queueVal)

    await port.remove('state', identityKey)
    expect(ios.backing.has(identityKey)).toBe(false)
  })

  it('iOS 主备版本不一致时优先采用更高修订号或最新身份，拒绝损坏镜像并在队列超 64KiB 时清理旧镜像', async () => {
    const primary = new Map<string, string>()
    const ios = stubIosUserDefaults()
    const port = new AppStoragePort(api({
      getStorageSync: (key) => primary.get(key),
      setStorageSync: (key, value) => { primary.set(key, value) },
      removeStorageSync: (key) => { primary.delete(key) },
    }))

    const identityKey = 'gio:v1:source:identity'
    const metaKey = 'gio:v1:source:meta'
    const queueKey = 'gio:v1:source:queue:v1'

    const oldIdentity = serializeIdentityRecord({ deviceId: 'dev-1', userId: null, userKey: null }, 'source')
    const newIdentity = serializeIdentityRecord({ deviceId: 'dev-1', userId: 'demo-user-001', userKey: 'demo-key' }, 'source')
    primary.set(identityKey, oldIdentity)
    ios.backing.set(identityKey, newIdentity)
    await expect(port.read('state', identityKey)).resolves.toStrictEqual({ kind: 'value', value: newIdentity })
    expect(primary.get(identityKey)).toBe(newIdentity)

    // NSUserDefaults 备份落后于主存储时保留主存储
    const newerMeta = JSON.stringify({ version: 1, expiresAt: null, value: { eventSequenceId: 200 } })
    const olderMeta = JSON.stringify({ version: 1, expiresAt: null, value: { eventSequenceId: 150 } })
    primary.set(metaKey, newerMeta)
    ios.backing.set(metaKey, olderMeta)
    await expect(port.read('state', metaKey)).resolves.toStrictEqual({ kind: 'value', value: newerMeta })

    // NSUserDefaults 备份超前于未落盘的 wxstorage 时采用备份并自愈主存储
    primary.set(metaKey, olderMeta)
    ios.backing.set(metaKey, newerMeta)
    await expect(port.read('state', metaKey)).resolves.toStrictEqual({ kind: 'value', value: newerMeta })
    expect(primary.get(metaKey)).toBe(newerMeta)

    const olderQueue = JSON.stringify({ version: 1, revision: 2, entries: [] })
    const newerQueue = JSON.stringify({ version: 1, revision: 5, entries: [] })
    primary.set(queueKey, olderQueue)
    ios.backing.set(queueKey, newerQueue)
    await expect(port.read('queue', queueKey)).resolves.toStrictEqual({ kind: 'value', value: newerQueue })

    // 队列超过 64KiB 时移除 NSUserDefaults 中的旧快照，防止重启回放过期小快照
    const largeQueue = JSON.stringify({ version: 1, revision: 6, entries: ['x'.repeat(IOS_BACKUP_QUEUE_MAX_BYTES)] })
    await expect(port.write('queue', queueKey, largeQueue)).resolves.toStrictEqual({ kind: 'ok' })
    expect(ios.backing.has(queueKey)).toBe(false)

    // 主存储配额不足失败时，不破坏 NSUserDefaults 中已有的合法小队列镜像
    ios.backing.set(queueKey, newerQueue)
    const quotaPort = new AppStoragePort(api({
      getStorageSync: () => undefined,
      setStorageSync: () => { throw new Error('storage quota full') },
      removeStorageSync: () => undefined,
    }))
    await expect(quotaPort.write('queue', queueKey, largeQueue)).resolves.toStrictEqual({ kind: 'quota', message: 'storage quota full' })
    expect(ios.backing.get(queueKey)).toBe(newerQueue)

    // 损坏或结构残缺的 v1 镜像在主存储缺失/不可用时不会被误恢复，主存储结构残缺时则用合法镜像自愈
    ios.backing.set('gio:v1:source:broken', '{not-json')
    await expect(quotaPort.read('state', 'gio:v1:source:broken')).resolves.toStrictEqual({ kind: 'missing' })
    ios.backing.set('gio:v1:source:identity', '{"version":1}')
    await expect(quotaPort.read('state', 'gio:v1:source:identity')).resolves.toStrictEqual({ kind: 'missing' })
    primary.set(identityKey, '{"version":1}')
    ios.backing.set(identityKey, serializeIdentityRecord({ deviceId: 'dev-1', userId: 'healed', userKey: null }, 'source', 0))
    await expect(port.read('state', identityKey)).resolves.toStrictEqual({ kind: 'value', value: ios.backing.get(identityKey)! })
  })

  it('隔离 Native.js 异常与非持久队列模式', async () => {
    vi.stubGlobal('plus', { ios: { invoke: () => { throw new Error('native_bridge_crash') } } })
    const memoryOnly = new AppStoragePort(api(), false)
    await expect(memoryOnly.read('queue', 'gio:v1:source:queue:v1')).resolves.toStrictEqual({ kind: 'missing' })
    await expect(memoryOnly.write('queue', 'gio:v1:source:queue:v1', '{}')).resolves.toStrictEqual({ kind: 'ok' })
    await expect(memoryOnly.remove('queue', 'gio:v1:source:queue:v1')).resolves.toStrictEqual({ kind: 'ok' })

    const port = new AppStoragePort(api({ getStorageSync: () => undefined }))
    await expect(port.read('state', 'gio:v1:source:meta')).resolves.toStrictEqual({ kind: 'missing' })
    await expect(port.write('state', 'gio:v1:source:meta', '{"version":1}')).resolves.toStrictEqual({ kind: 'ok' })
  })

  it('按身份 revision 仲裁主备防止旧镜像反盖新主存储，且不缓存 plus.ios 负向探测', async () => {
    const primary = new Map<string, string>()
    const identityKey = 'gio:v1:source:identity'
    const port = new AppStoragePort(api({
      getStorageSync: (key) => primary.get(key),
      setStorageSync: (key, value) => { primary.set(key, value) },
      removeStorageSync: (key) => { primary.delete(key) },
    }))

    // 启动极早期 plus.ios 尚未注入时正常降级，注入后立即生效（不缓存负向结果）
    await expect(port.read('state', identityKey)).resolves.toStrictEqual({ kind: 'missing' })
    const ios = stubIosUserDefaults()
    const rev1 = serializeIdentityRecord({ deviceId: 'dev-1', userId: 'old', userKey: null }, 'source', 1)
    const rev2 = serializeIdentityRecord({ deviceId: 'dev-1', userId: 'new', userKey: null }, 'source', 2)
    const rev3 = serializeIdentityRecord({ deviceId: 'dev-1', userId: 'newest', userKey: null }, 'source', 3)

    // 旧镜像（rev 1）不能覆盖更新的主存储（rev 2）
    primary.set(identityKey, rev2)
    ios.backing.set(identityKey, rev1)
    await expect(port.read('state', identityKey)).resolves.toStrictEqual({ kind: 'value', value: rev2 })

    // 更新镜像（rev 3）覆盖主存储（rev 2）并回写自愈
    ios.backing.set(identityKey, rev3)
    await expect(port.read('state', identityKey)).resolves.toStrictEqual({ kind: 'value', value: rev3 })
    expect(primary.get(identityKey)).toBe(rev3)
  })

  it('大队列写入清理跨进程旧镜像后跳过重复跨桥删除，并在中等 UTF-8 区间准确剪枝', async () => {
    const primary = new Map<string, string>()
    const queueKey = 'gio:v1:source:queue:v1'
    const backing = new Map<string, string>()
    backing.set(queueKey, JSON.stringify({ version: 1, revision: 1, entries: [] }))
    const handle = { kind: 'NSUserDefaults' }
    let removeCalls = 0
    vi.stubGlobal('plus', {
      ios: {
        invoke: (target: unknown, selector: string, arg1?: unknown, arg2?: unknown) => {
          if (target === 'NSUserDefaults' && selector === 'standardUserDefaults') return handle
          if (target === handle && selector === 'stringForKey:') return backing.get(String(arg1)) ?? null
          if (target === handle && selector === 'setObject:forKey:') { backing.set(String(arg2), String(arg1)); return undefined }
          if (target === handle && selector === 'removeObjectForKey:') { removeCalls += 1; backing.delete(String(arg1)); return undefined }
          return null
        },
        deleteObject: () => undefined,
      },
    })

    const port = new AppStoragePort(api({
      getStorageSync: (key) => primary.get(key),
      setStorageSync: (key, value) => { primary.set(key, value) },
      removeStorageSync: (key) => { primary.delete(key) },
    }))

    // 未知初始态首次写入 >64KiB 队列会执行 1 次清理，防止残留跨进程旧镜像；连续大队列写入跳过重复跨桥删除
    const huge = JSON.stringify({ version: 1, revision: 2, entries: ['a'.repeat(IOS_BACKUP_QUEUE_MAX_BYTES)] })
    await port.write('queue', queueKey, huge)
    await port.write('queue', queueKey, huge)
    expect(backing.has(queueKey)).toBe(false)
    expect(removeCalls).toBe(1)

    // 21.8KiB–64KiB 区间（多字节 UTF-8）走精确字节判断：22000 个中文字符 = 66000 字节 > 64KiB
    const cjkOverLimit = JSON.stringify({ version: 1, revision: 3, entries: ['中'.repeat(22_000)] })
    await port.write('queue', queueKey, cjkOverLimit)
    expect(backing.has(queueKey)).toBe(false)
    expect(removeCalls).toBe(1)

    // 回到 <=64KiB 后恢复镜像，再次超限时重新触发清理
    const cjkUnderLimit = JSON.stringify({ version: 1, revision: 4, entries: ['中'.repeat(10_000)] })
    await port.write('queue', queueKey, cjkUnderLimit)
    expect(backing.get(queueKey)).toBe(cjkUnderLimit)
    await port.write('queue', queueKey, cjkOverLimit)
    expect(backing.has(queueKey)).toBe(false)
    expect(removeCalls).toBe(2)

    // 已确认无镜像后 remove 也不重复跨桥
    await port.remove('queue', queueKey)
    expect(removeCalls).toBe(2)
  })
})
