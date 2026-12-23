import { DemoHost } from '../DemoHost'

@Entry
@Component
struct Index {
  @State message: string = ''
  @State collecting: boolean = DemoHost.collecting
  @State writable: boolean = DemoHost.identityWrite

  private async open(followUp?: 'hide' | 'close'): Promise<void> {
    try {
      await DemoHost.open(getContext(this).resourceDir, followUp)
      this.message = '已打开测试小程序'
    } catch (_) {
      this.message = '打开失败，请检查宿主状态和 WGT'
    }
  }

  build() {
    Column({ space: 16 }) {
      Text('GrowingIO uniMP 鸿蒙宿主').fontSize(24)
      Button('打开测试小程序').onClick(() => this.open())
      Button('打开并定时隐藏').onClick(() => this.open('hide'))
      Button('打开并定时关闭').onClick(() => this.open('close'))
      Button(this.collecting ? '暂停宿主采集' : '恢复宿主采集').onClick(() => {
        this.collecting = !this.collecting
        DemoHost.setCollecting(this.collecting)
      })
      Button(this.writable ? '禁止客体修改身份' : '允许客体修改身份').onClick(() => {
        this.writable = !this.writable
        DemoHost.setIdentityWrite(this.writable)
      })
      Row({ space: 10 }) {
        Button('隐藏').onClick(() => DemoHost.hide())
        Button('显示').onClick(() => DemoHost.show())
        Button('关闭').onClick(() => DemoHost.close())
      }
      Text(this.message)
    }.width('100%').height('100%').justifyContent(FlexAlign.Center)
  }
}
