import { createAppTracker, type AppRuntimeHost, type AppRuntimeOptions } from './src/platform/index.js'
import { SDK_VERSION, normalizeInitOptions, type GioInitOptions } from './src/constants/config.js'
import { createMiniProgramTracker, matchesMiniProgramAppId, type MiniProgramHost } from './src/platform/miniprogram.js'
import { resolveRuntimeTarget, type RuntimeTarget } from './src/platform/resolve.js'
import { isBuiltinPlugin, snapshotBuiltinPlugin, type GioBuiltinPlugin } from './src/core/lifecycle.js'
import { normalizeUniMPConfig, type UniMPInitOptions } from './src/plugins/gioHybridAdapter/contract.js'
import { createUniMPTracker, type UniMPGuestHost } from './src/platform/unimp.js'
import { TrackerRuntime } from './src/core/growingIO.js'
import { installUniAppLifecycle, type UniAppVueApp } from './src/adapters/uniapp.js'
import { asRecord as record, guid } from './src/utils/tools.js'
import { createWebTracker } from './src/platform/web.js'
import { installWebLifecycle, webEntrySnapshot } from './src/adapters/web.js'

declare const uni: unknown
declare const __GIO_UNI_PLATFORM__: string

let singleton: TrackerRuntime | null = null
let gdpTracker: TrackerRuntime | null = null
let pendingGdpPlugins: readonly GdpPlugin[] = []

type GdpPlugin = GioBuiltinPlugin | GioPlugin

/** App SDK 只创建单例；重复请求返回首次运行时，避免重复安装生命周期、队列、存储命名空间和上传器。 */
function createGioTracker(host: AppRuntimeHost | MiniProgramHost, options: AppRuntimeOptions, target: Exclude<RuntimeTarget, 'web'>): TrackerRuntime {
  if (singleton === null) singleton = target === 'app' ? createAppTracker(host as AppRuntimeHost, options) : createMiniProgramTracker(host, target, options)
  return singleton
}

/** 生命周期安装器所需的最小 Vue 应用接口，createSSRApp(App) 的结果满足此约束。 */
export type GioUniVueApp = UniAppVueApp

export type GioGdpInitOptions = (Omit<GioInitOptions, 'accountId' | 'dataSourceId'> & { runtime?: 'app' } | Omit<UniMPInitOptions, 'accountId' | 'dataSourceId'>) & Readonly<{
  /** 由 createSSRApp(App) 返回的 Vue 应用，SDK 通过它接管 App 和 Page 生命周期。 */
  uniVue: GioUniVueApp
}>

/** 可归一化为 GrowingIO 事件属性或用户属性字符串的基础值。 */
export type GioAttributeScalar = string | number | boolean | Date | null | undefined
export type GioAttributeValue = GioAttributeScalar | readonly GioAttributeScalar[]
export type GioAttributes = Readonly<Record<string, GioAttributeValue>>

/** 初始化完成后，仅允许在运行时修改 dataCollect。 */
export type GioMutableOptions = Readonly<{ dataCollect: boolean }>

/** 内部实例仅通过显式注册的客户插件安装参数提供。 */
export type GioPluginRuntime = TrackerRuntime

export type GioPlugin = Readonly<{
  name: string
  /** 首次有效初始化后安装客户插件；单个插件失败不阻止其他插件安装。 */
  install: (growingio: GioPluginRuntime) => void
}>

export type GioPluginRegistration = GioBuiltinPlugin | GioPlugin

