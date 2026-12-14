<script setup>
import { onMounted, ref } from 'vue'
import { configureUniMPBridge, dispatchUniMPEvent } from '@/uni_modules/gio-unimp-bridge'

const GUEST_APP_ID = '__UNI__834057E'
const WGT_FILE = '/static/gio-unimp-guest.wgt'

const ready = ref(false)
const pending = ref(false)
const identityWrite = ref(true)
const message = ref('正在初始化宿主')
let unimp

function callUniMP(method, argument) {
  return new Promise(resolve => unimp[method](argument, resolve))
}

function initHost() {
  if (ready.value || pending.value) return
  pending.value = true
  try {
    unimp = uni.requireNativePlugin('uniMP')
    if (typeof unimp?.installUniMP !== 'function' || typeof unimp?.openUniMP !== 'function' ||
        typeof unimp?.closeUniMP !== 'function') {
      message.value = '宿主 UniMP 模块不可用'
      return
    }
    configureUniMPBridge({ [GUEST_APP_ID]: identityWrite.value })
    if (typeof unimp.onUniMPEventReceive === 'function') {
      unimp.onUniMPEventReceive((res) => {
        if (res) dispatchUniMPEvent(res.appid, res.event, res.data)
      })
    }
    ready.value = true
    message.value = 'gio-unimp-bridge 已就绪'
  } catch {
    message.value = '宿主初始化失败'
  } finally {
    pending.value = false
  }
}

async function runGuest(action) {
  if (!ready.value || pending.value) return
  pending.value = true
  try {
    await action()
  } catch {
    message.value = 'UniMP 调用失败'
  } finally {
    pending.value = false
  }
}

function installGuest() {
  runGuest(async () => {
    const res = await callUniMP('installUniMP', { appid: GUEST_APP_ID, wgtFile: WGT_FILE })
    message.value = res?.code === 0 ? '共享 .wgt 已安装' : '安装失败 ' + (res?.code ?? 'missing')
  })
}

function openGuest(followUp) {
  runGuest(async () => {
    const res = await callUniMP('openUniMP', { appid: GUEST_APP_ID })
    if (res?.code !== 0) {
      message.value = '打开失败 ' + (res?.code ?? 'missing')
      return
    }
    message.value = '已打开测试小程序'
    if (followUp === 'hide') {
      setTimeout(() => hideGuest(), 8000)
    } else if (followUp === 'close') {
      setTimeout(() => closeGuest(), 15000)
    }
  })
}

function hideGuest() {
  runGuest(async () => {
    if (typeof unimp.hideUniMP !== 'function') {
      message.value = '当前 UniMP 模块未提供隐藏接口'
      return
    }
    const res = await callUniMP('hideUniMP', GUEST_APP_ID)
    message.value = res?.code === 0 ? '已隐藏小程序' : '隐藏失败 ' + (res?.code ?? 'missing')
  })
}

function showGuest() {
  runGuest(async () => {
    if (typeof unimp.showUniMP !== 'function') {
      message.value = '当前 UniMP 模块未提供恢复接口'
      return
    }
    const res = await callUniMP('showUniMP', GUEST_APP_ID)
    message.value = res?.code === 0 ? '已恢复小程序' : '恢复失败 ' + (res?.code ?? 'missing')
  })
}

function closeGuest() {
  runGuest(async () => {
    const res = await callUniMP('closeUniMP', GUEST_APP_ID)
    message.value = res?.code === 0 ? '已关闭小程序' : '关闭失败 ' + (res?.code ?? 'missing')
  })
}

function toggleIdentityWrite() {
  identityWrite.value = !identityWrite.value
  configureUniMPBridge({ [GUEST_APP_ID]: identityWrite.value })
  message.value = identityWrite.value ? '已允许客体写入身份' : '已撤销客体身份写入'
}

function clearPermissions() {
  configureUniMPBridge(null)
  message.value = '已清空客体白名单'
}

onMounted(() => {
  initHost()
})
</script>

<template>
  <view class="controls">
    <text class="status" aria-live="polite">{{ message }}</text>
    <text class="status">客体身份写入{{ identityWrite ? '允许' : '关闭' }}</text>
    <button v-if="!ready" :disabled="pending" @tap="initHost">初始化宿主</button>
    <button :disabled="!ready || pending" @tap="installGuest">安装共享 .wgt</button>
    <button :disabled="!ready || pending" @tap="openGuest()">打开测试小程序</button>
    <button :disabled="!ready || pending" @tap="openGuest('hide')">打开并定时隐藏</button>
    <button :disabled="!ready || pending" @tap="openGuest('close')">打开并定时关闭</button>
    <button :disabled="!ready || pending" @tap="hideGuest">隐藏小程序</button>
    <button :disabled="!ready || pending" @tap="showGuest">恢复小程序</button>
    <button :disabled="!ready || pending" @tap="closeGuest">关闭小程序</button>
    <button :disabled="!ready" @tap="toggleIdentityWrite">
      {{ identityWrite ? '撤销客体身份写入' : '允许客体写入身份' }}
    </button>
    <button :disabled="!ready" @tap="clearPermissions">清空白名单</button>
  </view>
</template>

<style scoped>
.controls {
  padding: 20px;
}

.status {
  display: block;
  margin-bottom: 10px;
  font-size: 14px;
}

button {
  margin-bottom: 10px;
}
</style>
