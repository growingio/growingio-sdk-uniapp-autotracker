import { HYBRID_MAX_BYTES, HybridPortFailure, wireBytes, type UniMPHostPort, type UniMPRequest } from '../plugins/gioHybridAdapter/contract.js'

const INVOKE_EVENT = 'growingio.unimp.invoke'

export type UniMPEventHost = Readonly<{
  sendNativeEvent?: (event: string, data: string, callback: (reply: unknown) => void) => void
}>

/** 使用 DCloud 提供的逐次调用回调，宿主在实际 IUniMP 实例上监听。 */
export class UniMPEventPort implements UniMPHostPort {
  private disposed = false
  public constructor(private readonly host: UniMPEventHost) {}

  public request(request: UniMPRequest, done: (reply: unknown) => void): void {
    if (this.disposed) return
    let send: UniMPEventHost['sendNativeEvent']
    try { send = this.host.sendNativeEvent }
    catch { throw new HybridPortFailure('module_missing') }
    if (send == null) throw new HybridPortFailure('module_missing')
    if (typeof send !== 'function') throw new HybridPortFailure('invalid_module')
    try {
      send.call(this.host, INVOKE_EVENT, JSON.stringify(request), wire => {
        if (this.disposed || typeof wire !== 'string' || wire.length > HYBRID_MAX_BYTES || wireBytes(wire) > HYBRID_MAX_BYTES) return
        let reply: unknown
        try { reply = JSON.parse(wire) }
        catch { return }
        void Promise.resolve().then(() => { if (!this.disposed) done(reply) })
      })
    } catch { throw new HybridPortFailure('invoke_error') }
  }

  public dispose(): void { this.disposed = true }
}
