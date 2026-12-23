# GrowingIO UniMP 宿主打通接入指南

本目录提供 UniMP（uni 小程序）与移动端宿主 GrowingIO 原生 SDK 打通的统一接入说明与 UTS 薄封装插件（`uni_modules/gio-unimp-bridge`）。

## 架构概览

新架构采用**无状态单向转发（Fire-and-Forget）**：**客体 1 处初始化 + 宿主 1 处回调透传至 `GrowingUniAppPlugin`**，覆盖原生 Android / iOS / HarmonyOS 宿主以及集成原生 GrowingIO SDK 的 uni-app 移动端宿主。

```text
UniMP 客体 (.wgt) — gio-uniapp-autotracker (runtime: 'unimp')
  └─► 自动探测 uni.sendHostEvent / uni.sendNativeEvent
        │ event = "__gio_unimp_bridge__"
        │ data  = JSON({ messageType, data })
        ▼
移动端宿主（原生回调 / uni-app 宿主经 gio-unimp-bridge UTS 插件透传）
        ▼
三端原生 SDK 独立可选模块：GrowingUniAppPlugin
  ├─ 过滤固定事件名 "__gio_unimp_bridge__"
  ├─ 校验 appId 白名单与身份写入权限（allowIdentityWrite）
  ├─ 使用可信 appId 强制覆写事件 domain，并标记场景为 UniApp
  └─ 直接进入原生 SDK 标准采集队列与用户身份模块（原生兼容 JSON / Protobuf，无需任何源码补丁）
```

核心约束：
- **默认拒绝**：宿主未调用 `configure` 或 `appId` 不在白名单内时，事件将被静默丢弃。
- **身份权限隔离**：白名单中某 `appId` 对应值为 `false` 时，仅允许普通采集事件，拒绝 `setNativeUserId`、`setNativeUserIdAndUserKey`、`clearNativeUserId` 与 `LOGIN_USER_ATTRIBUTES`。
- **零侵入与零依赖 Hybrid**：三端 `GrowingUniAppPlugin` 均作为独立可选插件维护在各端原生 SDK 中，不依赖各端 H5 Hybrid 模块；客体事件不携带 `pageShowTimestamp`，原生兼容 JSON 与 Protobuf 上报。
- **单条消息上限**：客体侧限制单条透传消息不超过 `256 KB`（UTF-8 字节数），超限直接丢弃。

---

## 一、UniMP 客体接入（`App.vue` 零侵入）

在 UniMP 客体工程的入口 `main.ts` 中完成一次注册与初始化即可，无需在 `App.vue` 编写任何桥接生命周期代码：

```ts
// main.ts
import { createSSRApp } from 'vue'
import App from './App.vue'
import gdp from 'gio-uniapp-sdk'

export function createApp() {
  const app = createSSRApp(App)
  gdp('registerPlugins', [
    { name: 'gioEventAutoTracking' },
    { name: 'gioHybridAdapter' }, // 可选：{ penetrateHybrid?: boolean, transport?: 'auto' | 'host-event' | 'native-event' }
  ])
  gdp('init', 'account-id', 'data-source-id', {
    runtime: 'unimp',
    appId: '__UNI__834057E',
    uniVue: app,
    idMapping: true,
    dataCollect: true,
  })
  return { app }
}
```

- `transport` 默认 `'auto'`：自动探测并优先调用 `uni.sendHostEvent`，否则回退 `uni.sendNativeEvent`。
- 若业务需要延后开启采集，可将初始 `dataCollect` 设为 `false`，待授权后再调用 `gdp('setOptions', { dataCollect: true })`。

---

## 二、原生移动端宿主接入

三端原生 SDK 均暴露统一语义的 `GrowingUniAppPlugin` 入口：`configure(permissions)` 配置白名单与身份写入权限（传 `null` / `nil` 清空白名单），`onUniMPEvent(appId, event, data)` 接收并转发 UniMP 通道事件。

