<script setup>
import { close, flush, install, open, setCollect, setHostIdentity, setIdentityWrite, show, start, state, status, track } from '../../host.js'
</script>

<template>
  <view class="page">
    <text class="status" selectable>{{ state.message }}</text>
    <text class="status">采集{{ state.collect ? '开启' : '暂停' }} · 客体身份写入{{ state.identityWrite ? '允许' : '关闭' }}</text>
    <button v-if="!state.ready" :disabled="state.pending" @tap="start">初始化宿主</button>
    <button :disabled="!state.ready || state.pending" @tap="install">安装共享 .wgt</button>
    <button :disabled="!state.ready || state.pending" @tap="open(false)">打开客体</button>
    <button :disabled="!state.ready || state.pending" @tap="open(true)">打开并定时关闭</button>
    <button :disabled="!state.ready || state.pending" @tap="show">恢复已打开的客体</button>
    <button :disabled="!state.ready || state.pending" @tap="close()">宿主发起关闭</button>
    <button :disabled="!state.ready" @tap="track">记录宿主事件</button>
    <view class="row">
      <button :disabled="!state.ready" @tap="setHostIdentity(true)">设置宿主测试身份</button>
      <button :disabled="!state.ready" @tap="setHostIdentity(false)">清除宿主测试身份</button>
    </view>
    <view class="row">
      <button :disabled="!state.ready" @tap="setIdentityWrite(!state.identityWrite)">
        {{ state.identityWrite ? '关闭客体身份写入' : '开启客体身份写入' }}
      </button>
      <button :disabled="!state.ready" @tap="setCollect(!state.collect)">{{ state.collect ? '暂停采集' : '开启采集' }}</button>
    </view>
    <view class="row">
      <button :disabled="!state.ready" @tap="flush">触发上传</button>
      <button :disabled="!state.ready" @tap="status">读取宿主状态</button>
    </view>
  </view>
</template>

<style scoped>
.page { padding: 14px; }
.status { display: block; margin-bottom: 8px; font-size: 14px; }
.row { display: flex; gap: 8px; }
.row button { flex: 1; }
button { margin: 4px 0; font-size: 13px; line-height: 34px; }
</style>
