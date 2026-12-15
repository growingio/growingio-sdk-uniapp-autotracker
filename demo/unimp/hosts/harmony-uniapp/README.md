# uni-app 鸿蒙宿主示例

本示例展示集成原生 `@growingio/analytics` 的 uni-app HarmonyOS 宿主，通过 [`integrations/unimp/uts/uni_modules/gio-unimp-bridge/`](../../../../integrations/unimp/uts/uni_modules/gio-unimp-bridge/) UTS 插件将 UniMP 事件透传至原生 `GrowingUniAppPlugin`。完整跨端接入说明见 [`integrations/unimp/README.md`](../../../../integrations/unimp/README.md)。

## 接入要点

1. 原生壳 [`EntryAbility.ets`](./EntryAbility.ets) 继承 `UniEntryAbility`，初始化原生 `@growingio/analytics`（零源码补丁），无需手写自定义桥接模块。
2. 前端页面 [`uniapp/pages/index/index.vue`](./uniapp/pages/index/index.vue) 引入 `gio-unimp-bridge` UTS 插件，调用 `configureUniMPBridge` 配置白名单并在 `onUniMPEventReceive` 回调中调用 `dispatchUniMPEvent`。

## 组装与编译

先准备共用客体 `.wgt`（参见 [`demo/unimp/guest/fixture/README.md`](../../guest/fixture/README.md)），再从仓库根目录执行组装脚本（可选传入 `--sdk` 指定本地预发 HarmonyOS SDK）：

```sh
python3 demo/unimp/hosts/harmony-uniapp/stage.py \
  --wgt "$GIO_GUEST_WGT" \
  --compiler "$GIO_UNI_COMPILER_ROOT" \
  --out "$GIO_HARMONY_PROJECT" \
  --collector "$GIO_COLLECTOR_URL"
```

在 DevEco Studio 打开生成的工程（包名 `com.growingio.unimp.harmonyuniapp`），执行 `ohpm install` 并配置真机测试签名后构建安装。真机操作与核验步骤见 [客体操作顺序](../../guest/fixture/README.md#操作顺序)。
