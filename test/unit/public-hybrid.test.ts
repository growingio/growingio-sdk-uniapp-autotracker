import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UNIMP_BRIDGE_EVENT, type UniMPMessage } from '../../src/plugins/gioHybridAdapter/contract.js'
import type { GioPluginRuntime } from '../../index.js'

beforeEach(() => { vi.resetModules() })
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('public advanced and uniMP entry', () => {
  it('initializes UniMP without probing App storage/network APIs, auto-selects sendHostEvent and snapshots options', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const sent: Array<{ event: string; message: UniMPMessage }> = []
    const sendNativeEvent = vi.fn()
    const host: Record<string, unknown> = {
      sendHostEvent(event: string, data: string) {
        expect(this).toBe(host)
        sent.push({ event, message: JSON.parse(data) as UniMPMessage })
      },
      sendNativeEvent,
    }
    for (const name of ['getStorageSync', 'setStorageSync', 'removeStorageSync', 'request', 'getDeviceInfo', 'getSystemInfoSync', 'getAppBaseInfo', 'getNetworkType']) {
      Object.defineProperty(host, name, { get: () => { throw new Error(`UniMP must not read ${name}`) } })
    }
    vi.stubGlobal('uni', host)
    const { gdp } = await import('../../index.js')
    const hooks: Record<string, Function>[] = []
    const hybridOptions = { penetrateHybrid: true, transport: 'auto' as const }
    let tracker!: GioPluginRuntime
    expect(gdp('getGioInfo')).toBeNull()
    expect(gdp('registerPlugins', [
      { name: 'gioHybridAdapter', options: hybridOptions },
      { name: 'custom', install: value => { tracker = value } },
    ])).toBe(true)
    // Mutating caller object after registerPlugins must not alter frozen snapshot
    hybridOptions.penetrateHybrid = false
    expect(gdp('init', 'account', 'source', {
      runtime: 'unimp',
      appId: '__UNI__test',
      idMapping: true,
      uniVue: { mixin: value => hooks.push(value as Record<string, Function>) },
    })).toBe(true)
    expect(tracker.ready()).toBe(true)
    expect(tracker.failed()).toBe(false)
    expect(await tracker.whenReady()).toBe(true)
    expect(sent).toHaveLength(0)

    const hook = hooks[0]!
    hook.onShow!.call({ $mpType: 'component' }, {})
    expect(sent).toHaveLength(0)

    const app = { $mpType: 'app' }
    hook.onLaunch!.call(app, { path: 'pages/home' })
    hook.onShow!.call(app, {})
    const page = { $mpType: 'page', $page: { route: 'pages/home' } }
    hook.onLoad!.call(page, { q: '中文' })
    hook.onShow!.call(page, {})

    expect(gdp('setUserId', 'user-1', 'phone')).toBe(true)
    expect(gdp('track', 'custom', { ok: true })).toBe(true)
    expect(gdp('clearUserId')).toBe(true)
    expect(gdp('getGioInfo')).toBeNull()
    expect(gdp('identify', 'not-local')).toBe(false)
    expect(gdp('setLocation', 1, 2)).toBe(false)
    expect(gdp('clearLocation')).toBe(false)

    expect(sendNativeEvent).not.toHaveBeenCalled()
    expect(sent.every(item => item.event === UNIMP_BRIDGE_EVENT)).toBe(true)
    expect(sent.map(item => item.message.messageType)).toEqual([
      'dispatchEvent',
      'setNativeUserIdAndUserKey',
      'dispatchEvent',
      'clearNativeUserId',
    ])
    const pageEvent = JSON.parse(sent[0]!.message.data) as Record<string, unknown>
    expect(pageEvent).toMatchObject({ eventType: 'PAGE', path: 'pages/home', query: 'q=%E4%B8%AD%E6%96%87', protocolType: 'unimp' })
    expect(pageEvent).not.toHaveProperty('pageShowTimestamp')
    expect(sent[1]!.message.data).toBe('{"userId":"user-1","userKey":"phone"}')
    expect(JSON.parse(sent[2]!.message.data)).toMatchObject({ eventType: 'CUSTOM', eventName: 'custom', path: 'pages/home', attributes: { ok: 'true' } })
    expect(sent[3]!.message.data).toBe('')

    expect(gdp('init', 'account', 'source', { runtime: 'unimp', appId: '__UNI__test', uniVue: { mixin: () => undefined } })).toBe(false)
    expect(warning).toHaveBeenCalledExactlyOnceWith('[GrowingIO]：SDK重复初始化，请检查是否重复加载SDK或接入其他平台SDK导致冲突!')
    hook.onHide!.call(app)
  })

  it('falls back to sendNativeEvent in auto mode and supports omitting appId', async () => {
    const sent: Array<{ event: string; message: UniMPMessage }> = []
    const host = {
      sendNativeEvent(event: string, data: string, callback: (reply: unknown) => void) {
        expect(this).toBe(host)
        expect(typeof callback).toBe('function')
        sent.push({ event, message: JSON.parse(data) as UniMPMessage })
        callback('ok')
      },
    }
    vi.stubGlobal('uni', host)
    const { gdp } = await import('../../index.js')
    const hooks: Record<string, Function>[] = []
    expect(gdp('registerPlugins', [{ name: 'gioHybridAdapter' }])).toBe(true)
    expect(gdp('init', 'account', 'source', {
      runtime: 'unimp',
      uniVue: { mixin: value => hooks.push(value as Record<string, Function>) },
    })).toBe(true)
    const hook = hooks[0]!
    hook.onShow!.call({ $mpType: 'app' }, {})
    const page = { $mpType: 'page', $page: { route: 'pages/home' } }
    hook.onLoad!.call(page, { q: '鸿蒙' })
    hook.onShow!.call(page, {})
    expect(gdp('track', 'native_event', { message: '你好' })).toBe(true)
    expect(sent.map(item => item.event)).toEqual([UNIMP_BRIDGE_EVENT, UNIMP_BRIDGE_EVENT])
    expect(sent.map(item => JSON.parse(item.message.data))).toMatchObject([
      { eventType: 'PAGE', path: 'pages/home', query: 'q=%E9%B8%BF%E8%92%99', protocolType: 'unimp' },
      { eventType: 'CUSTOM', eventName: 'native_event', path: 'pages/home', attributes: { message: '你好' } },
    ])
    hook.onHide!.call({ $mpType: 'app' })
  })

  it('degrades silently when uni bridge channels are missing and only warns when debug is true', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.stubGlobal('uni', undefined)
    const { gdp } = await import('../../index.js')
    const hooks: Record<string, Function>[] = []
    gdp('registerPlugins', [{ name: 'gioHybridAdapter' }])
    expect(gdp('init', 'a', 's', { runtime: 'unimp', uniVue: { mixin: value => hooks.push(value as Record<string, Function>) } })).toBe(true)
    hooks[0]!.onShow!.call({ $mpType: 'app' }, {})
    expect(gdp('track', 'silent_drop')).toBe(false)
    expect(warn).not.toHaveBeenCalled()

    vi.resetModules()
    const { gdp: gdpDebug } = await import('../../index.js')
    const debugHooks: Record<string, Function>[] = []
    gdpDebug('registerPlugins', [{ name: 'gioHybridAdapter' }])
    expect(gdpDebug('init', 'a', 's', { runtime: 'unimp', debug: true, uniVue: { mixin: value => debugHooks.push(value as Record<string, Function>) } })).toBe(true)
    debugHooks[0]!.onShow!.call({ $mpType: 'app' }, {})
    expect(gdpDebug('track', 'warn_drop')).toBe(false)
    expect(warn).toHaveBeenCalled()
  })

  it('retains registration after synchronous errors and rejects conflicts before creating any tracker', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.stubGlobal('uni', {})
    const { gdp } = await import('../../index.js')
    const raw = gdp as (command: unknown, ...args: unknown[]) => unknown
    const uniVue = { mixin: vi.fn() }
    expect(raw('init', 'a', 's', { runtime: 'other', uniVue })).toBe(false)
    expect(gdp('init', 'a', 's', { runtime: 'unimp', appId: 'a', uniVue })).toBe(false)
    expect(error).toHaveBeenCalled()
    expect(gdp('registerPlugins', [{ name: 'gioHybridAdapter' }])).toBe(true)
    for (const conflict of [
      { appId: '' },
      { serverUrl: null },
      { sessionExpires: 1 },
      { appChannel: 'x' },
      { appVersion: null },
      { forceLogin: false },
      { keepAlive: 5 },
      { uploadInterval: 1000 },
    ]) {
      expect(raw('init', 'a', 's', { runtime: 'unimp', appId: 'a', uniVue, ...conflict })).toBe(false)
    }
    expect(raw('init', 'a', 's', { runtime: 'app', uniVue })).toBe(false)
    expect(uniVue.mixin).not.toHaveBeenCalled()
    expect(gdp('init', 'a', 's', { runtime: 'unimp', appId: 'a', uniVue })).toBe(true)
    expect(gdp('registerPlugins', [{ name: 'later', install: () => undefined }])).toBe(false)
  })

  it('routes identify and embedded H5 snapshots through the unchanged App facade', async () => {
    const requests: unknown[] = []
    const storage = new Map<string, unknown>()
    const hooks: Record<string, Function>[] = []
    vi.stubGlobal('uni', {
      getStorageSync: (key: string) => storage.get(key),
      setStorageSync: (key: string, value: unknown) => storage.set(key, value),
      removeStorageSync: (key: string) => storage.delete(key),
      getDeviceInfo: () => ({ platform: 'android', osVersion: '14' }),
      getSystemInfoSync: () => ({}),
      getAppBaseInfo: () => ({ packageName: 'example.app' }),
      getNetworkType: (options: { success: (value: unknown) => void }) => options.success({ networkType: 'wifi' }),
      request: (options: { data: string; success: (value: unknown) => void }) => {
        requests.push(JSON.parse(options.data))
        options.success({ statusCode: 204 })
      },
    })
    const { gdp } = await import('../../index.js')
    let tracker!: GioPluginRuntime
    gdp('registerPlugins', [{ name: 'capture', install: value => { tracker = value } }])
    gdp('init', 'a', 's', { uniVue: { mixin: value => hooks.push(value as Record<string, Function>) }, forceLogin: true })
    hooks[0]!.onShow!.call({}, { path: 'home' })
    await tracker.whenReady()
    expect(gdp('track', 'waiting')).toBe(true)
    expect(requests).toEqual([])
    expect(gdp('getGioInfo')).toBeNull()
    expect(gdp('identify', 'app-assigned')).toBe(true)
    expect(new URLSearchParams(gdp('getGioInfo')!).get('giou')).toBe('app-assigned')
    expect(requests).toHaveLength(1)
  })
})
