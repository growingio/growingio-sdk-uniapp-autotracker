# UniMP iOS 双宿主联调示例

本目录包含 iOS 原生 UIKit 宿主（`native/`、`shared/`）与 uni-app iOS 宿主（`cloud/`）两套联调示例，共用客体 [`demo/unimp/guest/fixture`](../../guest/fixture/README.md)（或完整演示客体 [`demo/unimp/guest/showcase`](../../guest/showcase/README.md)）导出的 `__UNI__834057E` `.wgt` 包。完整跨端接入说明见 [`integrations/unimp/README.md`](../../../../integrations/unimp/README.md)。

## 1. iOS 原生宿主（`native/` & `shared/`）

- 在 `Podfile` 中引入独立可选子模块 `GrowingAnalytics/UniApp`（仅依赖 `GrowingAnalytics/TrackerCore`，无需引入 `GrowingAnalytics/Hybrid`，无需任何源码补丁）：
  ```ruby
  pod 'GrowingAnalytics/UniApp'
  ```
- 在 [`GIOUniMPDemoHost.m`](./shared/GIOUniMPDemoHost.m) 中初始化原生 `GrowingTracker`，通过 `GrowingUniAppPlugin` 配置白名单并在 `DCUniMPSDKEngineDelegate` 的 `onUniMPEventReceive:event:data:callback:` 中直接透传：
  ```objc
  #import <GrowingAnalytics/GrowingUniAppPlugin.h>

  [[GrowingUniAppPlugin sharedInstance] configureWithPermissions:@{@"__UNI__834057E": @YES}];

  - (void)onUniMPEventReceive:(NSString *)appid
                        event:(NSString *)event
                         data:(id)data
                     callback:(DCUniMPKeepAliveCallback)callback {
      [[GrowingUniAppPlugin sharedInstance] onUniMPEvent:appid event:event data:data];
  }
  ```
- 若宿主同时启用了原生无埋点（`GrowingAutotracker`），可在打开 UniMP 容器后按需对 `[DCUniMPSDKEngine getUniMPViewController].view` 设置 `growingViewIgnorePolicy = GrowingIgnoreAll`，避免宿主无埋点与客体事件重复采集。

## 2. uni-app iOS 宿主（`cloud/`）

- 将 [`integrations/unimp/uts/uni_modules/gio-unimp-bridge/`](../../../../integrations/unimp/uts/uni_modules/gio-unimp-bridge/) 复制到 `cloud/uni_modules/gio-unimp-bridge/`。
- 确保宿主原生工程已集成 `GrowingAnalytics/UniApp`。
- 在 [`cloud/pages/index/index.nvue`](./cloud/pages/index/index.nvue) 中通过 `gio-unimp-bridge` 配置白名单并将 `onUniMPEventReceive` 回调透传给 `dispatchUniMPEvent`：
  ```js
  import { configureUniMPBridge, dispatchUniMPEvent } from '@/uni_modules/gio-unimp-bridge'

  configureUniMPBridge({ '__UNI__834057E': true })
  const unimp = uni.requireNativePlugin('uniMP')
  unimp.onUniMPEventReceive((res) => {
    if (res) dispatchUniMPEvent(res.appid, res.event, res.data)
  })
  ```

## 3. 联调核对要点

1. 宿主初始化原生 GrowingAnalytics（测试项目 `gio-unimp-android`、数据源 `unimp-android`、`idMappingEnabled = YES`），可通过 `Info.plist` 的 `GIOUniMPDemoCollector` 指定联调 Collector 地址（默认 `http://127.0.0.1:18799`）。
2. 先安装共享 `.wgt`、设置宿主测试身份并提交宿主对照事件，再打开客体按 [客体操作顺序](../../guest/fixture/README.md#操作顺序) 验证 5 类事件、可信 `domain`（`__UNI__834057E`）、共享会话、身份写入开关及 JSON / Protobuf 双模式上报。
