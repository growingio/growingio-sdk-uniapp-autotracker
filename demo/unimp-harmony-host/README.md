# HarmonyOS 原生 ArkUI 测试宿主

此工程将共用 C01 WGT 嵌入 DevEco 的原生 HarmonyOS 应用。宿主包名为 `com.growingio.unimp.harmonyhost`，客体 appId 为 `__UNI__834057E`。测试用账户为 `gio-unimp-android`，数据源为 `unimp-android`，启用身份映射。测试界面可以打开、定时隐藏、恢复和定时关闭客体，调整宿主采集及客体身份写入许可。客体身份写入默认关闭。

## 生成与编译

准备包含提交 `0be5f3495f88bce50742079a0bc679eb70add126` 的 [GrowingIO HarmonyOS SDK](https://github.com/growingio/growingio-sdk-harmonyos) 本地仓库、HBuilderX 5.34、Python 3.12 以上和 API 26 的 DevEco Studio。脚本从指定提交归档源码，补丁只应用到输出目录。HBuilderX 随附运行时的版本是 5.33.2026102101，脚本校验其 SHA-256。

在本仓库根目录执行以下命令，`--out` 指定一个空目录。默认 Collector 是设备本机的 18799 端口。真机使用局域网采集器时，传入设备可达的 `--collector http://主机IP:18799` 地址，再编译宿主。

```sh
python3 demo/unimp-harmony-host/stage.py \
  --sdk ../growingio-sdk-harmonyos \
  --wgt test-results/unimp-mobile/artifacts/gio-unimp-mobile-C01.wgt \
  --out /tmp/gio-unimp-harmony-host
cd /tmp/gio-unimp-harmony-host
export DEVECO_SDK_HOME=/Applications/DevEco-Studio.app/Contents/sdk
export NODE_HOME=/Applications/DevEco-Studio.app/Contents/tools/node
export JAVA_HOME=/Applications/DevEco-Studio.app/Contents/jbr/Contents/Home
/Applications/DevEco-Studio.app/Contents/tools/ohpm/bin/ohpm install
/Applications/DevEco-Studio.app/Contents/tools/hvigor/bin/hvigorw assembleHap -p buildMode=debug --no-daemon
```

产物位于 `entry/build/default/outputs/default/entry-default-unsigned.hap`。使用 DevEco 配置测试签名后即可安装。打包使用 SDK 的真实 arm64 运行时和 ArkTS 字节码，`resources/resfile/__UNI__834057E.wgt` 与传入的 WGT 逐字节相同。用 `shasum -a 256` 比较 WGT 哈希。

## 设备验收

打开客体前会解包随宿主发布的 WGT，设置测试身份 `fixture-host / fixture-key`，并由原生 SDK 记录 `uni_mp_host_control` 宿主事件。按共用客体页面顺序执行操作，检查 Collector 中的宿主与客体 domain、平台 `HarmonyOS`、用户切换、PAGE 关联、敏感输入过滤与补发。宿主测试配置发送未加密、未压缩的 JSON，便于使用同一测试 Collector 查验事件。

已完成 API 26 未签名构建、包体检查和桌面协议测试。签名、安装、窗口真机行为和 Collector 回执留待设备验收。详细数据流与宿主接入方式见[鸿蒙桥接说明](../../integrations/unimp/harmony/README.md)。
