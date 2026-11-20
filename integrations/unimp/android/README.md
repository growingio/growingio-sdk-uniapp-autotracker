# Android UniMP 桥接

原生 Android 宿主和传统 uni-app 正式 APK 使用同一份客体 `.wgt`。客体沿用 JS SDK 的 `gioHybridAdapter` v1 和 `GrowingIOUniMPBridge` 模块。应用内部的 Binder 把调用转到宿主的 GrowingIO 跟踪线程，写入宿主现有的 SQLite 队列。Android 桥接依赖 GrowingIO Android 4.5.4。

## 接入顺序

1. 在各进程的 `Application` 启动时调用 `UniMPForeground.install(application)`。传统 uni-app 宿主通过插件的 `UniAppHookProxy` 两个进程初始化回调安装。
2. 在应用主进程的第一个 Activity 启动前初始化 GrowingIO，配置真实项目、数据源、身份映射和采集同意状态，并通过 `addPreloadComponent(UniMPForeground.trackerModule())` 注册会话提供方。桥接实例通过 `new GrowingIoAnalytics(tracker)` 使用该 Tracker。
3. 原生宿主在 UniMP Android SDK 中注册 `GrowingIOUniMPBridge`，并在每个 UniMP 子进程完成注册。传统 uni-app 宿主启用 `app-plus.modules.UniMP`，在本地原生插件中以同名注册模块。把桥接 AAR 加入宿主 APK，确保合并后 `${applicationId}.growingio.unimp` Provider 为非导出。
4. 调用 `UniMPHost.configure`，显式传入允许的客体 appId 和每个客体的身份写入权限。身份写入默认关闭的接法见联调宿主。
5. 每次打开前调用 `UniMPHost.open(appId)`，将返回的票据放在 `extraData.growingioUniMP.openingId`。客体从 `referrerInfo.extraData` 读取后调用原生模块的 `bindOpening`，再允许客体 SDK 发握手。宿主会核对实际渲染上下文、appId 和当前开启实例。
6. 宿主主动关闭时，先调用 `UniMPHost.close(appId, openingId)` 撤销旧连接，再调用 DCloud 的关闭 API，确认后上报 `UniMPHost.closed`。客体模块销毁使旧渲染实例失效。同一原生容器里的新渲染实例可以用 `bindOpening(null)` 恢复已验证的开启标识，再重新握手。客体进程退出会结束该开启。DCloud 标题栏隐藏与销毁的区别取决于宿主设置。

宿主会话以原生 Activity 的 START / STOP 聚合前后台，宿主初始化期间到达的客体 START 会在跟踪器就绪后纳入。宿主和客体都停止满 500 ms 后，由宿主 SDK 产生 `APP_CLOSED` 并调度上传。使用原生生命周期的实际时间判断会话超时。

客体的登录、换号、退出和事件在同一原生跟踪线程执行。同一个页面的关联时间取自已经入队的 PAGE。原生队列接纳时固定事件的身份、会话、序号和发生时间。SDK 4.5.4 的数据库封装会为失败的 SQLite 插入返回非空 URI，桥接从实际插入行号判断接纳，无法确认结果时返回 `unknown`。入队后使用宿主上传器的批量调度和失败退避。

4.5.4 的 JSON 序列化器省略值为零的可选 `pageShowTimestamp`，并可能为混合页面补空的兼容字段。

桥接按 4.5.4 的实际 SDK 版本检查依赖。宿主若启用代码压缩，需要合并 AAR 的 `proguard.txt`，保留 DCloud 注册类、SDK 版本字段和数据库加载器字段。更新 Android SDK 版本时应重新验证队列回执及序列化。

4.5.4 的宿主身份存储有固定容量。`userId` 最多 996 个 UTF-8 字节，`userKey` 最多 1005 个 UTF-8 字节，两个字段各最多 1000 个 UTF-16 代码单元。传入空字符串作为 `userKey` 会清除原 key。

4.5.4 的 `UserInfoProvider` 会把身份变更写入 SDK 自己的内存日志。联调工程禁用 SDK 调试输出并使用合成身份。桥接诊断只输出固定错误码。

## 构建桥接 AAR

准备 Android SDK 35、JDK 17、DCloud UniMP Android SDK、该 DCloud SDK 配套的 Fastjson JAR 和 GrowingIO 4.5.4 的 Maven 缓存。下方环境变量为对应路径。

```sh
python3 integrations/unimp/android/build-aar.py \
  --android-jar "$ANDROID_HOME/platforms/android-35/android.jar" \
  --unimp-sdk "$GIO_DCLOUD_SDK" \
  --maven-repo "$GIO_MAVEN_REPO" \
  --fastjson-jar "$GIO_FASTJSON_JAR" \
  --javac "$JAVA_HOME/bin/javac" \
  --output "$GIO_BRIDGE_AAR"
```

客体源码见 [Android 客体联调工程](../../../demo/unimp-android-guest)，由 HBuilderX 5.34 导出传统 uni-app Vue 3 WGT。两个宿主的组装、打包和签名核验见 [双宿主联调说明](../../../demo/unimp-android-host/README.md)。
