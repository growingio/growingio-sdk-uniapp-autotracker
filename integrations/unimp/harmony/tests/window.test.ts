import assert from 'node:assert/strict'
import test from 'node:test'
import { WindowLifetime } from '../bridge/WindowLifetime'

test('late WINDOW_DESTROYED and old host close cannot tear down a reopened appId', () => {
  let owner = ''
  let clears = 0
  let retired = 0
  let cleanups = 0
  let running = true
  let notify!: () => void
  const window = {
    on(event: 'close' | 'show', callback: () => void) { if (event === 'close') notify = callback },
    hide() {},
    show() {},
    close() {
      this.close() // Reentrant lifecycle callback during synchronous native teardown.
      owner = ''
      clears++
      notify()
      running = false
    },
    isRunning() { return running }
  }
  owner = 'A'
  const lifetime = new WindowLifetime(window, () => retired++, () => {
    cleanups++
    assert.equal(lifetime.isRunning(), false)
    owner = 'B'
  }, () => true, () => true)
  window.close()
  window.close() // DCloud's timer resolves against the original instance.
  window.close() // A previously captured host handle.
  notify()
  assert.equal(owner, 'B')
  assert.deepEqual([clears, cleanups, retired], [1, 1, 1])
})

test('an early close retires immediately and keeps the host runtime until the hidden window initializes', async () => {
  const listeners = new Map<string, () => void>()
  let currentRuntime = 'host'
  let ready = false
  let closed = false
  let retired = 0
  let released = 0
  const window = {
    on(event: 'close' | 'show' | '_init', callback: () => void) { listeners.set(event, callback) },
    hide() {},
    show() {},
    close() {
      const previous = currentRuntime
      currentRuntime = 'guest'
      if (!ready) throw new Error('waiting for window')
      closed = true
      currentRuntime = previous
      listeners.get('close')!()
    },
    isRunning() { return !closed }
  }
  const lifetime = new WindowLifetime(window, () => retired++, () => released++, () => ready, () => false)
  assert.doesNotThrow(() => window.close())
  assert.equal(currentRuntime, 'host')
  assert.equal(lifetime.acceptsCalls(), false)
  assert.equal(lifetime.isRunning(), true)
  assert.deepEqual([retired, released], [1, 0])
  ready = true
  listeners.get('_init')!()
  await Promise.resolve()
  assert.equal(lifetime.isRunning(), false)
  assert.deepEqual([retired, released], [1, 1])
})

test('host foreground changes do not make an explicitly hidden guest visible', () => {
  let showing = true
  const window = {
    on() {},
    close() {},
    hide() { showing = false },
    show() { showing = true },
    isRunning() { return true }
  }
  const lifetime = new WindowLifetime(window, () => {}, () => {}, () => true, () => showing)
  assert.equal(lifetime.isVisible(), true)
  lifetime.hide()
  assert.equal(lifetime.isVisible(), false)
  showing = true // The runtime can report a foreground transition after hide.
  assert.equal(lifetime.isVisible(), false)
  showing = false
  lifetime.show()
  assert.equal(lifetime.isVisible(), true)
})

test('a newly allocated window closes even if its renderer never initializes', { timeout: 1000 }, async () => {
  let ready = false
  let closed!: () => void
  let closeCount = 0
  const closedWindow = new Promise<void>(resolve => { closed = resolve })
  const window = {
    on() {},
    close() { closeCount++ },
    hide() {},
    show() {},
    isRunning() { return true }
  }
  const lifetime = new WindowLifetime(window, () => {}, closed, () => ready, () => false)
  window.close()
  assert.equal(closeCount, 0)
  ready = true
  await closedWindow
  assert.equal(closeCount, 1)
  assert.equal(lifetime.isRunning(), false)
})
