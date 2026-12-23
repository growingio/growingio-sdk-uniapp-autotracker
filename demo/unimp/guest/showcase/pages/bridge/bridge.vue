<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { reactive } from 'vue'
import gdp from '@/uni_modules/gio-uniapp-autotracker/index.js'
import { clearLogs, demoState, detectBridgeChannel, logAction } from '../../sdk-state'

const channel = reactive(detectBridgeChannel())

onShow(() => {
  Object.assign(channel, detectBridgeChannel())
})

function sendOversizedEvent() {
  // 构造超过 256 KB UTF-8 的属性，验证传输层安全拦截且不影响后续事件
  const hugeAttrs = Object.fromEntries(
    Array.from({ length: 100 }, (_, i) => [`k_${i}`, '中'.repeat(1000)]),
  )
  const dropped = gdp('track', 'unimp_oversized_probe', hugeAttrs)
  const recovered = gdp('track', 'unimp_after_oversized', { ok: true })
  logAction('256 KB 超限拦截 + 后续恢复测试', !dropped && recovered, `超限=${dropped}, 后续=${recovered}`)
}

function checkGioInfo() {
  const info = gdp('getGioInfo')
  logAction('getGioInfo() (UniMP 托管模式预期 null)', info === null, `返回=${String(info)}`)
}

function refreshChannel() {
  Object.assign(channel, detectBridgeChannel())
  logAction('重新探测宿主桥接通道', true, channel.active)
}
</script>

<template>
  <view class="container">
    <text class="section-title" style="margin-top: 0">UniMP 宿主透传通道状态</text>
    <view class="card">
      <text class="status-line">协议事件名：__gio_unimp_bridge__</text>
      <text class="status-line">当前生效通道：{{ channel.active }}</text>
      <text class="status-line">uni.sendHostEvent：{{ channel.hasHostEvent ? '可用' : '不可用' }}</text>
      <text class="status-line">uni.sendNativeEvent：{{ channel.hasNativeEvent ? '可用' : '不可用' }}</text>
      <text class="status-line">客体版本：{{ demoState.version }}</text>
      <text class="status-line">数据采集：{{ demoState.dataCollect ? '开启' : '暂停' }}</text>
    </view>

    <text class="section-title">桥接诊断与边界验证</text>
    <button id="btn-refresh-channel" class="btn" data-growing-ignore @tap="refreshChannel">
      重新探测宿主桥接通道
    </button>
    <button id="btn-oversized" class="btn btn-warn" data-growing-ignore @tap="sendOversizedEvent">
      发送 >256 KB 超限事件并验证后续恢复
    </button>
    <button id="btn-gio-info" class="btn" data-growing-ignore @tap="checkGioInfo">
      查询 getGioInfo（UniMP 托管模式说明）
    </button>

    <view class="card">
      <text class="status-line">说明：在微信小程序原生 Demo 中，Web 页通过 getGioInfo() 拼入 web-view URL 与 H5 打通；在 UniMP 托管模式下，设备与会话身份由移动端原生宿主统一维护，因此客体侧 getGioInfo() 返回 null，内嵌 H5 打通由原生宿主 SDK 负责。</text>
    </view>

    <view class="log-header">
      <text class="section-title" style="margin: 0">操作日志（最近 {{ demoState.logs.length }} 条）</text>
      <button id="btn-clear-logs" class="mini-btn" data-growing-ignore @tap="clearLogs">清空</button>
    </view>
    <view class="card">
      <text v-if="demoState.logs.length === 0" class="status-line">暂无操作记录</text>
      <view v-for="item in demoState.logs" :key="item.id" class="log-row">
        <text class="log-time">[{{ item.time }}] {{ item.action }}</text>
        <text class="log-result">{{ item.result }}{{ item.detail ? ` — ${item.detail}` : '' }}</text>
      </view>
    </view>
  </view>
</template>

<style scoped>
.log-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin: 18px 0 8px;
}

.mini-btn {
  margin: 0;
  padding: 0 12px;
  height: 28px;
  line-height: 28px;
  font-size: 12px;
}

.log-row {
  padding: 6px 0;
  border-bottom: 1px solid #f1f5f9;
}

.log-row:last-child {
  border-bottom: none;
}

.log-time {
  display: block;
  font-size: 12px;
  font-weight: 600;
  color: #0f172a;
}

.log-result {
  display: block;
  font-size: 12px;
  color: #475569;
  word-break: break-all;
}
</style>
