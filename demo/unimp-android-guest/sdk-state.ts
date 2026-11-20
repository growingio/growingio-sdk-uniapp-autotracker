import { reactive } from 'vue'
import gdp, { type HybridError, type HybridReady } from '@/uni_modules/gio-uniapp-autotracker/index.js'

export const buildMarker = 'GIO-UNIMP-ANDROID-20261120-B01'
export const guestStatus = reactive({
  collectionEnabled: false,
  connection: '等待宿主应答',
  binding: '等待开启标识',
  version: '',
  action: '',
})

export function reportReady({ collecting, identityBlocked, canWriteIdentity }: HybridReady) {
  guestStatus.connection = collecting ? '桥接就绪，允许采集' : '桥接就绪，采集受限'
  console.log(`[GIO-UNIMP-GUEST] ${buildMarker} sdk.ready transport=native-module collecting=${collecting} identityBlocked=${identityBlocked} canWriteIdentity=${canWriteIdentity}`)
}

export function reportError({ phase, code, outcome }: HybridError) {
  guestStatus.connection = `桥接错误 ${code}`
  console.log(`[GIO-UNIMP-GUEST] ${buildMarker} sdk.error transport=native-module phase=${phase} code=${code} outcome=${outcome}`)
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
