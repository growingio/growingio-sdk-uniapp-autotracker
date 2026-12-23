<script setup lang="ts">
import { onLoad, onShow, onUnload } from '@dcloudio/uni-app'
import { ref } from 'vue'
import gdp from '@/uni_modules/gio-uniapp-autotracker/index.js'
import { demoState, logAction } from '../../sdk-state'

const routeQuery = ref('')

onLoad((query) => {
  routeQuery.value = JSON.stringify(query ?? {})
  logAction('sub.onLoad', true, routeQuery.value)
})

onShow(() => {
  const ok = gdp('track', 'subPageShow', { query: routeQuery.value })
  logAction('sub.onShow -> track(subPageShow)', ok)
})

onUnload(() => {
  const ok = gdp('track', 'subPageUnload')
  logAction('sub.onUnload -> track(subPageUnload)', ok)
})

function sendSubEvent() {
  const ok = gdp('track', 'sub_custom_event', { query: routeQuery.value })
  logAction('二级页自定义事件', ok)
}

function goBack() {
  uni.navigateBack()
}
</script>

<template>
  <view class="container">
    <view class="card">
      <text class="status-line">本页对应微信 Demo 二级承接页（h5），用于验证页面跳转 query、referralPage 与返回生命周期。</text>
      <text class="status-line">收到的 query：{{ routeQuery || '{}' }}</text>
      <text v-if="demoState.lastAction" class="status-line">最近操作：{{ demoState.lastAction }}</text>
    </view>

    <button id="btn-sub-event" class="btn btn-primary" data-growing-ignore @tap="sendSubEvent">
      发送二级页自定义事件
    </button>
    <button id="btn-sub-back" class="btn" @tap="goBack">
      返回上一页
    </button>
  </view>
</template>
