<script setup lang="ts">
import { onHide, onShow, onUnload } from '@dcloudio/uni-app'
import { ref } from 'vue'
import gdp from '@/uni_modules/gio-uniapp-autotracker/index.js'
import { demoState, logAction } from '../../sdk-state'

const rawGdp = gdp as (command: string, ...args: unknown[]) => boolean | string | null
const swiperItems = ['轮播图 1', '轮播图 2', '轮播图 3']
const titleTimerActive = ref(false)
let titleTimer: ReturnType<typeof setTimeout> | null = null

function clearTitleTimer() {
  if (titleTimer !== null) {
    clearTimeout(titleTimer)
    titleTimer = null
  }
  titleTimerActive.value = false
}

onShow(() => {
  const ok = gdp('track', 'userPageshow', { page: 'user' })
  logAction('user.onShow -> track(userPageshow)', ok)
})

onHide(clearTitleTimer)
onUnload(clearTitleTimer)

function gioSetUserId() {
  const userId = `unimp_user_${Date.now()}`
  const ok = gdp('setUserId', userId)
  if (ok) {
    demoState.currentUserId = userId
    demoState.currentUserKey = ''
  }
  logAction('setUserId(userId)', ok, userId)
}

function gioSetUserIdUserKey() {
  const userId = `unimp_user_${Date.now()}`
  const userKey = 'email'
  const ok = gdp('setUserId', userId, userKey)
  if (ok) {
    demoState.currentUserId = userId
    demoState.currentUserKey = userKey
  }
  logAction('setUserId(userId, userKey)', ok, `${userId} / ${userKey}`)
}

function gioClearUserId() {
  const ok = gdp('clearUserId')
  if (ok) {
    demoState.currentUserId = ''
    demoState.currentUserKey = ''
  }
  logAction('clearUserId()', ok)
}

function gioSetUserAttributes() {
  // 边界非法参数校验（均应安全返回 false）
  const badResults = [
    rawGdp('setUserAttributes', null),
    rawGdp('setUserAttributes', ''),
    rawGdp('setUserAttributes', {}),
    rawGdp('setUserAttributes', 'invalid_string'),
  ]
  // 合法用户属性
  const ok = gdp('setUserAttributes', {
    vstr_unimp_key_1: 'vatr_unimp_value_1',
    vstr_unimp_key_2: 'vatr_unimp_value_2',
    vstr_unimp_level: 3,
    vstr_unimp_vip: true,
    vstr_unimp_key_list: ['ccdd', 1234],
  })
  logAction('setUserAttributes', ok, `非法用例返回 [${badResults.join(', ')}]`)
}

function gioIdentify() {
  // UniMP 托管模式下设备 ID 由原生宿主管理，identify 应返回 false
  const ok = gdp('identify', `openId-${Date.now()}`)
  logAction('identify (宿主托管，预期 false)', ok)
}

function scheduleDynamicTitle() {
  if (titleTimer !== null) clearTimeout(titleTimer)
  titleTimerActive.value = true
  logAction('setNavigationBarTitle', true, '3 秒后动态更新标题')
  titleTimer = setTimeout(() => {
    titleTimerActive.value = false
    uni.setNavigationBarTitle({
      title: `动态标题 ${new Date().getSeconds()}s`,
      success: () => {
        logAction('setNavigationBarTitle.success', true, '已同步更新当前页标题快照')
      },
    })
  }, 3000)
}

function onNavigatorTap() {
  logAction('navigator 点击跳转二级页', true)
}

function gotoComp() {
  uni.navigateTo({
    url: '/pages/comp/comp?a=1&b=2&utm_source=1111',
  })
}

function onSwiperAutoChange(event: { detail: { current: number; source?: string } }) {
  logAction('swiper 自动轮播 change', true, `current=${event.detail.current}, source=${event.detail.source ?? ''}`)
}

function onSwiperManualChange(event: { detail: { current: number; source?: string } }) {
  logAction('swiper 手动切换 change', true, `current=${event.detail.current}, source=${event.detail.source ?? ''}`)
}
</script>

