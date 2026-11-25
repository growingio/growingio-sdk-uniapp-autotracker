// Compiled inside the pinned GrowingAnalytics HAR. All calls use its main tracker.
import AnalyticsCore, { SDK_VERSION } from './AnalyticsCore'
import UserIdentifier from './UserIdentifier'
import DeviceInfo from './DeviceInfo'
import Event, { EventType, EventScene, AttributesType } from '../event/Event'
import EventBuilder from '../event/EventBuilder'
import EventPersistence from '../event/EventPersistence'
import EventDatabase from '../event/EventDatabase'
import { ConfigMode } from '../interfaces/GrowingConfig'
import Plugins from '../plugins/Plugins'

class UniMPEvent extends Event {
  path?: string
  query?: string
  title?: string
  referralPage?: string
  eventName?: string
  orientation?: string
  xpath?: string
  textValue?: string
  hyperlink?: string
  index?: number
  pageShowTimestamp?: number
}

export class UniMPAdmission {
  private core: AnalyticsCore

  private constructor(core: AnalyticsCore) {
    this.core = core
  }

  static current(): UniMPAdmission | undefined {
    let core = AnalyticsCore.core
    if (!EventDatabase.store || !(core instanceof AnalyticsCore) || !core.isInitializedSuccessfully() ||
      core.context.config.mode === ConfigMode.SaaS) return undefined
    return new UniMPAdmission(core)
  }

  live(): boolean { return !!EventDatabase.store && this.core === AnalyticsCore.core && this.core.isInitializedSuccessfully() }
  get accountId(): string { return this.core.context.config.accountId }
  get dataSourceId(): string { return this.core.context.config.dataSourceId }
  get idMapping(): boolean { return this.core.context.config.idMappingEnabled }
  get sdkVersion(): string { return SDK_VERSION }
  get dataCollect(): boolean { return this.core.context.config.dataCollectionEnabled }

  setIdentity(id: string, key: string): void {
    this.core.setLoginUserId(id, key)
    let user = UserIdentifier.getUser(this.core.context)
    if (!user || user.userId !== id || user.userKey !== key) throw new Error('Identity not confirmed')
  }

  async enqueue(domain: string, draft: string, pageTimestamp?: number): Promise<boolean> {
    let fields = JSON.parse(draft) as UniMPEvent
    let event = new UniMPEvent()
    event.eventType = fields.eventType
    event.domain = domain
    event.path = fields.path
    event.query = fields.query
    event.title = fields.title
    event.referralPage = fields.referralPage
    event.eventName = fields.eventName
    event.xpath = fields.xpath
    event.textValue = fields.textValue
    event.hyperlink = fields.hyperlink
    event.index = fields.index
    event.attributes = fields.attributes as AttributesType
    event.pageShowTimestamp = pageTimestamp
    if (event.eventType === EventType.Page) {
      if (!DeviceInfo.orientation) throw new Error('Page orientation unavailable')
      event.orientation = DeviceInfo.orientation
    }
    EventBuilder.build(event, this.core.context)
    event.timestamp = fields.timestamp
    let row = EventPersistence.fromEvent(event, this.core.context)
    if (pageTimestamp !== undefined) {
      // The stock SDK generates v4 UUIDs. A v8 UUID marks a linked UniMP row across restarts.
      // Keep the random bits, UUID shape and exact database lookup and deletion semantics.
      row.uuid = row.uuid.slice(0, 14) + '8' + row.uuid.slice(15)
    }
    let admitted = await EventDatabase.writeEvent(row, true)
    if (admitted) {
      // Admission is final even when an optional debugger plugin fails.
      try { Plugins.onEventWroteToDisk(row, EventScene.UniApp) } catch (_) {}
    }
    return admitted
  }
}