/** 客户可调用的完整命令接口，不提供接受任意命令的兜底重载；未知命令或错误参数会先被 TypeScript 拒绝。 */
export interface GdpCommand {
  /** 首次 init 前声明内置或客户插件，重复名称使整批注册失败。 */
  (command: 'registerPlugins', plugins: readonly GioPluginRegistration[]): boolean
  /** 校验配置并启动异步初始化；重复调用输出警告并返回 false，保留首次实例与配置。 */
  (command: 'init', accountId: string, dataSourceId: string, options: GioGdpInitOptions): boolean
  /** 提交手动事件；true 表示本地接纳或暂存，不代表服务端接收成功。 */
  (command: 'track', eventName: string, attributes?: GioAttributes): boolean
  /** 更新登录身份；userKey 仅在初始化启用 idMapping 时生效。 */
  (command: 'setUserId', userId: string, userKey?: string | null): boolean
  /** 清除当前登录字段，保留设备身份与内部最近登录身份。 */
  (command: 'clearUserId'): boolean
  /** forceLogin 模式下，为本次等待上传的事件分配设备身份；每个运行期仅一次。 */
  (command: 'identify', deviceId: string | number): boolean
  /** 当前身份查询串，需拼入受信任的 H5 URL；未就绪或托管模式不提供身份快照。 */
  (command: 'getGioInfo'): string | null
  /** 提交用户属性事件，使用与手动事件一致的属性归一化规则。 */
  (command: 'setUserAttributes', attributes: GioAttributes): boolean
  /** 仅允许修改 dataCollect；恢复时按生命周期建立新会话，有当前页时补发 PAGE。 */
  (command: 'setOptions', options: GioMutableOptions): boolean
  /** 设置后续事件使用的内存位置，不主动定位、不请求权限。 */
  (command: 'setLocation', latitude: number, longitude: number): boolean
  /** 清除后续事件的位置字段，不修改宿主定位或持久记录。 */
  (command: 'clearLocation'): boolean
}

/** 记录初始化入口校验失败的诊断日志，隔离宿主控制台异常。 */
function initFailure(reason: string): false {
  try { globalThis.console?.error(`[GrowingIO]：SDK初始化失败，${reason}`) }
  catch { /* 诊断输出异常不应打断后续业务调用。 */ }
  return false
}

type ResolvedHost = Readonly<{ host: AppRuntimeHost | MiniProgramHost; target: Exclude<RuntimeTarget, 'web'> }>
  | Readonly<{ host: Readonly<Record<string, unknown>> | null; target: 'web'; browser: Window }>

let retryContext: { app: UniAppVueApp; runtime: ResolvedHost; hashtag: boolean } | null = null

/** 优先识别构建平台和 uni 宿主，仅在浏览器入口中使用 DOM。 */
function runtimeHost(): ResolvedHost | null {
  const candidate = record(typeof uni === 'undefined' ? (globalThis as Readonly<Record<string, unknown>>).uni : uni)
  const buildTarget = typeof __GIO_UNI_PLATFORM__ === 'undefined' ? undefined : __GIO_UNI_PLATFORM__
  const target = resolveRuntimeTarget(candidate ?? {}, buildTarget)
  if (target === 'web') {
    return typeof window !== 'undefined' && window.document !== undefined ? { host: candidate, target: 'web', browser: window } : null
  }
  const required = ['getStorageSync', 'setStorageSync', 'removeStorageSync', 'getNetworkType', 'request']
  if (candidate === null || !required.every(name => typeof candidate[name] === 'function')) return null
  if (target === null || (target === 'app' && !['getDeviceInfo', 'getSystemInfoSync', 'getAppBaseInfo'].every(name => typeof candidate[name] === 'function'))) return null
  return { host: candidate as unknown as AppRuntimeHost | MiniProgramHost, target }
}

/** 确认传入的是可安装全局 mixin 的 Vue 应用。 */
function isUniVueApp(value: unknown): value is UniAppVueApp {
  const candidate = record(value)
  return candidate !== null && typeof candidate.mixin === 'function'
}

/** 校验客户插件的名称和安装方法，不在此执行插件代码。 */
function isCustomerPlugin(value: unknown): value is GioPlugin {
  const candidate = record(value)
  return candidate !== null && typeof candidate.name === 'string' && candidate.name.trim() !== '' && typeof candidate.install === 'function'
}

/** 取得插件声明的名称，供注册去重使用。 */
function pluginName(plugin: GdpPlugin): string {
  return plugin.name
}

/** 固定内置配置，同时保留兼具客户插件角色的安装方法和原对象上下文。 */
function snapshotGdpPlugin(plugin: GdpPlugin): GdpPlugin {
  if (!isBuiltinPlugin(plugin)) return plugin
  const builtin = snapshotBuiltinPlugin(plugin)
  return isCustomerPlugin(plugin)
    ? Object.freeze({ ...builtin, install: plugin.install.bind(plugin) })
    : builtin
}

