import { describe, expect, it, vi } from 'vitest'

import { normalizeInitOptions } from '../../src/constants/config.js'
import { EventSequence } from '../../src/core/dataStore/index.js'
import { EventQueue } from '../../src/core/queue.js'
import { IdentityPersistence, MetaPersistence, QueuePersistence, SessionPersistence, storageKeys } from '../../src/core/storage/index.js'
import { StorageRecoveryCoordinator } from '../../src/core/storage/recovery.js'
import { SessionManager, serializeIdentityRecord, type Identity } from '../../src/core/userStore.js'
import type { StorageArea, StoragePort, StorageRead, StorageWrite } from '../../src/types/index.js'

describe('StorageRecoveryCoordinator', () => {
  it('空队列恢复时不推进队列修订号也不写空队列，同时为冷启动不可用的 session 补写当前会话', async () => {
    const data = new Map<string, string>()
    const writes: Array<{ area: StorageArea; key: string; value: string }> = []
    let available = false
    const storage: StoragePort = {
      persistentQueue: true,
      read: async (_area, key): Promise<StorageRead> => {
        if (!available) return { kind: 'unavailable' }
        const value = data.get(key)
        return value === undefined ? { kind: 'missing' } : { kind: 'value', value }
      },
      write: async (area, key, value): Promise<StorageWrite> => {
        if (!available) return { kind: 'failed' }
        data.set(key, value)
        writes.push({ area, key, value })
        return { kind: 'ok' }
      },
      remove: async (_area, key) => { data.delete(key); return { kind: 'ok' } },
    }

    const keys = storageKeys('source')
    data.set(keys.identity, serializeIdentityRecord({ deviceId: 'disk-dev', userId: 'disk-user', userKey: 'disk-key' }, 'source', 1))
    data.set(keys.meta, JSON.stringify({ version: 1, expiresAt: null, value: { eventSequenceId: 10 } }))

    const normalized = normalizeInitOptions({ accountId: 'acc', dataSourceId: 'source', idMapping: false })
    if (!normalized.ok) throw new Error('config_failed')
    const identityPersistence = new IdentityPersistence(storage, keys.identity, 'source', () => 'temp-dev')
    const sessionPersistence = new SessionPersistence(storage, keys.session)
    const metaPersistence = new MetaPersistence(storage, keys.meta)
    const queuePersistence = new QueuePersistence(storage, keys.queue)
    const queue = new EventQueue()
    const coordinator = new StorageRecoveryCoordinator()

    const initial = {
      identity: await identityPersistence.hydrate(),
      session: await sessionPersistence.hydrate(),
      meta: await metaPersistence.hydrate(),
      queue: await queuePersistence.hydrate(queue),
    }
    const retried = await coordinator.retryUnavailableHydration(initial, {
      identityPersistence, sessionPersistence, metaPersistence, queuePersistence, queue,
    })
    coordinator.configureAfterHydration(retried, true, true, 0)
    expect(coordinator.isHoldingUpload()).toBe(true)
    expect(coordinator.canWrite('identity')).toBe(false)

    available = true
    const identity = { value: retried.identity.identity }
    const newDevice = { value: true }
    const sequence = new EventSequence(0)
    const sessions = new SessionManager(normalized.config.sessionPolicy, () => 's-current')
    sessions.onProcessLaunch()
    const onRecovered = vi.fn()

    const deps = {
      config: normalized.config,
      identity,
      newDevice,
      identityPersistence,
      sessionPersistence,
      metaPersistence,
      queuePersistence,
      queue,
      sequence,
      sessions,
      restoredRequests: new Set<string>(),
      awaitingIdentify: false,
      createDiskQueue: () => new EventQueue(),
      onRecovered,
    }
    // 并发触发应复用同一探活 Promise
    const first = coordinator.recoverIfNeeded(deps)
    const second = coordinator.recoverIfNeeded(deps)
    expect(first).toBe(second)
    await first

    expect(identity.value).toEqual({ deviceId: 'disk-dev', userId: 'disk-user', userKey: null })
    expect(newDevice.value).toBe(false)
    expect(sequence.current()).toEqual({ eventSequenceId: 10 })
    expect(queue.stateRevision()).toBe(0)
    expect(writes.some(item => item.area === 'queue')).toBe(false)
    expect(writes.some(item => item.key === keys.session && JSON.parse(item.value).value.sessionId === 's-current')).toBe(true)
    expect(coordinator.isHoldingUpload()).toBe(false)
    expect(coordinator.hasPending()).toBe(false)
    expect(onRecovered).toHaveBeenCalledTimes(1)
  })

  it('恢复合并保留会话内主动修改的 deviceId 与 userId，并在磁盘无身份时持久化当前身份', async () => {
    const data = new Map<string, string>()
    const storage: StoragePort = {
      persistentQueue: true,
      read: async (_area, key) => {
        const value = data.get(key)
        return value === undefined ? { kind: 'missing' } : { kind: 'value', value }
      },
      write: async (_area, key, value) => { data.set(key, value); return { kind: 'ok' } },
      remove: async (_area, key) => { data.delete(key); return { kind: 'ok' } },
    }

    const keys = storageKeys('source')
    const normalized = normalizeInitOptions({ accountId: 'acc', dataSourceId: 'source' })
    if (!normalized.ok) throw new Error('config_failed')
    const coordinator = new StorageRecoveryCoordinator()
    coordinator.configureAfterHydration({
      identity: { identity: { deviceId: 'session-dev', userId: 'session-user', userKey: null }, source: 'unavailable' },
      session: { snapshot: null, source: 'missing' },
      meta: { snapshot: { eventSequenceId: 0 }, source: 'missing' },
      queue: 'missing',
    }, false, false, 0)
    coordinator.markIdentityMutated('deviceId')
    coordinator.markIdentityMutated('user')

    const identity: { value: Identity } = { value: { deviceId: 'session-dev', userId: 'session-user', userKey: null } }
    const newDevice = { value: false }
    await coordinator.recoverIfNeeded({
      config: normalized.config,
      identity,
      newDevice,
      identityPersistence: new IdentityPersistence(storage, keys.identity, 'source', () => 'unused'),
      sessionPersistence: null,
      metaPersistence: new MetaPersistence(storage, keys.meta),
      queuePersistence: null,
      queue: new EventQueue(),
      sequence: new EventSequence(0),
      sessions: new SessionManager(normalized.config.sessionPolicy, () => 's-1'),
      restoredRequests: new Set<string>(),
      awaitingIdentify: false,
      createDiskQueue: () => new EventQueue(),
      onRecovered: () => undefined,
    })

    expect(newDevice.value).toBe(true)
    expect(data.has(keys.identity)).toBe(true)
  })

  it('冷启动单次微任务重试可将瞬态不可用恢复为持久化身份，并在磁盘队列含过期与有效事件时完成合并重写', async () => {
    const data = new Map<string, string>()
    let reads = 0
    const storage: StoragePort = {
      persistentQueue: true,
      read: async (_area, key): Promise<StorageRead> => {
        reads += 1
        if (reads <= 1) return { kind: 'unavailable' }
        const value = data.get(key)
        return value === undefined ? { kind: 'missing' } : { kind: 'value', value }
      },
      write: async (_area, key, value): Promise<StorageWrite> => { data.set(key, value); return { kind: 'ok' } },
      remove: async (_area, key) => { data.delete(key); return { kind: 'ok' } },
    }

    const keys = storageKeys('source')
    const normalized = normalizeInitOptions({ accountId: 'acc', dataSourceId: 'source' })
    if (!normalized.ok) throw new Error('config_failed')
    const coordinator = new StorageRecoveryCoordinator()
    const identityPersistence = new IdentityPersistence(storage, keys.identity, 'source', () => 'gen-dev')
    const sessionPersistence = new SessionPersistence(storage, keys.session)
    const metaPersistence = new MetaPersistence(storage, keys.meta)
    const queuePersistence = new QueuePersistence(storage, keys.queue)
    const queue = new EventQueue()

    // 首次读取 unavailable，微任务重试时变为 missing 并落盘生成的身份
    const initial = {
      identity: await identityPersistence.hydrate(),
      session: { snapshot: null, source: 'missing' as const },
      meta: { snapshot: { eventSequenceId: 0 }, source: 'missing' as const },
      queue: 'missing' as const,
    }
    const retried = await coordinator.retryUnavailableHydration(initial, {
      identityPersistence, sessionPersistence, metaPersistence, queuePersistence, queue,
    })
    expect(retried.identity.source).toBe('generated')
    expect(data.has(keys.identity)).toBe(true)

    // 磁盘队列含 1 条过期事件与 1 条有效事件（序号 8），内存队列含 1 条会话内事件（序号 1）
    const now = 1_700_000_000_000
    const expiredEvent = {
      eventType: 'CUSTOM', eventName: 'old', deviceId: 'disk-dev', userId: 'disk-u',
      sessionId: 's-old', timestamp: now - 10 * 24 * 60 * 60 * 1000, eventSequenceId: 7,
      platform: 'iOS', dataSourceId: 'source',
    }
    const validDiskEvent = {
      eventType: 'CUSTOM', eventName: 'disk_ok', deviceId: 'disk-dev', userId: 'disk-u',
      sessionId: 's-old', timestamp: now - 1_000, eventSequenceId: 8,
      platform: 'iOS', dataSourceId: 'source',
    }
    data.set(keys.identity, serializeIdentityRecord({ deviceId: 'disk-dev', userId: 'disk-u', userKey: null }, 'source', 2))
    data.set(keys.queue, JSON.stringify({
      version: 1,
      revision: 3,
      entries: [
        { requestId: 'q1', event: expiredEvent, retryCount: 0 },
        { requestId: 'q2', event: validDiskEvent, retryCount: 0 },
      ],
    }))

    const retention = { maxAgeMs: 7 * 24 * 60 * 60 * 1000, now: () => now }
    const runtimeQueue = new EventQueue(undefined, undefined, retention)
    runtimeQueue.enqueue({
      eventType: 'CUSTOM', eventName: 'mem_evt', deviceId: 'temp-dev',
      sessionId: 's-new', timestamp: now, eventSequenceId: 1,
      platform: 'iOS', dataSourceId: 'source',
    })
    coordinator.reset()
    coordinator.configureAfterHydration({
      identity: { identity: { deviceId: 'temp-dev', userId: null, userKey: null }, source: 'unavailable' },
      session: { snapshot: null, source: 'missing' },
      meta: { snapshot: { eventSequenceId: 0 }, source: 'unavailable' },
      queue: 'unavailable',
    }, false, true, 0)

    const identity: { value: Identity } = { value: { deviceId: 'temp-dev', userId: null, userKey: null } }
    const sequence = new EventSequence(1)
    const restoredRequests = new Set<string>()
    await coordinator.recoverIfNeeded({
      config: normalized.config,
      identity,
      newDevice: { value: true },
      identityPersistence,
      sessionPersistence: null,
      metaPersistence,
      queuePersistence,
      queue: runtimeQueue,
      sequence,
      sessions: new SessionManager(normalized.config.sessionPolicy, () => 's-new'),
      restoredRequests,
      awaitingIdentify: false,
      createDiskQueue: () => new EventQueue(undefined, undefined, retention),
      onRecovered: () => undefined,
    })

    expect(identity.value.deviceId).toBe('disk-dev')
    expect(sequence.current().eventSequenceId).toBe(9)
    expect(runtimeQueue.snapshot().map(entry => [entry.requestId, entry.event.eventName, entry.event.deviceId, entry.event.eventSequenceId])).toEqual([
      ['q2', 'disk_ok', 'disk-dev', 8],
      ['q1', 'mem_evt', 'disk-dev', 9],
    ])
    expect([...restoredRequests]).toEqual(['q2'])
  })

  it('空队列探活失败不释放上传门控，有待发事件后探活失败按方案 A 降级放行且保持写门控关闭', async () => {
    const storage: StoragePort = {
      persistentQueue: true,
      read: async (): Promise<StorageRead> => ({ kind: 'unavailable' }),
      write: async (): Promise<StorageWrite> => ({ kind: 'failed' }),
      remove: async () => ({ kind: 'failed' }),
    }
    const keys = storageKeys('source')
    const normalized = normalizeInitOptions({ accountId: 'acc', dataSourceId: 'source' })
    if (!normalized.ok) throw new Error('config_failed')
    const coordinator = new StorageRecoveryCoordinator()
    coordinator.configureAfterHydration({
      identity: { identity: { deviceId: 'temp-dev', userId: null, userKey: null }, source: 'unavailable' },
      session: { snapshot: null, source: 'unavailable' },
      meta: { snapshot: { eventSequenceId: 0 }, source: 'unavailable' },
      queue: 'unavailable',
    }, true, true, 0)

    const queue = new EventQueue()
    const onRecovered = vi.fn()
    const deps = {
      config: normalized.config,
      identity: { value: { deviceId: 'temp-dev', userId: null, userKey: null } as Identity },
      newDevice: { value: true },
      identityPersistence: new IdentityPersistence(storage, keys.identity, 'source', () => 'temp-dev'),
      sessionPersistence: new SessionPersistence(storage, keys.session),
      metaPersistence: new MetaPersistence(storage, keys.meta),
      queuePersistence: new QueuePersistence(storage, keys.queue),
      queue,
      sequence: new EventSequence(0),
      sessions: new SessionManager(normalized.config.sessionPolicy, () => 's-1'),
      restoredRequests: new Set<string>(),
      awaitingIdentify: false,
      createDiskQueue: () => new EventQueue(),
      onRecovered,
    }

    // 1. 空队列阶段（如 onAppLaunch）探活失败：holdingUpload 必须保持为 true
    const emptyProbe = coordinator.recoverIfNeeded(deps)
    expect(coordinator.isHoldingUpload()).toBe(true)
    await emptyProbe
    expect(coordinator.isHoldingUpload()).toBe(true)
    expect(coordinator.canWrite('identity')).toBe(false)
    expect(coordinator.canWrite('meta')).toBe(false)
    expect(coordinator.canWrite('queue')).toBe(false)

    // 2. 已有待发事件入队后探活仍不可用：探活进行中继续暂缓，结束后降级放行上报但仍禁止覆盖磁盘
    queue.enqueue({
      eventType: 'CUSTOM', eventName: 'first_evt', deviceId: 'temp-dev',
      sessionId: 's-1', timestamp: 1_700_000_000_000, eventSequenceId: 1,
      platform: 'iOS', dataSourceId: 'source',
    })
    const eventProbe = coordinator.recoverIfNeeded(deps)
    expect(coordinator.isHoldingUpload()).toBe(true)
    await eventProbe
    expect(coordinator.isHoldingUpload()).toBe(false)
    expect(coordinator.canWrite('identity')).toBe(false)
    expect(coordinator.canWrite('queue')).toBe(false)
    expect(onRecovered).toHaveBeenCalledTimes(2)
  })

  it('恢复合并保留在途条目的 requestId 与 claimed 占用状态，前置磁盘事件分配不冲突新编号', async () => {
    const data = new Map<string, string>()
    const storage: StoragePort = {
      persistentQueue: true,
      read: async (_area, key): Promise<StorageRead> => {
        const value = data.get(key)
        return value === undefined ? { kind: 'missing' } : { kind: 'value', value }
      },
      write: async (_area, key, value): Promise<StorageWrite> => { data.set(key, value); return { kind: 'ok' } },
      remove: async (_area, key) => { data.delete(key); return { kind: 'ok' } },
    }
    const keys = storageKeys('source')
    const now = 1_700_000_000_000
    data.set(keys.identity, serializeIdentityRecord({ deviceId: 'disk-dev', userId: 'disk-u', userKey: null }, 'source', 2))
    data.set(keys.meta, JSON.stringify({ version: 1, expiresAt: null, value: { eventSequenceId: 5 } }))
    data.set(keys.queue, JSON.stringify({
      version: 1,
      revision: 2,
      entries: [
        {
          requestId: 'q1',
          retryCount: 0,
          event: {
            eventType: 'CUSTOM', eventName: 'disk_offline', deviceId: 'disk-dev', userId: 'disk-u',
            sessionId: 's-old', timestamp: now - 5_000, eventSequenceId: 5,
            platform: 'iOS', dataSourceId: 'source',
          },
        },
      ],
    }))

    const normalized = normalizeInitOptions({ accountId: 'acc', dataSourceId: 'source' })
    if (!normalized.ok) throw new Error('config_failed')
    const queue = new EventQueue()
    const enqueued = queue.enqueue({
      eventType: 'CUSTOM', eventName: 'in_flight_evt', deviceId: 'temp-dev',
      sessionId: 's-new', timestamp: now, eventSequenceId: 1,
      platform: 'iOS', dataSourceId: 'source',
    })
    if (!enqueued.ok) throw new Error('enqueue_failed')
    expect(enqueued.requestId).toBe('q1')
    // 模拟 q1 已被 Uploader 领取在途
    expect(queue.claimNextBatch().map(e => e.requestId)).toEqual(['q1'])

    const coordinator = new StorageRecoveryCoordinator()
    coordinator.configureAfterHydration({
      identity: { identity: { deviceId: 'temp-dev', userId: null, userKey: null }, source: 'unavailable' },
      session: { snapshot: null, source: 'missing' },
      meta: { snapshot: { eventSequenceId: 0 }, source: 'unavailable' },
      queue: 'unavailable',
    }, false, true, 0)

    const restoredRequests = new Set<string>()
    await coordinator.recoverIfNeeded({
      config: normalized.config,
      identity: { value: { deviceId: 'temp-dev', userId: null, userKey: null } },
      newDevice: { value: true },
      identityPersistence: new IdentityPersistence(storage, keys.identity, 'source', () => 'temp-dev'),
      sessionPersistence: null,
      metaPersistence: new MetaPersistence(storage, keys.meta),
      queuePersistence: new QueuePersistence(storage, keys.queue),
      queue,
      sequence: new EventSequence(1),
      sessions: new SessionManager(normalized.config.sessionPolicy, () => 's-new'),
      restoredRequests,
      awaitingIdentify: false,
      createDiskQueue: () => new EventQueue(),
      onRecovered: () => undefined,
    })

    // 磁盘离线事件前置并拿到新编号 q2，原在途事件保留 q1 且仍处于 claimed 状态
    expect(queue.snapshot().map(entry => [entry.requestId, entry.event.eventName, entry.event.deviceId, entry.event.eventSequenceId])).toEqual([
      ['q2', 'disk_offline', 'disk-dev', 5],
      ['q1', 'in_flight_evt', 'disk-dev', 6],
    ])
    expect([...restoredRequests]).toEqual(['q2'])
    expect(queue.claimNextBatch().map(entry => entry.requestId)).toEqual(['q2'])
    expect(queue.entryOf('q1')?.event).toMatchObject({ eventName: 'in_flight_evt', deviceId: 'disk-dev', eventSequenceId: 6 })
  })

  it('空队列探活在途期间入队新事件并升级 immediate 时，自动补跑一次事件态探活并立即刷盘', async () => {
    const data = new Map<string, string>()
    let available = false
    const storage: StoragePort = {
      persistentQueue: true,
      read: async (_area, key): Promise<StorageRead> => {
        if (!available) return { kind: 'unavailable' }
        const value = data.get(key)
        return value === undefined ? { kind: 'missing' } : { kind: 'value', value }
      },
      write: async (_area, key, value): Promise<StorageWrite> => {
        if (!available) return { kind: 'failed' }
        data.set(key, value)
        return { kind: 'ok' }
      },
      remove: async (_area, key) => { data.delete(key); return { kind: 'ok' } },
    }
    const keys = storageKeys('source')
    data.set(keys.identity, serializeIdentityRecord({ deviceId: 'disk-dev', userId: 'disk-u', userKey: null }, 'source', 1))
    data.set(keys.meta, JSON.stringify({ version: 1, expiresAt: null, value: { eventSequenceId: 3 } }))

    const normalized = normalizeInitOptions({ accountId: 'acc', dataSourceId: 'source' })
    if (!normalized.ok) throw new Error('config_failed')
    const queue = new EventQueue()
    const timers = new Map<number, () => void>()
    let nextTimer = 1
    const queuePersistence = new QueuePersistence(storage, keys.queue, {
      setTimeout: (cb) => { const id = nextTimer++; timers.set(id, cb); return id },
      clearTimeout: (id) => { timers.delete(id as number) },
      delayMs: 1_000,
    })
    const coordinator = new StorageRecoveryCoordinator()
    coordinator.configureAfterHydration({
      identity: { identity: { deviceId: 'temp-dev', userId: null, userKey: null }, source: 'unavailable' },
      session: { snapshot: null, source: 'missing' },
      meta: { snapshot: { eventSequenceId: 0 }, source: 'unavailable' },
      queue: 'unavailable',
    }, false, true, 0)

    const identity: { value: Identity } = { value: { deviceId: 'temp-dev', userId: null, userKey: null } }
    const deps = {
      config: normalized.config,
      identity,
      newDevice: { value: true },
      identityPersistence: new IdentityPersistence(storage, keys.identity, 'source', () => 'temp-dev'),
      sessionPersistence: null,
      metaPersistence: new MetaPersistence(storage, keys.meta),
      queuePersistence,
      queue,
      sequence: new EventSequence(1),
      sessions: new SessionManager(normalized.config.sessionPolicy, () => 's-new'),
      restoredRequests: new Set<string>(),
      awaitingIdentify: false,
      createDiskQueue: () => new EventQueue(),
      onRecovered: vi.fn(),
    }

    // 1. 空队列探活启动（此时存储仍不可用）
    const first = coordinator.recoverIfNeeded(deps, false)
    // 2. 第一轮在途尚未结算时，存储恢复可用且新事件入队 + immediate=true 请求复用同一 Promise
    available = true
    queue.enqueue({
      eventType: 'CUSTOM', eventName: 'concurrent_evt', deviceId: 'temp-dev',
      sessionId: 's-new', timestamp: 1_700_000_000_000, eventSequenceId: 1,
      platform: 'iOS', dataSourceId: 'source',
    })
    const second = coordinator.recoverIfNeeded(deps, true)
    expect(second).toBe(first)
    await first

    expect(identity.value).toEqual({ deviceId: 'disk-dev', userId: 'disk-u', userKey: null })
    expect(queue.snapshot()[0]?.event).toMatchObject({ eventName: 'concurrent_evt', deviceId: 'disk-dev', eventSequenceId: 4 })
    expect(coordinator.isHoldingUpload()).toBe(false)
    // immediate 合并生效：无需触发 1s 节流定时器，队列已立即 flush 落盘
    expect(timers.size).toBe(0)
    expect(data.has(keys.queue)).toBe(true)
    expect(deps.onRecovered).toHaveBeenCalledTimes(1)
  })
})
