import { AbilityConstant, Want } from '@kit.AbilityKit'
import window from '@ohos.window'
import { UniEntryAbility, getCurrentMP, registerModule } from '@dcloudio/uni-app-runtime'
import { GrowingAnalytics } from '@growingio/analytics'
import { DemoHost } from '../DemoHost'

const MAIN_APP_ID: string = '__UNI__9A5108E'

interface DemoPolicy {
  collecting: boolean
  identityWrite: boolean
}

function isMainApp(): boolean {
  const source = getCurrentMP()
  return source?.isMain === true && source.appId === MAIN_APP_ID
}

function onlyMainApp(action: () => void): string {
  if (!isMainApp()) return 'denied'
  try {
    action()
    return 'ok'
  } catch {
    return 'failed'
  }
}

function openGuest(resourceDir: string, done: (result: string) => void, followUp?: 'hide' | 'close'): void {
  if (!isMainApp()) { done('denied'); return }
  DemoHost.open(resourceDir, followUp).then(() => done('ok'), () => done('failed'))
}

export default class EntryAbility extends UniEntryAbility {
  constructor() { super(MAIN_APP_ID) }

  onCreate(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    super.onCreate(want, launchParam)
    DemoHost.configure(this.context)
    const resourceDir = this.context.resourceDir
    registerModule('GrowingIOUniMPHostDemo', {
      open: (done: (result: string) => void): void => openGuest(resourceDir, done),
      openThenHide: (done: (result: string) => void): void => openGuest(resourceDir, done, 'hide'),
      openThenClose: (done: (result: string) => void): void => openGuest(resourceDir, done, 'close'),
      hide: (): string => onlyMainApp(() => DemoHost.hide()),
      show: (): string => onlyMainApp(() => DemoHost.show()),
      close: (): string => onlyMainApp(() => DemoHost.close()),
      getPolicy: (): string => {
        if (!isMainApp()) return 'denied'
        const policy: DemoPolicy = { collecting: DemoHost.collecting, identityWrite: DemoHost.identityWrite }
        return JSON.stringify(policy)
      },
      setIdentityWrite: (enabled: boolean): string => onlyMainApp(() => DemoHost.setIdentityWrite(enabled === true)),
      setCollecting: (enabled: boolean): string => onlyMainApp(() => DemoHost.setCollecting(enabled === true)),
      record: (): string => onlyMainApp(() => DemoHost.recordControl())
    } as ESObject)
  }

  onWindowStageCreate(stage: window.WindowStage): void {
    GrowingAnalytics.onWindowStageCreate(this, stage)
    super.onWindowStageCreate(stage)
  }

  onForeground(): void { DemoHost.foreground = true }
  onBackground(): void { DemoHost.foreground = false }
  onWindowStageDestroy(): void { DemoHost.destroy() }
}
