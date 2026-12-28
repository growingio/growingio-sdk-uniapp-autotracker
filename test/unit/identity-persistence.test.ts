import { describe, expect, it } from 'vitest'

import { IdentityPersistence } from '../../src/core/storage/index.js'
import { serializeIdentityRecord } from '../../src/core/userStore.js'
import type { StoragePort } from '../../src/types/index.js'

/** 构造身份存储读取结果并记录本键写入和删除，验证故障隔离。 */
function port(read: Awaited<ReturnType<StoragePort['read']>>): { port: StoragePort; writes: string[]; removals: string[] } {
  const writes: string[] = []
  const removals: string[] = []
  return {
    port: {
      persistentQueue: true,
      read: async () => read,
      write: async (_area, _key, value) => { writes.push(value); return { kind: 'ok' } },
      remove: async (_area, key) => { removals.push(key); return { kind: 'ok' } },
    },
    writes,
    removals,
  }
}

describe('IdentityPersistence', () => {
  it('restores a protected record without generating or rewriting identity', async () => {
    const value = serializeIdentityRecord({ deviceId: 'visitor', userId: 'A', userKey: null }, 'source')
    const backend = port({ kind: 'value', value })
    const persistence = new IdentityPersistence(backend.port, 'gio:v1:source:identity', 'source', () => 'new-visitor')
    await expect(persistence.hydrate()).resolves.toStrictEqual({
      identity: { deviceId: 'visitor', userId: 'A', userKey: null }, source: 'restored',
    })
    expect(backend.writes).toStrictEqual([])
  })

  it('generates on a missing record and removes only the identity key after corruption', async () => {
    const missing = port({ kind: 'missing' })
    await expect(new IdentityPersistence(missing.port, 'gio:v1:source:identity', 'source', () => 'generated').hydrate()).resolves.toStrictEqual({
      identity: { deviceId: 'generated', userId: null, userKey: null }, source: 'generated',
    })
    expect(missing.writes).toHaveLength(1)
    expect(missing.writes[0]).not.toContain('generated')

    const corrupt = port({ kind: 'value', value: '{bad' })
    await expect(new IdentityPersistence(corrupt.port, 'gio:v1:source:identity', 'source', () => 'generated').hydrate()).resolves.toMatchObject({ source: 'corrupt' })
    expect(corrupt.removals).toStrictEqual(['gio:v1:source:identity'])
    expect(corrupt.writes).toHaveLength(1)
  })

  it('advances monotonic revision on writes and stays backward-compatible with revisionless v1 records', async () => {
    const legacyV1 = serializeIdentityRecord({ deviceId: 'visitor', userId: null, userKey: null }, 'source')
    expect(JSON.parse(legacyV1).revision).toBeUndefined()
    const backend = port({ kind: 'value', value: legacyV1 })
    const persistence = new IdentityPersistence(backend.port, 'gio:v1:source:identity', 'source', () => 'unused')
    await expect(persistence.hydrate()).resolves.toStrictEqual({
      identity: { deviceId: 'visitor', userId: null, userKey: null }, source: 'restored',
    })
    await persistence.persist({ deviceId: 'visitor', userId: 'u1', userKey: null })
    await persistence.persist({ deviceId: 'visitor', userId: 'u2', userKey: null })
    expect(JSON.parse(backend.writes[0]!).revision).toBe(1)
    expect(JSON.parse(backend.writes[1]!).revision).toBe(2)

    const revBackend = port({ kind: 'value', value: backend.writes[1]! })
    const restarted = new IdentityPersistence(revBackend.port, 'gio:v1:source:identity', 'source', () => 'unused')
    await restarted.hydrate()
    await restarted.persist({ deviceId: 'visitor', userId: 'u3', userKey: null })
    expect(JSON.parse(revBackend.writes[0]!).revision).toBe(3)
  })
})
