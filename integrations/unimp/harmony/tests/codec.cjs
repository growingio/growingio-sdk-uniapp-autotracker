// Exercise the staged SDK's actual protobuf and request encoders on Node.
// The two platform I/O adapters capture the body and headers without sending a request.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const ts = require('typescript')

const sdk = path.resolve(process.argv[2], 'GrowingAnalytics')
const components = path.join(sdk, 'src/main/ets/components')
const cache = new Map()
function compile(file, resolve) {
  const source = fs.readFileSync(file, 'utf8').replace(/^@Concurrent$/gm, '')
  const js = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2021, module: ts.ModuleKind.CommonJS, esModuleInterop: true }
  }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', js)(resolve, module, module.exports)
  return module.exports
}

function dep(name, parent) {
  if (name === '@ohos.file.fs') return fs
  if (name === 'buffer') return require('node:buffer')
  let dir = parent
  while (!fs.existsSync(path.join(dir, 'oh_modules', name))) {
    if (dir === path.dirname(dir)) throw Error('Missing staged dependency ' + name)
    dir = path.dirname(dir)
  }
  const pkg = fs.realpathSync(path.join(dir, 'oh_modules', name))
  const meta = JSON.parse(fs.readFileSync(path.join(pkg, 'oh-package.json5'), 'utf8'))
  const file = path.join(pkg, meta.main || 'index.js')
  if (!cache.has(file)) cache.set(file, compile(file, child => child.startsWith('.') ? require(path.resolve(path.dirname(file), child)) : dep(child, path.dirname(pkg))))
  return cache.get(file)
}

const schema = compile(path.join(components, 'utils/protobuf/event_pb.js'), name => dep(name, sdk))
const log = { LogUtil: { error: cb => { throw Error(cb()) } } }
const codec = compile(path.join(components, 'utils/Concurrent.ets'), name => {
  if (name === './protobuf/event_pb') return schema
  if (name === './LogUtil') return log
  if (name === '@ohos.buffer') return { from: v => new Uint8Array(Buffer.from(v)) }
  return dep(name, sdk)
})
class Task { constructor(fn, ...args) { this.run = () => fn(...args) } }
class Request { constructor(url, method, headers, body) { Object.assign(this, {url, method, headers, body}) } }
const platform = {
  '@hms.collaboration.rcp': {Request}, '@ohos.taskpool': {Task, execute: task => task.run()},
  '../utils/Concurrent': codec, '../utils/LogUtil': log, '../interfaces/GrowingConfig': {ConfigMode: {SaaS: 1}}
}
const network = compile(path.join(components, 'core/Network.ets'), name => platform[name]).default
async function verifyDatabaseAdmission() {
  const deps = { '../utils/LogUtil': {LogUtil: {info() {}, error() {}}} }
  const db = compile(path.join(components, 'event/EventDatabase.ets'), name => deps[name]).default
  class Core {
    context = {config: {mode: 0, dataCollectionEnabled: true}}
    isInitializedSuccessfully() { return true }
  }
  Core.core = new Core()
  const rows = []
  const native = {
    './AnalyticsCore': {__esModule: true, default: Core, SDK_VERSION: '2.8.0'},
    '../interfaces/GrowingConfig': {ConfigMode: {SaaS: 1}},
    '../event/EventDatabase': db,
    '../event/Event': {__esModule: true, default: class {}, EventType: {Page: 'PAGE'}, EventScene: {UniApp: 3}},
    '../event/EventBuilder': {build: e => { e.timestamp = 123456 }},
    '../event/EventPersistence': {fromEvent: e => ({uuid: '421e4b50-357f-4b06-af65-79553edc48e9', data: JSON.stringify(e)})},
    '../plugins/Plugins': {onEventWroteToDisk: () => { throw Error('optional debugger failed') }},
    './DeviceInfo': {orientation: 'PORTRAIT'}
  }
  const {UniMPAdmission} = compile(path.join(components, 'core/UniMPAdmission.ets'), name => native[name])
  assert.equal(UniMPAdmission.current(), undefined, 'hello must wait for database readiness')
  assert.equal(await db.writeEvent({}, true), false)
  assert.equal(db.eventsCache.length, 0)
  let finish
  db.store = {insert: (_, values) => { rows.push(values); return new Promise(resolve => {finish = resolve}) }}
  const tracker = UniMPAdmission.current()
  const draft = JSON.stringify({eventType: 'CUSTOM', timestamp: 0, eventName: 'ok'})
  const response = tracker.enqueue('trusted', draft, 100)
  assert.equal(rows[0].EVENT_UUID, '421e4b50-357f-8b06-af65-79553edc48e9')
  const data = JSON.parse(rows[0].DATA)
  assert.equal(data.domain, 'trusted')
  assert.equal(data.timestamp, 0)
  assert.equal(data.pageShowTimestamp, 100)
  assert.equal(data.uuid, undefined)
  finish(1)
  assert.equal(await response, true)
  db.store.insert = async (_, values) => { rows.push(values); throw Error('RDB unavailable') }
  await assert.rejects(tracker.enqueue('trusted', draft), /unconfirmed/)
  assert.equal(rows[1].EVENT_UUID, '421e4b50-357f-4b06-af65-79553edc48e9')
}

async function run() {
  await verifyDatabaseAdmission()
  const context = {config: {mode: 0, useProtobuf: true, requestOptions: {}, compressEnabled: false, encryptEnabled: false}}
  const page = {eventType: 'PAGE', platform: 'HarmonyOS', domain: '__UNI__834057E', timestamp: 100, path: '/hosted', eventSequenceId: 4}
  const ordinary = '421e4b50-357f-4b06-af65-79553edc48e9'
  const guestLink = '421e4b50-357f-8b06-af65-79553edc48e9'
  const request = (events, linkedIndex = -1) => network.generateRequest(1, 'http://unused',
    events.map((e, index) => ({uuid: index === linkedIndex ? guestLink : ordinary, data: JSON.stringify(e)})), context)
  const binary = await request([page])
  assert.equal(binary.headers['Content-Type'], 'application/protobuf')
  const dto = schema.event_pb.EventV3List.decode(new Uint8Array(binary.body)).values[0]
  assert.equal(dto.eventType, schema.event_pb.EventType.PAGE)
  assert.equal(dto.domain, page.domain)
  assert.equal(Number(dto.timestamp), 100)
  assert.equal(dto.platform, page.platform)
  assert.equal(dto.eventSequenceId, 4)
  const click = {...page, eventType: 'VIEW_CLICK', timestamp: 110, pageShowTimestamp: 100, xpath: '/button', eventSequenceId: 5}
  const linked = await request([page, click], 1)
  assert.equal(linked.headers['Content-Type'], 'application/json')
  assert.deepEqual(JSON.parse(Buffer.from(linked.body)), [page, click])
  const hostLink = await request([click])
  assert.equal(hostLink.headers['Content-Type'], 'application/protobuf')
  const collision = await request([{...page, attributes: {pageShowTimestamp: '100'}}])
  assert.equal(collision.headers['Content-Type'], 'application/protobuf')
  context.config.useProtobuf = false
  const json = await request([page])
  assert.equal(json.headers['Content-Type'], 'application/json')
  assert.deepEqual(JSON.parse(Buffer.from(json.body)), [page])
  console.log('Harmony SDK protobuf, JSON and linked-batch fallback verified')
}
run().catch(err => { console.error(err); process.exitCode = 1 })
