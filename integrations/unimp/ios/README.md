# iOS 宿主接入 uniMP

小程序的五类事件和身份操作进入宿主已经启动的 GrowingAnalytics。原生宿主和传统 uni-app 宿主均注册同一个 `GrowingIOUniMPBridge`。参考[双宿主示例](../../../demo/unimp-ios-host/)和 [v1 消息类型](../../../src/plugins/gioHybridAdapter/contract.ts)。

## 依赖与注册

当前源码适配 GrowingAnalytics **4.13.0**（`1c871ad`）和 DCloud iOS uniMP SDK **5.24**。将 `Sources/*.m` 编入宿主或插件，对静态库启用 `-ObjC`。头文件搜索路径需包含 GrowingAnalytics 源码根目录、`GrowingTrackerCore/Public`、DCloud 的 `UniMPSDK/Core/Headers` 和 `weexHeader`。宿主链接 Tracker、默认数据库、JSON 服务，以及 `Modules/Hybrid/Events` 的原生事件类。开启 Protobuf 的宿主还需编入 Protobuf 服务。示例包含两种编解码器。构建时以 [原生队列补丁](overlay/encoding.patch) 生成的临时 GrowingEventManager.m 替换 SDK 中的同名编译单元。[宿主组装脚本](host-tools/stage.py) 自动核对原文件 SHA-256 并生成该副本，桥会在握手时检查队列接口。

启动宿主 GrowingAnalytics 并初始化 DCloud 后注册模块，然后登记允许的客体。字典值决定客体能否写入全局身份和用户属性。

```objc
[WXSDKEngine registerModule:@"GrowingIOUniMPBridge" withClass:GrowingIOUniMPBridge.class];
[GIOUniMPHost configureWithPermissions:@{@"__UNI__834057E": @YES}];
```

同一进程保留一个宿主 SDK。若使用 GrowingAutotracker 自动采集宿主页面，配置 `autotrackAllPages = NO` 并在 `autotrackPagesWhiteList` 中列出宿主需要统计的页面。绑定成功时，桥会给小程序根视图设置 `GrowingIgnoreAll`，避免与客体的点击和变更重复。[DCloud iOS Module 注册与同步、异步签名](https://nativesupport.dcloud.net.cn/UniMPDocs/Extension/ios.html)

## 开启、绑定与关闭

1. 在主线程调用 `[GIOUniMPHost beginOpening:appId]`。获取 token 后写到 `DCUniMPConfiguration.extraData.growingioUniMP.openingId`，调用 `openUniMP`。同一 appId 同时只接受一次开启。
2. 在 DCloud 的完成回调中保留返回的 `DCUniMPInstance`。确认当前显示的 appId，使用 `getUniMPViewController` 和实例调用 `attachOpening:instance:controller:`。预加载还没有可识别的界面时先保留 token，在显示成功时绑定。已绑定后，隐藏前调用 `setOpening:visible:NO`，再次显示成功时传 `YES`。
3. 客体在启动或显示时同步调用 `bindOpening(openingId)`。iOS 返回 `{bound: true|false}`。没有启动参数时可传 `null`，后续 `invoke` 会按真实视图归属查找唯一开启记录。宿主尚未绑定客体，或应显示的客体在 UIKit 激活期间仍不可见时，`hello` 返回 `host_not_ready`，由客体现有机制重试。
4. 处理主动关闭、原生胶囊、打开失败与 DCloud 的关闭回调。宿主主动关闭时先调用 `closeOpening:` 撤销 token，再调用 `closeWithCompletion:`。延迟回调必须捕获原开启 token，防止撤销同 appId 的新开启。需要禁止身份写入时调用 `setIdentityWrite:forAppId:`，移除客体权限时调用 `revokeAppId:`。

模块按实际 Weex 实例的控制器或根视图关联确定来源。UniMP 5.24 的 app-service 使用离屏渲染，桥还会检查其根视图是否属于当前 `DCUniMPInstance` 所持有的 `uniControlPage`。有窗口场景时，可见性使用客体所在 `UIWindowScene` 的激活状态。执行时再次核对在用 token、模块实例、容器 appId、Weex 注册表和销毁状态。宿主保留 `DCUniMPInstance` 至关闭回调，桥使用弱引用。若 SDK 不提供可验证的视图归属，握手保持关闭。

## 事件接纳

身份变更、页面关联、请求高水位和最终事件构建在 GrowingAnalytics 的 tracker 线程顺序执行。SDK 读取宿主 session、设备、位置、身份与序号。客体提供的时间保留到最终事件，domain 取已绑定的小程序 appId。桥在当前连接内核对已接纳 PAGE 的 pageViewId、path 和 query，把该 PAGE 的 timestamp 写入关联 CUSTOM、VIEW_CLICK 和 VIEW_CHANGE 的 pageShowTimestamp。页面观察时间为 0 也会保留。

iOS 4.13.0 的 Protobuf schema 将字段号 23 和名称 page_show_timestamp 列为保留项。客体事件按类型写入宿主 SDK 现有的定时或实时 JSON 队列，以保留页面字段和客体入队顺序。宿主自己的事件继续写入配置选定的通道；启用 Protobuf 时，宿主 VISIT 直接使用 Protobuf 持久化，保留原生 extraSdk 字段。发送时按该批持久化行的内容决定编码。开启 Protobuf 时，常规批次使用 Protobuf，含 pageShowTimestamp 的批次使用 JSON 和 application/json 请求头。已有的 Protobuf 队列仍由 SDK 读取。

桥沿用 SDK 的过滤器、事件拦截器和事件类，先构建事件、排空相应通道缓存，再核对授权并向同一 SQLite 数据库插入已编码的行。插入成功后返回 `accepted`，后续上传和重试由宿主 SDK 负责。身份操作通过最终授权检查后开始执行，关闭或撤权后会拒绝仍在等待授权检查的操作。队列无法接纳时返回拒绝，插入结果或身份结果无法确认时返回 `unknown/native_result_unknown`。`userId` 和 `userKey` 各最多 1000 个 UTF-16 代码单元。这些入口使用 4.13.0 的内部访问器，升级 SDK 时需要重新验证。

## 本地验证

从仓库根目录运行以下命令。第一项在 macOS Foundation 上执行协议和连接用例，并使用 iPhoneOS SDK 编译全部桥接源码。第二项使用实际 GrowingAnalytics 源码和临时 SQLite 数据库，在 macOS 上分别开启 JSON 和 Protobuf，核对宿主事件、全部五类客体事件、身份快照及序号。在重开数据库后捕获 SDK 实际构造的 HTTP 请求，解码常规 Protobuf 批次及带页面关联的 JSON 批次，并验证宿主 Protobuf VISIT 的 extraSdk、数据库插入失败和入库后监听器抛错的回执。命令中的参数替换为解压后的依赖目录。

```sh
integrations/unimp/ios/Tests/check.sh
python3 integrations/unimp/ios/Tests/check-codecs.py \
  --growing-utils /path/to/growingio-sdk-ios-utilities-1.2.4 \
  --protobuf /path/to/protobuf-29.5
```

iPhone 接入后需验证真实 Weex 归属、两类宿主的开启和关闭回调、跨前后台顺序、胶囊关闭、同 appId 重开、宿主视图排除和实际 Collector 报文。
