<script setup lang="ts">
import gdp from '@/uni_modules/gio-uniapp-autotracker/index.js'
import { demoState, logAction, toggleDataCollect } from '../../sdk-state'

const rawGdp = gdp as (command: string, ...args: unknown[]) => boolean | string | null

function gioSetDataCollect() {
  toggleDataCollect(!demoState.dataCollect)
}

function gioTriggerIllegalCstm() {
  const results = [
    rawGdp('track', null, null),
    rawGdp('track', '', null),
    rawGdp('track', '', {}),
    rawGdp('track', 'test-imp', { 'testcstm-no-var-1': 'hjh', 'testcstm-no-var-2': '19' }),
    rawGdp('track', { 'testcstm-no-var-1': 'hjh', 'testcstm-no-var-2': '19' }),
  ]
  logAction('触发 5 个不合法 track（预期全 false）', results.every(r => r === false), `[${results.join(', ')}]`)
}

function gioTriggerLegalCstm() {
  const results = [
    gdp('track', 'testcstm_var', {
      var_1: 12,
      var_2: 'var-2-value',
      var_3: true,
      var_4: '中文属性值',
    }),
    gdp('track', 'testcstm_no_var'),
    gdp('track', 'listAttr', {
      list_attr1: ['aaabbb', 8769.012, 0, -1333, '我是中文', null],
      list_attr2: 12345,
    }),
    gdp('track', 'purchase_demo', {
      sku: 'sku-unimp-001',
      price: 99.5,
      currency: 'CNY',
    }),
  ]
  logAction('触发 4 个合法 track', results.every(Boolean), `[${results.join(', ')}]`)
}

function gioTestHostManagedApis() {
  const locSet = gdp('setLocation', 31.23, 121.47)
  const locClear = gdp('clearLocation')
  const info = gdp('getGioInfo')
  logAction('宿主托管 API 校验', !locSet && !locClear && info === null, `setLocation=${locSet}, clearLocation=${locClear}, getGioInfo=${String(info)}`)
}

function gioTestInvalidOptions() {
  const bad1 = rawGdp('setOptions', { dataCollect: 'true' })
  const bad2 = rawGdp('setOptions', { dataCollect: true, extra: 1 })
  logAction('非法 setOptions 校验（预期全 false）', bad1 === false && bad2 === false, `[${bad1}, ${bad2}]`)
}

function gioEmmitHandledError() {
  try {
    throw new Error('主动触发的业务异常')
  } catch (err) {
    const ok = gdp('track', 'demo_caught_error', {
      message: err instanceof Error ? err.message : String(err),
    })
    logAction('异常捕获后上报自定义事件', ok)
  }
}

function goToSubPage() {
  uni.navigateTo({
    url: '/pages/sub/sub?from=custom&tag=unimp',
  })
}
</script>

<template>
  <view class="container">
    <view class="card">
      <text class="status-line">数据采集开关：{{ demoState.dataCollect ? '已开启 (dataCollect: true)' : '已暂停 (dataCollect: false)' }}</text>
      <text v-if="demoState.lastAction" class="status-line">最近操作：{{ demoState.lastAction }}</text>
    </view>

    <text class="section-title">采集开关（参考微信 Demo Custom 页）</text>
    <button id="btn-toggle-collect" class="btn btn-primary" data-growing-ignore @tap="gioSetDataCollect">
      {{ demoState.dataCollect ? '停止数据采集上报（setOptions false）' : '恢复数据采集上报（setOptions true）' }}
    </button>

    <text class="section-title">自定义事件（Track / CUSTOM）</text>
    <button id="btn-illegal-cstm" class="btn btn-warn" data-growing-ignore @tap="gioTriggerIllegalCstm">
      触发 5 个不合法的 Track（预期均拒绝）
    </button>
    <button id="btn-legal-cstm" class="btn btn-primary" data-growing-ignore @tap="gioTriggerLegalCstm">
      触发 4 个合法的 Track（标量 / 数组 / 无属性）
    </button>
    <button id="btn-caught-error" class="btn" data-growing-ignore @tap="gioEmmitHandledError">
      触发业务异常并上报自定义事件
    </button>

    <text class="section-title">托管模式边界与路由</text>
    <button id="btn-host-managed" class="btn" data-growing-ignore @tap="gioTestHostManagedApis">
      验证 setLocation / clearLocation / getGioInfo
    </button>
    <button id="btn-invalid-options" class="btn" data-growing-ignore @tap="gioTestInvalidOptions">
      验证非法 setOptions 拦截
    </button>
    <button id="btn-goto-sub" class="btn" @tap="goToSubPage">
      跳转二级页面（/pages/sub/sub?from=custom）
    </button>
  </view>
</template>
