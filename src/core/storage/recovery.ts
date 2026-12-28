import type { ResolvedGioConfig } from '../../constants/config.js'
import type { EventSequence } from '../dataStore/index.js'
import { buildAppEvent, buildMiniProgramEvent } from '../dataStore/protocol.js'
import type { EventQueue, QueueEntry } from '../queue.js'
import type { Identity, SessionManager } from '../userStore.js'
import type {
  IdentityHydration,
  IdentityPersistence,
  MetaHydration,
  MetaPersistence,
  QueueHydration,
  QueuePersistence,
  SessionHydration,
  SessionPersistence,
} from './index.js'

export type HydrationRetryState = Readonly<{
  identity: IdentityHydration
  session: SessionHydration
  meta: MetaHydration
  queue: QueueHydration
}>

export type HydrationRetryDeps = Readonly<{
  identityPersistence: IdentityPersistence
  sessionPersistence: SessionPersistence | null
  metaPersistence: MetaPersistence
  queuePersistence: QueuePersistence | null
  queue: EventQueue
}>

export type StorageRecoveryDeps = Readonly<{
  config: ResolvedGioConfig
  identity: { value: Identity }
  newDevice: { value: boolean }
  identityPersistence: IdentityPersistence
  sessionPersistence: SessionPersistence | null
  metaPersistence: MetaPersistence
  queuePersistence: QueuePersistence | null
  queue: EventQueue
  sequence: EventSequence
  sessions: SessionManager
  restoredRequests: Set<string>
  awaitingIdentify: boolean
  createDiskQueue: () => EventQueue
  onRecovered: () => void
}>

/** 集中管理冷启动存储不可用状态、单次微任务重试与运行期无损合并，避免恢复字段散落在运行时主类。 */
export class StorageRecoveryCoordinator {
  private unrecovered = { identity: false, session: false, meta: false, queue: false }
  private holdingUpload = false
  private inFlight: Promise<void> | null = null
  private pendingImmediate = false
  private baseSequence = 0
  private sessionMutations = { deviceId: false, user: false }

  /** 每次初始化开始时清空上一轮恢复状态。 */
  public reset(): void {
    this.unrecovered = { identity: false, session: false, meta: false, queue: false }
    this.holdingUpload = false
    this.inFlight = null
    this.pendingImmediate = false
    this.baseSequence = 0
    this.sessionMutations = { deviceId: false, user: false }
  }

  /** 宿主存储桥在启动早期瞬态不可用时，让出一次微任务立即重试，避免阻塞假定时器测试环境。 */
  public async retryUnavailableHydration(initial: HydrationRetryState, deps: HydrationRetryDeps): Promise<HydrationRetryState> {
    let { identity, session, meta, queue } = initial
    if (identity.source !== 'unavailable' && session.source !== 'unavailable' && meta.source !== 'unavailable' && queue !== 'unavailable') {
      return initial
    }
    await Promise.resolve()
    const [retriedIdentity, retriedSession, retriedMeta, retriedQueue] = await Promise.all([
      identity.source === 'unavailable' ? deps.identityPersistence.recoverStored() : Promise.resolve(null),
      session.source === 'unavailable' && deps.sessionPersistence !== null ? deps.sessionPersistence.hydrate() : Promise.resolve(null),
      meta.source === 'unavailable' ? deps.metaPersistence.hydrate() : Promise.resolve(null),
      queue === 'unavailable' && deps.queuePersistence !== null ? deps.queuePersistence.hydrate(deps.queue) : Promise.resolve(null),
    ])
    if (retriedIdentity !== null && retriedIdentity.kind !== 'unavailable') {
      if (retriedIdentity.kind === 'restored' || retriedIdentity.kind === 'legacy') {
        identity = { identity: retriedIdentity.identity, source: retriedIdentity.kind }
      } else {
        await deps.identityPersistence.persist(identity.identity)
        identity = { identity: identity.identity, source: retriedIdentity.kind === 'corrupt' ? 'corrupt' : 'generated' }
      }
    }
    if (retriedSession !== null) session = retriedSession
    if (retriedMeta !== null) meta = retriedMeta
    if (retriedQueue !== null) queue = retriedQueue
    return { identity, session, meta, queue }
  }

