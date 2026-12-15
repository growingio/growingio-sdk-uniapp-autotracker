import { AbilityConstant, Want } from '@kit.AbilityKit'
import window from '@ohos.window'
import { UniEntryAbility } from '@dcloudio/uni-app-runtime'
import { GrowingAnalytics } from '@growingio/analytics'
import { DemoHost } from '../DemoHost'

const MAIN_APP_ID: string = '__UNI__9A5108E'

export default class EntryAbility extends UniEntryAbility {
  constructor() { super(MAIN_APP_ID) }

  onCreate(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    super.onCreate(want, launchParam)
    DemoHost.configure(this.context)
  }

  onWindowStageCreate(stage: window.WindowStage): void {
    GrowingAnalytics.onWindowStageCreate(this, stage)
    super.onWindowStageCreate(stage)
  }

  onForeground(): void { DemoHost.foreground = true }
  onBackground(): void { DemoHost.foreground = false }
  onWindowStageDestroy(): void { DemoHost.destroy() }
}
