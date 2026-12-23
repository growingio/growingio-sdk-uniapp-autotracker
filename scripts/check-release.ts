import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { build } from 'esbuild'
import { dist, files, hashes, metadata, modulesDir, npmDir, npmName, root, sourceHash, uniModuleId } from './release-layout.js'
import { MINI_PROGRAM_TARGETS } from '../src/constants/miniprogram.js'

const state = JSON.parse(await readFile(join(dist, 'build-state.json'), 'utf8')) as { sourceHash: string; npm: Record<string, string>; uni: Record<string, string> }
assert.equal(state.sourceHash, await sourceHash(), '源码或发布配置已变化，请重新构建')
for (const [directory, expected, channel] of [[npmDir, state.npm, 'npm'], [modulesDir, state.uni, 'uni_modules']] as const) {
  assert.deepEqual(await hashes(directory), expected, `${channel} 产物被修改或含旧文件`)
  const entries = await files(directory)
  for (const required of ['index.js', 'index.d.ts', 'autotrack.js', 'autotrack.d.ts', 'vite.js', 'vite.d.ts', 'vite-runtime.js', 'LICENSE', 'THIRD_PARTY_LICENSES.txt']) assert.ok(entries.includes(required), required)
  assert.ok(entries.every((file) => !file.endsWith('.ts') || file.endsWith('.d.ts')), '不能交付 TS 源码')
  assert.ok(entries.every((file) => !/(^|\/)(?:demo|test|scripts|node_modules|\.git|\.env)(?:\/|$)/.test(file)), '包含开发文件')
  const rootFiles = new Set(['index.js', 'index.d.ts', 'autotrack.js', 'autotrack.d.ts', 'vite.js', 'vite.d.ts', 'vite-runtime.js', 'package.json', 'README.md', 'LICENSE', 'THIRD_PARTY_LICENSES.txt'])
  assert.ok(entries.every((file) => rootFiles.has(file)
    || /^src\/(?:adapters|constants|core|platform|plugins|types|utils)\/(?:[A-Za-z0-9-]+\/)*[A-Za-z0-9-]+\.(?:js|d\.ts)$/.test(file)
    || file === 'src/compiler/vite.d.ts'), '文件不在交付白名单内')
  const pkg = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'))
  assert.equal(pkg.name, channel === 'npm' ? npmName : uniModuleId)
  assert.equal(pkg.version, metadata.version)
  assert.deepEqual(pkg.repository, metadata.repository)
  assert.equal(pkg.private, false)
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.description, metadata.description)
  assert.equal(await readFile(join(directory, 'README.md'), 'utf8'), await readFile(join(root, 'README.md'), 'utf8'), '交付包接入说明必须与当前源码一致')
  assert.equal(pkg.dependencies, undefined, '编译器依赖必须随 Vite 工具打包')
  assert.equal(pkg.devDependencies, undefined)
  if (channel === 'uni_modules') {
    assert.equal(pkg.id, uniModuleId)
    assert.equal(pkg.dcloudext?.type, 'sdk-js', 'uni_modules 应使用通用 JS SDK 分类')
    assert.ok(Array.isArray(pkg.keywords) && pkg.keywords.length >= 1 && pkg.keywords.length <= 5, '插件市场要求 1 到 5 个关键词')
    assert.ok(pkg.dcloudext?.declaration?.data && pkg.dcloudext?.declaration?.permissions, '插件市场要求声明采集数据与权限')
    const platforms = pkg.uni_modules?.platforms?.client?.['uni-app']
    assert.deepEqual(platforms?.mp, Object.fromEntries(MINI_PROGRAM_TARGETS.map(target => [target.slice(3), '√'])), '八端小程序平台声明缺失或不一致')
    assert.deepEqual(platforms?.app, { vue: '√', nvue: 'x', android: '√', ios: '√', harmony: '√' })
    assert.deepEqual(platforms?.web, { chrome: 'x', safari: 'x' })
  }
  for (const entry of ['.', './vite', './autotrack']) {
    assert.ok(entries.includes(pkg.exports[entry].types.slice(2)))
    assert.ok(entries.includes(pkg.exports[entry].import.slice(2)))
  }
  const runtime = await build({ entryPoints: [join(directory, 'index.js'), join(directory, 'autotrack.js')], outdir: 'unused', bundle: true, write: false, platform: 'browser', format: 'esm', metafile: true })
  assert.ok(Object.keys(runtime.metafile.inputs).every((file) => !file.includes('node_modules/') && !file.endsWith('vite-runtime.js')), '编译依赖进入了 App 运行时')
}
assert.deepEqual(Object.keys(state.npm), Object.keys(state.uni))
for (const file of Object.keys(state.npm)) {
  if (file !== 'vite.js' && file !== 'package.json') assert.equal(state.npm[file], state.uni[file], `两种渠道代码不一致:${file}`)
}

// 校验 UniMP 宿主 UTS 薄封装插件目录完整性和原生依赖配置。
const utsBridgeDir = join(root, 'integrations/unimp/uts/uni_modules/gio-unimp-bridge')
const utsEntries = await files(utsBridgeDir)
for (const required of [
  'package.json',
  'utssdk/interface.uts',
  'utssdk/app-android/config.json',
  'utssdk/app-android/index.uts',
  'utssdk/app-ios/config.json',
  'utssdk/app-ios/index.uts',
  'utssdk/app-harmony/config.json',
  'utssdk/app-harmony/index.uts',
]) assert.ok(utsEntries.includes(required), `UTS 桥接插件缺失文件:${required}`)
const utsPkg = JSON.parse(await readFile(join(utsBridgeDir, 'package.json'), 'utf8'))
assert.equal(utsPkg.id, 'gio-unimp-bridge')
assert.equal(utsPkg.dcloudext?.type, 'uts')
const androidUtsConfig = JSON.parse(await readFile(join(utsBridgeDir, 'utssdk/app-android/config.json'), 'utf8'))
assert.ok(Array.isArray(androidUtsConfig.dependencies) && androidUtsConfig.dependencies.some((dep: string) => dep.startsWith('com.growingio.android:uniapp:')), 'Android UTS 依赖缺失')
const iosUtsConfig = JSON.parse(await readFile(join(utsBridgeDir, 'utssdk/app-ios/config.json'), 'utf8'))
assert.ok(Array.isArray(iosUtsConfig['dependencies-pods']) && iosUtsConfig['dependencies-pods'].some((pod: { name?: string }) => pod?.name === 'GrowingAnalytics/UniApp'), 'iOS UTS 依赖缺失')
const harmonyUtsConfig = JSON.parse(await readFile(join(utsBridgeDir, 'utssdk/app-harmony/config.json'), 'utf8'))
assert.ok(typeof harmonyUtsConfig.dependencies?.['@growingio/analytics'] === 'string', 'HarmonyOS UTS 依赖缺失')

console.log(`release_checked:${metadata.version}`)