  /** 根据冷启动重试后的最终状态建立写门控与上传暂缓标记。 */
  public configureAfterHydration(
    hydrated: HydrationRetryState,
    hasSessionPersistence: boolean,
    hasQueuePersistence: boolean,
    restoredSequence: number,
  ): void {
    this.unrecovered = {
      identity: hydrated.identity.source === 'unavailable',
      session: hydrated.session.source === 'unavailable' && hasSessionPersistence,
      meta: hydrated.meta.source === 'unavailable',
      queue: hydrated.queue === 'unavailable' && hasQueuePersistence,
    }
    this.holdingUpload = this.unrecovered.identity || this.unrecovered.meta || this.unrecovered.queue
    this.baseSequence = restoredSequence
  }

  /** 关键记录尚未完成探活恢复前，禁止用内存占位状态覆盖磁盘。 */
  public canWrite(kind: 'identity' | 'meta' | 'queue'): boolean {
    return !this.unrecovered[kind]
  }

  /** 是否存在尚未恢复的任意持久项（含 session 延迟补写）。 */
  public hasPending(): boolean {
    return this.unrecovered.identity || this.unrecovered.session || this.unrecovered.meta || this.unrecovered.queue
  }

  /** 关键身份、序号或队列尚未完成首次事件探活恢复，或当前正在执行异步恢复探活时暂缓上传。 */
  public isHoldingUpload(): boolean {
    return this.holdingUpload || this.inFlight !== null
  }

  /** 记录本会话主动修改过的身份维度，恢复合并时保留用户最新调用结果。 */
  public markIdentityMutated(kind: 'deviceId' | 'user'): void {
    this.sessionMutations[kind] = true
  }

  /** 探活并无损合并先前不可用的身份、会话、序号与离线队列；并发调用共享同一次探活。 */
  public recoverIfNeeded(deps: StorageRecoveryDeps, immediate = false): Promise<void> {
    if (!this.hasPending()) return Promise.resolve()
    this.pendingImmediate ||= immediate
    if (this.inFlight !== null) return this.inFlight
    const run = async (): Promise<void> => {
      let active = false
      try {
        const hadEvents = deps.queue.size() > 0
        await this.runRecovery(deps, hadEvents)
        if (!hadEvents && deps.queue.size() > 0 && this.hasPending()) {
          await this.runRecovery(deps, true)
        }
      } finally {
        active = this.inFlight === promise
        if (active) {
          this.inFlight = null
          this.pendingImmediate = false
        }
      }
      if (active) deps.onRecovered()
    }
    const promise = run()
    this.inFlight = promise
    return promise
  }

