<script setup lang="ts">
import { ref } from 'vue'
import { demoState, logAction } from '../../sdk-state'

const pickerOptions = [
  { label: '北京', code: 'BJ' },
  { label: '上海', code: 'SH' },
  { label: '深圳', code: 'SZ' },
]
const pickerIndex = ref(0)
const selectedDate = ref('2026-12-15')
const selectedRadio = ref('option_a')
const selectedChecks = ref<string[]>(['item_1'])
const switchChecked = ref(false)
const sliderValue = ref(40)
const listItems = [
  { id: 'row-1', title: '商品卡片 A', link: '/pages/sub/sub?sku=A' },
  { id: 'row-2', title: '商品卡片 B', link: '/pages/sub/sub?sku=B' },
  { id: 'row-3', title: '商品卡片 C', link: '/pages/sub/sub?sku=C' },
]

function onInputBlur(event: { detail?: { value?: string } }) {
  logAction('input @blur', true, `value=${event.detail?.value ?? ''}`)
}

function onSensitiveBlur() {
  logAction('敏感/密码 input @blur', true, '已触发失焦（原文已脱敏，不写入日志）')
}

function onTextareaBlur(event: { detail?: { value?: string } }) {
  logAction('textarea @blur', true, `length=${(event.detail?.value ?? '').length}`)
}

function onSwitchChange(event: { detail?: { value?: boolean } }) {
  switchChecked.value = Boolean(event.detail?.value)
  logAction('switch @change', true, String(switchChecked.value))
}

function onSliderChange(event: { detail?: { value?: number } }) {
  sliderValue.value = Number(event.detail?.value ?? 0)
  logAction('slider @change', true, String(sliderValue.value))
}

function onRadioChange(event: { detail?: { value?: string } }) {
  selectedRadio.value = String(event.detail?.value ?? '')
  logAction('radio-group @change', true, selectedRadio.value)
}

function onCheckboxChange(event: { detail?: { value?: string[] } }) {
  selectedChecks.value = Array.isArray(event.detail?.value) ? event.detail.value : []
  logAction('checkbox-group @change', true, selectedChecks.value.join(', '))
}

function onPickerChange(event: { detail: { value: string | number } }) {
  const idx = Number(event.detail.value)
  if (Number.isInteger(idx) && idx >= 0 && idx < pickerOptions.length) {
    pickerIndex.value = idx
  }
  logAction('picker selector @change', true, pickerOptions[pickerIndex.value]?.label ?? '')
}

function onDateChange(event: { detail: { value: string } }) {
  selectedDate.value = event.detail.value
  logAction('picker date @change', true, selectedDate.value)
}

function onBtnIndex() {
  logAction('触发不合法 data-index 点击', true, '应产生 VIEW_CLICK 且过滤非法 index')
}

function onBtnClck() {
  logAction('触发完整属性点击 (btn1)', true, 'title=testIndex, index=1, hyperlink=https://www.growingio.com')
}

function onIgnoredClick() {
  logAction('点击 data-growing-ignore 按钮', true, '不应产生 VIEW_CLICK')
}

function onListItemTap(title: string) {
  logAction('点击列表项', true, title)
}
</script>

