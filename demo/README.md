# GrowingIO uni-app SDK 示例工程

本目录按接入形态分类组织所有可运行示例，与 `gio-miniprogram-autotracker/demos/` 保持一致的分层结构：

```text
demo/
├── uniapp/                      # 传统 uni-app Vue 3 主示例（八端小程序 + HarmonyOS App）
└── unimp/                       # UniMP（uni 小程序）内嵌示例集合
    ├── guest/                   # UniMP 客体（打包 .wgt）
    │   ├── showcase/            # 完整 4-Tab 功能演示 Demo（对照微信小程序原生 Demo）
    │   └── fixture/             # 精简联调客体（用于自动化构建与三端宿主冒烟）
    └── hosts/                   # UniMP 宿主示例
        ├── android/             # Android 原生宿主 & uni-app Android 宿主
        ├── ios/                 # iOS 原生 UIKit 宿主 & uni-app iOS 宿主
        ├── harmony/             # HarmonyOS 原生 ArkUI 宿主
        └── harmony-uniapp/      # uni-app HarmonyOS 宿主（UTS 桥接）
```

## 快速开始

在仓库根目录先执行构建，生成最新 SDK 产物（同时自动同步到 `demo/uniapp/uni_modules/gio-uniapp-autotracker`）：

```sh
pnpm run build:sdk
```

## 示例导航

| 目录 | 适用场景 | 文档 |
| --- | --- | --- |
| `demo/uniapp/` | 传统 uni-app Vue 3 八端小程序与 HarmonyOS App 完整接入与无埋点验收 | [查看说明](./uniapp/README.md) |
| `demo/unimp/guest/showcase/` | UniMP 4-Tab 完整功能演示（用户、自定义、表单、桥接与子组件） | [查看说明](./unimp/guest/showcase/README.md) |
| `demo/unimp/guest/fixture/` | UniMP 三端宿主联调与 `build-unimp-guest.ts` 自动化构建客体 | [查看说明](./unimp/guest/fixture/README.md) |
| `demo/unimp/hosts/android/` | Android 原生与 uni-app 宿主透传示例 | [查看说明](./unimp/hosts/android/README.md) |
| `demo/unimp/hosts/ios/` | iOS 原生与 uni-app 宿主透传示例 | [查看说明](./unimp/hosts/ios/README.md) |
| `demo/unimp/hosts/harmony/` | HarmonyOS 原生 ArkUI 宿主透传示例 | [查看说明](./unimp/hosts/harmony/README.md) |
| `demo/unimp/hosts/harmony-uniapp/` | uni-app HarmonyOS 宿主（`gio-unimp-bridge` UTS 插件） | [查看说明](./unimp/hosts/harmony-uniapp/README.md) |
