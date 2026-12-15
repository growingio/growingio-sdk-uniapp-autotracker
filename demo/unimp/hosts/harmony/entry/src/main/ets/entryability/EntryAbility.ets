import UIAbility from '@ohos.app.ability.UIAbility'
import window from '@ohos.window'
import { init } from '@dcloudio/uni-app-runtime'
import { GrowingAnalytics } from '@growingio/analytics'
import { DemoHost } from '../DemoHost'

export default class EntryAbility extends UIAbility {
  onCreate(): void {
    DemoHost.configure(this.context)
  }

  onWindowStageCreate(stage: window.WindowStage): void {
    init(this, stage)
    GrowingAnalytics.onWindowStageCreate(this, stage)
    stage.loadContent('pages/Index')
  }

  onForeground(): void { DemoHost.foreground = true }
  onBackground(): void { DemoHost.foreground = false }
  onWindowStageDestroy(): void { DemoHost.destroy() }
}
