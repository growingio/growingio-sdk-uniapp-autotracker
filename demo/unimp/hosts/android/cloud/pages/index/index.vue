<script setup>
import { clearPermissions, close, install, open, setIdentityWrite, show, start, state } from '../../host.js'
</script>

<template>
  <view class="page">
    <text class="status" selectable>{{ state.message }}</text>
    <text class="status">客体身份写入{{ state.identityWrite ? '允许' : '关闭' }}</text>
    <button v-if="!state.ready" :disabled="state.pending" @tap="start">初始化宿主</button>
    <button :disabled="!state.ready || state.pending" @tap="install">安装共享 .wgt</button>
    <button :disabled="!state.ready || state.pending" @tap="open(false)">打开客体</button>
    <button :disabled="!state.ready || state.pending" @tap="open(true)">打开并定时关闭</button>
    <button :disabled="!state.ready || state.pending" @tap="show">恢复已打开的客体</button>
    <button :disabled="!state.ready || state.pending" @tap="close">宿主发起关闭</button>
    <view class="row">
      <button :disabled="!state.ready" @tap="setIdentityWrite(!state.identityWrite)">
        {{ state.identityWrite ? '关闭客体身份写入' : '开启客体身份写入' }}
      </button>
      <button :disabled="!state.ready" @tap="clearPermissions">清空白名单</button>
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