  /** 执行单轮探活与合并；仅当关键状态全部恢复或本次探活启动时已有待发事件才释放上传门控。 */
  private async runRecovery(deps: StorageRecoveryDeps, hadEventsAtStart: boolean): Promise<void> {
    const wantIdentity = this.unrecovered.identity
    const wantSession = this.unrecovered.session && deps.sessionPersistence !== null
    const wantMeta = this.unrecovered.meta
    const wantQueue = this.unrecovered.queue && deps.queuePersistence !== null
    const diskQueue = wantQueue ? deps.createDiskQueue() : null
    const [storedIdentity, storedSession, storedMeta, storedQueue] = await Promise.all([
      wantIdentity ? deps.identityPersistence.recoverStored() : Promise.resolve(null),
      wantSession ? deps.sessionPersistence!.hydrate() : Promise.resolve(null),
      wantMeta ? deps.metaPersistence.hydrate() : Promise.resolve(null),
      diskQueue !== null ? deps.queuePersistence!.hydrate(diskQueue, false) : Promise.resolve(null),
    ])

    let recoveredIdentityForEvents: Identity | null = null
    if (storedIdentity !== null && storedIdentity.kind !== 'unavailable') {
      this.unrecovered.identity = false
      if (storedIdentity.kind === 'restored' || storedIdentity.kind === 'legacy') {
        const sanitizedDisk: Identity = !deps.config.idMapping && storedIdentity.identity.userKey !== null
          ? { ...storedIdentity.identity, userKey: null }
          : storedIdentity.identity
        recoveredIdentityForEvents = sanitizedDisk
        const current = deps.identity.value
        const nextLastUserId = this.sessionMutations.user ? current.lastUserId : sanitizedDisk.lastUserId
        const merged: Identity = {
          deviceId: this.sessionMutations.deviceId ? current.deviceId : sanitizedDisk.deviceId,
          userId: this.sessionMutations.user ? current.userId : sanitizedDisk.userId,
          userKey: this.sessionMutations.user ? current.userKey : sanitizedDisk.userKey,
          ...(nextLastUserId === undefined ? {} : { lastUserId: nextLastUserId }),
        }
        deps.identity.value = merged
        deps.newDevice.value = false
        if (merged.deviceId !== storedIdentity.identity.deviceId || merged.userId !== storedIdentity.identity.userId
          || merged.userKey !== storedIdentity.identity.userKey || merged.lastUserId !== storedIdentity.identity.lastUserId) {
          void deps.identityPersistence.persist(merged)
        }
      } else {
        deps.newDevice.value = true
        void deps.identityPersistence.persist(deps.identity.value)
      }
    }

    if (storedSession !== null && storedSession.source !== 'unavailable') {
      this.unrecovered.session = false
      const currentSession = deps.sessions.current()
      if (currentSession !== null) void deps.sessionPersistence?.persist(currentSession)
    }

    let diskMaxSequence = 0
    if (storedMeta !== null && storedMeta.source !== 'unavailable') {
      this.unrecovered.meta = false
      diskMaxSequence = Math.max(diskMaxSequence, storedMeta.snapshot.eventSequenceId)
    }

    let prependedEntries: readonly QueueEntry[] = []
    let droppedFromDisk = false
    if (storedQueue !== null && storedQueue !== 'unavailable') {
      this.unrecovered.queue = false
      if (storedQueue === 'restored' && diskQueue !== null) {
        diskMaxSequence = Math.max(diskMaxSequence, diskQueue.maxEventSequenceId())
        droppedFromDisk = diskQueue.lastRestoreDropped() > 0
        if (diskQueue.pruneExpired().length > 0) droppedFromDisk = true
        if (diskQueue.size() > 0) prependedEntries = diskQueue.snapshot()
      }
    }

    const sequenceDelta = diskMaxSequence > this.baseSequence ? diskMaxSequence - this.baseSequence : 0
    if (sequenceDelta > 0) {
      this.baseSequence = diskMaxSequence
      deps.sequence.advanceBy(sequenceDelta)
    }

    const shouldRewriteQueue = prependedEntries.length > 0
      || (deps.queue.size() > 0 && (sequenceDelta > 0 || recoveredIdentityForEvents !== null))
    if (shouldRewriteQueue) {
      const buildEvent = deps.config.miniprogram === undefined ? buildAppEvent : buildMiniProgramEvent
      const rewrittenCurrent = deps.queue.snapshot().map((entry) => {
        if (deps.restoredRequests.has(entry.requestId)) return { entry, fromDisk: true }
        const nextDeviceId = recoveredIdentityForEvents !== null && !this.sessionMutations.deviceId
          ? recoveredIdentityForEvents.deviceId
          : entry.event.deviceId
        const userPatch = recoveredIdentityForEvents !== null && !this.sessionMutations.user
          ? { userId: recoveredIdentityForEvents.userId, userKey: recoveredIdentityForEvents.userKey }
          : {}
        const sequencePatch = sequenceDelta > 0 && typeof entry.event.eventSequenceId === 'number'
          ? { eventSequenceId: entry.event.eventSequenceId + sequenceDelta }
          : {}
        const rebuilt = buildEvent(entry.event.eventType, { ...entry.event, deviceId: nextDeviceId, ...userPatch, ...sequencePatch }, true)
        return { entry: rebuilt.ok ? { ...entry, event: rebuilt.event } : entry, fromDisk: false }
      })
      const allocatedIds = new Set(rewrittenCurrent.map((item) => item.entry.requestId))
      const mergedItems = [
        ...prependedEntries.map((entry) => {
          const requestId = deps.queue.allocateRequestId(allocatedIds)
          allocatedIds.add(requestId)
          return {
            entry: { requestId, event: entry.event, retryCount: entry.retryCount },
            fromDisk: true,
          }
        }),
        ...rewrittenCurrent,
      ]
      if (deps.queue.restore(mergedItems.map((item) => item.entry), false, true)) {
        deps.restoredRequests.clear()
        for (const item of mergedItems) {
          if (item.fromDisk && deps.queue.has(item.entry.requestId)) {
            deps.restoredRequests.add(item.entry.requestId)
          }
        }
      }
    }

    const criticalPending = this.unrecovered.identity || this.unrecovered.meta || this.unrecovered.queue
    if (!criticalPending || hadEventsAtStart) {
      this.holdingUpload = false
    }
    const flushNow = this.pendingImmediate || droppedFromDisk || prependedEntries.length > 0
    if (!this.unrecovered.meta) void deps.metaPersistence.persist(deps.sequence.current())
    if (!deps.awaitingIdentify && !this.unrecovered.queue && (prependedEntries.length > 0 || droppedFromDisk || deps.queue.size() > 0)) {
      if (flushNow) void deps.queuePersistence?.flush(deps.queue)
      else deps.queuePersistence?.request(deps.queue)
    }
  }
}
