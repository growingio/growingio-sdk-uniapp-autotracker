import { getCurrentMP, openUniMP, UniMP } from '@dcloudio/uni-app-runtime'
import { UniMPAdmission } from '@growingio/analytics'
import util from '@ohos.util'
import { Opening } from './Session'
import { WindowLifetime } from './WindowLifetime'

export class GrowingIOUniMPHandle {
  readonly hide: () => void
  readonly show: () => void
  readonly close: () => void
  readonly isRunning: () => boolean

  constructor(hide: () => void, show: () => void, close: () => void, isRunning: () => boolean) {
    this.hide = hide
    this.show = show
    this.close = close
    this.isRunning = isRunning
  }
}

export function openGrowingIOUniMP(appId: string, identityWrite: () => boolean,
  hostForeground: () => boolean, onClosed: () => void): GrowingIOUniMPHandle {
  // Only native callers choose the trusted appId and its policy.
  // The pinned runtime's concrete handle exposes the window and its initialization event.
  const mp = openUniMP(appId) as UniMP
  const windowShowing = (): boolean => {
    try { return mp.window?.isWindowShowing() === true }
    catch (_) { return false }
  }
  const session: Opening = new Opening(mp.appId, identityWrite, () => lifetime.acceptsCalls(),
    () => lifetime.isVisible() && hostForeground(), () => UniMPAdmission.current(), () => util.generateRandomUUID(true))
  const lifetime: WindowLifetime = new WindowLifetime(mp, () => session.retire(), onClosed, () => mp.window !== null, windowShowing)
  mp.on('uniMPEvent', (event: string, data: Object, notify: (reply: string) => void) => {
    if (event !== 'growingio.unimp.invoke') return
    // The runtime routes messages by appId. Capture the actual calling runtime inside this synchronous callback.
    if (!lifetime.acceptsCalls() || getCurrentMP() !== mp) {
      notify('{"version":1,"status":"rejected","code":"source_closed"}')
      return
    }
    if (typeof data !== 'string') {
      notify('{"version":1,"status":"rejected","code":"invalid_payload"}')
      return
    }
    session.invoke(data as string).then((reply: string) => notify(reply)).catch(() => {
      // A destroyed renderer cannot receive its reply. Never replay its operation.
    })
  })
  return new GrowingIOUniMPHandle((): void => lifetime.hide(), (): void => lifetime.show(),
    (): void => mp.close(), (): boolean => lifetime.isRunning())
}
