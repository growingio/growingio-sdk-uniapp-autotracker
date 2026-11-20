<script setup lang="ts">
import { ref } from 'vue'
import gdp from '@/uni_modules/gio-uniapp-autotracker/index.js'
import { buildMarker, guestStatus, reportAction, setGuestCollection } from '../../sdk-state'

const pickerOptions = [{ label: '联调甲' }, { label: '联调乙' }]
const pickerIndex = ref(0)

function trackFirst() {
  reportAction('首页自定义事件', gdp('track', 'unimp_android_first', { build: buildMarker }))
}

function trackAfterIdentity(accepted: boolean, label: string, eventName: string) {
  if (!accepted) {
    reportAction(label, false)
    return
  }
  reportAction(label, gdp('track', eventName, { build: buildMarker }))
}

function signInA() {
  trackAfterIdentity(gdp('setUserId', 'unimp-user-a', 'unimp-user-key-a'), '登录 A 并发送事件', 'unimp_android_after_login_a')
}

function switchToB() {
  trackAfterIdentity(gdp('setUserId', 'unimp-user-b', 'unimp-user-key-b'), '切换 B 并发送事件', 'unimp_android_after_switch_b')
}

function clearIdentity() {
  trackAfterIdentity(gdp('clearUserId'), '清除登录并发送事件', 'unimp_android_after_clear')
}

function writeUserAttributes() {
  reportAction('用户属性', gdp('setUserAttributes', { demo_stage: 'android_guest', demo_plan: 'unimp' }))
}

function openDetail() {
  uni.navigateTo({ url: '/pages/detail/index?from=home' })
}

function sampleClick() {
  guestStatus.action = '已点击自动点击样例'
}

function completeInput() {
  guestStatus.action = '已完成演示输入'
}

function sampleSwitch() {
  guestStatus.action = '已切换演示开关'
}

function samplePicker(event: { detail: { value: string | number } }) {
  const index = Number(event.detail.value)
  if (Number.isInteger(index) && index >= 0 && index < pickerOptions.length) pickerIndex.value = index
  guestStatus.action = '已确认选择器选项'
}

function stopCollection() {
  reportAction('暂停采集', setGuestCollection(false))
}

function resumeCollection() {
  reportAction('恢复采集', setGuestCollection(true))
}

function trackCollectionProbe() {
  reportAction('采集门禁探针', gdp('track', 'unimp_android_collection_probe', { build: buildMarker }))
}
</script>

<template>
  <view class="guest-page">
    <text id="build-marker" class="guest-line">{{ buildMarker }}</text>
    <text v-if="guestStatus.version" class="guest-line">版本 {{ guestStatus.version }}</text>
    <text id="guest-binding" class="guest-line">{{ guestStatus.binding }}</text>
    <text id="guest-connection" class="guest-line">{{ guestStatus.connection }}</text>
    <text v-if="guestStatus.action" id="last-action" class="guest-line">{{ guestStatus.action }}</text>

    <text class="guest-heading">页面与身份</text>
    <button id="first-custom" class="guest-button" data-growing-ignore @tap="trackFirst">发送首页自定义事件</button>
    <button id="login-a" class="guest-button" data-growing-ignore @tap="signInA">登录 A 并发送事件</button>
    <button id="switch-b" class="guest-button" data-growing-ignore @tap="switchToB">切换 B 并发送事件</button>
    <button id="clear-user" class="guest-button" data-growing-ignore @tap="clearIdentity">清除登录并发送事件</button>
    <button id="user-attributes" class="guest-button" data-growing-ignore @tap="writeUserAttributes">提交用户属性</button>
    <button id="open-detail" class="guest-button" data-growing-ignore @tap="openDetail">进入第二页</button>

    <text class="guest-heading">自动交互</text>
    <button id="auto-click" class="guest-button" @tap="sampleClick">自动点击样例</button>
    <view class="guest-switch">
      <text>自动变化样例</text>
      <switch id="auto-switch" data-growing-track @change="sampleSwitch" />
    </view>
    <picker id="auto-picker" :range="pickerOptions" range-key="label" :value="pickerIndex" data-growing-track @change="samplePicker($event)">
      <view class="guest-button guest-picker">选择器 {{ pickerOptions[pickerIndex].label }}</view>
    </picker>
    <input id="auto-input" class="guest-field" data-growing-track placeholder="演示文本，输入后离开" @blur="completeInput" />
    <input id="auto-password" class="guest-field" password data-growing-track placeholder="演示密码，值保密" @blur="completeInput" />
    <input id="auto-sensitive" class="guest-field" password data-growing-sensitive data-growing-track placeholder="敏感密码，整条忽略" @blur="completeInput" />

    <text class="guest-heading">本地采集门禁</text>
    <text class="guest-line">{{ guestStatus.collectionEnabled ? '本地采集开启' : '本地采集关闭' }}</text>
    <button id="collection-off" class="guest-button" data-growing-ignore @tap="stopCollection">暂停采集</button>
    <button id="collection-on" class="guest-button" data-growing-ignore @tap="resumeCollection">恢复采集</button>
    <button id="collection-probe" class="guest-button" data-growing-ignore @tap="trackCollectionProbe">发送采集门禁探针</button>
  </view>
</template>

<style scoped>
.guest-switch,
.guest-picker,
.guest-field {
  box-sizing: border-box;
  border: 1px solid #d2e0e9;
  border-radius: 5px;
}
.guest-switch {
  display: flex;
  justify-content: space-between;
  align-items: center;
  min-height: 44px;
  padding: 6px 12px;
  background: #ffffff;
  font-size: 15px;
}
.guest-picker {
  text-align: center;
}
.guest-field {
  height: 44px;
  margin: 8px 0;
  padding: 0 12px;
  background: #ffffff;
  font-size: 15px;
}
</style>
