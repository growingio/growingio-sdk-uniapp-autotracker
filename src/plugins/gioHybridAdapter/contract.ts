import { normalizeInitOptions } from '../../constants/config.js'

/** 客体与宿主约定使用的 UniMP 桥接事件名。 */
export const UNIMP_BRIDGE_EVENT = '__gio_unimp_bridge__'
/** 单条 UniMP 桥接消息的 UTF-8 字节上限（256 KB）。 */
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

/** 校验 gioHybridAdapter 插件选项结构与取值范围。 */
export function validHybridOptions(value: unknown): value is HybridOptions {
  if (value === undefined) return true
  const input = record(value)
  return input !== null
    && Object.keys(input).every(key => key === 'penetrateHybrid' || key === 'transport')
    && (input.penetrateHybrid === undefined || typeof input.penetrateHybrid === 'boolean')
    && (input.transport === undefined || input.transport === 'auto' || input.transport === 'host-event' || input.transport === 'native-event')
}

/** 校验并归一化 UniMP 托管模式的初始化配置，拒绝独立采集专用字段与超限配置。 */
export function normalizeUniMPConfig(value: unknown): UniMPConfig | null {
  const input = record(value)
  // 仅接受 runtime === 'unimp'，并拒绝独立采集模式专用的网络、会话与存储配置项
  if (input === null || input.runtime !== 'unimp' || DISALLOWED_INIT_KEYS.some(key => input[key] !== undefined)) return null
  const normalized = normalizeInitOptions({
    accountId: input.accountId,
    dataSourceId: input.dataSourceId,
    dataCollect: input.dataCollect,
    idMapping: input.idMapping,
    debug: input.debug,
  })
  if (!normalized.ok) return null
  // 可选 appId 需为非空字符串、Unicode 码点数不超过 256，且不包含孤立 UTF-16 代理项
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
  // 预留 1 KB 协议包装余量，确保配置序列化体积不逼近 256 KB 桥接上限
  return wireBytes(JSON.stringify(config)) < HYBRID_MAX_BYTES - 1024 ? config : null
}
