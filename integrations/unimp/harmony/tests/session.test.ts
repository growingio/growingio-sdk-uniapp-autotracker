import assert from 'node:assert/strict'
import test from 'node:test'
import { Opening, type Tracker } from '../bridge/Session'

function fixture() {
  let writable = true
  let visible = true
  const calls: unknown[] = []
  const tracker: Tracker = {
    accountId: 'project', dataSourceId: 'source', idMapping: true, sdkVersion: '2.8.0',
    dataCollect: true, live: () => true,
    setIdentity(id, key) { calls.push([id, key]) },
    async enqueue(domain, draft, timestamp) { calls.push([domain, JSON.parse(draft), timestamp]); return true }
  }
  let serial = 0
  const opening = new Opening('trusted', () => writable, () => true, () => visible, () => tracker, () => 'lease' + ++serial)
  let requestId = 0
  let generation = 1
  let connectionId = ''
  const config = {appId: 'trusted', accountId: 'project', dataSourceId: 'source', idMapping: true, sdkVersion: 'guest'}
  async function send(method: string, payload: object, override = {}) {
    const request = {method, payload, version: 1, instanceId: 'renderer', requestId: ++requestId, generation,
      connectionId: method === 'hello' ? undefined : connectionId, ...override}
    const reply = JSON.parse(await opening.invoke(JSON.stringify(request)))
    if (method === 'hello' && reply.status === 'ok') connectionId = reply.connectionId
    return reply
  }
  return {opening, tracker, calls, send, config, hello: () => send('hello', config),
    reconnect: () => { generation++; return send('hello', config) },
    policy: (write: boolean, show: boolean) => { writable = write; visible = show }}
}

test('bind native configuration, reject retired, old generation, replay and JS instance replacement', async () => {
  const f = fixture()
  assert.equal((await f.send('hello', {...f.config, appId: 'other'})).code, 'configuration_mismatch')
  const first = await f.hello()
  assert.equal(first.payload.platform, 'HarmonyOS')
  assert.equal((await f.hello()).code, 'stale_connection')
  assert.equal((await f.send('hello', f.config, {generation: 2, instanceId: 'different'})).code, 'stale_connection')
  assert.notEqual((await f.reconnect()).connectionId, first.connectionId)
  assert.equal((await f.send('clearUserId', {}, {generation: 1, connectionId: first.connectionId})).code, 'stale_connection')
  assert.equal((await f.send('clearUserId', {}, {requestId: 1})).code, 'duplicate_request')
  const waiting = f.send('clearUserId', {})
  f.opening.retire()
  assert.equal((await waiting).code, 'source_closed')
  assert.deepEqual(f.calls, [])
})

test('PAGE admission links later events with its timestamp, including zero', async () => {
  const f = fixture()
  await f.hello()
  const dispatch = (event: object) => f.send('dispatchEvent', {event, pageViewId: 'P'})
  const page = {eventType: 'PAGE', path: '/home', query: '', timestamp: 0}
  const click = {eventType: 'VIEW_CLICK', path: '/home', query: '', timestamp: 8, xpath: '/button', index: 1}
  assert.equal((await dispatch(click)).code, 'page_unavailable')
  assert.equal((await dispatch(page)).status, 'accepted')
  assert.equal((await dispatch(page)).code, 'invalid_payload')
  assert.equal((await dispatch({...click, query: 'other'})).code, 'page_unavailable')
  assert.equal((await dispatch({...click, deviceId: 'forged'})).code, 'invalid_payload')
  assert.equal((await dispatch({...click, eventType: 'VIEW_CHANGE'})).code, 'invalid_payload')
  assert.equal((await dispatch(click)).status, 'accepted')
  assert.deepEqual(f.calls, [['trusted', page, undefined], ['trusted', click, 0]])
  await f.reconnect()
  assert.equal((await dispatch(click)).code, 'page_unavailable')
})

test('wait for native receipt, recheck collection and identity permission at execution', async () => {
  const f = fixture()
  await f.hello()
  let finish!: (ok: boolean) => void
  f.tracker.enqueue = () => new Promise(r => {finish = r})
  const pending = f.send('dispatchEvent', {event: {eventType: 'CUSTOM', eventName: 'ok', timestamp: 1}})
  const identity = f.send('setUserId', {userId: 'alice'})
  await Promise.resolve()
  f.policy(false, false)
  finish(true)
  assert.equal((await pending).host.containerVisible, false)
  assert.equal((await identity).code, 'identity_not_allowed')
  assert.equal((await f.send('dispatchEvent', {event: {eventType: 'LOGIN_USER_ATTRIBUTES', timestamp: 1, attributes: {a: 'b'}}})).code, 'identity_not_allowed')
  f.policy(true, true)
  assert.equal((await f.send('setUserId', {userId: 'bob', userKey: 'B'})).status, 'ok')
  Object.assign(f.tracker, {dataCollect: false})
  const gated = await f.send('clearUserId', {})
  assert.equal(gated.code, 'collection_disabled')
  assert.equal(gated.host.dataCollect, false)
  assert.deepEqual(f.calls, [['bob', 'B']])
})

test('failed native admission, ambiguous mutation, oversize wire and forged envelope', async () => {
  const f = fixture()
  await f.hello()
  f.tracker.enqueue = async () => false
  const event = {eventType: 'CUSTOM', timestamp: 1234, eventName: '_x', attributes: {a: '0'}}
  assert.equal((await f.send('dispatchEvent', {event})).code, 'queue_full')
  f.tracker.enqueue = async () => { throw Error() }
  assert.equal((await f.send('dispatchEvent', {event})).status, 'unknown')
  assert.equal((await f.send('dispatchEvent', {event}, {userId: 'forged'})).code, 'invalid_payload')
  assert.equal(JSON.parse(await f.opening.invoke('界'.repeat(90000))).code, 'payload_too_large')
  assert.equal(JSON.parse(await f.opening.invoke('null')).code, 'invalid_payload')
})
