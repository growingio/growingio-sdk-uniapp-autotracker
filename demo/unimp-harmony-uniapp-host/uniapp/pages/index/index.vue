<script setup>
import { ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'

const opening = ref(false)
const collecting = ref(true)
const identityWrite = ref(false)
const message = ref('')

function host() {
  const control = uni.requireNativePlugin('GrowingIOUniMPHostDemo')
  if (!control) throw new Error('宿主原生模块未加载')
  return control
}

onShow(() => {
  try {
    const policy = JSON.parse(host().getPolicy())
    collecting.value = policy.collecting
    identityWrite.value = policy.identityWrite
  } catch {
    message.value = '读取宿主采集设置失败'
  }
})

function perform(action, messageOnSuccess) {
  try {
    const result = action(host())
    message.value = result === 'ok' ? messageOnSuccess : '宿主拒绝了操作'
    return result === 'ok'
  } catch {
    message.value = '宿主操作失败'
    return false
  }
}

function openGuest(method) {
  if (opening.value) return
  opening.value = true
  try {
    host()[method](result => {
      opening.value = false
      message.value = result === 'ok' ? '已打开测试小程序' : '打开失败，请检查宿主状态和 WGT'
    })
  } catch {
    opening.value = false
    message.value = '宿主原生模块未加载'
  }
}

function toggleCollecting() {
  const enabled = !collecting.value
  if (perform(control => control.setCollecting(enabled), enabled ? '宿主采集已恢复' : '宿主采集已暂停')) collecting.value = enabled
}

function toggleIdentityWrite() {
  const enabled = !identityWrite.value
  if (perform(control => control.setIdentityWrite(enabled), enabled ? '已允许客体写身份' : '已撤销客体身份写入')) identityWrite.value = enabled
}

function hideGuest() { perform(control => control.hide(), '已请求隐藏小程序') }
function showGuest() { perform(control => control.show(), '已请求恢复小程序') }
function closeGuest() { perform(control => control.close(), '已请求关闭小程序') }
function recordHost() { perform(control => control.record(), '已提交宿主对照事件') }
</script>

<template>
  <view class="controls">
    <button :disabled="opening" @tap="openGuest('open')">打开测试小程序</button>
    <button :disabled="opening" @tap="openGuest('openThenHide')">打开并定时隐藏</button>
    <button :disabled="opening" @tap="openGuest('openThenClose')">打开并定时关闭</button>
    <button @tap="hideGuest">隐藏小程序</button>
    <button @tap="showGuest">恢复小程序</button>
    <button @tap="closeGuest">关闭小程序</button>
    <button @tap="toggleIdentityWrite">{{ identityWrite ? '撤销客体身份写入' : '允许客体写入身份' }}</button>
    <button @tap="toggleCollecting">{{ collecting ? '暂停宿主采集' : '恢复宿主采集' }}</button>
    <button @tap="recordHost">提交宿主对照事件</button>
    <text v-if="message" aria-live="polite">{{ message }}</text>
  </view>
</template>

<style scoped>
.controls {
  padding: 20px;
}

button {
  margin-bottom: 10px;
}
</style>
