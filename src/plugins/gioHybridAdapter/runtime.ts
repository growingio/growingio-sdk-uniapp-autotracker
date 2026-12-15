import { BuiltinPluginRegistry, type GioBuiltinPlugin } from '../../core/lifecycle.js'
import type { AppEntrySnapshot } from '../../core/dataStore/app.js'
import { PageStore, type PageLoadInput, type PageSnapshot } from '../../core/dataStore/page.js'
import { isValidCustomEventName, normalizeAttributes, type ProtocolEvent } from '../../core/dataStore/protocol.js'
import { IDENTITY_VALUE_MAX_LENGTH, updateIdentity } from '../../core/userStore.js'
import type { ClockPort } from '../../types/index.js'
import { AutoTrackDispatcher } from '../gioEventAutoTracking/index.js'
import type { AutoTrackCall } from '../gioEventAutoTracking/contract.js'
import {
  normalizeUniMPConfig,
  record,
  wireBytes,
  type HybridOptions,
  type UniMPConfig,
  type UniMPMessage,
  type UniMPTransport,
} from './contract.js'

const MAX_PAGES = 50
const PAGE_METADATA_MAX_BYTES = 16 * 1024
const PAGE_TITLE_MAX_BYTES = 8 * 1024

export type UniMPDependencies = Readonly<{
  transport: UniMPTransport
  clock: ClockPort
  warn?: (message: string) => void
}>

/** 无状态单向转发的 UniMP 客体运行时：仅做本地采集/前台门禁、事件草稿构建与身份校验。 */
export class UniMPRuntime {
  private readonly registry = new BuiltinPluginRegistry()
  private config: UniMPConfig | null = null
  private options: HybridOptions = {}
  private foreground = false
  private launching = false
  private readonly pages = new PageStore()
  private readonly pageIds = new Set<string>()
  private unavailableCurrent: string | null = null
  private entryReferral: string | null = null
  private readonly dispatcher = new AutoTrackDispatcher()
  private ignoredKeyWarned = false
  private replayedPageKey: string | null = null

  public constructor(private readonly deps: UniMPDependencies) {}

  public registerPlugins(...plugins: GioBuiltinPlugin[]): boolean { return this.registry.register(...plugins).ok }
  public registeredPluginNames(): readonly string[] { return this.registry.plugins().map(plugin => plugin.name) }

  /** 校验 UniMP 托管配置与已注册插件，锁定配置并关闭后续插件注册。 */
  public init(value: unknown): boolean {
    if (this.config !== null) return false
    const config = normalizeUniMPConfig(value)
    const plugin = this.registry.plugins().find(item => item.name === 'gioHybridAdapter')
    // UniMP 模式必须注册 gioHybridAdapter，且与独立采集标识增强插件 gioNativeIdentifiers 互斥
    if (config === null || plugin?.name !== 'gioHybridAdapter' || this.registry.plugins().some(item => item.name === 'gioNativeIdentifiers')) return false
    this.config = config
    this.options = plugin.options ?? {}
    this.registry.closeRegistration()
    return true
  }

  public ready(): boolean { return this.config !== null }
  public failed(): boolean { return false }
  public whenReady(): Promise<boolean> { return Promise.resolve(this.ready()) }
  public queuedEvents(): readonly ProtocolEvent[] { return [] }
  public getGioInfo(): string | null { return null }
  public identify(_value: unknown): boolean { return false }
  public setLocation(_latitude: unknown, _longitude: unknown): boolean { return false }
  public clearLocation(): boolean { return false }

  /** 构建并转发 CUSTOM 事件，附带当前页面上下文与归一化后的业务属性。 */
  public track(eventName: unknown, properties?: unknown): boolean {
    const page = this.pages.current()
    if (!this.canTrack(page) || this.unavailableCurrent !== null || !isValidCustomEventName(eventName)) return false
    try {
      const attributes = Object.fromEntries(normalizeAttributes(properties).attributes)
      return this.dispatchEvent('CUSTOM', {
        eventName,
        ...(page === null ? {} : { path: page.route, ...(page.query === '' ? {} : { query: page.query }) }),
        ...(Object.keys(attributes).length === 0 ? {} : { attributes }),
      })
    } catch { return false }
  }

