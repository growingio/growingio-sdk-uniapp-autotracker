import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { NetworkCoordinator } from '../../src/core/networkCoordinator.js'
import type { NetworkPort, NetworkState } from '../../src/types/index.js'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers() })

describe('NetworkCoordinator', () => {
  it('合并并发网络查询、用版本号防旧读数覆盖新通知，并在重连时触发 onReconnect', async () => {
    let listener: ((state: NetworkState) => void) | undefined
    let connected: boolean | null = false
    const resolvers: Array<(state: NetworkState) => void> = []
    const network: NetworkPort = {
      current: vi.fn(() => new Promise<NetworkState>(resolve => { resolvers.push(resolve) })),
      isConnected: () => connected,
      subscribe: next => { listener = next; return () => undefined },
    }
    const onReconnect = vi.fn()
    const onNetworkUpdate = vi.fn()
    const coordinator = new NetworkCoordinator({
      network,
      scheduler: { setTimeout: (cb, ms) => setTimeout(cb, ms), clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>) },
      initialState: 'UNKNOWN',
      enableRecoveryPolling: true,
      canPollRecovery: () => true,
      onReconnect,
      onNetworkUpdate,
    })

    coordinator.start()
    // 并发请求合并，requireFresh 触发结束后补查
    coordinator.refresh(false)
    coordinator.refresh(true)
    expect(network.current).toHaveBeenCalledTimes(1)

    // 宿主通知先到，推进版本号并触发重连
    connected = true
    listener?.('WIFI')
    expect(coordinator.current()).toBe('WIFI')
    expect(onReconnect).toHaveBeenCalledTimes(1)

    // 过期的第一次查询晚到，不能覆盖 WIFI
    resolvers[0]!('UNKNOWN')
    await vi.advanceTimersByTimeAsync(0)
    expect(coordinator.current()).toBe('WIFI')
    expect(network.current).toHaveBeenCalledTimes(2)

    // 第二次补查返回 5G
    resolvers[1]!('5G')
    await Promise.resolve()
    expect(coordinator.current()).toBe('5G')
    expect(onNetworkUpdate).toHaveBeenCalledTimes(1)
  })

  it('前台断网且有积压时只维护单个探活定时器，切后台或清空队列时取消，查询异常降级 UNKNOWN', async () => {
    let connected = false
    let canPoll = true
    const network: NetworkPort = {
      current: vi.fn(() => Promise.reject(new Error('query_failed'))),
      isConnected: () => connected,
      subscribe: () => () => undefined,
    }
    const onNetworkUpdate = vi.fn()
    const coordinator = new NetworkCoordinator({
      network,
      scheduler: { setTimeout: (cb, ms) => setTimeout(cb, ms), clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>) },
      initialState: 'WIFI',
      enableRecoveryPolling: true,
      canPollRecovery: () => canPoll,
      onReconnect: () => undefined,
      onNetworkUpdate,
      recoveryIntervalMs: 1_000,
    })

    coordinator.scheduleRecovery()
    coordinator.scheduleRecovery()
    expect(vi.getTimerCount()).toBe(1)

    await vi.advanceTimersByTimeAsync(1_000)
    expect(network.current).toHaveBeenCalledTimes(1)
    expect(coordinator.current()).toBe('UNKNOWN')
    expect(onNetworkUpdate).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(1)

    canPoll = false
    coordinator.scheduleRecovery()
    expect(vi.getTimerCount()).toBe(0)
  })
})