/** 在首次初始化前原子校验并暂存插件；重复名称或非法声明使整批失败。 */
function registerGdpPlugins(value: unknown): boolean {
  if (!Array.isArray(value) || gdpTracker !== null) return false
  const plugins = value.filter((plugin): plugin is GdpPlugin => isBuiltinPlugin(plugin) || isCustomerPlugin(plugin))
  if (plugins.length !== value.length) return false
  const names = new Set(pendingGdpPlugins.map(pluginName))
  for (const plugin of plugins) {
    const name = pluginName(plugin)
    if (names.has(name)) return false
    names.add(name)
  }
  pendingGdpPlugins = [...pendingGdpPlugins, ...plugins.map(snapshotGdpPlugin)]
  return true
}

/**
 * 与独立小程序 SDK 对齐的命令入口。业务在 main.ts 注册插件，再将 Vue 应用作为 uniVue 传给 init。
 * SDK 读取全局 uni 并自行转发生命周期，业务页面统一调用 gdp()。
 *
 * @returns 命令是否被本地接纳；事件命令成功不代表采集服务已接收。
 */
export const gdp = ((command: unknown, ...args: readonly unknown[]): boolean | string | null => {
  if (command === 'registerPlugins') return registerGdpPlugins(args[0])
  if (command === 'init') {
    if (gdpTracker !== null && gdpTracker.canRetryInit()) {
      // 上次初始化在异步恢复阶段失败：复用已安装的生命周期与插件，只重新校验配置并恢复状态。
      if (typeof args[0] !== 'string' || typeof args[1] !== 'string') return initFailure('accountId 和 dataSourceId 必须为字符串!')
      const input = record(args[2])
      if (input === null || !isUniVueApp(input.uniVue) || input.runtime === 'unimp' || input.uniVue !== retryContext?.app) return initFailure('重试初始化的 uniVue 或运行模式与首次初始化不一致!')
      const runtime = runtimeHost()
      if (runtime === null || runtime.target !== retryContext.runtime.target || runtime.host !== retryContext.runtime.host
        || runtime.target === 'web' && retryContext.runtime.target === 'web' && runtime.browser !== retryContext.runtime.browser) return initFailure('重试初始化的宿主环境不可用或已发生变化!')
      const { uniVue: _app, sdkVersion: _ignoredVersion, ...init } = input
      const config = normalizeInitOptions({ ...init, accountId: args[0], dataSourceId: args[1] }, runtime.target === 'app' ? undefined : runtime.target)
      if (!config.ok) return initFailure(`初始化参数不合法 (${config.code})!`)
      if (runtime.target !== 'web' && config.config.miniprogram !== undefined
        && !matchesMiniProgramAppId(runtime.host, config.config.miniprogram.appId)) return initFailure('配置的 appId 与当前小程序宿主不匹配!')
      if (!gdpTracker.init({ ...init, accountId: args[0], dataSourceId: args[1] })) return false
      retryContext.hashtag = config.config.web?.hashtag === true
      return true
    }
    if (gdpTracker !== null) {
      try { globalThis.console?.warn('[GrowingIO]：SDK重复初始化，请检查是否重复加载SDK或接入其他平台SDK导致冲突!') }
      catch { /* 诊断输出异常不应打断后续业务调用。 */ }
      return false
    }
    if (typeof args[0] !== 'string' || typeof args[1] !== 'string') return initFailure('accountId 和 dataSourceId 必须为字符串!')
    const input = record(args[2])
    if (input === null || !isUniVueApp(input.uniVue)) return initFailure('缺少有效的 uniVue 应用实例!')
    const { uniVue, sdkVersion: _ignoredVersion, ...init } = input
    if (input.runtime === 'unimp') {
      const value = { ...init, accountId: args[0], dataSourceId: args[1] }
      const config = normalizeUniMPConfig(value)
      const builtinPlugins = pendingGdpPlugins.filter(isBuiltinPlugin)
      const hybrid = builtinPlugins.find(plugin => plugin.name === 'gioHybridAdapter')
      if (hybrid === undefined) return initFailure('UniMP 托管模式需先注册 gioHybridAdapter 插件!')
      if (builtinPlugins.some(plugin => plugin.name === 'gioNativeIdentifiers')) return initFailure('UniMP 托管模式不支持 gioNativeIdentifiers 插件!')
      if (config === null) return initFailure('UniMP 初始化参数不合法!')
      const host = record(typeof uni === 'undefined' ? (globalThis as Readonly<Record<string, unknown>>).uni : uni) ?? {}
      const tracker = createUniMPTracker(host as UniMPGuestHost, hybrid.options?.transport, config.debug)
      if (!tracker.registerPlugins(...builtinPlugins) || !tracker.init(value)) return false
      singleton = tracker; gdpTracker = tracker
      installUniAppLifecycle(uniVue, tracker, { host, unimp: true })
      installCustomerPlugins(tracker)
      return true
    }
    const runtime = runtimeHost()
    if (runtime === null) return initFailure('当前运行环境不受支持或缺少必要的宿主 API!')
    if (pendingGdpPlugins.some(plugin => isBuiltinPlugin(plugin) && plugin.name === 'gioHybridAdapter')) return initFailure('非 UniMP 模式不可注册 gioHybridAdapter 插件!')
    const { host, target } = runtime
    if (target !== 'app' && pendingGdpPlugins.some(plugin => isBuiltinPlugin(plugin) && plugin.name === 'gioNativeIdentifiers')) return initFailure('gioNativeIdentifiers 仅支持 App 端!')
    const config = normalizeInitOptions({ ...init, accountId: args[0], dataSourceId: args[1] }, target === 'app' ? undefined : target)
    if (!config.ok) return initFailure(`初始化参数不合法 (${config.code})!`)
    if (runtime.target !== 'web' && config.config.miniprogram !== undefined
      && !matchesMiniProgramAppId(runtime.host, config.config.miniprogram.appId)) return initFailure('配置的 appId 与当前小程序宿主不匹配!')
    const runtimeOptions = {
      sdkVersion: SDK_VERSION,
      deviceIdFactory: guid,
      sessionIdFactory: guid,
    }
    let readPageTitle: (() => string | null) | undefined
    const tracker = runtime.target === 'web' ? createWebTracker(runtime.browser, runtimeOptions, () => readPageTitle?.() ?? null) : createGioTracker(runtime.host, runtimeOptions, runtime.target)
    const registered = new Set(tracker.registeredPluginNames())
    const builtinPlugins = pendingGdpPlugins.filter(isBuiltinPlugin).filter((plugin) => !registered.has(plugin.name))
    if (!tracker.registerPlugins(...builtinPlugins) || !tracker.init({ ...init, accountId: args[0], dataSourceId: args[1] })) return false
    retryContext = { app: uniVue, runtime, hashtag: config.config.web?.hashtag === true }
    if (runtime.target === 'web') {
      const { browser } = runtime
      const readHashtag = () => retryContext?.hashtag === true
      if (runtime.host === null) installWebLifecycle(browser, tracker, readHashtag)
      else readPageTitle = installUniAppLifecycle(uniVue, tracker, { host, web: { entry: () => webEntrySnapshot(browser, readHashtag()), title: () => browser.document.title } })
    } else installUniAppLifecycle(uniVue, tracker, { host, miniprogram: runtime.target === 'app' ? undefined : runtime.target })
    gdpTracker = tracker
    installCustomerPlugins(tracker)
    return true
  }
  if (gdpTracker === null) return command === 'getGioInfo' ? null : false
  switch (command) {
    case 'track': return gdpTracker.track(args[0], args[1])
    case 'setUserId': return gdpTracker.setUserId(args[0], args[1])
    case 'clearUserId': return gdpTracker.clearUserId()
    case 'identify': return gdpTracker.identify(args[0])
    case 'getGioInfo': return gdpTracker.getGioInfo()
    case 'setUserAttributes': return gdpTracker.setUserAttributes(args[0])
    case 'setOptions': return gdpTracker.setOptions(args[0])
    case 'setLocation': return gdpTracker.setLocation(args[0], args[1])
    case 'clearLocation': return gdpTracker.clearLocation()
    default: return false
  }
}) as GdpCommand

function installCustomerPlugins(tracker: TrackerRuntime): void {
  for (const plugin of pendingGdpPlugins.filter(isCustomerPlugin)) {
    try { plugin.install(tracker) }
    catch { globalThis.console?.warn(`[GrowingIO]: custom plugin install failed (${plugin.name})`) }
  }
}

declare global {
  /** main.ts 导入 SDK 根入口后，uni-app 页面可使用由 SDK 声明的全局命令。 */
  const gdp: GdpCommand
}

;(globalThis as Record<string, unknown>).gdp = gdp

export default gdp

export type { GioBuiltinPlugin } from './src/core/lifecycle.js'
export type { HybridOptions, UniMPInitOptions, UniMPMessage } from './src/plugins/gioHybridAdapter/contract.js'
export type { NativeIdentifierField } from './src/plugins/gioNativeIdentifiers/index.js'