### 1. Android 原生宿主

1. 引入独立可选模块 `:growingio-uniapp`（仅依赖 `:growingio-tracker-core`，无需引入 `:growingio-hybrid`）：
   ```gradle
   implementation "com.growingio.android:uniapp:<version>"
   ```
2. **预编译 AAR 宿主身份写入配置**：若宿主使用预编译 AAR（未通过注解处理器自动生成模块注册表）且需允许客体执行身份写入指令（`setNativeUserId`、`setNativeUserIdAndUserKey`、`clearNativeUserId` 等），请在原生 SDK 初始化配置中显式注册 `UniAppLibraryGioModule`：
   ```java
   import com.growingio.android.uniapp.UniAppLibraryGioModule;

   configuration.addPreloadComponent(new UniAppLibraryGioModule());
   ```
3. 配置白名单并在 DCloud UniMP 事件回调中直接透传：
   ```java
   import com.growingio.android.uniapp.GrowingUniAppPlugin;
   import io.dcloud.feature.sdk.DCUniMPSDK;
   import java.util.Collections;

   // key 为 UniMP appId，value 为是否允许该客体写入宿主登录身份
   GrowingUniAppPlugin.configure(Collections.singletonMap("__UNI__834057E", true));

   DCUniMPSDK.getInstance().setOnUniMPEventCallBack((appid, event, data, callback) ->
       GrowingUniAppPlugin.onUniMPEvent(appid, event, data)
   );
   ```

### 2. iOS 原生宿主

1. 引入独立可选模块（仅依赖 `GrowingTrackerCore`，无需引入 Hybrid 模块）：
   - **Swift Package Manager（推荐）**：在 Xcode Package Dependencies 中勾选 product `GrowingModule_UniApp`。
   - **CocoaPods**：在 `Podfile` 中引入：
     ```ruby
     pod 'GrowingAnalytics/UniApp'
     ```
2. 配置白名单并在 `DCUniMPSDKEngineDelegate` 中透传：
   ```objc
   #import <GrowingAnalytics/GrowingUniAppPlugin.h>

   // key 为 UniMP appId，value 为是否允许该客体写入宿主登录身份（传 nil 清空白名单）
   [[GrowingUniAppPlugin sharedInstance] configureWithPermissions:@{@"__UNI__834057E": @YES}];

   // DCUniMPSDKEngineDelegate
   - (void)onUniMPEventReceive:(NSString *)appid
                         event:(NSString *)event
                          data:(id)data
                      callback:(DCUniMPKeepAliveCallback)callback {
       [[GrowingUniAppPlugin sharedInstance] onUniMPEvent:appid event:event data:data];
   }
   ```
   > 提示：若 iOS 宿主同时启用了原生无埋点（`GrowingAutotracker`），可在打开 UniMP 容器后按需对 `[DCUniMPSDKEngine getUniMPViewController].view` 设置 `growingViewIgnorePolicy = GrowingIgnoreAll`，避免宿主原生无埋点与客体事件重复采集。

### 3. HarmonyOS 原生宿主

1. 通过 OHPM 直接依赖官方 `@growingio/analytics`（无需任何源码修改或补丁）。
2. 导入 `GrowingUniAppPlugin`，配置白名单并在 `mp.on('uniMPEvent', ...)` 回调中透传：
   ```ts
   import { GrowingUniAppPlugin } from '@growingio/analytics'

   // key 为 UniMP appId，value 为是否允许该客体写入宿主登录身份（传 null 清空白名单）
   GrowingUniAppPlugin.configure(new Map([['__UNI__834057E', true]]))

   const mp = openUniMP('__UNI__834057E')
   mp.on('uniMPEvent', (event: string, data: Object, _notify: (reply: string) => void) => {
     GrowingUniAppPlugin.onUniMPEvent(mp.appId, event, data)
   })
   ```

---

## 三、uni-app 移动端宿主接入（`gio-unimp-bridge` UTS 插件）

