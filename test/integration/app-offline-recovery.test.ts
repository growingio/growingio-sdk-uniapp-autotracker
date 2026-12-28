import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createAppTracker, type AppRuntimeHost } from '../../src/platform/index.js'
import { APP_QUEUE_PERSIST_DELAY_MS } from '../../src/core/storage/index.js'
import type { ProtocolEvent } from '../../src/core/dataStore/protocol.js'

type NetworkNotification = Readonly<{ networkType?: unknown; isConnected?: unknown }>
type NotificationMode = 'normal' | 'missing' | 'throws' | 'silent'

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(1_800_000_000_000)
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
})
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals() })

/** 通过真实 App 网络、存储、请求适配器装配 SDK，仅替换宿主能力。 */
function app(platform: string, mode: NotificationMode, initialNetwork = 'none', storage = new Map<string, string>()) {
  let networkType = initialNetwork
  let statusCode = 204
  let listener: ((value: NetworkNotification) => void) | undefined
  const received: ProtocolEvent[] = []
  const host: AppRuntimeHost = {
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => { storage.set(key, value) },
    removeStorageSync: key => { storage.delete(key) },
    getDeviceInfo: () => ({ platform }),
    getSystemInfoSync: () => ({ deviceOrientation: 'portrait' }),
    getAppBaseInfo: () => ({ appVersion: '1.0.0', packageName: 'app.recovery', bundleName: 'app.recovery', bundleId: 'app.recovery' }),
    getNetworkType: vi.fn<AppRuntimeHost['getNetworkType']>(options => { options.success({ networkType }) }),
    ...(mode === 'missing' ? {} : { onNetworkStatusChange: (next: (value: NetworkNotification) => void) => {
      if (mode === 'throws') throw new Error('subscription_unavailable')
      listener = next
    } }),
    request: vi.fn<AppRuntimeHost['request']>(options => {
      if (networkType === 'none') { options.fail({ errMsg: 'request:fail offline' }); return }
      if (statusCode < 300) received.push(...JSON.parse(options.data) as ProtocolEvent[])
      options.success({ statusCode })
    }),
  }
  let session = 0
  const tracker = createAppTracker(host, { sdkVersion: '0.1.0', deviceIdFactory: () => 'recovery-device', sessionIdFactory: () => `session-${++session}` })
  return {
    tracker, host, storage, received,
    setStatus: (value: number) => { statusCode = value },
    reconnect: () => {
      networkType = 'wifi'
      if (mode === 'normal') listener?.({ networkType, isConnected: true })
    },
    disconnect: () => {
      networkType = 'none'
      if (mode === 'normal') listener?.({ networkType, isConnected: false })
    },
  }
}

