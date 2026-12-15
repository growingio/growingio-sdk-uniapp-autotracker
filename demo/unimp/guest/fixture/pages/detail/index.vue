<script setup lang="ts">
import gdp from '@/uni_modules/gio-uniapp-autotracker/index.js'
import { buildMarker, guestStatus, reportAction } from '../../sdk-state'

function trackDetail() {
  reportAction('第二页自定义事件', gdp('track', 'unimp_android_detail', { build: buildMarker }))
}

function goBack() {
  uni.navigateBack()
}
</script>

<template>
  <view class="guest-page">
    <text class="guest-line">{{ guestStatus.initialized ? 'SDK 已初始化' : 'SDK 初始化失败' }}</text>
    <text v-if="guestStatus.action" id="detail-action" class="guest-line">{{ guestStatus.action }}</text>
    <button id="detail-custom" class="guest-button" data-growing-ignore @tap="trackDetail">发送第二页自定义事件</button>
    <button id="back-home" class="guest-button" data-growing-ignore @tap="goBack">返回首页</button>
  </view>
</template>