  /** 经自动采集分发器归一化与去重后，转发 VIEW_CLICK 或 VIEW_CHANGE 事件。 */
  public autoTrack(call: AutoTrackCall, nativeEvent?: unknown): boolean {
    if (!this.canCollect() || this.unavailableCurrent !== null || !this.registeredPluginNames().includes('gioEventAutoTracking')) return false
    const page = this.pages.current()
    if (page === null) return false
    try {
      return this.dispatcher.dispatch(call, nativeEvent, page.pageKey, normalized => {
        const base = {
          path: page.route,
          ...(page.query === '' ? {} : { query: page.query }),
          xpath: normalized.xpath,
          ...(normalized.textValue === null ? {} : { textValue: normalized.textValue }),
        }
        return normalized.kind === 'click'
          ? this.dispatchEvent('VIEW_CLICK', {
              ...base,
              ...(normalized.index === null ? {} : { index: normalized.index }),
              ...(normalized.hyperlink === null ? {} : { hyperlink: normalized.hyperlink }),
            })
          : this.dispatchEvent('VIEW_CHANGE', base)
      })
    } catch { return false }
  }

  /** 校验采集开关与 penetrateHybrid 权限后，转发 LOGIN_USER_ATTRIBUTES 事件。 */
  public setUserAttributes(properties: unknown): boolean {
    if (this.config === null || !this.config.dataCollect || this.options.penetrateHybrid === false) return false
    try {
      const attributes = Object.fromEntries(normalizeAttributes(properties).attributes)
      return Object.keys(attributes).length !== 0 && this.dispatchEvent('LOGIN_USER_ATTRIBUTES', { attributes })
    } catch { return false }
  }

  /** 校验身份参数与 penetrateHybrid 权限后，向宿主发送原生身份更新或清除指令。 */
  public setUserId(userId: unknown, userKey?: unknown): boolean {
    if (this.config === null || this.options.penetrateHybrid === false) return false
    // 复用统一身份校验规则；设备 ID 由原生宿主管理，此处仅用于校验 userId/userKey
    const update = updateIdentity({ deviceId: 'native-owned', userId: null, userKey: null }, userId, userKey, this.config.idMapping)
    if (!update.ok) return false
    const { identity } = update
    if ((identity.userId?.length ?? 0) > IDENTITY_VALUE_MAX_LENGTH || (identity.userKey?.length ?? 0) > IDENTITY_VALUE_MAX_LENGTH) return false
    // 关闭 idMapping 时传入 userKey 仅在 debug 模式下告警一次
    if (update.userKeyIgnored && !this.ignoredKeyWarned) {
      this.ignoredKeyWarned = true
      if (this.config.debug) this.warn('[GrowingIO]: userKey ignored because idMapping is disabled')
    }
    // 空 userId 转换为清除指令；其余按 idMapping 开关选择对应原生身份消息类型
    if (identity.userId === null) return this.send({ messageType: 'clearNativeUserId', data: '' })
    return this.config.idMapping
      ? this.send({ messageType: 'setNativeUserIdAndUserKey', data: JSON.stringify({ userId: identity.userId, userKey: identity.userKey ?? '' }) })
      : this.send({ messageType: 'setNativeUserId', data: identity.userId })
  }

  public clearUserId(): boolean { return this.setUserId('') }

  public setOptions(value: unknown): boolean {
    const input = record(value)
    return input !== null && Object.keys(input).length === 1 && Object.prototype.hasOwnProperty.call(input, 'dataCollect') && this.setDataCollect(input.dataCollect)
  }

