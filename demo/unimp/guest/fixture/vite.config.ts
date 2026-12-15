import { defineConfig } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'

const uniPlugin = (uni as unknown as { default?: typeof uni }).default ?? uni

export default defineConfig(async () => {
  const { gioUniappAutoTrack } = await import('./uni_modules/gio-uniapp-autotracker/vite.js')
  return {
    // 验证构建开放 Android 自动交互。模板插桩须发生在 uni-app 编译之前。
    define: { __GIO_AUTOTRACK_VERIFICATION__: true },
    plugins: [gioUniappAutoTrack(), uniPlugin()],
  }
})
