# UniMP 采集联调客体

这个传统 uni-app Vue 3 示例启用无状态 `gioHybridAdapter`（默认 `transport: 'auto'`，自动探测 `uni.sendHostEvent` / `uni.sendNativeEvent`），通过固定通道事件名 `__gio_unimp_bridge__` 将 5 类采集事件与身份操作直接透传给 Android / iOS / HarmonyOS 原生宿主或 uni-app 宿主的 `GrowingUniAppPlugin`。`App.vue` 零桥接代码侵入。

测试客体为 `__UNI__834057E`，版本为 `0.2.0 (200)`，构建标识为 `GIO-UNIMP-ANDROID-20261120-B01`。默认注册 `gioEventAutoTracking` 与 `gioHybridAdapter`（`penetrateHybrid: true`），`init` 使用测试项目 `gio-unimp-android`、数据源 `unimp-android`、`idMapping: true` 与 `dataCollect: true`。

## 导出 WGT

在仓库根目录执行以下命令。`cli` 指向本机 HBuilderX 可执行文件，或直接使用 `scripts/build-unimp-guest.ts` 配合 `GIO_UNI_COMPILER_ROOT` 构建并校验 `__gio_unimp_bridge__` 协议产物。

```sh
pnpm run build:sdk
stage="$PWD/test-results/unimp-android/gio-unimp-android-guest"
artifacts="$PWD/test-results/unimp-android/artifacts"
module_dir="$stage/uni_modules/gio-uniapp-autotracker"
cli=/Applications/HBuilderX.app/Contents/MacOS/cli
mkdir -p "$module_dir" "$artifacts"
cp -R demo/unimp-android-guest/. "$stage/"
cp -R dist/uni_modules/gio-uniapp-autotracker/. "$module_dir/"
"$cli" project open --path "$stage"
"$cli" publish --platform APP --type wgt --project gio-unimp-android-guest \
  --name gio-unimp-android-B01.wgt --path "$artifacts"
unzip -t "$artifacts/gio-unimp-android-B01.wgt"
unzip -p "$artifacts/gio-unimp-android-B01.wgt" manifest.json
shasum -a 256 "$artifacts/gio-unimp-android-B01.wgt"
```

把同一份 WGT 安装到待测 Android / iOS / HarmonyOS 宿主，冷启动客体并核对首页显示的版本与构建标识。日志以 `[GIO-UNIMP-GUEST]` 开头，页面上的操作反馈表示客体 SDK 本地是否接纳，事件最终入队与上报结果以宿主原生 SDK 或 Collector 记录为准。

## 操作顺序

| 操作 | 核对的事件或结果 |
| --- | --- |
| 冷启动后点「发送首页自定义事件」 | 首页 `PAGE`，随后 `unimp_android_first` 关联首页 |
| 依次点「登录 A 并发送事件」「切换 B 并发送事件」「提交用户属性」「清除登录并发送事件」 | `unimp_android_after_login_a` 使用合成身份 `unimp-user-a` / `unimp-user-key-a`，`unimp_android_after_switch_b` 和 `LOGIN_USER_ATTRIBUTES` 使用 B，`unimp_android_after_clear` 已清除登录身份 |
| 点「进入第二页」，再点「发送第二页自定义事件」并返回 | 第二页 `PAGE` 和 `unimp_android_detail` 均带 `from=home`，返回后重新观察首页 |
| 点自动点击按钮、切换开关、选「联调乙」 | 依次出现 `VIEW_CLICK` 和两条 `VIEW_CHANGE`，选择器 `textValue` 为 `联调乙` |
| 普通文本输入 `giowgttest`，演示密码和敏感密码都输入 `giowgtsecret`，每次输入后离开控件 | 普通输入保留 `textValue`，密码的 `VIEW_CHANGE` 省略 `textValue`，敏感密码无采集事件 |
| 点「暂停采集」，发送门禁探针并尝试自动点击；再点「恢复采集」后发送门禁探针 | 暂停期间门禁探针与自动点击均无事件，恢复后补发当前页 `PAGE`，后续 `unimp_android_collection_probe` 正常接纳 |