<template>
  <view class="container">
    <view class="card">
      <text class="status-line">本页覆盖微信 Demo Form 页及 uni-app 无埋点全部表单与点击场景</text>
      <text v-if="demoState.lastAction" class="status-line">最近操作：{{ demoState.lastAction }}</text>
    </view>

    <text class="section-title">输入框采集粒度与隐私保护</text>
    <view class="card">
      <text class="field-label">1. 无绑定事件、不设 data-growing-track（不采集）</text>
      <input id="input-1" class="field" placeholder="不采集 VIEW_CHANGE，不采集值" />

      <text class="field-label">2. 绑定 @blur、不设 data-growing-track（采事件不采值）</text>
      <input id="input-2" class="field" placeholder="采集 VIEW_CHANGE，不采集 textValue" @blur="onInputBlur" />

      <text class="field-label">3. 绑定 @blur、设 data-growing-track（采事件且采值）</text>
      <input id="input-3" class="field" data-growing-track="true" placeholder="采集 VIEW_CHANGE 与 textValue" @blur="onInputBlur" />

      <text class="field-label">4. 密码输入 + data-growing-track（采事件，永不采值）</text>
      <input id="input-password" class="field" password data-growing-track placeholder="密码内容永不上报" @blur="onSensitiveBlur" />

      <text class="field-label">5. 敏感输入 data-growing-sensitive（整条拒绝）</text>
      <input id="input-sensitive" class="field" data-growing-sensitive data-growing-track placeholder="整条事件被拦截" @blur="onSensitiveBlur" />

      <text class="field-label">6. 多行文本 textarea + data-growing-track</text>
      <textarea id="textarea-1" class="field field-textarea" data-growing-track placeholder="输入多行备注后失焦" @blur="onTextareaBlur" />
    </view>

    <text class="section-title">表单控件（VIEW_CHANGE）</text>
    <view class="card">
      <view class="row-between">
        <text>Switch（data-growing-track）</text>
        <switch id="form-switch" :checked="switchChecked" data-growing-track @change="onSwitchChange" />
      </view>

      <text class="field-label">Slider（不设 data-growing-track，采事件不采值）</text>
      <slider id="form-slider" :value="sliderValue" show-value @change="onSliderChange" />

      <text class="field-label">RadioGroup（data-growing-track）</text>
      <radio-group id="form-radio" data-growing-track @change="onRadioChange">
        <label class="choice-item"><radio value="option_a" :checked="selectedRadio === 'option_a'" />选项 A</label>
        <label class="choice-item"><radio value="option_b" :checked="selectedRadio === 'option_b'" />选项 B</label>
      </radio-group>

      <text class="field-label">CheckboxGroup（data-growing-track）</text>
      <checkbox-group id="form-checkbox" data-growing-track @change="onCheckboxChange">
        <label class="choice-item"><checkbox value="item_1" :checked="selectedChecks.includes('item_1')" />标签 1</label>
        <label class="choice-item"><checkbox value="item_2" :checked="selectedChecks.includes('item_2')" />标签 2</label>
      </checkbox-group>

      <text class="field-label">Picker selector（data-growing-track）</text>
      <picker
        id="form-picker"
        :range="pickerOptions"
        range-key="label"
        :value="pickerIndex"
        data-growing-track
        @change="onPickerChange($event)"
      >
        <view class="picker-box">当前城市：{{ pickerOptions[pickerIndex].label }}</view>
      </picker>

      <text class="field-label">Picker date（data-growing-track）</text>
      <picker id="form-date-picker" mode="date" :value="selectedDate" data-growing-track @change="onDateChange($event)">
        <view class="picker-box">当前日期：{{ selectedDate }}</view>
      </picker>
    </view>

    <text class="section-title">点击属性与忽略边界（VIEW_CLICK）</text>
    <button
      id="btn1"
      class="btn btn-primary"
      data-title="testIndex"
      data-index="1"
      data-src="https://www.growingio.com"
      @tap="onBtnClck"
    >
      触发完整属性点击（title / index / src）
    </button>
    <button id="btn-bad-index" class="btn" data-index="hello world" @tap="onBtnIndex">
      触发不合法 data-index 点击
    </button>
    <button id="btn-ignored" class="btn" data-growing-ignore @tap="onIgnoredClick">
      带 data-growing-ignore 按钮（不采集点击）
    </button>

    <text class="section-title">列表项点击（v-for + data-index）</text>
    <view class="card">
      <view
        v-for="(item, idx) in listItems"
        :key="item.id"
        :id="item.id"
        class="list-item"
        :data-title="item.title"
        :data-index="idx + 1"
        :data-src="item.link"
        @tap="onListItemTap(item.title)"
      >
        <text>{{ idx + 1 }}. {{ item.title }}</text>
        <text class="list-arrow">点击采集 →</text>
      </view>
    </view>
  </view>
</template>

<style scoped>
.field-label {
  display: block;
  margin: 10px 0 4px;
  font-size: 13px;
  color: #334155;
}

.field {
  box-sizing: border-box;
  width: 100%;
  height: 40px;
  padding: 0 10px;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  background-color: #f8fafc;
}

.field-textarea {
  height: 76px;
  padding: 8px 10px;
}

.row-between {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 6px 0;
}

.choice-item {
  display: inline-flex;
  align-items: center;
  margin-right: 16px;
  padding: 4px 0;
}

.picker-box {
  height: 40px;
  line-height: 40px;
  padding: 0 12px;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  background-color: #f8fafc;
}

.list-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 4px;
  border-bottom: 1px solid #f1f5f9;
}

.list-item:last-child {
  border-bottom: none;
}

.list-arrow {
  font-size: 12px;
  color: #64748b;
}
</style>
