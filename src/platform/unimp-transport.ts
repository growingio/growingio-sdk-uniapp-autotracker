import {
  HYBRID_MAX_BYTES,
  UNIMP_BRIDGE_EVENT,
  wireBytes,
  type HybridOptions,
  type UniMPMessage,
  type UniMPTransport,
} from '../plugins/gioHybridAdapter/contract.js'

export type UniMPGuestHost = Readonly<{
  sendHostEvent?: (event: string, data: string) => void
  sendNativeEvent?: (event: string, data: string, callback: (reply: unknown) => void) => void
}>

function safeWarn(warn: ((message: string) => void) | undefined, message: string): void {
  if (warn === undefined) return
  try { warn(message) } catch { /* 诊断日志异常不能打断业务。 */ }
}

function readChannel<K extends keyof UniMPGuestHost>(host: UniMPGuestHost, key: K): UniMPGuestHost[K] | undefined {
  try {
    const fn = host[key]
    return typeof fn === 'function' ? fn : undefined
  } catch {
    return undefined
  }
}

/**
 * 创建无状态单向 UniMP 传输层：
 * 按 mode 选择或按 sendHostEvent -> sendNativeEvent 自动探测，执行 256 KB UTF-8 上限校验与异常静默兜底。
 */
export function createUniMPTransport(
  host: UniMPGuestHost,
  mode: HybridOptions['transport'] = 'auto',
  warn?: (message: string) => void,
): UniMPTransport {
  return {
    send(message: UniMPMessage): boolean {
      let wire: string
      try {
        wire = JSON.stringify(message)
      } catch {
        safeWarn(warn, '[GrowingIO]: UniMP bridge message serialization failed')
        return false
      }
      if (typeof wire !== 'string' || wire.length > HYBRID_MAX_BYTES || wireBytes(wire) > HYBRID_MAX_BYTES) {
        safeWarn(warn, '[GrowingIO]: UniMP bridge message exceeds 256KB limit')
        return false
      }
      if (host == null || typeof host !== 'object') {
        safeWarn(warn, '[GrowingIO]: UniMP bridge host unavailable')
        return false
      }
      const allowHost = mode === 'auto' || mode === 'host-event'
      const allowNative = mode === 'auto' || mode === 'native-event'
      const sendHostEvent = allowHost ? readChannel(host, 'sendHostEvent') : undefined
      if (sendHostEvent !== undefined) {
        try {
          sendHostEvent.call(host, UNIMP_BRIDGE_EVENT, wire)
          return true
        } catch {
          safeWarn(warn, '[GrowingIO]: UniMP sendHostEvent failed')
          return false
        }
      }
      const sendNativeEvent = allowNative ? readChannel(host, 'sendNativeEvent') : undefined
      if (sendNativeEvent !== undefined) {
        try {
          sendNativeEvent.call(host, UNIMP_BRIDGE_EVENT, wire, () => {})
          return true
        } catch {
          safeWarn(warn, '[GrowingIO]: UniMP sendNativeEvent failed')
          return false
        }
      }
      safeWarn(warn, '[GrowingIO]: UniMP bridge channel unavailable')
      return false
    },
  }
}
