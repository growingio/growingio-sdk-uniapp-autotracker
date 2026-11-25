// All untrusted input enters here as JSON text. ArkTS native code receives only validated fields.
type Obj = Record<string, unknown>
export interface Tracker {
  readonly accountId: string
  readonly dataSourceId: string
  readonly idMapping: boolean
  readonly sdkVersion: string
  readonly dataCollect: boolean
  live(): boolean
  setIdentity(id: string, key: string): void
  enqueue(domain: string, draft: string, pageTimestamp?: number): Promise<boolean>
}
const EVENTS = ['PAGE', 'CUSTOM', 'VIEW_CLICK', 'VIEW_CHANGE', 'LOGIN_USER_ATTRIBUTES']
const LIMIT = 256 * 1024
const object = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)
const keys = (v: Obj, allowed: string[]) => Object.keys(v).every(k => allowed.includes(k))
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0
const string = (v: unknown): v is string => typeof v === 'string' && v.length > 0
const id = (v: unknown): v is string => string(v) && v.length <= 128 && !/[^\x00-\x7f]/.test(v)
const optional = (obj: Obj, k: string) => obj[k] === undefined || typeof obj[k] === 'string'
function short(obj: Obj, key: string): boolean {
  const value = obj[key]
  return value === undefined || typeof value === 'string' && value.length <= 100
}
const identity = (v: unknown): v is string => typeof v === 'string' && v.length <= 1000 && !/[\uD800-\uDFFF]/u.test(v)
const minimal = (code: string) => JSON.stringify({ version: 1, status: 'rejected', code })

function utf8Bytes(text: string): number {
  let n = 0
  for (const ch of text) {
    const point = ch.codePointAt(0)!
    n += point < 128 ? 1 : point < 2048 ? 2 : point < 65536 ? 3 : 4
  }
  return n
}

function attributes(v: unknown, required: boolean): boolean {
  return object(v) && (!required || Object.keys(v).length > 0) &&
    Object.entries(v).every(([k, val]) => [...k].length <= 100 && typeof val === 'string' && [...val].length <= 1000)
}

function validateEvent(e: Obj, pageId: unknown): string | undefined {
  if (typeof e.timestamp !== 'number' || !Number.isSafeInteger(e.timestamp) || e.timestamp < 0 ||
      (pageId !== undefined && !id(pageId))) return 'invalid_payload'
  const allowed = (...fields: string[]) => keys(e, ['eventType', 'timestamp', ...fields])
  const path = string(e.path) && optional(e, 'query')
  let valid = false
  switch (e.eventType) {
    case 'PAGE':
      valid = !!pageId && path && optional(e, 'title') && optional(e, 'referralPage') &&
        allowed('path', 'query', 'title', 'referralPage')
      break
    case 'CUSTOM':
      valid = allowed('eventName', 'attributes', 'path', 'query') && typeof e.eventName === 'string' &&
        /^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(e.eventName) && (pageId ? path : e.path === undefined && e.query === undefined) &&
        (e.attributes === undefined || attributes(e.attributes, false))
      break
    case 'LOGIN_USER_ATTRIBUTES':
      valid = !pageId && allowed('attributes') && attributes(e.attributes, true)
      break
    case 'VIEW_CHANGE':
    case 'VIEW_CLICK':
      valid = !!pageId && path && string(e.xpath) && short(e, 'textValue') &&
        (e.eventType === 'VIEW_CHANGE' ? allowed('path', 'query', 'xpath', 'textValue') :
          allowed('path', 'query', 'xpath', 'textValue', 'index', 'hyperlink') && short(e, 'hyperlink') &&
          (e.index === undefined || positive(e.index) && e.index < 2147483647))
      break
    default: return 'unsupported_event'
  }
  return valid ? undefined : 'invalid_payload'
}

export class Opening {
  private instance = ''
  private generation = 0
  private highest = 0
  private connection = ''
  private page?: { id: string; path: unknown; query: unknown; timestamp: number }
  private closed = false
  private tracker?: Tracker
  private tail: Promise<void> = Promise.resolve()
  private pending = 0

  constructor(private appId: string, private writable: () => boolean, private alive: () => boolean,
    private visible: () => boolean, private current: () => Tracker | undefined, private uuid: () => string) {}

  retire(): void {
    this.closed = true
    this.connection = ''
    this.page = undefined
  }