<template>
  <view class="container">
    <view class="card">
      <text class="status-line">SDK 状态：{{ demoState.initialized ? '已初始化 (runtime: unimp)' : '初始化失败' }}</text>
      <text class="status-line">当前采集：{{ demoState.dataCollect ? '开启' : '暂停' }}</text>
      <text class="status-line">当前登录：{{ demoState.currentUserId || '未登录' }}{{ demoState.currentUserKey ? ` (${demoState.currentUserKey})` : '' }}</text>
      <text v-if="demoState.lastAction" class="status-line">最近操作：{{ demoState.lastAction }}</text>
    </view>

    <text class="section-title">用户身份与属性（参考微信 Demo User 页）</text>
    <button id="btn-set-user-id" class="btn btn-primary" data-growing-ignore @tap="gioSetUserId">
      设置/切换登录用户 ID（setUserId）
    </button>
    <button id="btn-set-user-id-key" class="btn btn-primary" data-growing-ignore @tap="gioSetUserIdUserKey">
      设置/切换登录用户 ID + Key（setUserId, key）
    </button>
    <button id="btn-clear-user-id" class="btn" data-growing-ignore @tap="gioClearUserId">
      清除登录用户 ID（clearUserId）
    </button>
    <button id="testxpath" class="btn" @tap="gioSetUserAttributes">
      设置登录用户属性（setUserAttributes + 按钮自动点击）
    </button>
    <button id="btn-identify" class="btn" data-growing-ignore @tap="gioIdentify">
      调用 identify（验证 UniMP 返回 false）
    </button>

    <text class="section-title">页面标题与路由跳转</text>
    <button id="btn-dynamic-title" class="btn" data-growing-ignore @tap="scheduleDynamicTitle">
      {{ titleTimerActive ? '3 秒后更新标题中...' : '3 秒后动态修改导航栏标题' }}
    </button>
    <navigator
      id="nav-sub"
      class="btn"
      style="text-align: center"
      url="/pages/sub/sub?aaa=weferdgs&bbb=qwefd1&name=中文测试&utm_source=987654321"
      data-src="/pages/sub/sub?aaa=weferdgs&bbb=qwefd1&name=中文测试&utm_source=987654321"
      @tap="onNavigatorTap"
    >
      跳转到二级页面（带中文 query 与 data-src）
    </navigator>
    <button id="btn-goto-comp" class="btn" @tap="gotoComp">
      跳转到组件页（/pages/comp/comp?a=1&b=2）
    </button>

    <text class="section-title">轮播图（自动轮播忽略 vs 手动切换采集）</text>
    <view class="card">
      <text class="status-line">自动轮播（autoplay 默认忽略上报）：</text>
      <swiper
        id="swiper-autoplay"
        class="demo-swiper"
        indicator-dots
        autoplay
        :interval="3000"
        @change="onSwiperAutoChange"
      >
        <swiper-item v-for="(item, idx) in swiperItems" :key="item">
          <view class="swiper-slide" :class="`slide-${idx}`">{{ item }}</view>
        </swiper-item>
      </swiper>
      <text class="status-line" style="margin-top: 10px">手动滑动（data-growing-track 采集选中下标）：</text>
      <swiper
        id="swiper-manual"
        class="demo-swiper"
        indicator-dots
        data-growing-track
        @change="onSwiperManualChange"
      >
        <swiper-item v-for="(item, idx) in swiperItems" :key="`m-${item}`">
          <view class="swiper-slide" :class="`slide-${idx}`">手动 {{ item }}</view>
        </swiper-item>
      </swiper>
    </view>
  </view>
</template>

<style scoped>
.demo-swiper {
  height: 96px;
  margin-top: 6px;
  border-radius: 6px;
  overflow: hidden;
}

.swiper-slide {
  height: 96px;
  line-height: 96px;
  text-align: center;
  color: #ffffff;
  font-size: 16px;
  font-weight: 600;
}

.slide-0 { background-color: #2563eb; }
.slide-1 { background-color: #0d9488; }
.slide-2 { background-color: #7c3aed; }
</style>
