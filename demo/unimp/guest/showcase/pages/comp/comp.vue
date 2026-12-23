<script setup lang="ts">
import { onLoad } from '@dcloudio/uni-app'
import { ref } from 'vue'
import GioActionCard from '../../components/gio-action-card/gio-action-card.vue'
import { demoState, logAction } from '../../sdk-state'

const queryText = ref('{}')

onLoad((query) => {
  queryText.value = JSON.stringify(query ?? {})
  logAction('comp.onLoad', true, queryText.value)
})

function goBack() {
  uni.navigateBack()
}
</script>

<template>
  <view class="container">
    <view class="card">
      <text class="status-line">本页对应微信 Demo 的组件页（components/comp），用于验证自定义组件内的无埋点点击采集。</text>
      <text class="status-line">收到的 query：{{ queryText }}</text>
      <text v-if="demoState.lastAction" class="status-line">最近操作：{{ demoState.lastAction }}</text>
    </view>

    <GioActionCard
      title="自定义组件无埋点示例"
      hint="点击下方按钮将触发组件内建探针并透传 VIEW_CLICK 至宿主。"
    />

    <button id="btn-comp-back" class="btn" @tap="goBack">返回上一页</button>
  </view>
</template>
