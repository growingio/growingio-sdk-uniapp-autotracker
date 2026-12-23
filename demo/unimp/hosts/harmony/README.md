# HarmonyOS 原生 ArkUI 测试宿主

此工程将共用 [`demo/unimp/guest/fixture`](../../guest/fixture/README.md)（或完整演示客体 [`demo/unimp/guest/showcase`](../../guest/showcase/README.md)）导出的 `__UNI__834057E` `.wgt` 嵌入 DevEco 原生 HarmonyOS 应用。宿主包名为 `com.growingio.unimp.harmonyhost`，测试账户为 `gio-unimp-android`，数据源为 `unimp-android`，启用身份映射。

完整跨端接入说明见 [`integrations/unimp/README.md`](../../../../integrations/unimp/README.md)。

## 接入方式（零源码补丁）

直接通过 OHPM 依赖官方 `@growingio/analytics`（或联调阶段的本地预发 HAR / 模块目录），在 [`DemoHost.ets`](./entry/src/main/ets/DemoHost.ets) 中导入 `GrowingUniAppPlugin`，配置白名单并在 `mp.on('uniMPEvent', ...)` 回调中透传：

```ts
import { GrowingUniAppPlugin } from '@growingio/analytics'

GrowingUniAppPlugin.configure(new Map([['__UNI__834057E', true]]))

const mp = openUniMP('__UNI__834057E')
mp.on('uniMPEvent', (event: string, data: Object, _notify: (reply: string) => void) => {
  GrowingUniAppPlugin.onUniMPEvent(mp.appId, event, data)
})
```

## 生成与编译

在本仓库根目录执行以下命令，`--out` 指定一个空目录；如需使用本地预发 SDK，可附加 `--sdk <本地 HAR 或 growingio-sdk-harmonyos 路径>`。默认 Collector 为 `http://127.0.0.1:18799`，真机局域网联调时可传入 `--collector http://<主机IP>:18799`。

```sh
python3 demo/unimp/hosts/harmony/stage.py \
  --wgt path/to/gio-unimp-guest.wgt \
  --out /tmp/gio-unimp-harmony-host
cd /tmp/gio-unimp-harmony-host
export DEVECO_SDK_HOME=/Applications/DevEco-Studio.app/Contents/sdk
export NODE_HOME=/Applications/DevEco-Studio.app/Contents/tools/node
export JAVA_HOME=/Applications/DevEco-Studio.app/Contents/jbr/Contents/Home
/Applications/DevEco-Studio.app/Contents/tools/ohpm/bin/ohpm install
/Applications/DevEco-Studio.app/Contents/tools/hvigor/bin/hvigorw assembleHap -p buildMode=debug --no-daemon
```

产物位于 `entry/build/default/outputs/default/entry-default-unsigned.hap`。在 DevEco Studio 配置真机测试签名后安装即可按 [客体操作顺序](../../guest/fixture/README.md#操作顺序) 验证 5 类事件、可信 `domain`、共享会话、身份写入开关及 JSON / Protobuf 双模式上报。