  async invoke(wire: string): Promise<string> {
    if (typeof wire !== 'string') return minimal('invalid_payload')
    if (wire.length > LIMIT || utf8Bytes(wire) > LIMIT) return minimal('payload_too_large')
    let r: unknown
    try { r = JSON.parse(wire) } catch (_) { return minimal('invalid_payload') }
    if (!object(r) || !positive(r.requestId) || !positive(r.generation) || !id(r.instanceId) ||
        typeof r.method !== 'string' || (r.method !== 'hello' && !id(r.connectionId))) return minimal('invalid_payload')
    const request = r
    const reply = (status: string, extra: Obj = {}) => JSON.stringify({
      version: 1, requestId: request.requestId, instanceId: request.instanceId, generation: request.generation,
      connectionId: request.method === 'hello' ? undefined : request.connectionId, status, ...extra
    })
    if (this.pending >= 8) return reply('rejected', {code: 'queue_full'})
    this.pending++
    const execute = this.tail.then(() => this.execute(request, reply))
    this.tail = execute.then(() => {}, () => {})
    try { return await execute } catch (_) {
      return request.method === 'hello' ? reply('rejected', {code: 'host_not_ready'}) : reply('unknown', {code: 'native_result_unknown'})
    } finally { this.pending-- }
  }

  private async execute(r: Obj, reply: (status: string, extra?: Obj) => string): Promise<string> {
    const reject = (code: string) => reply('rejected', {code})
    const hello = r.method === 'hello'
    const header = ['version', 'requestId', 'instanceId', 'generation', 'method', 'payload']
    if (!hello) header.push('connectionId')
    if (r.version !== 1) return reject(typeof r.version === 'number' ? 'unsupported_version' : 'invalid_payload')
    if (!keys(r, header) || !object(r.payload)) return reject('invalid_payload')
    if (this.closed || !this.alive()) return reject('source_closed')
    const p = r.payload
    const tracker = hello ? this.current() : this.tracker
    if (!tracker || !tracker.live()) return reject('host_not_ready')
    const gate = () => ({dataCollect: tracker.dataCollect, containerVisible: !this.closed && this.visible()})
    if (hello) {
      if (!keys(p, ['appId', 'accountId', 'dataSourceId', 'idMapping', 'sdkVersion']) || !string(p.appId) ||
          !string(p.accountId) || !string(p.dataSourceId) || typeof p.idMapping !== 'boolean' ||
          !string(p.sdkVersion) || [...p.sdkVersion].length > 64) return reject('invalid_payload')
      if (p.appId !== this.appId || p.accountId !== tracker.accountId || p.dataSourceId !== tracker.dataSourceId ||
          p.idMapping !== tracker.idMapping) return reject('configuration_mismatch')
      if ((this.instance && this.instance !== r.instanceId) || (r.generation as number) <= this.generation ||
          (r.requestId as number) <= this.highest) return reject('stale_connection')
      this.connection = this.uuid()
      this.instance = r.instanceId as string
      this.generation = r.generation as number
      this.highest = r.requestId as number
      this.tracker = tracker
      this.page = undefined
      return reply('ok', {connectionId: this.connection, payload: {hostType: 'native', platform: 'HarmonyOS', appId: this.appId,
        accountId: tracker.accountId, dataSourceId: tracker.dataSourceId, idMapping: tracker.idMapping,
        nativeSdkVersion: tracker.sdkVersion, identityWrite: this.writable(), events: EVENTS, host: gate()}})
    }
    if (this.connection !== r.connectionId || this.generation !== r.generation || this.instance !== r.instanceId) return reject('stale_connection')
    if ((r.requestId as number) <= this.highest) return reject('duplicate_request')
    this.highest = r.requestId as number
    if (!tracker.dataCollect) return reply('rejected', {code: 'collection_disabled', host: gate()})
    if (r.method === 'setUserId' || r.method === 'clearUserId') {
      if (!this.writable()) return reject('identity_not_allowed')
      const clear = r.method === 'clearUserId'
      if (clear ? !keys(p, []) : !keys(p, ['userId', 'userKey']) || !p.userId || !identity(p.userId) ||
          (p.userKey !== undefined && !identity(p.userKey))) return reject('invalid_payload')
      tracker.setIdentity(clear ? '' : p.userId as string, !clear && tracker.idMapping ? (p.userKey as string || '') : '')
      return reply('ok', {host: gate()})
    }
    if (r.method !== 'dispatchEvent' || !keys(p, ['event', 'pageViewId']) || !object(p.event)) return reject('invalid_payload')
    const e = p.event
    const err = validateEvent(e, p.pageViewId)
    if (err) return reject(err)
    if (e.eventType === 'LOGIN_USER_ATTRIBUTES' && !this.writable()) return reject('identity_not_allowed')
    let timestamp: number | undefined
    if (e.eventType === 'PAGE') {
      if (this.page && this.page.id === p.pageViewId) return reject('invalid_payload')
    } else if (p.pageViewId) {
      if (!this.page || this.page.id !== p.pageViewId || this.page.path !== e.path || this.page.query !== e.query) return reject('page_unavailable')
      timestamp = this.page.timestamp
    }
    if (!await tracker.enqueue(this.appId, JSON.stringify(e), timestamp)) return reject('queue_full')
    if (e.eventType === 'PAGE' && !this.closed) {
      this.page = {id: p.pageViewId as string, path: e.path, query: e.query, timestamp: e.timestamp as number}
    }
    return reply('accepted', {host: gate()})
  }
}
