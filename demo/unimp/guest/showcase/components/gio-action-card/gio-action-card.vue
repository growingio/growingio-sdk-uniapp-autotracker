<script setup lang="ts">
import { logAction } from '../../sdk-state'

defineProps<{
  title: string
  hint?: string
}>()

function onComponentTap() {
  logAction('自定义组件内点击 (gio-action-card)', true, '应产生 VIEW_CLICK (comp-btn#onComponentTap)')
}
</script>

<template>
  <view class="card">
    <text class="section-title" style="margin-top: 0">{{ title }}</text>
    <text v-if="hint" class="status-line">{{ hint }}</text>
    <button
      id="comp-btn"
      class="btn"
      data-title="组件内部按钮"
      data-index="1"
      @tap="onComponentTap"
    >
      自定义组件内部自动点击按钮
    </button>
  </view>
</template>
