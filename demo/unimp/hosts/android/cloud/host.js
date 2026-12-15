import { reactive } from 'vue'
import { configureUniMPBridge, dispatchUniMPEvent } from '@/uni_modules/gio-unimp-bridge'

const GUEST_APP_ID = '__UNI__834057E'
const WGT_FILE = '/static/gio-unimp-android.wgt'
const CLOSE_DELAY_MS = 15000

let unimp
let closeTimer

export const state = reactive({
  ready: false,
  pending: false,
  identityWrite: true,
  message: '正在初始化宿主',
})

function report(message, marker) {
  state.message = message
  console.log('[GIO-UNIMP-DEMO] uniapp ' + marker)
}

function callUniMP(method, argument) {
  return new Promise(resolve => unimp[method](argument, resolve))
}

function codeOf(result) {
  return Number.isSafeInteger(result?.code) ? result.code : 'missing'
}

export function start() {
  if (state.ready || state.pending) return
  state.pending = true
  try {
    unimp = uni.requireNativePlugin('uniMP')
    if (typeof unimp?.installUniMP !== 'function' || typeof unimp?.openUniMP !== 'function' ||
        typeof unimp?.closeUniMP !== 'function') {
      report('宿主 UniMP 模块不可用', 'missing-unimp')
      return
    }
    configureUniMPBridge({ [GUEST_APP_ID]: state.identityWrite })
    if (typeof unimp.onUniMPEventReceive === 'function') {
      unimp.onUniMPEventReceive((res) => {
        if (res) dispatchUniMPEvent(res.appid, res.event, res.data)
      })
    }
    state.ready = true
    report('gio-unimp-bridge 已就绪', 'host-started')
  } catch {
    report('宿主初始化失败', 'host-init-failed')
  } finally {
    state.pending = false
  }
}

async function guestAction(action) {
  if (!state.ready || state.pending) return
  state.pending = true
  try {
    await action()
  } catch {
    report('UniMP 调用失败', 'unimp-call-failed')
  } finally {
    state.pending = false
  }
}

export function install() {
  return guestAction(async () => {
    const result = await callUniMP('installUniMP', { appid: GUEST_APP_ID, wgtFile: WGT_FILE })
    const code = codeOf(result)
    report(code === 0 ? '共享 .wgt 已安装' : '安装失败 ' + code, 'install-result=' + code)
  })
}

export function open(scheduleClose = false) {
  return guestAction(async () => {
    const result = await callUniMP('openUniMP', { appid: GUEST_APP_ID })
    const code = codeOf(result)
    if (code !== 0) {
      report('打开失败 ' + code, 'open-result=' + code)
      return
    }
    clearTimeout(closeTimer)
    report('已打开客体', 'open-result=0')
    if (scheduleClose) closeTimer = setTimeout(() => { void close() }, CLOSE_DELAY_MS)
  })
}

export function close() {
  return guestAction(async () => {
    clearTimeout(closeTimer)
    const result = await callUniMP('closeUniMP', GUEST_APP_ID)
    const code = codeOf(result)
    report(code === 0 ? '客体已关闭' : '关闭失败 ' + code, 'close-result=' + code)
  })
}

export function show() {
  return guestAction(async () => {
    if (typeof unimp.showUniMP !== 'function') {
      report('当前 UniMP 模块未提供恢复接口', 'show-unavailable')
      return
    }
    const result = await callUniMP('showUniMP', GUEST_APP_ID)
    const code = codeOf(result)
    report(code === 0 ? '已恢复客体' : '恢复失败 ' + code, 'show-result=' + code)
  })
}

export function setIdentityWrite(enabled) {
  state.identityWrite = enabled
  configureUniMPBridge({ [GUEST_APP_ID]: enabled })
  report(enabled ? '已允许客体写入身份' : '已收回客体身份写入权限', 'identity-write=' + enabled)
}

export function clearPermissions() {
  configureUniMPBridge(null)
  report('已清空客体白名单', 'permissions-cleared')
}