describe.each(['android', 'ios', 'harmonyos'])('%s App 自动补发', platform => {
  it('宿主容量不足时保留内存和已落盘事件，存储恢复后可保存完整积压', async () => {
    const f = app(platform, 'normal')
    let quotaReached = true
    const write = f.host.setStorageSync
    f.host.setStorageSync = (key, value) => {
      if (quotaReached && key.endsWith(':queue:v1') && Buffer.byteLength(value) > 2 * 1024 * 1024) {
        throw new Error('storage quota full')
      }
      write(key, value)
    }
    f.tracker.init({ accountId: 'account', dataSourceId: 'source' })
    await f.tracker.whenReady()
    f.tracker.onAppShow({ path: 'pages/home', query: '' })
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)
    const saved = f.tracker.queuedEvents()
    const attributes = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`field_${index}`, '中😀'.repeat(500)]))
    for (let index = 0; index < 20; index++) expect(f.tracker.track('offline_event', { ...attributes, index })).toBe(true)
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)
    expect(f.tracker.queuedEvents()).toHaveLength(21)
    const persisted = f.storage.get('gio:v1:source:queue:v1')!
    const persistedEvents = JSON.parse(persisted).entries.map((entry: { event: ProtocolEvent }) => entry.event)
    expect(Buffer.byteLength(persisted)).toBeLessThanOrEqual(2 * 1024 * 1024)
    expect(persistedEvents.length).toBeLessThan(21)
    expect(persistedEvents.slice(0, saved.length)).toEqual(saved)
    quotaReached = false
    expect(f.tracker.track('storage_recovered')).toBe(true)
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)
    expect(JSON.parse(f.storage.get('gio:v1:source:queue:v1')!).entries.map((entry: { event: ProtocolEvent }) => entry.event))
      .toEqual(f.tracker.queuedEvents())
    expect(f.received).toEqual([])
  })

  it.each(['count', 'bytes'] as const)('超过原 %s 总量限制后继续落盘，冷启动后按批次完整补发', async limit => {
    const f = app(platform, 'normal')
    f.tracker.init({ accountId: 'account', dataSourceId: 'source' })
    await f.tracker.whenReady()
    f.tracker.onAppShow({ path: 'pages/home', query: '' })
    const attributes = limit === 'bytes'
      ? Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`field_${index}`, '中😀'.repeat(500)]))
      : {}
    const count = limit === 'count' ? 260 : 20
    for (let index = 0; index < count; index++) {
      expect(f.tracker.track('offline_event', { ...attributes, index })).toBe(true)
    }
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)
    const cached = f.tracker.queuedEvents()
    expect(cached).toHaveLength(count + 1)
    const persisted = f.storage.get('gio:v1:source:queue:v1')!
    expect(JSON.parse(persisted).entries.map((entry: { event: ProtocolEvent }) => entry.event)).toEqual(cached)
    if (limit === 'bytes') expect(Buffer.byteLength(persisted)).toBeGreaterThan(2 * 1024 * 1024)
    expect(f.received).toEqual([])

    const restarted = app(platform, 'normal', 'none', f.storage)
    restarted.tracker.init({ accountId: 'account', dataSourceId: 'source' })
    expect(await restarted.tracker.whenReady()).toBe(true)
    expect(restarted.tracker.queuedEvents()).toEqual(cached)
    restarted.reconnect()
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)
    expect(restarted.received).toEqual(cached)
    expect(restarted.tracker.queuedEvents()).toEqual([])
    const requests = vi.mocked(restarted.host.request).mock.calls
    expect(requests.length).toBeGreaterThan(1)
    for (const [request] of requests) {
      expect(JSON.parse(request.data).length).toBeLessThanOrEqual(50)
      expect(Buffer.byteLength(request.data)).toBeLessThanOrEqual(512 * 1024)
    }
    expect(JSON.parse(f.storage.get('gio:v1:source:queue:v1')!).entries).toEqual([])
  })

  it.each<NotificationMode>(['normal', 'missing', 'throws', 'silent'])('网络通知 %s 时，不操作页面也能在联网后补发缓存', async mode => {
    const f = app(platform, mode)
    f.tracker.init({ accountId: 'account', dataSourceId: 'source' })
    await f.tracker.whenReady()
    f.tracker.onAppLaunch({ path: 'pages/home', query: '' })
    f.tracker.onAppShow({ path: 'pages/home', query: '' })
    expect(f.tracker.track('offline_event')).toBe(true)
    const cached = f.tracker.queuedEvents()
    expect(cached.filter(event => event.eventType === 'CUSTOM').map(event => event.eventName)).toEqual(['offline_event'])
    expect(f.received).toEqual([])

    f.reconnect()
    // 恢复后只推进 SDK 定时器，不制造新事件，也不调用 App.onShow。
    await vi.advanceTimersByTimeAsync(5_000)
    expect(f.received.filter(event => event.eventType === 'CUSTOM').map(event => event.eventName)).toEqual(['offline_event'])
    expect(f.received).toEqual(cached)
    expect(f.tracker.queuedEvents()).toEqual([])
    const reads = vi.mocked(f.host.getNetworkType).mock.calls.length
    await vi.advanceTimersByTimeAsync(6_000)
    expect(f.host.getNetworkType).toHaveBeenCalledTimes(reads)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('断网通知也缺失时，请求失败会重新检查网络并保留事件直到联网', async () => {
    const f = app(platform, 'silent', 'wifi')
    f.tracker.init({ accountId: 'account', dataSourceId: 'source' })
    await f.tracker.whenReady()
    f.tracker.onAppShow({ path: 'pages/home', query: '' })
    await vi.advanceTimersByTimeAsync(0)
    f.disconnect()
    f.tracker.track('offline_event')
    const cached = f.tracker.queuedEvents()
    expect(cached).toHaveLength(1)
    const requests = vi.mocked(f.host.request).mock.calls.length
    await vi.advanceTimersByTimeAsync(10_000)
    expect(f.host.request).toHaveBeenCalledTimes(requests)
    expect(f.tracker.queuedEvents()).toEqual(cached)
    const persisted = JSON.parse(f.storage.get('gio:v1:source:queue:v1')!)
    expect(persisted.entries[0].retryCount).toBe(0)
    f.reconnect()
    await vi.advanceTimersByTimeAsync(2_000 + APP_QUEUE_PERSIST_DELAY_MS)
    expect(f.received.filter(event => event.eventType === 'CUSTOM')).toEqual(cached)
    expect(f.tracker.queuedEvents()).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['首次前台前', '首次前台后'])('关闭采集冷启动，%s同意后才补发落盘队列', async (phase) => {
    const f = app(platform, 'normal')
    const config = { accountId: 'account', dataSourceId: 'source' }
    const entry = { path: 'pages/home', query: '' }
    expect(f.tracker.init(config)).toBe(true)
    expect(await f.tracker.whenReady()).toBe(true)
    f.tracker.onAppShow(entry)
    expect(f.tracker.track('cached_event')).toBe(true)
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)
    const cached = f.tracker.queuedEvents()
    expect(cached.map(event => event.eventName ?? event.eventType)).toEqual(['VISIT', 'cached_event'])

    const restarted = app(platform, 'normal', 'wifi', f.storage)
    expect(restarted.tracker.init({ ...config, dataCollect: false })).toBe(true)
    expect(await restarted.tracker.whenReady()).toBe(true)
    if (phase === '首次前台后') restarted.tracker.onAppShow(entry)
    expect(restarted.received).toEqual([])
    expect(restarted.tracker.queuedEvents()).toEqual(cached)
    expect(restarted.tracker.setOptions({ dataCollect: true })).toBe(true)
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)
    expect(restarted.received.slice(0, cached.length)).toEqual(cached)
    expect(restarted.tracker.queuedEvents()).toEqual([])
    expect(JSON.parse(restarted.storage.get('gio:v1:source:queue:v1')!).entries).toEqual([])
  })

  it.each([503, 429, 408, 401, 403, 404])('服务端持续返回 %s 时不丢弃事件，重启后服务恢复仍能补发', async (status) => {
    const f = app(platform, 'normal', 'wifi')
    f.setStatus(status)
    f.tracker.init({ accountId: 'account', dataSourceId: 'source' })
    await f.tracker.whenReady()
    f.tracker.onAppShow({ path: 'pages/home', query: '' })
    f.tracker.track('server_down_event')
    await vi.advanceTimersByTimeAsync(0)
    const cached = f.tracker.queuedEvents()
    // 800ms 起指数退避，30 秒内已远超旧策略的 1 次发送加 2 次重试。
    await vi.advanceTimersByTimeAsync(30_000)
    expect(vi.mocked(f.host.request).mock.calls.length).toBeGreaterThan(3)
    expect(f.tracker.queuedEvents()).toEqual(cached)
    expect(JSON.parse(f.storage.get('gio:v1:source:queue:v1')!).entries.map((entry: { event: ProtocolEvent }) => entry.event)).toEqual(cached)
    expect(f.received).toEqual([])

    const restarted = app(platform, 'normal', 'wifi', f.storage)
    restarted.tracker.init({ accountId: 'account', dataSourceId: 'source' })
    expect(await restarted.tracker.whenReady()).toBe(true)
    // 恢复的持久队列在就绪后立即补发，不需要等待页面或新事件。
    await vi.advanceTimersByTimeAsync(0)
    expect(restarted.received).toEqual(cached)
    expect(restarted.tracker.queuedEvents()).toEqual([])
  })

  it.each([400, 422])('批次被 %s 拒绝时拆批定位坏事件，单条累计被拒 3 次后丢弃，同批正常事件照常送达', async (statusCode) => {
    const f = app(platform, 'normal')
    const poisonRequests = vi.fn()
    f.tracker.init({ accountId: 'account', dataSourceId: 'source' })
    await f.tracker.whenReady()
    f.tracker.onAppShow({ path: 'pages/home', query: '' })
    for (const name of ['before', 'poison', 'after']) f.tracker.track(name)
    f.host.request = vi.fn<AppRuntimeHost['request']>(options => {
      const events = JSON.parse(options.data) as ProtocolEvent[]
      if (events.some(event => event.eventName === 'poison')) { poisonRequests(); options.success({ statusCode }); return }
      f.received.push(...events)
      options.success({ statusCode: 204 })
    })
    f.reconnect()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(f.received.map(event => event.eventName ?? event.eventType)).toEqual(expect.arrayContaining(['VISIT', 'before', 'after']))
    expect(f.received.some(event => event.eventName === 'poison')).toBe(false)
    expect(f.tracker.queuedEvents()).toEqual([])
    // 整批 1 次 + 拆分后含坏事件的半批 1 次 + 单条 3 次。
    expect(poisonRequests).toHaveBeenCalledTimes(5)
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)
    expect(JSON.parse(f.storage.get('gio:v1:source:queue:v1')!).entries).toEqual([])
  })

  it('413 与原生 Android 一致删除对应批次，后续事件照常发送', async () => {
    const f = app(platform, 'normal', 'wifi')
    f.setStatus(413)
    f.tracker.init({ accountId: 'account', dataSourceId: 'source' })
    await f.tracker.whenReady()
    f.tracker.onAppShow({ path: 'pages/home', query: '' })
    f.tracker.track('oversized_batch')
    await vi.advanceTimersByTimeAsync(0)
    expect(f.tracker.queuedEvents()).toEqual([])
    f.setStatus(204)
    f.tracker.track('after_413')
    await vi.advanceTimersByTimeAsync(0)
    expect(f.received.map(event => event.eventName)).toEqual(['after_413'])
  })

  it('前台只保留一个恢复检查，切后台停止检查，回前台自动补发', async () => {
    const f = app(platform, 'silent')
    const query = vi.mocked(f.host.getNetworkType)
    f.tracker.init({ accountId: 'account', dataSourceId: 'source' })
    await f.tracker.whenReady()
    f.tracker.onAppShow({ path: 'pages/home', query: '' })
    for (let index = 0; index < 20; index++) f.tracker.track('offline_event', { index })
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)
    expect(vi.getTimerCount()).toBe(1)
    const reads = query.mock.calls.length
    await vi.advanceTimersByTimeAsync(2_000)
    expect(query).toHaveBeenCalledTimes(reads + 1)
    expect(vi.getTimerCount()).toBe(1)
    f.tracker.onAppHide()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(query).toHaveBeenCalledTimes(reads + 1)
    f.reconnect()
    f.tracker.onAppShow({ path: 'pages/home', query: '' })
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)
    expect(f.received.filter(event => event.eventType === 'CUSTOM')).toHaveLength(20)
    expect(f.tracker.queuedEvents()).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('离线强杀与冷启动存储桥延迟就绪恢复', () => {
  it('iOS 断网触发事件后强杀导致 wxstorage 丢失或回退时，重启联网保留 deviceId、userId、eventSequenceId 与离线队列', async () => {
    const nsUserDefaults = new Map<string, string>()
    const handle = { kind: 'NSUserDefaults' }
    vi.stubGlobal('plus', {
      ios: {
        invoke: (target: unknown, selector: string, arg1?: unknown, arg2?: unknown) => {
          if (target === 'NSUserDefaults' && selector === 'standardUserDefaults') return handle
          if (target === handle && selector === 'stringForKey:') return nsUserDefaults.get(String(arg1)) ?? null
          if (target === handle && selector === 'setObject:forKey:') { nsUserDefaults.set(String(arg2), String(arg1)); return undefined }
          if (target === handle && selector === 'removeObjectForKey:') { nsUserDefaults.delete(String(arg1)); return undefined }
          return null
        },
        deleteObject: () => undefined,
      },
    })

    let deviceCounter = 0
    const makeIosApp = (initialNetwork: string, wxStorage: Map<string, string>) => {
      let networkType = initialNetwork
      let listener: ((value: NetworkNotification) => void) | undefined
      const received: ProtocolEvent[] = []
      const host: AppRuntimeHost = {
        getStorageSync: key => wxStorage.get(key),
        setStorageSync: (key, value) => { wxStorage.set(key, value) },
        removeStorageSync: key => { wxStorage.delete(key) },
        getDeviceInfo: () => ({ platform: 'ios' }),
        getSystemInfoSync: () => ({ deviceOrientation: 'portrait' }),
        getAppBaseInfo: () => ({ appVersion: '1.1.0', bundleId: 'com.growingio.analytics', appName: 'gio-uniapp-autotracker-showcase' }),
        getNetworkType: options => { options.success({ networkType }) },
        onNetworkStatusChange: next => { listener = next },
        request: options => {
          if (networkType === 'none') { options.fail({ errMsg: 'request:fail offline' }); return }
          received.push(...JSON.parse(options.data) as ProtocolEvent[])
          options.success({ statusCode: 204 })
        },
      }
      let sessionCounter = 0
      const tracker = createAppTracker(host, {
        sdkVersion: '1.0.0',
        deviceIdFactory: () => `device-${++deviceCounter}`,
        sessionIdFactory: () => `session-${++sessionCounter}`,
      })
      return {
        tracker,
        wxStorage,
        received,
        disconnect: () => { networkType = 'none'; listener?.({ networkType, isConnected: false }) },
      }
    }

    const wxStorage = new Map<string, string>()
    const first = makeIosApp('wifi', wxStorage)
    first.tracker.init({ accountId: 'account', dataSourceId: 'a855a5bfc9a0ed54', idMapping: true })
    await first.tracker.whenReady()
    first.tracker.onAppShow({ path: 'pages/index/index', query: '' })
    expect(first.tracker.setUserId('demo-user-001', 'demo-key')).toBe(true)
    expect(first.tracker.track('online_action')).toBe(true)
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)
    expect(first.received.map(e => e.eventName ?? e.eventType)).toEqual(['VISIT', 'online_action'])

    first.disconnect()
    expect(first.tracker.track('offline_action_1')).toBe(true)
    expect(first.tracker.track('offline_action_2')).toBe(true)
    first.tracker.onAppHide()
    await vi.advanceTimersByTimeAsync(0)

    // 模拟 SIGKILL 导致 wxstorage.plist 未刷盘丢失
    wxStorage.clear()

    const restarted = makeIosApp('wifi', wxStorage)
    restarted.tracker.init({ accountId: 'account', dataSourceId: 'a855a5bfc9a0ed54', idMapping: true })
    await restarted.tracker.whenReady()
    restarted.tracker.onAppShow({ path: 'pages/index/index', query: '' })
    restarted.tracker.track('after_restart')
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)

    expect(restarted.received.map(e => e.eventName ?? e.eventType)).toEqual([
      'offline_action_1',
      'offline_action_2',
      'APP_CLOSED',
      'VISIT',
      'after_restart',
    ])
    for (const event of restarted.received) {
      expect(event.deviceId).toBe('device-1')
      expect(event.userId).toBe('demo-user-001')
      expect(event.userKey).toBe('demo-key')
    }
    const sequenced = restarted.received.filter(e => typeof e.eventSequenceId === 'number').map(e => e.eventSequenceId)
    expect(sequenced).toEqual([3, 4, 5, 6])
  })

  it('冷启动 main.ts 期间存储桥暂不可用，直至 onAppShow 后恢复可读时，不覆盖旧状态且平移重写暂存事件', async () => {
    const sharedStorage = new Map<string, string>()
    let deviceCounter = 0
    const first = app('ios', 'normal', 'wifi', sharedStorage)
    first.tracker.init({ accountId: 'account', dataSourceId: 'source', idMapping: true })
    await first.tracker.whenReady()
    first.tracker.onAppShow({ path: 'pages/index/index', query: '' })
    first.tracker.setUserId('demo-user-001', 'demo-key')
    first.tracker.track('before_offline')
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)
    first.disconnect()
    first.tracker.track('offline_cached')
    first.tracker.onAppHide()
    await vi.advanceTimersByTimeAsync(0)
    const originalDeviceId = first.received[0]!.deviceId

    let storageReady = false
    const coldReceived: ProtocolEvent[] = []
    const coldHost: AppRuntimeHost = {
      getStorageSync: key => {
        if (!storageReady) throw new Error('bridge_not_ready')
        return sharedStorage.get(key)
      },
      setStorageSync: (key, value) => {
        if (!storageReady) throw new Error('bridge_not_ready')
        sharedStorage.set(key, value)
      },
      removeStorageSync: key => { sharedStorage.delete(key) },
      getDeviceInfo: () => ({ platform: 'ios' }),
      getSystemInfoSync: () => ({ deviceOrientation: 'portrait' }),
      getAppBaseInfo: () => ({ appVersion: '1.1.0', bundleId: 'app.recovery' }),
      getNetworkType: options => { options.success({ networkType: 'wifi' }) },
      onNetworkStatusChange: () => undefined,
      request: options => {
        coldReceived.push(...JSON.parse(options.data) as ProtocolEvent[])
        options.success({ statusCode: 204 })
      },
    }
    const coldTracker = createAppTracker(coldHost, {
      sdkVersion: '1.0.0',
      deviceIdFactory: () => `provisional-device-${++deviceCounter}`,
      sessionIdFactory: () => 'cold-session',
    })
    coldTracker.init({ accountId: 'account', dataSourceId: 'source', idMapping: true })
    coldTracker.track('system_info_fallback')
    expect(await coldTracker.whenReady()).toBe(true)

    storageReady = true
    coldTracker.onAppLaunch({ path: 'pages/index/index', query: '' })
    coldTracker.onAppShow({ path: 'pages/index/index', query: '' })
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)

    expect(coldReceived.map(e => e.eventName ?? e.eventType)).toEqual([
      'offline_cached',
      'APP_CLOSED',
      'VISIT',
      'system_info_fallback',
    ])
    for (const event of coldReceived) {
      expect(event.deviceId).toBe(originalDeviceId)
      expect(event.userId).toBe('demo-user-001')
      expect(event.userKey).toBe('demo-key')
    }
    expect(coldReceived.filter(e => typeof e.eventSequenceId === 'number').map(e => e.eventSequenceId)).toEqual([3, 4, 5])
  })

  it('冷启动微任务重试恢复与永久不可用降级均正常工作，且不阻塞当次会话上报', async () => {
    const sharedStorage = new Map<string, string>()
    const seed = app('android', 'normal', 'none', sharedStorage)
    seed.tracker.init({ accountId: 'account', dataSourceId: 'source' })
    await seed.tracker.whenReady()
    seed.tracker.onAppShow({ path: 'pages/home', query: '' })
    seed.tracker.setUserId('u-seed')
    seed.tracker.track('seed_offline')
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)

    let failedReads = 0
    const retryReceived: ProtocolEvent[] = []
    const retryTracker = createAppTracker({
      getStorageSync: key => {
        if (failedReads < 4) { failedReads += 1; throw new Error('transient') }
        return sharedStorage.get(key)
      },
      setStorageSync: (key, value) => { sharedStorage.set(key, value) },
      removeStorageSync: key => { sharedStorage.delete(key) },
      getDeviceInfo: () => ({ platform: 'android' }),
      getSystemInfoSync: () => ({ deviceOrientation: 'portrait' }),
      getAppBaseInfo: () => ({ appVersion: '1.0.0', packageName: 'app.recovery' }),
      getNetworkType: options => { options.success({ networkType: 'wifi' }) },
      request: options => { retryReceived.push(...JSON.parse(options.data) as ProtocolEvent[]); options.success({ statusCode: 204 }) },
    }, { sdkVersion: '0.1.0', deviceIdFactory: () => 'unused-device', sessionIdFactory: () => 'retry-session' })
    retryTracker.init({ accountId: 'account', dataSourceId: 'source' })
    expect(await retryTracker.whenReady()).toBe(true)
    retryTracker.onAppLaunch({ path: 'pages/home', query: '' })
    retryTracker.onAppShow({ path: 'pages/home', query: '' })
    await vi.advanceTimersByTimeAsync(0)
    expect(retryReceived.every(e => e.deviceId === 'recovery-device')).toBe(true)
    expect(retryReceived.at(-1)).toMatchObject({ eventType: 'VISIT', userId: 'u-seed', eventSequenceId: 3 })

    const brokenReceived: ProtocolEvent[] = []
    const brokenTracker = createAppTracker({
      getStorageSync: () => { throw new Error('permanently_blocked') },
      setStorageSync: () => { throw new Error('permanently_blocked') },
      removeStorageSync: () => { throw new Error('permanently_blocked') },
      getDeviceInfo: () => ({ platform: 'android' }),
      getSystemInfoSync: () => ({ deviceOrientation: 'portrait' }),
      getAppBaseInfo: () => ({ appVersion: '1.0.0', packageName: 'app.recovery' }),
      getNetworkType: options => { options.success({ networkType: 'wifi' }) },
      request: options => { brokenReceived.push(...JSON.parse(options.data) as ProtocolEvent[]); options.success({ statusCode: 204 }) },
    }, { sdkVersion: '0.1.0', deviceIdFactory: () => 'fallback-device', sessionIdFactory: () => 'fallback-session' })
    brokenTracker.init({ accountId: 'account', dataSourceId: 'source' })
    expect(await brokenTracker.whenReady()).toBe(true)
    brokenTracker.onAppShow({ path: 'pages/home', query: '' })
    brokenTracker.track('memory_only_event')
    await vi.advanceTimersByTimeAsync(0)
    expect(brokenReceived.map(e => e.eventName ?? e.eventType)).toEqual(['VISIT', 'memory_only_event'])
    expect(brokenReceived[0]?.deviceId).toBe('fallback-device')
  })

  it('init 期间暂存 onAppLaunch 且存储延迟到 onShow 前才恢复时，不提前释放上传门控且不泄漏临时身份', async () => {
    const sharedStorage = new Map<string, string>()
    const seed = app('ios', 'normal', 'none', sharedStorage)
    seed.tracker.init({ accountId: 'account', dataSourceId: 'source', idMapping: true })
    await seed.tracker.whenReady()
    seed.tracker.onAppShow({ path: 'pages/home', query: '' })
    seed.tracker.setUserId('disk-user', 'disk-key')
    seed.tracker.track('disk_offline_event')
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)
    const diskDeviceId = seed.tracker.queuedEvents()[0]!.deviceId

    let storageReady = false
    const received: ProtocolEvent[] = []
    const tracker = createAppTracker({
      getStorageSync: key => {
        if (!storageReady) throw new Error('bridge_not_ready')
        return sharedStorage.get(key)
      },
      setStorageSync: (key, value) => {
        if (!storageReady) throw new Error('bridge_not_ready')
        sharedStorage.set(key, value)
      },
      removeStorageSync: key => { sharedStorage.delete(key) },
      getDeviceInfo: () => ({ platform: 'ios' }),
      getSystemInfoSync: () => ({ deviceOrientation: 'portrait' }),
      getAppBaseInfo: () => ({ appVersion: '1.0.0', bundleId: 'app.recovery' }),
      getNetworkType: options => { options.success({ networkType: 'wifi' }) },
      request: options => {
        received.push(...JSON.parse(options.data) as ProtocolEvent[])
        options.success({ statusCode: 204 })
      },
    }, { sdkVersion: '1.0.0', deviceIdFactory: () => 'provisional-dev', sessionIdFactory: () => 'cold-session' })

    // init 与同步 onAppLaunch 期间存储均不可用；gate.release 回放 onAppLaunch 后也不应提前放开上传门控
    tracker.init({ accountId: 'account', dataSourceId: 'source', idMapping: true })
    tracker.onAppLaunch({ path: 'pages/home', query: '' })
    expect(await tracker.whenReady()).toBe(true)
    await vi.advanceTimersByTimeAsync(0)

    storageReady = true
    tracker.onAppShow({ path: 'pages/home', query: '' })
    tracker.track('after_show')
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)

    expect(received.map(e => e.eventName ?? e.eventType)).toEqual(['VISIT', 'disk_offline_event', 'VISIT', 'after_show'])
    expect(received.every(e => e.deviceId === diskDeviceId)).toBe(true)
    expect(received.some(e => e.deviceId === 'provisional-dev')).toBe(false)
    expect(tracker.queuedEvents()).toEqual([])
  })

  it('恢复期间已有在途请求返回 204 时，不丢弃磁盘离线事件且不重复发送在途业务事件', async () => {
    const sharedStorage = new Map<string, string>()
    const seed = app('ios', 'normal', 'none', sharedStorage)
    seed.tracker.init({ accountId: 'account', dataSourceId: 'source' })
    await seed.tracker.whenReady()
    seed.tracker.onAppShow({ path: 'pages/home', query: '' })
    seed.tracker.setUserId('disk-user')
    seed.tracker.track('disk_offline_event')
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)
    const diskDeviceId = seed.tracker.queuedEvents()[0]!.deviceId

    let storageReady = false
    const received: ProtocolEvent[] = []
    const pendingRequests: Array<Parameters<AppRuntimeHost['request']>[0]> = []
    const tracker = createAppTracker({
      getStorageSync: key => {
        if (!storageReady) throw new Error('bridge_not_ready')
        return sharedStorage.get(key)
      },
      setStorageSync: (key, value) => {
        if (!storageReady) throw new Error('bridge_not_ready')
        sharedStorage.set(key, value)
      },
      removeStorageSync: key => { sharedStorage.delete(key) },
      getDeviceInfo: () => ({ platform: 'ios' }),
      getSystemInfoSync: () => ({ deviceOrientation: 'portrait' }),
      getAppBaseInfo: () => ({ appVersion: '1.0.0', bundleId: 'app.recovery' }),
      getNetworkType: options => { options.success({ networkType: 'wifi' }) },
      request: options => {
        pendingRequests.push(options)
      },
    }, { sdkVersion: '1.0.0', deviceIdFactory: () => 'provisional-dev', sessionIdFactory: () => 'cold-session' })

    tracker.init({ accountId: 'account', dataSourceId: 'source' })
    expect(await tracker.whenReady()).toBe(true)
    // 存储仍不可用，首条 VISIT 触发方案 A 降级发出并在途挂起
    tracker.onAppShow({ path: 'pages/home', query: '' })
    await vi.advanceTimersByTimeAsync(0)
    expect(pendingRequests).toHaveLength(1)
    const inFlightReq = pendingRequests.shift()!
    const inFlightEvents = JSON.parse(inFlightReq.data) as ProtocolEvent[]
    expect(inFlightEvents.map(e => e.eventType)).toEqual(['VISIT'])
    expect(inFlightEvents[0]?.deviceId).toBe('provisional-dev')

    // 在途请求尚未返回时存储恢复，新业务事件触发合并恢复
    storageReady = true
    tracker.track('after_storage_ready')
    await vi.advanceTimersByTimeAsync(0)

    // 先结算早先在途的 VISIT（204 成功），再结算恢复后派发的磁盘离线事件与新事件
    received.push(...inFlightEvents)
    inFlightReq.success({ statusCode: 204 })
    while (pendingRequests.length > 0) {
      const req = pendingRequests.shift()!
      received.push(...JSON.parse(req.data) as ProtocolEvent[])
      req.success({ statusCode: 204 })
    }
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)

    // 离线事件完整送达（含 seed 的 VISIT 与 disk_offline_event），本次会话的 VISIT 未被重发
    expect(received.filter(e => e.eventName === 'disk_offline_event')).toHaveLength(1)
    expect(received.filter(e => e.eventName === 'after_storage_ready')).toHaveLength(1)
    expect(received.filter(e => e.eventType === 'VISIT')).toHaveLength(2)
    expect(received.find(e => e.eventName === 'after_storage_ready')).toMatchObject({
      deviceId: diskDeviceId,
      userId: 'disk-user',
      eventSequenceId: 4,
    })
    expect(tracker.queuedEvents()).toEqual([])
    expect(JSON.parse(sharedStorage.get('gio:v1:source:queue:v1')!).entries).toEqual([])
  })

  it('恢复期间在途请求因断网失败转入重试时，重发使用恢复后的磁盘身份与顺移序号', async () => {
    const sharedStorage = new Map<string, string>()
    const seed = app('ios', 'normal', 'none', sharedStorage)
    seed.tracker.init({ accountId: 'account', dataSourceId: 'source' })
    await seed.tracker.whenReady()
    seed.tracker.onAppShow({ path: 'pages/home', query: '' })
    seed.tracker.setUserId('disk-user')
    seed.tracker.track('disk_offline_event')
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)
    const diskDeviceId = seed.tracker.queuedEvents()[0]!.deviceId

    let storageReady = false
    let networkType = 'wifi'
    let listener: ((value: NetworkNotification) => void) | undefined
    const received: ProtocolEvent[] = []
    const pendingRequests: Array<Parameters<AppRuntimeHost['request']>[0]> = []
    const tracker = createAppTracker({
      getStorageSync: key => {
        if (!storageReady) throw new Error('bridge_not_ready')
        return sharedStorage.get(key)
      },
      setStorageSync: (key, value) => {
        if (!storageReady) throw new Error('bridge_not_ready')
        sharedStorage.set(key, value)
      },
      removeStorageSync: key => { sharedStorage.delete(key) },
      getDeviceInfo: () => ({ platform: 'ios' }),
      getSystemInfoSync: () => ({ deviceOrientation: 'portrait' }),
      getAppBaseInfo: () => ({ appVersion: '1.0.0', bundleId: 'app.recovery' }),
      getNetworkType: options => { options.success({ networkType }) },
      onNetworkStatusChange: next => { listener = next },
      request: options => {
        if (networkType === 'none') { options.fail({ errMsg: 'request:fail offline' }); return }
        pendingRequests.push(options)
      },
    }, { sdkVersion: '1.0.0', deviceIdFactory: () => 'provisional-dev', sessionIdFactory: () => 'cold-session' })

    tracker.init({ accountId: 'account', dataSourceId: 'source' })
    expect(await tracker.whenReady()).toBe(true)
    tracker.onAppShow({ path: 'pages/home', query: '' })
    await vi.advanceTimersByTimeAsync(0)
    expect(pendingRequests).toHaveLength(1)
    const inFlightReq = pendingRequests.shift()!

    // 飞行中遇到断网 -> 在途 VISIT 进入 readyRetries
    networkType = 'none'
    listener?.({ networkType: 'none', isConnected: false })
    inFlightReq.fail({ errMsg: 'request:fail offline' })

    // 断网期间存储恢复，触发合并重写队列中的 VISIT（更新为磁盘身份与顺移序号 3）
    storageReady = true
    tracker.track('after_storage_ready')
    await vi.advanceTimersByTimeAsync(0)

    // 恢复联网，readyRetries 中的 VISIT 与磁盘队列全部发出
    networkType = 'wifi'
    listener?.({ networkType: 'wifi', isConnected: true })
    while (pendingRequests.length > 0) {
      const req = pendingRequests.shift()!
      received.push(...JSON.parse(req.data) as ProtocolEvent[])
      req.success({ statusCode: 204 })
    }
    await vi.advanceTimersByTimeAsync(APP_QUEUE_PERSIST_DELAY_MS)

    expect(received.every(e => e.deviceId === diskDeviceId)).toBe(true)
    expect(received.some(e => e.deviceId === 'provisional-dev')).toBe(false)
    expect(received.filter(e => e.eventName === 'disk_offline_event')).toHaveLength(1)
    expect(received.filter(e => e.eventName === 'after_storage_ready')).toHaveLength(1)
    expect(received.map(e => e.eventSequenceId).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([1, 2, 3, 4])
    expect(tracker.queuedEvents()).toEqual([])
  })
})
