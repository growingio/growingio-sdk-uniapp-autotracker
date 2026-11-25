# HarmonyOS uniMP 宿主桥接

宿主使用 DCloud 的 `@dcloudio/uni-app-runtime` 打开小程序，客体通过 `uni.sendNativeEvent` 调用 `growingio.unimp.invoke`。桥接接入宿主已经初始化的 GrowingAnalytics 主实例，支持 NewSaaS 和 CDP。测试工程与业务宿主使用同一份桥接源码。[DCloud HarmonyOS 集成教程](https://nativesupport.dcloud.net.cn/UniMPDocs/UseSdk/harmony.html) · [API 手册](https://nativesupport.dcloud.net.cn/UniMPDocs/API/harmony.html) · [通信示例](https://nativesupport.dcloud.net.cn/UniMPDocs/Sample/harmony.html)

## 在自己的工程中接入

1. 按[示例工程](../../../demo/unimp-harmony-host/README.md)生成独立的 DevEco 工程。将其中的 `GrowingAnalytics` 模块作为宿主原有 GrowingIO 依赖的来源，确保整个宿主只加载一份 `@growingio/analytics`。模块基于 GrowingIO 2.8.0 的提交 `0be5f3495f88bce50742079a0bc679eb70add126`，已应用本目录的入队扩展。
2. 将 `bridge/` 复制到宿主的 ArkTS 源码，按 DCloud 文档初始化窗口及部署 WGT。将宿主已有的账户、数据源、身份映射和采集开关用于 GrowingAnalytics 初始化。
3. 宿主校验允许加载的小程序及其资源后，通过 `openGrowingIOUniMP` 打开。第一个回调读取该客体当前能否写入宿主身份，第二个回调读取宿主的真实前台状态。关闭、隐藏、恢复均使用返回的句柄。收到 Ability 或窗口销毁通知时调用 `close()`。

```ts
const handle = openGrowingIOUniMP(trustedAppId,
  () => allowedToWriteIdentity(trustedAppId),
  () => hostIsForeground,
  () => { currentGuest = undefined })
```

DCloud 5.33.2026102101 的事件分发内部按 appId 寻址。桥接在实际句柄的事件回调中同步比较 `getCurrentMP()` 与打开时保存的对象，再把消息交给队列。每次打开各自持有一套连接、请求高水位和 PAGE 状态。可见性由真实窗口、宿主前台状态和显式隐藏状态共同决定。宿主或胶囊请求关闭时先作废连接，旧窗口的延迟关闭通知由原句柄去重。窗口尚未就绪时，保留本次开启并在窗口初始化后完成关闭。新实例、旧连接、旧代次和重复请求均不能复用已有授权。同一个实际句柄上出现另一 JS instanceId 时须关闭并重新打开小程序。

## 数据路径

- 握手同时核对原生跟踪实例、数据库就绪、来源 appId、账户、数据源和 idMapping。宿主身份和用户属性权限在执行时重新读取。宿主只将原生 SDK 返回的数据采集状态与窗口可见性回给客体。
- 事件草稿通过逐类型白名单后，由原生 EventBuilder 填充设备、身份、会话、原生序号和公共属性。观察时间保留到毫秒，包括零。页面行为关联当前已接纳 PAGE 的路径、query 和显示时间，只向符合约束的事件写入这些字段。
- `accepted` 意味着该行已通过宿主 SDK 的关系数据库 insert 得到行号。写库结果不明确时返回 `unknown`。宿主原有上传器负责 HTTP 与重试，插件通知失败也不会撤销已完成的入队。登录与清除身份走主跟踪器，随后读取同一 UserIdentifier 确认结果。
- 此版 Harmony SDK 的 protobuf schema 保留了字段 23，无法编码 Android 协议中的 `pageShowTimestamp`。有页面关联的 uniMP 行使用 UUIDv8，保留原 SDK UUID 的随机位和数据库按同值删除的语义。SDK 在上传包含这些行的批次时使用现成的 JSON 编码与请求头。其他批次继续遵循宿主的 protobuf 设置。数据库 UUID 不进入事件内容。

## 验证

在仓库根目录用 `node --import tsx --test integrations/unimp/harmony/tests/*.test.ts` 执行连接、门禁、页面关联、并发排队和窗口关闭用例。生成工程并安装依赖后，用 `node integrations/unimp/harmony/tests/codec.cjs <工程目录>` 运行入队与序列化回归。它执行已应用补丁的 SDK 代码和真实 protobuf 编解码器，平台存储、线程和 HTTP 接口由桌面测试适配器承接。

未签名 HAP 的编译与包体验证见示例工程。真实设备上的事件来源、窗口生命周期、实际关系数据库、宿主上传和断网补发仍需联合验收。
