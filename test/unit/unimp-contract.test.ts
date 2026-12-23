import { describe, expect, it } from 'vitest'
import {
  HYBRID_MAX_BYTES,
  UNIMP_BRIDGE_EVENT,
  normalizeUniMPConfig,
  validHybridOptions,
  wireBytes,
} from '../../src/plugins/gioHybridAdapter/contract.js'
import { unimpConfig, unimpResolved } from '../support/unimp-host.js'

describe('UniMP bridge contract', () => {
  it('exports the unified bridge event name, byte cap and UTF-8 byte counter', () => {
    expect(UNIMP_BRIDGE_EVENT).toBe('__gio_unimp_bridge__')
    expect(HYBRID_MAX_BYTES).toBe(256 * 1024)
    expect(wireBytes('a中😀')).toBe(8)
  })

  it('normalizes UniMP config with optional appId and rejects local-runtime-only options', () => {
    expect(normalizeUniMPConfig({ ...unimpConfig, appId: '  real-app/😀  ' })).toEqual({
      ...unimpResolved,
      appId: 'real-app/😀',
    })
    const { appId: _omitted, ...withoutAppId } = unimpConfig
    expect(normalizeUniMPConfig(withoutAppId)).toEqual({
      accountId: 'account',
      dataSourceId: 'source',
      dataCollect: true,
      idMapping: true,
      debug: false,
    })
    expect(normalizeUniMPConfig({ ...unimpConfig, appId: '😀'.repeat(256), serverUrl: undefined })).not.toBeNull()
    expect(normalizeUniMPConfig({ ...unimpConfig, dataCollect: 1, idMapping: 'true', debug: 1 })).toMatchObject({
      dataCollect: true,
      idMapping: false,
      debug: false,
    })
    for (const input of [
      null,
      [],
      { ...unimpConfig, runtime: 'app' },
      { ...unimpConfig, appId: '' },
      { ...unimpConfig, appId: '   ' },
      { ...unimpConfig, appId: 123 },
      { ...unimpConfig, appId: '\ud800' },
      { ...unimpConfig, appId: 'a'.repeat(257) },
      { ...unimpConfig, accountId: 'a'.repeat(300000) },
      ...['serverUrl', 'sessionExpires', 'appChannel', 'appVersion', 'keepAlive', 'uploadInterval', 'forceLogin', 'miniprogramStorage', 'storageType', 'cookieDomain', 'webStorageSubInstance', 'hashtag', 'embeddedAdapter']
        .map(key => ({ ...unimpConfig, [key]: null })),
    ]) {
      expect(normalizeUniMPConfig(input)).toBeNull()
    }
  })

  it('validates HybridOptions and rejects legacy transport names and callbacks', () => {
    expect(validHybridOptions(undefined)).toBe(true)
    expect(validHybridOptions({})).toBe(true)
    expect(validHybridOptions({ penetrateHybrid: false })).toBe(true)
    expect(validHybridOptions({ transport: 'auto', penetrateHybrid: true })).toBe(true)
    expect(validHybridOptions({ transport: 'host-event' })).toBe(true)
    expect(validHybridOptions({ transport: 'native-event' })).toBe(true)
    for (const invalid of [
      null,
      [],
      { transport: 'native-module' },
      { transport: 'uni-mp-event' },
      { penetrateHybrid: 1 },
      { onReady: () => undefined },
      { onError: () => undefined },
      { unknown: true },
    ]) {
      expect(validHybridOptions(invalid)).toBe(false)
    }
  })
})
