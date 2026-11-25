import { describe, expect, it, vi } from 'vitest'
import { UniMPEventPort, type UniMPEventHost } from '../../src/platform/unimp-event.js'
import { HybridPortFailure, type UniMPRequest } from '../../src/plugins/gioHybridAdapter/contract.js'

const request: UniMPRequest = {
  version: 1, requestId: 1, instanceId: 'guest-js', generation: 1, method: 'hello',
  payload: { appId: 'guest', accountId: 'account', dataSourceId: 'source', idMapping: false, sdkVersion: '1.0.0' },
}

describe('UniMP event transport', () => {
  it('drops replies before and after the callback microtask when disposed', async () => {
    let callback: (reply: unknown) => void = () => { throw new Error('transport did not run') }
    const sendNativeEvent = vi.fn((_name: string, _data: string, reply: typeof callback) => { callback = reply })
    const port = new UniMPEventPort({ sendNativeEvent })
    const done = vi.fn()
    port.request(request, done)
    callback({ unexpected: 'object' })
    await Promise.resolve()
    expect(done).not.toHaveBeenCalled()
    callback('{"status":"ok"}')
    port.dispose()
    callback('{"status":"ok"}')
    port.request(request, done)
    await Promise.resolve()
    expect(done).not.toHaveBeenCalled()
    expect(sendNativeEvent).toHaveBeenCalledTimes(1)
  })

  it('reports fixed failure codes when reading or invoking the host API fails', () => {
    const unreadable = { get sendNativeEvent(): never { throw new Error('private host details') } }
    const invalid = { sendNativeEvent: true } as unknown as UniMPEventHost
    const failing = { sendNativeEvent() { throw new Error('private host details') } }
    expect(() => new UniMPEventPort(unreadable).request(request, vi.fn())).toThrow(new HybridPortFailure('module_missing'))
    expect(() => new UniMPEventPort(invalid).request(request, vi.fn())).toThrow(new HybridPortFailure('invalid_module'))
    expect(() => new UniMPEventPort(failing).request(request, vi.fn())).toThrow(new HybridPortFailure('invoke_error'))
  })
})
