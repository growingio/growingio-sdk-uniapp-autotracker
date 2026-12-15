import { describe, expect, it, vi } from 'vitest'
import { createUniMPTransport, type UniMPGuestHost } from '../../src/platform/unimp-transport.js'
import { HYBRID_MAX_BYTES, UNIMP_BRIDGE_EVENT, wireBytes, type UniMPMessage } from '../../src/plugins/gioHybridAdapter/contract.js'

const sampleMessage: UniMPMessage = {
  messageType: 'dispatchEvent',
  data: JSON.stringify({ eventType: 'CUSTOM', timestamp: 100, eventName: 'tap' }),
}

describe('UniMP unified transport', () => {
  it('prefers sendHostEvent over sendNativeEvent in auto mode and preserves host binding', () => {
    const received: Array<{ event: string; wire: string }> = []
    const sendNativeEvent = vi.fn()
    const host: UniMPGuestHost = {
      sendHostEvent(event, data) {
        expect(this).toBe(host)
        received.push({ event, wire: data })
      },
      sendNativeEvent,
    }
    const transport = createUniMPTransport(host, 'auto')
    expect(transport.send(sampleMessage)).toBe(true)
    expect(received).toEqual([{ event: UNIMP_BRIDGE_EVENT, wire: JSON.stringify(sampleMessage) }])
    expect(sendNativeEvent).not.toHaveBeenCalled()
  })

  it('falls back to sendNativeEvent when sendHostEvent is absent in auto mode', () => {
    const received: Array<{ event: string; wire: string; callbackType: string }> = []
    const host: UniMPGuestHost = {
      sendNativeEvent(event, data, callback) {
        expect(this).toBe(host)
        received.push({ event, wire: data, callbackType: typeof callback })
        callback('ignored')
      },
    }
    const transport = createUniMPTransport(host)
    expect(transport.send(sampleMessage)).toBe(true)
    expect(received).toEqual([{ event: UNIMP_BRIDGE_EVENT, wire: JSON.stringify(sampleMessage), callbackType: 'function' }])
  })

  it('respects explicit host-event and native-event modes without cross-falling back', () => {
    const hostEvent = vi.fn()
    const nativeEvent = vi.fn()
    expect(createUniMPTransport({ sendNativeEvent: nativeEvent }, 'host-event').send(sampleMessage)).toBe(false)
    expect(nativeEvent).not.toHaveBeenCalled()
    expect(createUniMPTransport({ sendHostEvent: hostEvent }, 'native-event').send(sampleMessage)).toBe(false)
    expect(hostEvent).not.toHaveBeenCalled()
    expect(createUniMPTransport({ sendHostEvent: hostEvent, sendNativeEvent: nativeEvent }, 'native-event').send(sampleMessage)).toBe(true)
    expect(nativeEvent).toHaveBeenCalledOnce()
    expect(hostEvent).not.toHaveBeenCalled()
  })

  it('silently degrades and returns false when neither channel is available or invocation throws', () => {
    const warn = vi.fn()
    expect(createUniMPTransport({}).send(sampleMessage)).toBe(false)
    expect(createUniMPTransport({}, 'auto', warn).send(sampleMessage)).toBe(false)
    expect(warn).toHaveBeenCalledTimes(1)

    const brokenHostGetter = {
      get sendHostEvent(): never { throw new Error('host getter failed') },
      sendNativeEvent: vi.fn(),
    }
    expect(createUniMPTransport(brokenHostGetter, 'auto').send(sampleMessage)).toBe(true)
    expect(brokenHostGetter.sendNativeEvent).toHaveBeenCalledOnce()

    const throwingHost: UniMPGuestHost = { sendHostEvent: () => { throw new Error('ipc failed') } }
    expect(createUniMPTransport(throwingHost, 'auto', warn).send(sampleMessage)).toBe(false)
    expect(warn).toHaveBeenCalledTimes(2)

    const throwingNative: UniMPGuestHost = { sendNativeEvent: () => { throw new Error('native failed') } }
    expect(createUniMPTransport(throwingNative, 'auto', warn).send(sampleMessage)).toBe(false)
    expect(warn).toHaveBeenCalledTimes(3)
  })

  it('drops messages exceeding 256 KB UTF-8 bytes and accepts messages at the exact limit', () => {
    const sent: string[] = []
    const warn = vi.fn()
    const transport = createUniMPTransport({ sendHostEvent: (_event, data) => sent.push(data) }, 'auto', warn)
    const emptyWire = JSON.stringify({ messageType: 'setNativeUserId', data: '' })
    const exactAscii = 'a'.repeat(HYBRID_MAX_BYTES - wireBytes(emptyWire))
    expect(wireBytes(JSON.stringify({ messageType: 'setNativeUserId', data: exactAscii }))).toBe(HYBRID_MAX_BYTES)
    expect(transport.send({ messageType: 'setNativeUserId', data: exactAscii })).toBe(true)
    expect(transport.send({ messageType: 'setNativeUserId', data: `${exactAscii}x` })).toBe(false)

    // Multi-byte UTF-8 check: 90_000 Chinese chars = 270_000 UTF-8 bytes (> 256 KB) even though length < 256*1024
    const multibyteOverflow = '中'.repeat(90_000)
    expect(multibyteOverflow.length).toBeLessThan(HYBRID_MAX_BYTES)
    expect(transport.send({ messageType: 'setNativeUserId', data: multibyteOverflow })).toBe(false)
    expect(sent).toHaveLength(1)
    expect(warn).toHaveBeenCalledTimes(2)
  })
})
