import { TrackerRuntime } from '../core/growingIO.js'
import { installAutoTrackDispatcher } from '../plugins/gioEventAutoTracking/index.js'
import type { HybridOptions } from '../plugins/gioHybridAdapter/contract.js'
import { createUniMPTransport, type UniMPGuestHost } from './unimp-transport.js'

export type { UniMPGuestHost } from './unimp-transport.js'

/** 创建 UniMP 客体运行时，装配单向桥接传输层与自动采集分发器。 */
export function createUniMPTracker(
  host: UniMPGuestHost,
  transport?: HybridOptions['transport'],
  debug = false,
): TrackerRuntime {
  const warn = debug
    ? (message: string) => { try { globalThis.console?.warn(message) } catch { /* 忽略诊断日志异常。 */ } }
    : undefined
  const tracker = new TrackerRuntime({
    unimp: {
      transport: createUniMPTransport(host, transport, warn),
      clock: { now: () => Date.now() },
      warn,
    },
  })
  installAutoTrackDispatcher(tracker)
  return tracker
}
