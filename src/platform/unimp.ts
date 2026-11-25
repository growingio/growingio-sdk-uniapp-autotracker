import { TrackerRuntime } from '../core/growingIO.js'
import { installAutoTrackDispatcher } from '../plugins/gioEventAutoTracking/index.js'
import { UniMPNativeModulePort } from './unimp-native-module.js'
import { UniMPEventPort, type UniMPEventHost } from './unimp-event.js'
import type { HybridOptions } from '../plugins/gioHybridAdapter/contract.js'
import type { NativePluginHost } from './native-identifiers.js'
import { guid } from '../utils/tools.js'

export type UniMPGuestHost = NativePluginHost & UniMPEventHost

export function createUniMPTracker(host: UniMPGuestHost, transport?: HybridOptions['transport']): TrackerRuntime {
  const port = transport === 'uni-mp-event' ? new UniMPEventPort(host) : new UniMPNativeModulePort(host)
  const tracker = new TrackerRuntime({ unimp: {
    port, clock: { now: () => Date.now() }, instanceIdFactory: guid,
    scheduler: { setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs), clearTimeout: handle => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>) },
    warn: message => globalThis.console?.warn(message),
  } })
  installAutoTrackDispatcher(tracker)
  return tracker
}
