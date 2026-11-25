import { createSSRApp } from 'vue'
import gdp from '@/uni_modules/gio-uniapp-autotracker/index.js'
import App from './App.vue'
import { guestStatus, guestTransport, reportError, reportReady } from './sdk-state'

export function createApp() {
  const app = createSSRApp(App)
  const registered = gdp('registerPlugins', [
    { name: 'gioEventAutoTracking' },
    { name: 'gioHybridAdapter', options: {
      transport: guestTransport, penetrateHybrid: true, onReady: reportReady, onError: reportError,
    } },
  ])
  const initialized = registered && gdp('init', 'gio-unimp-android', 'unimp-android', {
    runtime: 'unimp',
    appId: '__UNI__834057E',
    uniVue: app,
    idMapping: true,
    // 首次前台由 App 先绑定真实开启标识，再打开本地采集门禁。
    dataCollect: false,
  })
  if (!initialized) guestStatus.connection = 'SDK 初始化失败'
  return { app }
}
