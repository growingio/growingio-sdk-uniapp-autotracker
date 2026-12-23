import { describe, expect, it, vi } from 'vitest'
import { UniMPRuntime } from '../../src/plugins/gioHybridAdapter/runtime.js'
import { HYBRID_MAX_BYTES, UNIMP_BRIDGE_EVENT } from '../../src/plugins/gioHybridAdapter/contract.js'
import { hybridFixture, MockUniMPBridge, unimpConfig } from '../support/unimp-host.js'

const badProperties = () => Object.defineProperty({}, 'secret', {
  enumerable: true,
  get: () => { throw new Error('must not read') },
})

describe('UniMP stateless runtime', () => {
  it('becomes ready immediately after init, never fails and returns null/false for host-owned APIs', async () => {
    const bridge = new MockUniMPBridge()
    const runtime = new UniMPRuntime({ transport: bridge.transport, clock: { now: () => 100 } })
    expect(runtime.ready()).toBe(false)
    expect(runtime.failed()).toBe(false)
    expect(await runtime.whenReady()).toBe(false)
    expect(runtime.init(unimpConfig)).toBe(false)

    expect(runtime.registerPlugins({ name: 'gioHybridAdapter' })).toBe(true)
    expect(runtime.init({ ...unimpConfig, serverUrl: null })).toBe(false)
    expect(runtime.init(unimpConfig)).toBe(true)
    expect(runtime.init(unimpConfig)).toBe(false)

    expect(runtime.ready()).toBe(true)
    expect(runtime.failed()).toBe(false)
    expect(await runtime.whenReady()).toBe(true)
    expect(runtime.queuedEvents()).toEqual([])
    expect(runtime.getGioInfo()).toBeNull()
    expect(runtime.identify('device')).toBe(false)
    expect(runtime.setLocation(30.2, 120.1)).toBe(false)
    expect(runtime.clearLocation()).toBe(false)
    expect(bridge.messages).toHaveLength(0)

    const incompatible = new UniMPRuntime({ transport: bridge.transport, clock: { now: () => 100 } })
    incompatible.registerPlugins({ name: 'gioHybridAdapter' }, { name: 'gioNativeIdentifiers', options: { fields: ['oaid'] } })
    expect(incompatible.init(unimpConfig)).toBe(false)
  })

  it('forwards all 5 event types with normalized fields and never includes pageShowTimestamp or host-owned fields', () => {
    const f = hybridFixture()
    f.runtime.onAppLaunch({ path: 'pages/home', query: 'ignored=1', referralPage: 'host-entry' })
    f.show()

    expect(f.runtime.track('purchase', { amount: 99, tags: ['vip', true] })).toBe(true)
    expect(f.runtime.autoTrack(
      { schemaVersion: 2, source: 'template', kind: 'click', eventName: 'buy', textValue: 'Buy', index: 2, hyperlink: 'pages/pay' },
      { type: 'tap', timeStamp: 10, currentTarget: { id: 'buy-btn' } },
    )).toBe(true)
    // Deduplicates identical event object
    expect(f.runtime.autoTrack(
      { schemaVersion: 2, source: 'template', kind: 'click', eventName: 'buy', textValue: 'Buy', index: 2, hyperlink: 'pages/pay' },
      { type: 'tap', timeStamp: 10, currentTarget: { id: 'buy-btn' } },
    )).toBe(false)
    expect(f.runtime.autoTrack(
      { schemaVersion: 2, source: 'template', kind: 'change', eventName: 'onInput', elementType: 'input', trackValue: true },
      { type: 'input', detail: { value: 'hello' }, currentTarget: { id: 'search' } },
    )).toBe(true)
    expect(f.runtime.setUserAttributes({ level: 3, active: true })).toBe(true)
    expect(f.runtime.setUserAttributes({})).toBe(false)

    f.bridge.assertBridgeEvent()
    expect(f.bridge.raw.every(item => item.event === UNIMP_BRIDGE_EVENT)).toBe(true)
    expect(f.bridge.events).toEqual([
      {
        eventType: 'PAGE',
        timestamp: 100,
        path: 'pages/home',
        query: 'a=%E4%B8%AD',
        title: 'Home',
        referralPage: 'host-entry',
        protocolType: 'unimp',
      },
      {
        eventType: 'CUSTOM',
        timestamp: 100,
        eventName: 'purchase',
        path: 'pages/home',
        query: 'a=%E4%B8%AD',
        attributes: { amount: '99', tags: 'vip||true' },
      },
      {
        eventType: 'VIEW_CLICK',
        timestamp: 100,
        path: 'pages/home',
        query: 'a=%E4%B8%AD',
        xpath: 'buy-btn#buy',
        textValue: 'Buy',
        index: 2,
        hyperlink: 'pages/pay',
      },
      {
        eventType: 'VIEW_CHANGE',
        timestamp: 100,
        path: 'pages/home',
        query: 'a=%E4%B8%AD',
        xpath: 'search#onInput',
        textValue: 'hello',
      },
      {
        eventType: 'LOGIN_USER_ATTRIBUTES',
        timestamp: 100,
        attributes: { level: '3', active: 'true' },
      },
    ])

    for (const event of f.bridge.events) {
      expect(event).not.toHaveProperty('pageShowTimestamp')
      for (const forbidden of ['domain', 'deviceId', 'userId', 'userKey', 'sessionId', 'eventSequenceId', 'platform', 'latitude', 'longitude']) {
        expect(event).not.toHaveProperty(forbidden)
      }
    }
  })

  it('routes setUserId by idMapping and sends clearNativeUserId on clearUserId or empty userId', () => {
    const withMapping = hybridFixture({}, { idMapping: true })
    expect(withMapping.runtime.setUserId('user-123', 'phone')).toBe(true)
    expect(withMapping.runtime.setUserId('user-456')).toBe(true)
    expect(withMapping.runtime.clearUserId()).toBe(true)
    expect(withMapping.runtime.setUserId('')).toBe(true)
    expect(withMapping.bridge.messages).toEqual([
      { messageType: 'setNativeUserIdAndUserKey', data: '{"userId":"user-123","userKey":"phone"}' },
      { messageType: 'setNativeUserIdAndUserKey', data: '{"userId":"user-456","userKey":""}' },
      { messageType: 'clearNativeUserId', data: '' },
      { messageType: 'clearNativeUserId', data: '' },
    ])

    // Invalid identities rejected without sending
    for (const badId of [null, 123, '\ud800', 'a'.repeat(1001), '😀'.repeat(501)]) {
      expect(withMapping.runtime.setUserId(badId)).toBe(false)
    }
    expect(withMapping.runtime.setUserId('ok', {})).toBe(false)
    expect(withMapping.runtime.setUserId('ok', '😀'.repeat(501))).toBe(false)
    expect(withMapping.bridge.messages).toHaveLength(4)

    const withoutMapping = hybridFixture({}, { idMapping: false, debug: true })
    expect(withoutMapping.runtime.setUserId('user-123', 'ignored-key')).toBe(true)
    expect(withoutMapping.runtime.setUserId('user-456', 'ignored-again')).toBe(true)
    expect(withoutMapping.runtime.clearUserId()).toBe(true)
    expect(withoutMapping.bridge.messages).toEqual([
      { messageType: 'setNativeUserId', data: 'user-123' },
      { messageType: 'setNativeUserId', data: 'user-456' },
      { messageType: 'clearNativeUserId', data: '' },
    ])
    expect(withoutMapping.warn).toHaveBeenCalledOnce()
  })

  it('blocks setUserId, clearUserId and setUserAttributes when penetrateHybrid is false without blocking events', () => {
    const f = hybridFixture({ penetrateHybrid: false })
    f.show()
    expect(f.runtime.setUserId('user-1', 'phone')).toBe(false)
    expect(f.runtime.clearUserId()).toBe(false)
    expect(f.runtime.setUserAttributes(badProperties())).toBe(false)
    expect(f.runtime.track('allowed_event')).toBe(true)
    expect(f.bridge.messages).toHaveLength(2)
    expect(f.bridge.events.map(event => event.eventType)).toEqual(['PAGE', 'CUSTOM'])
  })

  it('forwards setUserId and clearUserId to the native host even when dataCollect is false unless penetrateHybrid is false', () => {
    const f = hybridFixture({}, { dataCollect: false, idMapping: true })
    expect(f.runtime.setUserId('user-1', 'phone')).toBe(true)
    expect(f.runtime.clearUserId()).toBe(true)
    expect(f.bridge.messages).toEqual([
      { messageType: 'setNativeUserIdAndUserKey', data: '{"userId":"user-1","userKey":"phone"}' },
      { messageType: 'clearNativeUserId', data: '' },
    ])

    const isolated = hybridFixture({ penetrateHybrid: false }, { dataCollect: false, idMapping: true })
    expect(isolated.runtime.setUserId('user-1', 'phone')).toBe(false)
    expect(isolated.runtime.clearUserId()).toBe(false)
    expect(isolated.bridge.messages).toHaveLength(0)
  })

  it('gates PAGE/CUSTOM/VIEW_CLICK/VIEW_CHANGE by foreground and dataCollect, and replays PAGE once on dataCollect recovery', () => {
    const f = hybridFixture({}, { dataCollect: false })
    // Background & dataCollect: false
    f.page('home', 'pages/home', 'id=1', 'Home')
    expect(f.runtime.track('bg_off', badProperties())).toBe(false)
    expect(f.runtime.setUserAttributes(badProperties())).toBe(false)
    expect(f.bridge.messages).toHaveLength(0)

    // Foreground & dataCollect: false
    f.runtime.onAppShow({ path: null, query: null })
    f.runtime.onPageShow('home', 'Home')
    expect(f.runtime.track('fg_off', badProperties())).toBe(false)
    expect(f.runtime.autoTrack({ schemaVersion: 2, source: 'template', kind: 'click', eventName: 'tap' }, badProperties())).toBe(false)
    expect(f.bridge.messages).toHaveLength(0)

    // Flip dataCollect false -> true while foreground with current page: replays 1 PAGE
    f.setWall(500)
    expect(f.runtime.setOptions({ dataCollect: true })).toBe(true)
    expect(f.bridge.events).toEqual([
      { eventType: 'PAGE', timestamp: 500, path: 'pages/home', query: 'id=1', title: 'Home', protocolType: 'unimp' },
    ])

    // Calling setOptions({ dataCollect: true }) again does NOT duplicate PAGE
    f.setWall(600)
    expect(f.runtime.setOptions({ dataCollect: true })).toBe(true)
    expect(f.bridge.events).toHaveLength(1)

    // Go background -> events blocked; flip dataCollect in background -> no PAGE replay
    f.runtime.onAppHide()
    expect(f.runtime.track('in_bg', badProperties())).toBe(false)
    expect(f.runtime.autoTrack({ schemaVersion: 2, source: 'template', kind: 'click', eventName: 'tap' }, badProperties())).toBe(false)
    expect(f.runtime.setOptions({ dataCollect: false })).toBe(true)
    expect(f.runtime.setOptions({ dataCollect: true })).toBe(true)
    expect(f.bridge.events).toHaveLength(1)

    // Invalid setOptions rejected
    expect(f.runtime.setOptions({ dataCollect: true, extra: 1 })).toBe(false)
    expect(f.runtime.setOptions({ dataCollect: 'true' })).toBe(false)
    expect(f.runtime.setOptions(null)).toBe(false)
  })

  it('drops oversized messages (>256 KB) and returns false while keeping subsequent normal events working', () => {
    const f = hybridFixture()
    f.show(false)
    // 100 attributes * 1000 Chinese chars (3000 UTF-8 bytes each) > 300 KB
    const hugeAttributes = Object.fromEntries(Array.from({ length: 100 }, (_, n) => [`k${n}`, '中'.repeat(1000)]))
    expect(JSON.stringify(hugeAttributes).length).toBeLessThan(HYBRID_MAX_BYTES)
    expect(f.runtime.track('oversized_event', hugeAttributes)).toBe(false)
    expect(f.bridge.messages).toHaveLength(0)

    expect(f.runtime.track('normal_event', { ok: 'yes' })).toBe(true)
    expect(f.bridge.events).toEqual([
      { eventType: 'CUSTOM', timestamp: 100, eventName: 'normal_event', attributes: { ok: 'yes' } },
    ])
  })

  it('allows unassociated custom events without a current page and requires gioEventAutoTracking for autoTrack', () => {
    const bridge = new MockUniMPBridge()
    const runtime = new UniMPRuntime({ transport: bridge.transport, clock: { now: () => 200 } })
    runtime.registerPlugins({ name: 'gioHybridAdapter' })
    runtime.init(unimpConfig)
    runtime.onAppShow({ path: null, query: null })
    expect(runtime.track('no_page_custom')).toBe(true)
    expect(bridge.events[0]).toEqual({ eventType: 'CUSTOM', timestamp: 200, eventName: 'no_page_custom' })
    expect(bridge.events[0]).not.toHaveProperty('path')

    runtime.onPageLoad({ instanceId: 'p1', route: 'pages/p1', query: '', referralPage: null })
    runtime.onPageShow('p1', null)
    // AutoTrack blocked because gioEventAutoTracking not registered
    expect(runtime.autoTrack({ schemaVersion: 2, source: 'template', kind: 'click', eventName: 'tap' }, badProperties())).toBe(false)
  })

  it('allows track() during onAppLaunch before onAppShow without path or query', () => {
    const f = hybridFixture()
    expect(f.runtime.onAppLaunch({ path: 'pages/home', query: 'from=launch' })).toBe(true)
    expect(f.runtime.track('app_launch_custom', { k: 'v' })).toBe(true)
    expect(f.bridge.events).toEqual([
      { eventType: 'CUSTOM', timestamp: 100, eventName: 'app_launch_custom', attributes: { k: 'v' } },
    ])
    expect(f.bridge.events[0]).not.toHaveProperty('path')
    expect(f.bridge.events[0]).not.toHaveProperty('query')

    // Pre-show launch state must not act as foreground for PAGE replay when dataCollect toggles
    f.page('home', 'pages/home', 'id=1', 'Home')
    expect(f.runtime.setOptions({ dataCollect: false })).toBe(true)
    expect(f.runtime.setOptions({ dataCollect: true })).toBe(true)
    expect(f.bridge.events).toHaveLength(1)
  })

  it('blocks track() after onAppHide without sending events', () => {
    const f = hybridFixture()
    expect(f.runtime.onAppLaunch({ path: 'pages/home', query: '' })).toBe(true)
    expect(f.runtime.onAppHide()).toBe(true)
    expect(f.runtime.track('after_launch_hide', badProperties())).toBe(false)
    expect(f.bridge.events).toHaveLength(0)
    expect(f.bridge.messages).toHaveLength(0)

    f.show()
    f.bridge.clear()
    expect(f.runtime.onAppHide()).toBe(true)
    expect(f.runtime.track('after_show_hide', badProperties())).toBe(false)
    expect(f.bridge.events).toHaveLength(0)
    expect(f.bridge.messages).toHaveLength(0)
  })

  it('isolates transport exceptions and invalid clock timestamps', () => {
    const transport = { send: vi.fn(() => { throw new Error('boom') }) }
    const f = hybridFixture({}, {}, { transport })
    f.show()
    expect(f.runtime.track('safe')).toBe(false)
    expect(f.runtime.setUserId('u1')).toBe(false)

    const valid = hybridFixture()
    valid.show()
    valid.setWall(-1)
    expect(valid.runtime.onPageShow('home', 'Home')).toBe(false)
    expect(valid.runtime.track('bad_time', badProperties())).toBe(false)
    valid.setWall(Number.NaN)
    expect(valid.runtime.track('nan_time')).toBe(false)
    valid.setWall(300)
    expect(valid.runtime.onPageShow('home', 'Home')).toBe(true)
    expect(valid.runtime.track('good_time')).toBe(true)
  })

  it('replays PAGE when Page.onShow fires before App.onShow or when App.onShow resumes without Page.onShow, and deduplicates immediate Page.onShow', () => {
    // 1) Inverted cold start: Page.onShow -> App.onShow
    const inverted = hybridFixture()
    inverted.runtime.onAppLaunch({ path: 'pages/home', query: '', referralPage: 'host-app' })
    inverted.page('home', 'pages/home', 'from=cold', 'Home')
    expect(inverted.bridge.events).toHaveLength(0)

    inverted.setWall(200)
    expect(inverted.runtime.onAppShow({ path: 'pages/home', query: '' })).toBe(true)
    expect(inverted.bridge.events).toEqual([
      { eventType: 'PAGE', timestamp: 200, path: 'pages/home', query: 'from=cold', title: 'Home', referralPage: 'host-app', protocolType: 'unimp' },
    ])

    // Immediate Page.onShow for the same page does not emit a duplicate PAGE
    inverted.setWall(210)
    expect(inverted.runtime.onPageShow('home', 'Home')).toBe(true)
    expect(inverted.bridge.events).toHaveLength(1)

    // 2) Background -> Foreground resume without Page.onHide/Page.onShow
    inverted.runtime.onAppHide()
    inverted.setWall(400)
    expect(inverted.runtime.onAppShow({ path: 'pages/home', query: '' })).toBe(true)
    expect(inverted.bridge.events).toHaveLength(2)
    expect(inverted.bridge.events[1]).toMatchObject({ eventType: 'PAGE', timestamp: 400, path: 'pages/home' })

    // Subsequent normal page hide -> show still emits PAGE
    inverted.runtime.onPageHide('home')
    inverted.setWall(500)
    expect(inverted.runtime.onPageShow('home', 'Home')).toBe(true)
    expect(inverted.bridge.events).toHaveLength(3)
    expect(inverted.bridge.events[2]).toMatchObject({ eventType: 'PAGE', timestamp: 500, path: 'pages/home' })
  })
})
