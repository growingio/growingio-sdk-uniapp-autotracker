<script lang="ts">
import { buildMarker, guestStatus } from './sdk-state'

export default {
  onLaunch() {
    const version = uni.getAppBaseInfo?.()
    if (version?.appVersion && version.appVersionCode) {
      guestStatus.version = `${version.appVersion} (${version.appVersionCode})`
    }
    console.log(`[GIO-UNIMP-GUEST] ${buildMarker} app.launch version=${guestStatus.version}`)
  },
}
</script>

<style>
page {
  color: #182b3b;
  background: #f4f7fa;
}
.guest-page {
  padding: 20px 16px 32px;
}
.guest-heading {
  display: block;
  margin: 20px 0 8px;
  font-size: 18px;
  font-weight: 600;
}
.guest-line {
  display: block;
  margin: 4px 0;
  color: #41566a;
  font-size: 14px;
  line-height: 1.5;
}
.guest-button {
  margin: 8px 0;
  min-height: 44px;
  padding: 6px 12px;
  color: #174b73;
  background: #ffffff;
  font-size: 15px;
  line-height: 1.8;
}
</style>