  /** 更新本地采集开关；在前台且存在当前页时从 false 切换为 true 会补发一次 PAGE 事件。 */
  public setDataCollect(value: unknown): boolean {
    if (this.config === null || typeof value !== 'boolean') return false
    const wasCollecting = this.config.dataCollect
    this.config = { ...this.config, dataCollect: value }
    this.replayedPageKey = null
    if (!wasCollecting && value && this.foreground && this.unavailableCurrent === null) {
      const current = this.pages.current()
      if (current !== null) {
        const timestamp = this.now()
        if (timestamp !== null) {
          const refreshed = this.pages.refreshCurrentShownAt(timestamp) ?? current
          this.dispatcher.reset()
          this.emitPage(refreshed, timestamp)
        }
      }
    }
    return true
  }

  public onAppLaunch(entry: AppEntrySnapshot): boolean {
    if (this.config === null) return false
    this.launching = !this.foreground
    this.entryReferral = typeof entry.referralPage === 'string' && wireBytes(JSON.stringify(entry.referralPage)) <= PAGE_METADATA_MAX_BYTES
      ? entry.referralPage
      : null
    return true
  }

  /** 标记应用进入前台；若已有当前页且允许采集则补发一次 PAGE，并记录去重键。 */
  public onAppShow(_entry: AppEntrySnapshot): boolean {
    if (this.config === null) return false
    const wasForeground = this.foreground
    this.foreground = true
    this.launching = false
    // 从非前台进入前台且已有当前页（如后台切回或 Page.onShow 先于 App.onShow 触发）时，
    // 补发一次 PAGE 并记录 replayedPageKey，避免紧随其后的同页 onPageShow 重复上报
    if (!wasForeground && this.config.dataCollect && this.unavailableCurrent === null) {
      const current = this.pages.current()
      if (current !== null) {
        const timestamp = this.now()
        if (timestamp !== null) {
          const refreshed = this.pages.refreshCurrentShownAt(timestamp) ?? current
          this.dispatcher.reset()
          if (this.emitPage(refreshed, timestamp)) this.replayedPageKey = refreshed.pageKey
        }
      }
    }
    return true
  }

  public onAppHide(): boolean {
    if (this.config === null) return false
    this.foreground = false
    this.launching = false
    this.replayedPageKey = null
    this.dispatcher.reset()
    return true
  }

  public onPageLoad(input: PageLoadInput): boolean {
    if (this.config === null || (this.pageIds.size >= MAX_PAGES && !this.pageIds.has(input.instanceId))) return false
    if (typeof input.route !== 'string' || typeof input.query !== 'string' || typeof input.instanceId !== 'string' || input.instanceId.length > 512) return false
    const snapshot = this.pages.onLoad(input, this.entryReferral)
    if (snapshot === null || this.boundPageMetadata(input.instanceId, snapshot) === null) return false
    this.pageIds.add(input.instanceId)
    return true
  }

  /** 更新当前页面快照并上报 PAGE 事件；同页刚由 onAppShow 补发时跳过重复上报。 */
  public onPageShow(instanceId: string, title: string | null): boolean {
    if (this.config === null || (typeof title !== 'string' && title !== null)) return false
    // 单标题超过 8 KB 预算时丢弃标题，保留页面本身上报
    if (title !== null && wireBytes(JSON.stringify(title)) > PAGE_TITLE_MAX_BYTES) title = null
    const timestamp = this.now()
    if (timestamp === null) return this.markUnavailable(instanceId)
    // 记录本次展示前是否刚被 onAppShow 补发过同页 PAGE，用于下方去重判断
    const previousCurrent = this.pages.current()
    const dedupeReplay = this.replayedPageKey !== null && previousCurrent?.pageKey === this.replayedPageKey
    const page = this.pages.onShow(instanceId, timestamp, title, this.entryReferral)
    if (page === null) return this.markUnavailable(instanceId)
    const bounded = this.boundPageMetadata(instanceId, page)
    if (bounded === null) return this.markUnavailable(instanceId)
    this.unavailableCurrent = null
    this.replayedPageKey = null
    this.dispatcher.reset()
    // 仅在允许采集且未被 onAppShow 刚补发同页时发送 PAGE
    if (this.canCollect() && !(dedupeReplay && bounded.pageKey === previousCurrent?.pageKey)) this.emitPage(bounded, timestamp)
    return true
  }

