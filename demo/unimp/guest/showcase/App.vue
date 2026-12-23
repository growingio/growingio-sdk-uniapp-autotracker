<script lang="ts">
import gdp from '@/uni_modules/gio-uniapp-autotracker/index.js'
import { demoState, logAction } from './sdk-state'

export default {
  onLaunch() {
    const info = uni.getAppBaseInfo?.()
    if (info?.appVersion && info?.appVersionCode) {
      demoState.version = `${info.appVersion} (${info.appVersionCode})`
    }
    const ok = gdp('track', 'appOnLaunch', { source: 'unimp_showcase' })
    logAction('App.onLaunch -> track(appOnLaunch)', ok)
  },
  onShow() {
    const ok = gdp('track', 'appOnShow', { source: 'unimp_showcase' })
    logAction('App.onShow -> track(appOnShow)', ok)
  },
}
</script>

<style>
page {
  color: #1e293b;
  background-color: #f4f7fa;
  font-size: 14px;
}

.container {
  padding: 16px 14px 32px;
}

.section-title {
  display: block;
  margin: 18px 0 8px;
  font-size: 15px;
  font-weight: 600;
  color: #0f172a;
}

.card {
  margin-bottom: 12px;
  padding: 12px;
  background-color: #ffffff;
  border-radius: 8px;
  border: 1px solid #e2e8f0;
}

.status-line {
  display: block;
  margin: 3px 0;
  color: #475569;
  font-size: 13px;
  line-height: 1.5;
}

.btn {
  margin: 8px 0;
  min-height: 42px;
  line-height: 42px;
  font-size: 14px;
  color: #0f172a;
  background-color: #ffffff;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
}

.btn-primary {
  color: #ffffff;
  background-color: #1d4ed8;
  border-color: #1d4ed8;
}

.btn-warn {
  color: #b91c1c;
  background-color: #fef2f2;
  border-color: #fecaca;
}
</style>
