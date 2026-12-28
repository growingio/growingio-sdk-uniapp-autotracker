import type { NetworkPort, NetworkState } from '../types/index.js'

export const APP_NETWORK_RECOVERY_INTERVAL_MS = 2_000

export type NetworkRecoveryScheduler = Readonly<{
  setTimeout: (callback: () => void, delayMs: number) => unknown
  clearTimeout: (handle: unknown) => void
}>

export type NetworkCoordinatorDeps = Readonly<{
  network?: NetworkPort
  scheduler?: NetworkRecoveryScheduler
  initialState: NetworkState
  enableRecoveryPolling: boolean
  canPollRecovery: () => boolean
  onReconnect: () => void
  onNetworkUpdate: () => void
  recoveryIntervalMs?: number
}>

/** 协调宿主网络订阅、并发查询去重、通知版本防回退以及前台断网定时探活。 */
export class NetworkCoordinator {
  private state: NetworkState
  private connected: boolean | null | undefined
  private revision = 0
  private reading = false
  private refreshPending = false
  private recoveryPending = false
  private recoveryTimer: unknown
  private readonly recoveryIntervalMs: number

  /** 注入宿主网络端口、调度器及联网回调，构造时不主动订阅或发起查询。 */
  public constructor(private readonly deps: NetworkCoordinatorDeps) {
    this.state = deps.initialState
    this.connected = deps.network?.isConnected()
    this.recoveryIntervalMs = deps.recoveryIntervalMs ?? APP_NETWORK_RECOVERY_INTERVAL_MS
  }

  /** 启动宿主网络监听并触发首次异步网络类型刷新。 */
  public start(): void {
    this.deps.network?.subscribe(next => this.applyState(next))
    this.refresh()
  }

  /** 读取当前已确认的协议网络类型。 */
  public current(): NetworkState {
    return this.state
  }

  /** 合并并发网络查询；前台期间要求的新读取不会被正在进行的旧查询吞掉。 */
  public refresh(requireFresh = false): void {
    const network = this.deps.network
    if (network === undefined) return
    if (this.reading) {
      this.refreshPending ||= requireFresh
      return
    }
    this.reading = true
    const expectedRevision = this.revision
    const applyReading = (next: NetworkState): void => {
      // 宿主网络通知可能在查询完成后、Promise 回调执行前到达，版本号变化时丢弃旧读数。
      if (expectedRevision === this.revision) this.applyState(next)
    }
    void network.current().then(applyReading).catch(() => applyReading('UNKNOWN')).finally(() => {
      this.reading = false
      if (this.refreshPending) {
        this.refreshPending = false
        this.refresh()
      }
    })
  }

  /** 用单个可取消定时器弥补宿主未送达的联网通知，不在后台或空队列时轮询。 */
  public scheduleRecovery(): void {
    const needed = this.deps.enableRecoveryPolling
      && this.deps.canPollRecovery()
      && this.deps.network?.isConnected() === false
    if (!needed) {
      if (this.recoveryPending) this.deps.scheduler?.clearTimeout(this.recoveryTimer)
      this.recoveryPending = false
      return
    }
    if (this.recoveryPending || this.deps.scheduler === undefined) return
    this.recoveryPending = true
    this.recoveryTimer = this.deps.scheduler.setTimeout(() => {
      this.recoveryPending = false
      this.refresh(true)
      this.scheduleRecovery()
    }, this.recoveryIntervalMs)
  }

  /** 应用最新网络状态，从断网恢复联网时立即触发补发重试。 */
  private applyState(next: NetworkState): void {
    this.revision += 1
    this.state = next
    const nextConnected = this.deps.network?.isConnected()
    if (this.connected === false && nextConnected !== false) this.deps.onReconnect()
    else this.deps.onNetworkUpdate()
    this.connected = nextConnected
    this.scheduleRecovery()
  }
}