对于自身为 uni-app 工程、且原生层已集成 GrowingIO 原生 SDK 的移动端宿主，直接使用本目录下的 UTS 薄封装插件 [`uts/uni_modules/gio-unimp-bridge/`](./uts/uni_modules/gio-unimp-bridge/)。

### 1. 插件目录结构

```text
integrations/unimp/uts/uni_modules/gio-unimp-bridge/
├── package.json
└── utssdk/
    ├── interface.uts               # UniMPBridgePermissions / ConfigureUniMPBridge / DispatchUniMPEvent
    ├── app-android/
    │   ├── config.json             # 声明 com.growingio.android:uniapp 原生依赖（按需与宿主版本对齐）
    │   └── index.uts               # 转发至 com.growingio.android.uniapp.GrowingUniAppPlugin
    ├── app-ios/
    │   ├── config.json             # 声明 GrowingAnalytics/UniApp CocoaPods 依赖（按需与宿主版本对齐）
    │   └── index.uts               # 转发至 GrowingUniAppPlugin.sharedInstance()
    └── app-harmony/
        ├── config.json             # 声明 @growingio/analytics OHPM 依赖（按需与宿主版本对齐）
        └── index.uts               # 转发至 @growingio/analytics GrowingUniAppPlugin
```

该插件仅为极薄透传层，**不重复实现**白名单校验、事件解析或身份权限判断，全部逻辑统一由三端原生 `GrowingUniAppPlugin` 执行，且不依赖各端 H5 Hybrid 模块。Android / iOS / HarmonyOS 的 `config.json` 已声明最小原生模块依赖，接入时请按需调整版本号以与宿主工程的 GrowingIO 原生 SDK 保持一致。

### 2. 宿主工程集成步骤

1. 将 [`uts/uni_modules/gio-unimp-bridge/`](./uts/uni_modules/gio-unimp-bridge/) 复制到 uni-app 宿主工程的 `uni_modules/gio-unimp-bridge/` 目录。
2. 确保宿主原生工程已按上文「原生移动端宿主接入」分别集成对应平台的原生模块，并保持 `utssdk/app-android/config.json`、`utssdk/app-ios/config.json`、`utssdk/app-harmony/config.json` 中的版本与宿主工程一致：
   - Android：`com.growingio.android:uniapp`（预编译 AAR 宿主按需在初始化配置中注册 `UniAppLibraryGioModule`）
   - iOS：SPM `GrowingModule_UniApp` 或 CocoaPods `GrowingAnalytics/UniApp`
   - HarmonyOS：`@growingio/analytics`
3. 在宿主 JS/TS 层配置白名单并转发 `onUniMPEventReceive` 回调：
   ```ts
   import { configureUniMPBridge, dispatchUniMPEvent } from '@/uni_modules/gio-unimp-bridge'

   // 1. 配置允许的 UniMP appId 及身份写入权限（传 null 可清空白名单）
   configureUniMPBridge({
     '__UNI__834057E': true,
   })

   // 2. 转发宿主收到的 UniMP 事件至三端原生 GrowingUniAppPlugin
   const mp = uni.requireNativePlugin('uniMP')
   mp.onUniMPEventReceive((res) => {
     dispatchUniMPEvent(res.appid, res.event, res.data)
   })
   ```

### 3. UTS 插件 API 说明

| 方法 | 签名 | 说明 |
| --- | --- | --- |
| `configureUniMPBridge` | `(permissions: UTSJSONObject \| null) => void` | 配置允许接入的 UniMP `appId` 及其身份写入权限；传入 `null` 清空对应端的白名单。 |
| `dispatchUniMPEvent` | `(appId: string \| null, event: string \| null, data: any \| null) => void` | 透传 UniMP 事件至原生 `GrowingUniAppPlugin.onUniMPEvent`；当 `appId` 为空、`event` 为空或 `data` 为 `null`/`undefined` 时安全返回，不抛未捕获异常。 |
