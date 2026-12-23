import { reactive } from 'vue'
import gdp from '@/uni_modules/gio-uniapp-autotracker/index.js'

export interface ActionLog {
  id: number
  time: string
  action: string
  result: string
  detail?: string
}

const MAX_LOGS = 60
let nextLogId = 1

export const demoState = reactive({
  initialized: false,
  dataCollect: true,
  version: '1.0.0 (100)',
  lastAction: '',
  currentUserId: '',
  currentUserKey: '',
  logs: [] as ActionLog[],
})

function formatNow(): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
}

export function logAction(action: string, result: boolean | string | null, detail?: string): void {
  const resultText = typeof result === 'boolean' ? (result ? 'true (已接纳)' : 'false (已拒绝)') : String(result)
  const summary = detail ? `${action}: ${resultText} — ${detail}` : `${action}: ${resultText}`
  demoState.lastAction = summary
  demoState.logs.unshift({
    id: nextLogId++,
    time: formatNow(),
    action,
    result: resultText,
    detail,
  })
  if (demoState.logs.length > MAX_LOGS) {
    demoState.logs.length = MAX_LOGS
  }
  console.log(`[GIO-UNIMP-SHOWCASE] ${summary}`)
}

export function clearLogs(): void {
  demoState.logs.splice(0, demoState.logs.length)
  demoState.lastAction = '已清空日志'
}

export function toggleDataCollect(enabled: boolean): boolean {
  const ok = gdp('setOptions', { dataCollect: enabled })
  if (ok) demoState.dataCollect = enabled
  logAction(`setOptions({ dataCollect: ${enabled} })`, ok, enabled ? '恢复采集并补发当前 PAGE' : '暂停采集')
  return ok
}

export function detectBridgeChannel(): { hasHostEvent: boolean; hasNativeEvent: boolean; active: string } {
  const host = (typeof uni === 'object' && uni !== null ? uni : {}) as Record<string, unknown>
  const hasHostEvent = typeof host.sendHostEvent === 'function'
  const hasNativeEvent = typeof host.sendNativeEvent === 'function'
  const active = hasHostEvent ? 'uni.sendHostEvent' : hasNativeEvent ? 'uni.sendNativeEvent' : '不可用（非 UniMP 宿主环境）'
  return { hasHostEvent, hasNativeEvent, active }
}
