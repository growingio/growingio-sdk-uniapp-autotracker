import { normalizeInitOptions } from '../../constants/config.js'

export const UNIMP_BRIDGE_EVENT = '__gio_unimp_bridge__'
export const HYBRID_MAX_BYTES = 256 * 1024

export type HybridTransportMode = 'auto' | 'host-event' | 'native-event'

export type HybridOptions = Readonly<{
  penetrateHybrid?: boolean
  transport?: HybridTransportMode
}>

export type UniMPInitOptions = Readonly<{
  runtime: 'unimp'
  accountId: string
  dataSourceId: string
  appId?: string
  dataCollect?: boolean
  idMapping?: boolean
  debug?: boolean
}>

export type UniMPConfig = Readonly<{
  accountId: string
  dataSourceId: string
  appId?: string
  dataCollect: boolean
  idMapping: boolean
  debug: boolean
}>

export type UniMPMessageType =
  | 'dispatchEvent'
  | 'setNativeUserId'
  | 'setNativeUserIdAndUserKey'
  | 'clearNativeUserId'

export type UniMPMessage = Readonly<{
  messageType: UniMPMessageType
  data: string
}>

export interface UniMPTransport {
  send(message: UniMPMessage): boolean
}

const DISALLOWED_INIT_KEYS = [
  'serverUrl',
  'sessionExpires',
  'appChannel',
  'appVersion',
  'keepAlive',
  'uploadInterval',
  'forceLogin',
  'miniprogramStorage',
  'storageType',
  'cookieDomain',
  'webStorageSubInstance',
  'hashtag',
  'embeddedAdapter',
] as const

export function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value))
    ? value as Record<string, unknown>
    : null
}

/** UTF-8 字节预算不依赖 TextEncoder / Buffer，支持传统 App JS 引擎。 */
export function wireBytes(value: string): number {
  let size = 0
  for (const part of value) {
    const point = part.codePointAt(0)!
    size += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4
  }
  return size
}

export function validHybridOptions(value: unknown): value is HybridOptions {
  if (value === undefined) return true
  const input = record(value)
  return input !== null
    && Object.keys(input).every(key => key === 'penetrateHybrid' || key === 'transport')
    && (input.penetrateHybrid === undefined || typeof input.penetrateHybrid === 'boolean')
    && (input.transport === undefined || input.transport === 'auto' || input.transport === 'host-event' || input.transport === 'native-event')
}

export function normalizeUniMPConfig(value: unknown): UniMPConfig | null {
  const input = record(value)
  if (input === null || input.runtime !== 'unimp' || DISALLOWED_INIT_KEYS.some(key => input[key] !== undefined)) return null
  const normalized = normalizeInitOptions({
    accountId: input.accountId,
    dataSourceId: input.dataSourceId,
    dataCollect: input.dataCollect,
    idMapping: input.idMapping,
    debug: input.debug,
  })
  if (!normalized.ok) return null
  let appId: string | undefined
  if (input.appId !== undefined) {
    if (typeof input.appId !== 'string') return null
    const trimmed = input.appId.trim()
    if (trimmed === '' || [...trimmed].length > 256) return null
    for (const character of trimmed) {
      if (character.length === 1 && /[\ud800-\udfff]/.test(character)) return null
    }
    appId = trimmed
  }
  const { accountId, dataSourceId, dataCollect, idMapping, debug } = normalized.config
  const config: UniMPConfig = {
    accountId,
    dataSourceId,
    ...(appId === undefined ? {} : { appId }),
    dataCollect,
    idMapping,
    debug,
  }
  return wireBytes(JSON.stringify(config)) < HYBRID_MAX_BYTES - 1024 ? config : null
}
