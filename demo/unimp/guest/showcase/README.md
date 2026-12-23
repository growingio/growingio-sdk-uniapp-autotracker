# GrowingIO UniMP（uni 小程序）完整功能演示 Demo

本示例参考 `gio-miniprogram-autotracker/demos/native/wechat` 的 4-Tab 页面结构与验收用例，完整演示传统 uni-app Vue 3 项目以 `runtime: 'unimp'` 模式打包 `.wgt` 并在 Android / iOS / HarmonyOS 移动端宿主中运行时的全部采集能力。

## 与微信小程序原生 Demo 的页面对照

| Tab / 页面 | 对应微信 Demo 页面 | 覆盖能力 |
| --- | --- | --- |
| `pages/user/user`（用户） | `pages/user/user` | `setUserId`、`setUserId(id, key)`、`clearUserId`、`setUserAttributes`（含非法入参边界）、`identify`（验证 UniMP 返回 `false`）、`setNavigationBarTitle` 动态标题、带中文 query 的 `navigator` 跳转、自动/手动 `swiper` |
| `pages/custom/custom`（自定义） | `pages/custom/custom` | `setOptions({ dataCollect })` 采集开关与恢复补发 `PAGE`、5 个不合法 `track` 拦截、4 个合法 `track`（标量/数组/无属性）、异常捕获上报、`setLocation`/`clearLocation`/`getGioInfo` 托管边界验证 |
| `pages/form/form`（表单） | `pages/form/form` | `input`（无绑定 / `@blur` 无 track / `@blur` + `data-growing-track` / `password` / `data-growing-sensitive`）、`textarea`、`switch`、`slider`、`radio-group`、`checkbox-group`、`picker`（selector / date）、完整属性点击、非法 `data-index`、`data-growing-ignore`、`v-for` 列表点击 |
| `pages/bridge/bridge`（桥接） | `pages/web/web` | 实时探测 `uni.sendHostEvent` / `uni.sendNativeEvent` 通道状态、256 KB 超限消息拦截与后续恢复测试、`getGioInfo()` 托管模式说明、实时操作日志面板 |
| `pages/sub/sub` | `pages/h5/h5` | 二级页面 query / `referralPage` 传递、`onLoad`/`onShow`/`onUnload` 生命周期与返回 |
| `pages/comp/comp` | `components/comp/comp` | 自定义组件（`gio-action-card`）内部 `<script setup>` 无埋点点击采集 |

> 说明：微信原生 Demo 中的 `ABTest`、`trackTimer`、分享转发与曝光插件目前不在 UniMP 客体 SDK 交付范围内；设备身份、会话与 H5 `web-view` 打通由移动端宿主原生 SDK 统一托管。

## 打包为 `.wgt` 并在宿主运行

本示例默认使用与仓库三端联调宿主一致的 `appid: "__UNI__834057E"`，可直接安装到 `demo/unimp/hosts/android`、`demo/unimp/hosts/ios`、`demo/unimp/hosts/harmony` 或 `demo/unimp/hosts/harmony-uniapp` 中联调。

```sh
# 1. 在仓库根目录构建最新 SDK
pnpm run build:sdk

# 2. 将构建产物复制到本示例的 uni_modules 目录
mkdir -p demo/unimp/guest/showcase/uni_modules/gio-uniapp-autotracker
cp -R dist/uni_modules/gio-uniapp-autotracker/. demo/unimp/guest/showcase/uni_modules/gio-uniapp-autotracker/
```

随后在 HBuilderX 中打开 `demo/unimp/guest/showcase/`，执行 **发行 → 原生 App-制作应用 wgt 包**，将导出的 `.wgt` 安装至已集成 `GrowingUniAppPlugin` 的 Android / iOS / HarmonyOS 宿主即可体验完整采集链路。
