# UniMP iOS 验收宿主

原生 UIKit 和传统 uni-app 宿主共用同一份 GrowingIO 原生桥接及生命周期控制。两者内置客体 `__UNI__834057E`、版本 `0.3.0 (300)`，运行标识 `GIO-UNIMP-MOBILE-20261120-C01`。宿主使用真实 GrowingAnalytics 4.13.0 Tracker，项目 `gio-unimp-android`、数据源 `unimp-android`、ID Mapping 开启，初始采集开启、客体身份写入关闭，Collector 使用 JSON。

## 本地构建

在仓库根目录执行。需要 Xcode、Python 3.9 或更高版本、DCloud iOS UniMP SDK 5.24、GrowingAnalytics 4.13.0 源码。本次使用 GrowingAnalytics 提交 `1c871ad8bd7945ee70cf4acd2ec7d6ee4826ce99`。编译器使用组装目录中应用编码补丁的 SDK 源文件。传统 uni-app App 资源预编译使用 HBuilderX 5.34 的 App 编译器。

```bash
deps=$(mktemp -d)
curl -fsSL https://codeload.github.com/growingio/growingio-sdk-ios-utilities/tar.gz/refs/tags/1.2.4 \
  -o "$deps/growing-utils.tar.gz"
curl -fsSL https://codeload.github.com/protocolbuffers/protobuf/tar.gz/refs/tags/v29.5 \
  -o "$deps/protobuf.tar.gz"
tar -xzf "$deps/growing-utils.tar.gz" -C "$deps"
tar -xzf "$deps/protobuf.tar.gz" -C "$deps"

hosts=test-results/unimp-mobile/ios-hosts-c01
python3 integrations/unimp/ios/host-tools/stage.py \
  --unimp-sdk 'test-results/unimp-m0/vendor/UniMPSDK_iOS@5.24' \
  --growing-sdk ../growingio-sdk-ios-autotracker \
  --growing-utils "$deps/growingio-sdk-ios-utilities-1.2.4" \
  --protobuf "$deps/protobuf-29.5" \
  --wgt test-results/unimp-mobile/artifacts/gio-unimp-mobile-C01.wgt \
  --output "$hosts"

xcodebuild -project "$hosts/native/HelloUniMPDemo/HelloUniMPDemo.xcodeproj" \
  -scheme HelloUniMPDemo -configuration Debug -destination 'generic/platform=iOS' \
  -derivedDataPath "$hosts/DerivedData" CODE_SIGNING_ALLOWED=NO COMPILER_INDEX_STORE_ENABLE=NO

bash integrations/unimp/ios/host-tools/compile-cloud.sh \
  "$hosts/gio-unimp-ios-cloud" "$hosts/cloud-app-resources"
bash integrations/unimp/ios/host-tools/check-cloud-link.sh "$hosts/gio-unimp-ios-cloud"
```

- 原生 Xcode 工程的默认 Bundle ID 是 `com.example.giounimpm0host.iosnative`。测试机安装前，在 Xcode 用可安装到该设备的团队和描述文件签名。可通过组装命令的 `--bundle-id` 参数使用匹配的测试 Bundle ID。
- 传统 uni-app 工程使用已有 DCloud 测试 AppID `__UNI__B16E180` 和 iOS Bundle ID `com.growingio.analytics`。在 HBuilderX 打开组装后的 `gio-unimp-ios-cloud`，App 原生模块启用 UniMP，并选择本地插件 `GrowingIOUniMPBridge`。插件目录含 arm64 库、客体和相关隐私清单。本地链接检查使用 HBuilderX 随附的 iOS 基座运行时。使用匹配的 iOS 测试签名打正式测试 IPA，验证云包链接、插件注册及运行时来源判定。
- 本地编译前需要重选空的输出目录。两种宿主内嵌包保留同一 SHA-256，组装信息在 `hosts.json`。iPhone 上跑 Collector 时，使用 `--collector http://<测试电脑的局域网IPv4>:18799` 重新组装，在同一局域网启用接收端并允许 App 访问本地网络。默认地址 `127.0.0.1` 指向设备自己的回环接口。

