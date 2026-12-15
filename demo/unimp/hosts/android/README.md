# UniMP Android 双宿主联调示例

本目录包含 Android 原生宿主（`native/`、`java/`、`android/`）与 uni-app Android 宿主（`cloud/`）两套联调示例，共用客体 [`demo/unimp/guest/fixture`](../../guest/fixture/README.md)（或完整演示客体 [`demo/unimp/guest/showcase`](../../guest/showcase/README.md)）导出的 `__UNI__834057E` `.wgt` 包。完整跨端接入说明见 [`integrations/unimp/README.md`](../../../../integrations/unimp/README.md)。

## 1. Android 原生宿主（`native/` & `java/`）

- 依赖 GrowingIO Android SDK 独立可选子模块 `:growingio-uniapp`（仅依赖 `:growingio-tracker-core`，无需 `:growingio-hybrid`，无跨进程保活或私有反射）：
  ```gradle
  implementation "com.growingio.android:uniapp:<version>"
  ```
- **预编译 AAR 宿主注意事项**：若宿主采用预编译 AAR 且需要允许客体执行身份写入指令（`setNativeUserId`、`setNativeUserIdAndUserKey`、`clearNativeUserId` 等），请在 `CoreConfiguration` 初始化时显式注册 `UniAppLibraryGioModule`（参见 [`DemoAnalytics.java`](./java/com/growingio/unimp/demo/DemoAnalytics.java)）：
  ```java
  configuration.addPreloadComponent(new UniAppLibraryGioModule());
  ```
- 在 [`App.java`](./native/com/example/unimpdemo/App.java) 初始化宿主原生 SDK 与 DCloud `DCUniMPSDK`，并通过 `GrowingUniAppPlugin` 配置白名单与透传通道事件：
  ```java
  GrowingUniAppPlugin.configure(Collections.singletonMap("__UNI__834057E", true));
  DCUniMPSDK.getInstance().setOnUniMPEventCallBack((appid, event, data, cb) ->
      GrowingUniAppPlugin.onUniMPEvent(appid, event, data)
  );
  ```
- [`android/AndroidManifest.xml`](./android/AndroidManifest.xml) 仅保留本地联调网络配置（`networkSecurityConfig`），不声明任何自定义跨进程 Provider。

## 2. uni-app Android 宿主（`cloud/`）

- 将 [`integrations/unimp/uts/uni_modules/gio-unimp-bridge/`](../../../../integrations/unimp/uts/uni_modules/gio-unimp-bridge/) 复制到 `cloud/uni_modules/gio-unimp-bridge/`。
- 确保宿主原生壳已按上文集成 GrowingIO Android SDK 与 `:growingio-uniapp`（预编译 AAR 宿主按需注册 `UniAppLibraryGioModule`）。
- 在 [`cloud/host.js`](./cloud/host.js) 中调用 `configureUniMPBridge` 配置白名单，并将 `uni.requireNativePlugin('uniMP').onUniMPEventReceive` 收到的事件直接透传给 `dispatchUniMPEvent`：
  ```js
  import { configureUniMPBridge, dispatchUniMPEvent } from '@/uni_modules/gio-unimp-bridge'

  configureUniMPBridge({ '__UNI__834057E': true })
  const unimp = uni.requireNativePlugin('uniMP')
  unimp.onUniMPEventReceive((res) => {
    if (res) dispatchUniMPEvent(res.appid, res.event, res.data)
  })
  ```

## 3. 联调核对要点

1. 宿主在主进程初始化原生 GrowingIO SDK（测试项目 `gio-unimp-android`、数据源 `unimp-android`、`idMappingEnabled = true`），Collector 默认指向 `http://127.0.0.1:18799`（真机联调可通过 `adb reverse tcp:18799 tcp:18799` 转发）。
2. 先安装共享 `.wgt`、设置宿主测试身份并提交宿主对照事件，再打开客体按 [客体操作顺序](../../guest/fixture/README.md#操作顺序) 验证 5 类事件、可信 `domain`（`__UNI__834057E`）、共享会话、身份写入开关与采集门禁。
