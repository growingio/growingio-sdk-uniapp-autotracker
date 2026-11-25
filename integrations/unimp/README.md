# GrowingIO UniMP 接入与联调

传统 uni-app Vue 3 客体使用 `gioHybridAdapter` 的 v1 协议。五类客体事件进入宿主现有的 GrowingIO SDK 队列，身份与会话由宿主统一管理。关闭容器撤销原生连接，重新打开后建立新连接。宿主按 AppID 配置允许的客体和身份写入权限。

| 平台 | 客体 transport | 宿主接入 |
| --- | --- | --- |
| Android | `native-module` | [原生 App 与传统 uni-app APK](./android/README.md) |
| iOS | `native-module` | [原生 App 与传统 uni-app IPA](./ios/README.md) |
| HarmonyOS | `uni-mp-event` | [原生 ArkUI 宿主](./harmony/README.md) · [传统 uni-app 鸿蒙宿主](../../demo/unimp-harmony-uniapp-host/README.md) |

## 客体初始化

```ts
import gdp from 'gio-uniapp-sdk'

const transport = 'uni-mp-event' // 鸿蒙使用此配置，Android 和 iOS 使用 'native-module'
gdp('registerPlugins', [
  { name: 'gioEventAutoTracking' },
  { name: 'gioHybridAdapter', options: { transport, penetrateHybrid: true } },
])
gdp('init', accountId, dataSourceId, {
  runtime: 'unimp', appId, uniVue: app, idMapping, dataCollect: false,
})
```

项目、数据源、`appId` 和 `idMapping` 由实际接入配置提供。Android 与 iOS 从 DCloud 开启参数取得本次标识，调用 `GrowingIOUniMPBridge.bindOpening` 后开启客体采集。鸿蒙的来源识别在原生 `IUniMP` 消息监听中完成，客体前台即可发起握手。使用 `gdp('setOptions', { dataCollect: true })` 开启客体采集。共用客体根据应用基础信息的鸿蒙 `bundleName` 选择传输。[联调客体](../../demo/unimp-android-guest/) · [DCloud 应用基础信息](https://uniapp.dcloud.net.cn/api/system/getAppBaseInfo)

## 构建共用联调 WGT

在装有 HBuilderX 和 `zip` 的 macOS 上从仓库根目录执行以下命令。`GIO_UNI_COMPILER_ROOT` 指向 HBuilderX 的 `uniapp-cli-vite` 目录。iOS 和鸿蒙宿主共用 C01，Android 验收使用 [B01 构建](../../demo/unimp-android-guest/README.md#导出-wgt)。各端客体的 AppID 为 `__UNI__834057E`，联调使用项目 `gio-unimp-android`、数据源 `unimp-android` 和 `idMapping: true`，并开启自动交互验证宏。

```sh
node --import tsx scripts/build-sdk.ts
node --import tsx scripts/build-unimp-guest.ts \
  test-results/unimp-mobile/artifacts/gio-unimp-mobile-C01.wgt \
  0.3.0 300 GIO-UNIMP-MOBILE-20261120-C01
```

## 设备收包核验

把测试宿主的 Collector 地址设置为电脑在测试局域网的地址。使用各平台说明组装、签名并安装测试 App。收数服务按事件序号记录结果，身份与固定输入值仅保留测试标签。

```sh
python3 integrations/unimp/android/host-tools/collector.py \
  --bind-address "$GIO_COLLECTOR_IP" \
  --output "$GIO_COLLECTOR_LOG" --hold-file "$GIO_COLLECTOR_HOLD"
```

1. 核对 WGT 的版本和构建标识。关闭客体身份写入后打开，确认首屏继承宿主身份且客体登录被拒。关闭后启用身份写入并重开。
2. 使用新的收包记录，按[客体操作顺序](../../demo/unimp-android-guest/README.md#操作顺序)采集五类事件。核对 A、B、退出，以及页面关联时间、密码脱敏、显式敏感输入跳过。
3. 分别暂停客体和宿主采集并验证恢复。隐藏、恢复、关闭后立即重开，核对同次开启与新次开启的区别，以及实际前后台的会话行为。
4. 创建 `GIO_COLLECTOR_HOLD` 指定的文件令 Collector 返回 503，发送探针并重启宿主。删除该测试标记文件后，核对同一序号、时间和身份的事件补发。

```sh
python3 integrations/unimp/android/host-tools/verify-collector.py \
  --platform iOS --host native --build C01 --collector-log "$GIO_COLLECTOR_LOG"
```

iOS 传统 uni-app 宿主用 `--host cloud`。鸿蒙用 `--platform HarmonyOS`，原生宿主对应 `--host native`，传统 uni-app 宿主对应 `--host uniapp`。同一日志有多轮时用 `--after-line`、`--through-line` 选取一轮。传入 `--expect-retry` 可在同一份完整验收日志中额外核对 503 补发。Collector 根据 B01 和 C01 的完整构建标识记录版本。自定义包名可通过收数服务和核验工具的 `--host-domain` 参数指定。