[原生 UniMP iOS SDK](https://nativesupport.dcloud.net.cn/UniMPDocs/UseSdk/ios.html) · [传统 uni-app 启用 UniMP](https://nativesupport.dcloud.net.cn/UniMPDocs/UniappHost/tutorial.html) · [iOS 本地插件结构](https://nativesupport.dcloud.net.cn/NativePlugin/course/package)

## 真机验收顺序

1. 每种宿主使用新的 Collector 收包日志。点「安装或更新共享 .wgt」，检查版本 `0.3.0 (300)`。确认采集开启，依次点「设置宿主测试身份」「记录宿主事件」「触发上传」。确认 Collector 收到标记为 `host` 的 `uni_mp_host_control`，再启用客体身份写入并打开客体。
2. 核对首页 C01 标识。依次发送首页自定义事件、登录 A、切换 B、提交用户属性、清除客体身份，再进详情页发送事件。返回首页，各执行一次自动点击、开启开关、选择「联调乙」、输入 `giowgttest` 并离开输入框。在普通密码和敏感密码示例输入 `giowgtsecret` 后离开输入框。客体本地暂停采集后点一次采集门禁探针，恢复采集后再点一次。上传应包含 `__UNI__834057E` 域、宿主共享的会话和真实执行时的身份。
3. 关闭客体，点「读取身份和会话」核对清除结果，再点「清除宿主测试身份」和「触发上传」。用下方命令检查这轮收包。传统 uni-app 宿主把 `--host native` 改为 `--host cloud`。
4. 在另一份日志中测试拒绝和生命周期。关闭客体身份写入并设置宿主测试身份，打开客体尝试登录与清除，回到宿主确认身份和身份键仍为 `host`。用「打开并在 8 秒后隐藏」后恢复，核对原客体，并检查重复打开显示忙。用「打开并在 15 秒后关闭」和胶囊 × 测真正关闭，等 `[GIO-UNIMP-DEMO] ios closed` 后重开，检查旧实例请求无副作用。暂停宿主采集后尝试客体操作，再恢复采集并发送新事件作对照。

```bash
python3 integrations/unimp/android/host-tools/verify-collector.py \
  --platform iOS --host native --build C01 --collector-log /path/to/fresh-ios-receipts.jsonl
```

2026-11-23 在 iPhone 17 Pro 上通过 Xcode 直连验证了原生宿主。C01 客体在初次打开和关闭重开后均报告 `sdk.ready`，宿主完成隐藏、拒绝重复打开、恢复、15 秒定时关闭和测试身份清理。此轮原生调试签名使用 Bundle ID `uni.app.UNIB16E180`。以该包名复测时，Collector 与 `verify-collector.py` 均需传入 `--host-domain uni.app.UNIB16E180`。

Mac 接入同一台 iPhone 的热点后，Collector 确认原生宿主与 C01 首页共用宿主会话和身份。真机进一步验证了自定义事件、登录 A、切换 B、用户属性、清除身份、自动点击、开关、选择器、文本输入及普通密码值脱敏。身份权限关闭、宿主暂停和恢复采集、胶囊关闭及旧实例拒绝通过 XCUITest。Collector 返回 503 后重启宿主，原客体事件以相同的序号、时间、身份和页面关联补发成功。

回前台握手修复版通过 XCUITest，Collector 确认短暂切后台前后的客体事件使用同一宿主会话。原生宿主的完整事件用例通过收包核验，包含 4 条客体 PAGE、6 条客体自定义事件和全部 5 类客体事件。普通密码事件未携带值，敏感密码整条未上报。客体本地暂停时探针被拒，恢复后 Collector 只收到一次探针。

传统 uni-app 已完成 App 资源编译和插件对 `DCUniBase` 的 arm64 链接检查。传统宿主的签名包安装、运行时注册及设备收包验收仍待完成。
