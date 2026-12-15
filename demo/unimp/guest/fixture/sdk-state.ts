import { reactive } from 'vue'
import gdp from '@/uni_modules/gio-uniapp-autotracker/index.js'
import { buildMarker } from './fixture-build'

export { buildMarker }

export const guestStatus = reactive({
  initialized: false,
  collectionEnabled: false,
  version: '',
  action: '',
})

export function setGuestCollection(enabled: boolean): boolean {
  const accepted = gdp('setOptions', { dataCollect: enabled })
  if (accepted) guestStatus.collectionEnabled = enabled
  return accepted
}

export function reportAction(label: string, accepted: boolean) {
  guestStatus.action = `${label} ${accepted ? '已由 SDK 接纳' : '未由 SDK 接纳'}`
}
