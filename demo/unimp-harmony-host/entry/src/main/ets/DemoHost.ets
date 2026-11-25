import { releaseWgtToRunPath } from '@dcloudio/uni-app-runtime'
import { collector } from './Collector'
import { GrowingAnalytics, GrowingConfig } from '@growingio/analytics'
import { GrowingIOUniMPHandle, openGrowingIOUniMP } from './bridge/GrowingIOUniMP'

const guest: string = '__UNI__834057E'

export class DemoHost {
  static foreground: boolean = false
  private static handle?: GrowingIOUniMPHandle
  private static staging: boolean = false
  private static revision: number = 0

  static identityWrite: boolean = false
  static collecting: boolean = true

  static configure(context: Context): void {
    const config = new GrowingConfig().NewSaaS('gio-unimp-android', 'unimp-android', 'growing.unimp', collector)
    config.idMappingEnabled = true
    config.compressEnabled = false
    config.encryptEnabled = false
    config.useProtobuf = false
    config.dataUploadInterval = 5
    GrowingAnalytics.start(context, config)
  }

  static setIdentityWrite(enabled: boolean): void { DemoHost.identityWrite = enabled }
  static setCollecting(enabled: boolean): void {
    DemoHost.collecting = enabled
    GrowingAnalytics.setDataCollectionEnabled(enabled)
  }
  static recordControl(): void {
    GrowingAnalytics.track('uni_mp_host_control', { fixture: 'harmony' })
  }
  static close(): void { DemoHost.handle?.close() }
  static hide(): void { DemoHost.handle?.hide() }
  static show(): void { DemoHost.handle?.show() }

  static async open(resourceDir: string, followUp?: 'hide' | 'close'): Promise<void> {
    if (DemoHost.staging || DemoHost.handle?.isRunning()) throw new Error('小程序正在运行')
    DemoHost.staging = true
    const revision = DemoHost.revision
    try {
      await new Promise<void>((resolve, reject) => {
        releaseWgtToRunPath(guest, resourceDir + '/' + guest + '.wgt', (code: number, err?: Error) => {
          if (code === 1) resolve()
          else reject(err ?? new Error('WGT 解包失败'))
        })
      })
      if (revision !== DemoHost.revision || !DemoHost.foreground) throw new Error('宿主已离开前台')
      GrowingAnalytics.setLoginUserId('fixture-host', 'fixture-key')
      DemoHost.recordControl()
      const handle = openGrowingIOUniMP(guest, () => DemoHost.identityWrite, () => DemoHost.foreground, () => {
        DemoHost.handle = undefined
      })
      DemoHost.handle = handle
      if (followUp !== undefined) {
        setTimeout(() => {
          if (DemoHost.handle !== handle || !handle.isRunning()) return
          try {
            if (followUp === 'hide') handle.hide()
            else handle.close()
          } catch (_) {
            console.warn('[GIO-UNIMP-HOST] scheduled-window-operation-failed')
          }
        }, followUp === 'hide' ? 8000 : 15000)
      }
    } finally {
      DemoHost.staging = false
    }
  }

  static destroy(): void {
    DemoHost.revision++
    DemoHost.foreground = false
    if (DemoHost.handle?.isRunning()) DemoHost.handle.close()
  }
}
