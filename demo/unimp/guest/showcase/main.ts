import { createSSRApp } from 'vue'
import gdp from '@/uni_modules/gio-uniapp-autotracker/index.js'
import App from './App.vue'
import { demoState, logAction } from './sdk-state'

export function createApp() {
  const app = createSSRApp(App)

  const registered = gdp('registerPlugins', [
    { name: 'gioEventAutoTracking' },
    { name: 'gioHybridAdapter', options: { penetrateHybrid: true, transport: 'auto' } },
  ])

  const initialized = registered && gdp('init', 'gio-unimp-demo-account', 'gio-unimp-demo-source', {
    runtime: 'unimp',
    appId: '__UNI__834057E',
    uniVue: app,
    idMapping: true,
    dataCollect: true,
    debug: true,
  })

  demoState.initialized = initialized
  demoState.dataCollect = initialized
  logAction('init (runtime: unimp)', initialized, initialized ? '已接入无状态单向转发通道' : '初始化失败')

  return { app }
}
