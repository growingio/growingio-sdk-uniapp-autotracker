import { openUniMP, releaseWgtToRunPath, UniMP } from '@dcloudio/uni-app-runtime'
import { collector } from './Collector'
import { GrowingAnalytics, GrowingConfig, GrowingUniAppPlugin } from '@growingio/analytics'

const guest: string = '__UNI__834057E'

export class DemoHost {
  static foreground: boolean = false
  private static mp?: UniMP
  private static staging: boolean = false
  private static revision: number = 0

  static identityWrite: boolean = true
  static collecting: boolean = true

  static configure(context: Context): void {
    const config = new GrowingConfig().NewSaaS('gio-unimp-android', 'unimp-android', 'growing.unimp', collector)
    config.idMappingEnabled = true
    config.compressEnabled = false
    config.encryptEnabled = false
    config.useProtobuf = false
    config.dataUploadInterval = 5
    GrowingAnalytics.start(context, config)
    GrowingUniAppPlugin.configure(new Map<string, boolean>([[guest, DemoHost.identityWrite]]))
  }

  static setIdentityWrite(enabled: boolean): void {
    DemoHost.identityWrite = enabled
    GrowingUniAppPlugin.configure(new Map<string, boolean>([[guest, enabled]]))
  }

  static setCollecting(enabled: boolean): void {
    DemoHost.collecting = enabled
    GrowingAnalytics.setDataCollectionEnabled(enabled)
  }

  static recordControl(): void {
    GrowingAnalytics.track('uni_mp_host_control', { fixture: 'harmony' })
  }

  static close(): void { DemoHost.mp?.close() }
  static hide(): void { DemoHost.mp?.hide() }
  static show(): void { DemoHost.mp?.show() }

  static async open(resourceDir: string, followUp?: 'hide' | 'close'): Promise<void> {
    if (DemoHost.staging || DemoHost.mp?.isRunning()) throw new Error('小程序正在运行')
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
      const mp: UniMP = openUniMP(guest) as UniMP
      mp.on('uniMPEvent', (event: string, data: Object, _notify: (reply: string) => void) => {
        GrowingUniAppPlugin.onUniMPEvent(mp.appId, event, data)
      })
      mp.on('close', () => {
        if (DemoHost.mp === mp) DemoHost.mp = undefined
      })
      DemoHost.mp = mp
      if (followUp !== undefined) {
        setTimeout(() => {
          if (DemoHost.mp !== mp || !mp.isRunning()) return
          try {
            if (followUp === 'hide') mp.hide()
            else mp.close()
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
    if (DemoHost.mp?.isRunning()) DemoHost.mp.close()
    DemoHost.mp = undefined
  }
}
