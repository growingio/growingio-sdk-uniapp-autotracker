import { vi } from 'vitest'
import { UniMPRuntime, type UniMPDependencies } from '../../src/plugins/gioHybridAdapter/runtime.js'
import { createUniMPTransport } from '../../src/platform/unimp-transport.js'
import {
  UNIMP_BRIDGE_EVENT,
  type HybridOptions,
  type UniMPConfig,
  type UniMPInitOptions,
  type UniMPMessage,
  type UniMPTransport,
} from '../../src/plugins/gioHybridAdapter/contract.js'

export const unimpConfig: UniMPInitOptions = {
  runtime: 'unimp',
  appId: '__UNI__test',
  accountId: 'account',
  dataSourceId: 'source',
  idMapping: true,
}

export const unimpResolved: UniMPConfig = {
  accountId: 'account',
  dataSourceId: 'source',
  appId: '__UNI__test',
  idMapping: true,
  dataCollect: true,
  debug: false,
}

/** 记录所有已通过 256KB 校验与传输层的 UniMP 单向消息，并提供解析后的事件视图。 */
export class MockUniMPBridge {
  public readonly raw: Array<{ event: string; data: string }> = []
  public readonly messages: UniMPMessage[] = []
  public readonly events: Array<Record<string, unknown>> = []
  public readonly transport: UniMPTransport

  public constructor(mode: HybridOptions['transport'] = 'auto', warn?: (message: string) => void) {
    this.transport = createUniMPTransport({
      sendHostEvent: (event: string, data: string) => {
        this.raw.push({ event, data })
        const message = JSON.parse(data) as UniMPMessage
        this.messages.push(message)
        if (message.messageType === 'dispatchEvent') {
          this.events.push(JSON.parse(message.data) as Record<string, unknown>)
        }
      },
    }, mode, warn)
  }

  public clear(): void {
    this.raw.length = 0
    this.messages.length = 0
    this.events.length = 0
  }

  public assertBridgeEvent(): void {
    for (const item of this.raw) {
      if (item.event !== UNIMP_BRIDGE_EVENT) throw new Error(`unexpected event name: ${item.event}`)
    }
  }
}

export function hybridFixture(
  options: HybridOptions = {},
  initOverride: Partial<UniMPInitOptions> = {},
  dependencies: Partial<UniMPDependencies> = {},
) {
  let wall = 100
  const warn = vi.fn()
  const bridge = new MockUniMPBridge(options.transport ?? 'auto', initOverride.debug ? warn : undefined)
  const runtime = new UniMPRuntime({
    transport: bridge.transport,
    clock: { now: () => wall },
    warn,
    ...dependencies,
  })
  runtime.registerPlugins(
    { name: 'gioHybridAdapter', options },
    { name: 'gioEventAutoTracking' },
  )
  runtime.init({ ...unimpConfig, ...initOverride })
  const page = (id = 'home', route = 'pages/home', query = 'a=%E4%B8%AD', title: string | null = 'Home') => {
    runtime.onPageLoad({ instanceId: id, route, query, referralPage: null })
    runtime.onPageShow(id, title)
  }
  const show = (withPage = true) => {
    runtime.onAppShow({ path: 'pages/home', query: '' })
    if (withPage) page()
  }
  return {
    runtime,
    bridge,
    warn,
    page,
    show,
    setWall: (value: number) => { wall = value },
  }
}
