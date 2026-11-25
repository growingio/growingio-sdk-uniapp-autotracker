<script lang="ts">
import { buildMarker, guestStatus, guestTransport, setGuestCollection } from './sdk-state'

type EntryOptions = { referrerInfo?: { extraData?: { growingioUniMP?: { openingId?: unknown } } } }
type GuestBridge = { bindOpening?: (openingId: string | null) => boolean | { bound: boolean } }

let pendingOpening: string | undefined
let openingBound = false
let firstShow = true
let bindingTimer: ReturnType<typeof setTimeout> | undefined

function bindOpening(options?: EntryOptions) {
  if (openingBound) return
  if (guestTransport === 'uni-mp-event') {
    openingBound = true
    guestStatus.binding = '等待鸿蒙宿主确认实例'
    return
  }
  const openingId = options?.referrerInfo?.extraData?.growingioUniMP?.openingId
  if (pendingOpening === undefined && typeof openingId === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(openingId)) {
    pendingOpening = openingId
  }
  try {
    const bridge = uni.requireNativePlugin?.('GrowingIOUniMPBridge') as GuestBridge | undefined
    if (typeof bridge?.bindOpening !== 'function') {
      guestStatus.binding = '宿主未提供开启绑定'
      return
    }
    const result = bridge.bindOpening(pendingOpening ?? null)
    openingBound = result === true || (typeof result === 'object' && result?.bound === true)
    if (openingBound) pendingOpening = undefined
    guestStatus.binding = openingBound ? '已绑定本次开启' : '宿主未接纳开启绑定'
  } catch {
    guestStatus.binding = '开启绑定失败'
  }
}

function enableWhenBound(options?: EntryOptions, attempts = 8) {
  if (!firstShow) return
  bindOpening(options)
  if (openingBound) {
    firstShow = false
    setGuestCollection(true)
  } else if (attempts > 0) {
    // iOS 的打开完成回调可能晚于客体首次 onShow。
    bindingTimer = setTimeout(() => enableWhenBound(undefined, attempts - 1), 250)
  }
}

function cancelBindingRetry() {
  if (bindingTimer !== undefined) clearTimeout(bindingTimer)
  bindingTimer = undefined
}

export default {
  onLaunch(options?: EntryOptions) {
    bindOpening(options)
    const version = uni.getAppBaseInfo?.()
    if (version?.appVersion && version.appVersionCode) {
      guestStatus.version = `${version.appVersion} (${version.appVersionCode})`
    }
    console.log(`[GIO-UNIMP-GUEST] ${buildMarker} app.launch version=${guestStatus.version}`)
  },
  onShow(options?: EntryOptions) {
    cancelBindingRetry()
    enableWhenBound(options)
  },
  onHide() {
    cancelBindingRetry()
  },
}
</script>

<style>
page {
  color: #182b3b;
  background: #f4f7fa;
}
.guest-page {
  padding: 20px 16px 32px;
}
.guest-heading {
  display: block;
  margin: 20px 0 8px;
  font-size: 18px;
  font-weight: 600;
}
.guest-line {
  display: block;
  margin: 4px 0;
  color: #41566a;
  font-size: 14px;
  line-height: 1.5;
}
.guest-button {
  margin: 8px 0;
  min-height: 44px;
  padding: 6px 12px;
  color: #174b73;
  background: #ffffff;
  font-size: 15px;
  line-height: 1.8;
}
</style>
