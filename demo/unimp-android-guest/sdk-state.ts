import { reactive } from 'vue'
import gdp, { type HybridError, type HybridReady } from '@/uni_modules/gio-uniapp-autotracker/index.js'
import { buildMarker } from './fixture-build'

export { buildMarker }
const appInfo = uni.getAppBaseInfo?.() as { bundleName?: string } | undefined
// DCloud 在鸿蒙返回 bundleName，在 Android 和 iOS 分别返回 packageName 和 bundleId。
export const guestTransport = appInfo?.bundleName ? 'uni-mp-event' : 'native-module'
export const guestStatus = reactive({
  collectionEnabled: false,
  connection: '等待宿主应答',
  binding: '等待开启标识',
  version: '',
  action: '',
})

export function reportReady({ collecting, identityBlocked, canWriteIdentity }: HybridReady) {
  if (guestTransport === 'uni-mp-event') guestStatus.binding = '宿主已确认本次开启'
  guestStatus.connection = collecting ? '桥接就绪，允许采集' : '桥接就绪，采集受限'
  console.log(`[GIO-UNIMP-GUEST] ${buildMarker} sdk.ready transport=${guestTransport} collecting=${collecting} identityBlocked=${identityBlocked} canWriteIdentity=${canWriteIdentity}`)
}

export function reportError({ phase, code, outcome }: HybridError) {
  guestStatus.connection = `桥接错误 ${code}`
  console.log(`[GIO-UNIMP-GUEST] ${buildMarker} sdk.error transport=${guestTransport} phase=${phase} code=${code} outcome=${outcome}`)
}

export function setGuestCollection(enabled: boolean): boolean {
  const accepted = gdp('setOptions', { dataCollect: enabled })
  if (accepted && guestStatus.collectionEnabled !== enabled) {
    guestStatus.collectionEnabled = enabled
    guestStatus.connection = enabled ? '等待宿主应答' : '本地采集已暂停'
  }
  return accepted
}

export function reportAction(label: string, accepted: boolean) {
  guestStatus.action = `${label} ${accepted ? '已由 SDK 接纳' : '未由 SDK 接纳'}`
}
