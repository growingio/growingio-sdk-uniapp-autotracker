# UniMP Android 双宿主联调

两个宿主演示共用 `__UNI__834057E` 的 0.2.0 (200) WGT。Native 宿主沿用 DCloud UniMP Android 5.24 样例的 `com.example.unimpdemo`。传统 uni-app 宿主沿用 `__UNI__B16E180`、`com.example.giounimpm0host` 及其托管测试证书。

桥接 AAR 的构建和生产宿主需要提供的接口见 [Android 原生桥接说明](../../integrations/unimp/android/README.md)。客体从同一份 [Android 客体源码](../unimp-android-guest) 构建。运行 `pnpm run build:sdk` 后，将生成的 `uni_modules/gio-uniapp-autotracker` 放入客体项目，再在 HBuilderX 中选择「发行 → 原生 App → 制作应用 WGT 包」。客体 Vite 配置显式开启联调用的自动交互验证开关。

## 准备工程

在仓库根目录运行，下方变量分别指向已编译的 Android 桥接 AAR、同一份 WGT、现有 DCloud SDK 目录和 DCloud 使用的 Fastjson JAR。

```sh
python3 integrations/unimp/android/host-tools/stage.py \
  --bridge-aar "$GIO_BRIDGE_AAR" \
  --wgt "$GIO_GUEST_WGT" \
  --unimp-sdk "$GIO_DCLOUD_SDK" \
  --fastjson-jar "$GIO_FASTJSON_JAR" \
  --android-jar "$ANDROID_HOME/platforms/android-35/android.jar" \
  --javac "$JAVA_HOME/bin/javac" \
  --output test-results/unimp-android/hosts
```

脚本默认从 Maven Central 获取固定的 `com.growingio.android` 4.5.4 工件。已有 Maven 缓存时可传入 `--maven-repo`。生成的 `hosts.json` 记录 WGT 和各原生依赖的 SHA-256。

- **Native** 工程在 `test-results/unimp-android/hosts/native/DEMO/UniMPDemo`。用 JDK 17、Gradle 8.11.1 和 Android SDK 35 执行 `:app:assembleDebug`，使用现有本机调试签名。
- **传统 uni-app** 工程在 `test-results/unimp-android/hosts/gio-unimp-android-cloud`。在 HBuilderX 5.34 打开该工程，使用已有 AppID、包名和托管证书打包 Android 正式测试 APK。内置 UniMP 管理客体，随包的本地插件注册 `GrowingIOUniMPBridge` 和 `GrowingIOUniMPBridge-Host`。

两个宿主都在 Application 启动时安装客体 Activity 观察器。原生壳在各进程的 `Application.onCreate` 安装，传统 uni-app 壳通过 DCloud 的 `UniAppHookProxy` 接收主进程及子进程创建回调。[DCloud Android 插件文档](https://nativesupport.dcloud.net.cn/NativePlugin/course/android)

使用 Android SDK 工具核对实际安装包，其中 `--host` 可取 `native` 或 `cloud`。如需确认与 M0 保持同一签名，传入 `--same-signature-as` 和对应基线 APK。

```sh
python3 integrations/unimp/android/host-tools/verify-apk.py \
  --host "$GIO_HOST_KIND" \
  --apk "$GIO_HOST_APK" \
  --wgt "$GIO_GUEST_WGT" \
  --require-foreground-lifecycle \
  --build-tools "$ANDROID_HOME/build-tools/35.0.0"
```

## 使用

测试宿主在主进程启动 GrowingIO Android 4.5.4，使用项目 `gio-unimp-android` 和数据源 `unimp-android`，并通过原生 SQLite 和 JSON 上传模块发送。测试包将 Collector 固定为 `http://127.0.0.1:18799`。可在仓库根目录将测试机经 USB 转发到只监听本机的 Collector。

把 `GIO_HOST_KIND` 设为 `native` 或 `cloud`。每次验收使用新的日志路径，接收端会向该文件追加记录。

```sh
mkdir -p test-results/unimp-android/evidence
adb reverse tcp:18799 tcp:18799
GIO_COLLECTOR_LOG="test-results/unimp-android/evidence/collector-${GIO_HOST_KIND}-$(date +%Y%m%d-%H%M%S).jsonl"
python3 integrations/unimp/android/host-tools/collector.py \
  --output "$GIO_COLLECTOR_LOG" \
  --hold-file test-results/unimp-android/evidence/hold-collector
```

测试补发时，创建 `hold-collector`，提交测试事件并等待日志中出现 HTTP 503。重启宿主后移除标记，恢复 HTTP 204，并在核验命令上加 `--expect-retry`，核对补发前后的事件编号、发生时间与身份。联调结束后删除本次添加的 `adb reverse tcp:18799` 映射。

先安装共享 WGT。设置宿主测试身份并记录一个宿主事件，再打开客体发送首页自定义事件。默认关闭客体身份写入，客体的登录按钮应显示未接纳。关闭后在宿主开启客体身份写入并重开，按 [客体操作顺序](../unimp-android-guest/README.md#操作顺序) 验证登录 A、切换 B、用户属性、退出、第二页、自动交互和采集暂停恢复。

```sh
python3 integrations/unimp/android/host-tools/verify-collector.py \
  --host "$GIO_HOST_KIND" \
  --collector-log "$GIO_COLLECTOR_LOG"
```

「打开并定时关闭」在开启后 15 秒撤销本次绑定并请求关闭。传统 uni-app 宿主的标题栏关闭按钮可能把客体切到后台，可使用「恢复已打开的客体」返回同一实例，或使用「宿主发起关闭」结束本次开启。原生 DCloud 5.24 运行 HBuilderX 5.34 导出的共享 WGT 时会显示版本提示，联调以实际页面和收到的事件为准。[DCloud 版本说明](https://ask.dcloud.net.cn/article/id-35627)