  public onPageHide(instanceId: string): boolean {
    if (this.config === null) return false
    const hiding = this.pages.snapshot(instanceId)
    this.pages.onHide(instanceId)
    if (hiding !== null && this.replayedPageKey === hiding.pageKey) this.replayedPageKey = null
    if (this.unavailableCurrent === instanceId) this.unavailableCurrent = null
    this.dispatcher.reset()
    return true
  }

  public onPageUnload(instanceId: string): boolean {
    if (!this.onPageHide(instanceId)) return false
    this.pages.onUnload(instanceId)
    this.pageIds.delete(instanceId)
    return true
  }

  public onPageTitleChanged(instanceId: string, title: string): boolean {
    if (this.config === null || typeof title !== 'string' || wireBytes(JSON.stringify(title)) > PAGE_TITLE_MAX_BYTES) return false
    const page = this.pages.snapshot(instanceId)
    if (page === null || wireBytes(JSON.stringify({ ...page, title })) > PAGE_METADATA_MAX_BYTES) return false
    this.pages.replaceMetadata(instanceId, { query: page.query, title, referralPage: page.referralPage })
    return true
  }

  private canCollect(): boolean { return this.config !== null && this.config.dataCollect && this.foreground }

  // 自定义事件在冷启动 onLaunch 阶段（尚未进入前台且无当前页）也允许发送
  private canTrack(page: PageSnapshot | null): boolean {
    return this.canCollect() || (this.config !== null && this.config.dataCollect && this.launching && page === null)
  }

  private now(): number | null {
    try {
      const value = this.deps.clock.now()
      return Number.isSafeInteger(value) && value >= 0 ? value : null
    } catch { return null }
  }

  private markUnavailable(instanceId: string): false {
    this.unavailableCurrent = typeof instanceId === 'string' && instanceId.length <= 512 ? instanceId : ''
    this.replayedPageKey = null
    this.dispatcher.reset()
    return false
  }

  /** 将页面元数据限制在 16 KB 以内；超限时依次裁剪 query/title/referralPage，仍超限则卸载该页。 */
  private boundPageMetadata(instanceId: string, page: PageSnapshot): PageSnapshot | null {
    if (wireBytes(JSON.stringify(page)) <= PAGE_METADATA_MAX_BYTES) return page
    // 优先清空可选元数据以保留路由；若路由本身仍超限则直接卸载该页面实例
    const bounded = this.pages.replaceMetadata(instanceId, { query: '', title: null, referralPage: null })!
    if (wireBytes(JSON.stringify(bounded)) <= PAGE_METADATA_MAX_BYTES) return bounded
    this.pages.onUnload(instanceId)
    this.pageIds.delete(instanceId)
    return null
  }

  private emitPage(page: PageSnapshot, timestamp: number): boolean {
    return this.dispatchEvent('PAGE', {
      path: page.route,
      protocolType: 'unimp',
      ...(page.query === '' ? {} : { query: page.query }),
      ...(page.title ? { title: page.title } : {}),
      ...(page.referralPage ? { referralPage: page.referralPage } : {}),
    }, timestamp)
  }

  /** 组装事件 JSON 载荷并通过 dispatchEvent 通道单向发送至宿主。 */
  private dispatchEvent(
    eventType: 'PAGE' | 'CUSTOM' | 'VIEW_CLICK' | 'VIEW_CHANGE' | 'LOGIN_USER_ATTRIBUTES',
    fields: Record<string, unknown>,
    explicitTimestamp?: number,
  ): boolean {
    const timestamp = explicitTimestamp ?? this.now()
    if (timestamp === null) return false
    let data: string
    try { data = JSON.stringify({ eventType, timestamp, ...fields }) } catch { return false }
    return this.send({ messageType: 'dispatchEvent', data })
  }

  private send(message: UniMPMessage): boolean {
    try { return this.deps.transport.send(message) } catch { return false }
  }

  private warn(message: string): void {
    try { this.deps.warn?.(message) } catch { /* 忽略诊断日志异常。 */ }
  }
}
