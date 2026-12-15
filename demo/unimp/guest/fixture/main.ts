import { createSSRApp } from 'vue'
import gdp from '@/uni_modules/gio-uniapp-autotracker/index.js'
import App from './App.vue'
import { guestStatus } from './sdk-state'

export function createApp() {
  const app = createSSRApp(App)
  const registered = gdp('registerPlugins', [
    { name: 'gioEventAutoTracking' },
    { name: 'gioHybridAdapter', options: { penetrateHybrid: true } },
  ])
  const initialized = registered && gdp('init', 'gio-unimp-android', 'unimp-android', {
    runtime: 'unimp',
    appId: '__UNI__834057E',
    uniVue: app,
    idMapping: true,
    dataCollect: true,
  })
  guestStatus.initialized = initialized
  guestStatus.collectionEnabled = initialized
  return { app }
}
