# 传统 uni-app 鸿蒙宿主示例

宿主页面使用传统 uni-app Vue 3，DevEco 工程使用 DCloud `UniEntryAbility` 载入页面和本地控制模块。原生控制仅允许指定的宿主运行时调用。客体打开、权限、采集门禁和队列使用[鸿蒙原生宿主](../unimp-harmony-host/)的同一个实现。

先准备[共用 WGT](../../integrations/unimp/README.md#构建共用联调-wgt)和对应的 GrowingIO HarmonyOS 源码，再从仓库根目录组装 DevEco 项目。

```sh
python3 demo/unimp-harmony-uniapp-host/stage.py \
  --sdk "$GIO_HARMONY_SDK" --wgt "$GIO_GUEST_WGT" \
  --compiler "$GIO_UNI_COMPILER_ROOT" --out "$GIO_HARMONY_PROJECT" \
  --collector "$GIO_COLLECTOR_URL"
```

在 DevEco Studio 打开生成的工程，按[鸿蒙宿主说明](../../integrations/unimp/harmony/README.md)安装依赖、构建和配置真机测试签名。包名为 `com.growingio.unimp.harmonyuniapp`，主页面显示客体开启、隐藏、关闭、宿主采集和身份授权开关。真机操作和收包核验共用 [UniMP 联调步骤](../../integrations/unimp/README.md#设备收包核验)。
