import { reactive } from 'vue'

const GUEST_APP_ID = '__UNI__834057E'
const WGT_FILE = '/static/gio-unimp-android.wgt'
const CLOSE_DELAY_MS = 15000
let unimp
let nativeHost
let openingId = null
let closingId = null
let closeTimer
let pendingClose = null
export const state = reactive({
  ready: false,
  pending: false,
  collect: true,
  identityWrite: false,
  message: '正在初始化宿主',
})

function report(message, marker) {
  state.message = message
  console.log('[GIO-UNIMP-DEMO] uniapp ' + marker)
}

async function control(operation, options = {}) {
  const reply = await new Promise(resolve => nativeHost.control(operation, options, resolve))
  if (typeof reply?.ready === 'boolean') state.ready = reply.ready
  if (typeof reply?.collect === 'boolean') state.collect = reply.collect
  if (typeof reply?.identityWrite === 'boolean') state.identityWrite = reply.identityWrite
  return reply
}

function callUniMP(method, argument) {
  return new Promise(resolve => unimp[method](argument, resolve))
}

function codeOf(result) {
  return Number.isSafeInteger(result?.code) ? result.code : 'missing'
}

export async function start() {
  if (state.ready || state.pending) return
  state.pending = true
  try {
    unimp = uni.requireNativePlugin('uniMP')
    nativeHost = uni.requireNativePlugin('GrowingIOUniMPBridge-Host')
    if (typeof unimp?.installUniMP !== 'function' || typeof unimp?.openUniMP !== 'function' ||
        typeof unimp?.closeUniMP !== 'function' || typeof nativeHost?.control !== 'function') {
      report('宿主原生模块不可用', 'missing-module')
      return
    }
    const result = await control('init')
    report(result?.code === 'ready' ? 'GrowingIO 4.5.4 已就绪' : 'GrowingIO 初始化失败',
      result?.code === 'ready' ? 'host-started' : 'host-init-failed')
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
    const requested = pendingClose
    pendingClose = null
    if (requested !== null) requestScheduledClose(requested)
  }
}

function requestScheduledClose(requested) {
  if (requested !== openingId) return
  if (state.pending) {
    pendingClose = requested
    return
  }
  void close(requested)
}

export function install() {
  return guestAction(async () => {
    const result = await callUniMP('installUniMP', { appid: GUEST_APP_ID, wgtFile: WGT_FILE })
    const code = codeOf(result)
    report(code === 0 ? '共享 .wgt 已安装' : '安装失败 ' + code, 'install-result=' + code)
  })
}

async function releaseFailedOpen(requested) {
  try {
    await control('close', { openingId: requested })
  } finally {
    await control('closed', { openingId: requested })
  }
}

export function open(scheduleClose = false) {
  return guestAction(async () => {
    const arm = await control('open')
    if (arm?.code !== 'armed' || typeof arm.openingId !== 'string') {
      const busy = arm?.code === 'busy'
      report(busy ? '已有未结束的客体' : '宿主无法开启客体', busy ? 'open-busy' : 'arm-failed')
      return
    }
    const requested = arm.openingId
    let result
    try {
      result = await callUniMP('openUniMP', {
        appid: GUEST_APP_ID,
        extraData: { growingioUniMP: { openingId: requested } },
      })
    } catch {
      await releaseFailedOpen(requested)
      report('打开客体失败', 'open-threw')
      return
    }
    const code = codeOf(result)
    if (code !== 0) {
      await releaseFailedOpen(requested)
      report('打开失败 ' + code, 'open-result=' + code)
      return
    }
    clearTimeout(closeTimer)
    closingId = null
    openingId = requested
    report('已打开客体', 'open-result=0')
    if (scheduleClose) closeTimer = setTimeout(() => requestScheduledClose(requested), CLOSE_DELAY_MS)
  })
}

export function close(requested = openingId) {
  return guestAction(async () => {
    if (requested === null || requested !== openingId) {
      report('没有待关闭的客体', 'no-opening')
      return
    }
    if (requested !== closingId) {
      const fence = await control('close', { openingId: requested })
      if (fence?.code !== 'revoked' && fence?.code !== 'opening-ended') {
        report('当前客体无法关闭', 'close-fence-failed')
        return
      }
      closingId = requested
    }
    const result = await callUniMP('closeUniMP', GUEST_APP_ID)
    const code = codeOf(result)
    if (code === 0) {
      await control('closed', { openingId: requested })
      clearTimeout(closeTimer)
      openingId = null
      closingId = null
    }
    report(code === 0 ? '客体已关闭' : '关闭失败 ' + code, 'close-result=' + code)
  })
}

export function show() {
  return guestAction(async () => {
    if (openingId === null || closingId === openingId) {
      report('没有可恢复的客体', 'no-showable-opening')
      return
    }
    if (typeof unimp.showUniMP !== 'function') {
      report('当前 UniMP 模块未提供恢复接口', 'show-unavailable')
      return
    }
    const result = await callUniMP('showUniMP', GUEST_APP_ID)
    const code = codeOf(result)
    report(code === 0 ? '已恢复客体' : '恢复失败 ' + code, 'show-result=' + code)
  })
}

async function hostAction(operation, options, success, message) {
  if (!state.ready) return
  try {
    const result = await control(operation, options)
    report(result?.code === success ? message : '宿主操作失败',
      result?.code === success ? operation + '=' + success : operation + '=failed')
  } catch {
    report('宿主操作失败', operation + '=failed')
  }
}

export const track = () => hostAction('track', {}, 'submitted', '已提交宿主测试事件')
export const flush = () => hostAction('flush', {}, 'requested', '已请求上传')
export const setHostIdentity = enabled => hostAction('host-login', { enabled }, 'ok',
  enabled ? '已请求设置宿主测试身份' : '已请求清除宿主测试身份')
export const setIdentityWrite = enabled => hostAction('identity', { enabled }, 'ok',
  enabled ? '已允许客体写入身份' : '已收回客体身份写入权限')
export const setCollect = enabled => hostAction('collect', { enabled }, 'ok',
  enabled ? '已请求开启采集' : '已请求暂停采集')
export const status = () => hostAction('status', {}, 'ok', '已读取宿主状态')
