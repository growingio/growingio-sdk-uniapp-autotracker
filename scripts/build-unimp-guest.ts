import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { modulesDir, root, sourceHash, uniModuleId } from './release-layout.js'

const [filename, versionName, versionCode, marker] = process.argv.slice(2)
assert.ok(typeof filename === 'string' && filename.endsWith('.wgt') && versionName && versionCode && marker && /^\d+$/.test(versionCode),
  '用法：pnpm exec tsx scripts/build-unimp-guest.ts 输出.wgt versionName versionCode 构建标识')
assert.ok(process.env.GIO_UNI_COMPILER_ROOT, '请指定 HBuilderX 的 uniapp-cli-vite 目录 GIO_UNI_COMPILER_ROOT')
const artifact = resolve(filename)
const compilerRoot = resolve(process.env.GIO_UNI_COMPILER_ROOT)
const require = createRequire(join(compilerRoot, 'package.json'))
const cli = require.resolve('@dcloudio/vite-plugin-uni/bin/uni.js')
const compilerVersion = require('@dcloudio/vite-plugin-uni/package.json').version as string
const buildState = JSON.parse(await readFile(join(root, 'dist/build-state.json'), 'utf8')) as { sourceHash: string }
assert.equal(buildState.sourceHash, await sourceHash(), '请先运行 pnpm run build:sdk')

const fixture = join(root, 'demo/unimp-android-guest')
const stage = await mkdtemp(join(tmpdir(), 'gio-unimp-wgt-'))
try {
  for (const entry of ['App.vue', 'index.html', 'main.ts', 'pages', 'pages.json', 'sdk-state.ts', 'vite.config.ts']) {
    await cp(join(fixture, entry), join(stage, entry), { recursive: true })
  }
  const manifest = JSON.parse(await readFile(join(fixture, 'manifest.json'), 'utf8'))
  await writeFile(join(stage, 'manifest.json'), JSON.stringify({ ...manifest, description: 'GrowingIO UniMP 宿主采集联调', versionName, versionCode }))
  await writeFile(join(stage, 'fixture-build.ts'), `export const buildMarker = ${JSON.stringify(marker)}\n`)
  await writeFile(join(stage, 'package.json'), JSON.stringify({ private: true, dependencies: { '@dcloudio/uni-app-plus': compilerVersion } }))
  await mkdir(join(stage, 'node_modules'))
  for (const entry of await readdir(join(compilerRoot, 'node_modules'))) {
    if (!entry.startsWith('.')) await symlink(join(compilerRoot, 'node_modules', entry), join(stage, 'node_modules', entry), 'dir')
  }
  await cp(modulesDir, join(stage, 'uni_modules', uniModuleId), { recursive: true })
  const output = join(stage, 'www')
  const compile = spawnSync(process.execPath, [cli, 'build', '-p', 'app', '--minify', 'esbuild'], {
    cwd: stage,
    env: { ...process.env, NODE_ENV: 'production', UNI_PLATFORM: 'app', UNI_CLI_CONTEXT: stage, VITE_ROOT_DIR: stage, UNI_INPUT_DIR: stage, UNI_OUTPUT_DIR: output },
    encoding: 'utf8', timeout: 60_000, maxBuffer: 10 * 1024 * 1024,
  })
  const log = (compile.stdout ?? '') + (compile.stderr ?? '')
  assert.equal(compile.status, 0, compile.error?.message ?? log)
  assert.doesNotMatch(log, /(?:Build failed|\[gio-uniapp-autotrack\])/, log)
  const compiled = JSON.parse(await readFile(join(output, 'manifest.json'), 'utf8'))
  assert.equal(compiled.id, manifest.appid)
  assert.equal(compiled.version.name, versionName)
  assert.equal(String(compiled.version.code), versionCode)
  const service = await readFile(join(output, 'app-service.js'), 'utf8')
  const config = await readFile(join(output, 'app-config-service.js'), 'utf8')
  for (const value of [marker, 'GrowingIOUniMPBridge', 'growingio.unimp.invoke', 'bindOpening', 'pages/home/index', 'pages/detail/index']) {
    assert.ok(service.includes(value), `未在编译产物找到 ${value}`)
  }
  for (const route of ['pages/home/index', 'pages/detail/index']) assert.ok(config.includes(route), `未在 App 配置找到 ${route}`)
  assert.match(service, /schemaVersion:\s*2,\s*source:\s*["']template["']/)
  const archive = join(stage, 'guest.wgt')
  const zip = spawnSync('zip', ['-q', '-r', archive, '.'], { cwd: output, encoding: 'utf8' })
  assert.equal(zip.status, 0, zip.error?.message ?? zip.stderr)
  await mkdir(dirname(artifact), { recursive: true })
  await copyFile(archive, artifact)
  const sha256 = createHash('sha256').update(await readFile(artifact)).digest('hex')
  console.log(JSON.stringify({ artifact, sha256, appId: compiled.id, versionName, versionCode, marker, compilerVersion }, null, 2))
} finally {
  await rm(stage, { recursive: true, force: true })
}
