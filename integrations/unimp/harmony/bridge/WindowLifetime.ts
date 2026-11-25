// The pinned runtime calls this.close() both from the capsule and from a deferred
// WINDOW_DESTROYED callback. Intercept the instance itself, including SDK-originated calls.
interface UniMPWindow {
  hide(): void
  show(): void
  close(): void
  isRunning(): boolean
  on(event: 'close' | 'show' | '_init', callback: () => void): void
}

export class WindowLifetime {
  private retired = false
  private closing = false
  private closed = false
  private waitingForWindow = false
  private hidden = false
  private closeTimer?: ReturnType<typeof setTimeout>

  constructor(private window: UniMPWindow, private onRetire: () => void, private onClosed: () => void,
    private hasWindow: () => boolean, private windowShowing: () => boolean) {
    const nativeClose = window.close.bind(window)
    window.close = () => {
      if (this.closed || this.closing) return
      this.retire()
      if (!this.hasWindow()) {
        // DCloud's close changes the current runtime before checking for a window.
        this.waitingForWindow = true
        window.hide()
        this.checkForWindow()
        return
      }
      this.closing = true
      this.waitingForWindow = false
      try {
        nativeClose()
        this.finish()
      } finally {
        this.closing = false
      }
    }
    window.on('close', () => this.finish())
    const finishWhenReady = (): void => {
      if (!this.waitingForWindow) return
      // Let DCloud finish the window callback before destroying the window from that callback.
      void Promise.resolve().then(() => {
        if (this.waitingForWindow && this.hasWindow()) window.close()
      }).catch(() => {})
    }
    window.on('_init', finishWhenReady)
    window.on('show', finishWhenReady)
  }

  private retire(): void {
    if (this.retired) return
    this.retired = true
    this.onRetire()
  }

  private checkForWindow(attempts = 40): void {
    if (this.closeTimer !== undefined || attempts === 0) return
    // Window allocation succeeds before the renderer loads. A load failure can skip both runtime events.
    this.closeTimer = setTimeout(() => {
      this.closeTimer = undefined
      if (!this.waitingForWindow) return
      if (this.hasWindow()) {
        try { this.window.close() }
        catch (_) { console.warn('[GrowingIO] Unable to close retired UniMP window') }
      } else {
        this.checkForWindow(attempts - 1)
      }
    }, 250)
  }

  private finish(): void {
    if (this.closed) return
    this.retire()
    this.closed = true
    this.waitingForWindow = false
    if (this.closeTimer !== undefined) clearTimeout(this.closeTimer)
    this.closeTimer = undefined
    this.onClosed()
  }

  acceptsCalls(): boolean { return !this.retired && this.window.isRunning() }
  isRunning(): boolean { return !this.closed && this.window.isRunning() }
  isVisible(): boolean { return this.acceptsCalls() && !this.hidden && this.windowShowing() }

  hide(): void {
    if (!this.acceptsCalls()) return
    this.hidden = true
    this.window.hide()
  }

  show(): void {
    if (!this.acceptsCalls()) return
    this.window.show()
    this.hidden = false
  }
}
