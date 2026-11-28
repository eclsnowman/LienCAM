// WO-3121: the socket and cadence belong to a dedicated worker, but process
// existence is NOT UI liveness. Each tick needs a fresh, single-use response.
// No response means no frame; no socket close or substitute stop is invented.
import { droTimingEnabled, onDroTimingChange, inDroTimingFrame } from './droTiming'

export const BRIDGE_SOCKET_WORKER_SOURCE = `
let socket, timer = null, epoch = 0, challenge = 0, pending = null;
let latestStatus = null, statusPending = false;
// No clocks, metadata writes or allocations until diagnostics are enabled.
let stamp = false, latestReceivedAt = 0, replaced = 0, timingMailbox = null, receivedCount = 0;
let sharedHeader = null, sharedBytes = null, statusEncoder = null;
const publishSharedStatus = data => {
  if (sharedHeader === null) return;
  const bytes = statusEncoder.encode(data);
  // Odd version = write in progress. The renderer accepts only an unchanged
  // even version around its copy; it never waits or reads a torn JSON frame.
  Atomics.add(sharedHeader, 0, 1);
  if (bytes.length > sharedBytes.length) {
    Atomics.store(sharedHeader, 1, -1);
    Atomics.add(sharedHeader, 0, 1);
    sharedHeader = sharedBytes = null;
    statusPending = false;
    self.postMessage({type: 'statusMailboxFallback'});
    return;
  }
  sharedBytes.set(bytes);
  if (stamp && timingMailbox) {
    timingMailbox[0] = latestReceivedAt;
    timingMailbox[1] = ++receivedCount;
  }
  Atomics.store(sharedHeader, 1, bytes.length);
  Atomics.add(sharedHeader, 0, 1);
};
const notifyStatus = () => {
  if (latestStatus !== null) self.postMessage({type: 'statusReady'});
  else statusPending = false;
};
const clear = () => { clearInterval(timer); timer = null; pending = null; };
self.onmessage = ({data: message}) => {
  if (message.type === 'connect') {
    if (message.mailbox) {
      sharedHeader = new Int32Array(message.mailbox, 0, 2);
      sharedBytes = new Uint8Array(message.mailbox, 8);
      statusEncoder = new TextEncoder();
    }
    const opened = socket = new WebSocket(message.url);
    opened.onopen = () => self.postMessage({type: 'open'});
    opened.onmessage = event => {
      let status = false;
      try { status = JSON.parse(event.data)?.t === 'status'; } catch { }
      if (!status) {
        self.postMessage({type: 'message', data: event.data});
        return;
      }
      if (stamp) {
        if (latestStatus !== null) replaced++;
        latestReceivedAt = (performance.timeOrigin || 0) + performance.now();
      }
      latestStatus = event.data;
      publishSharedStatus(event.data);
      if (!statusPending) { statusPending = true; notifyStatus(); }
    };
    opened.onerror = () => self.postMessage({type: 'error'});
    opened.onclose = event => {
      clear();
      self.postMessage({type: 'close', code: event.code, reason: event.reason});
    };
  } else if (message.type === 'takeStatus') {
    // A notification contains no position that can age in the renderer queue.
    // Read the slot only when the renderer has actually resumed handling work.
    const data = latestStatus;
    latestStatus = null;
    if (stamp && latestReceivedAt > 0) {
      self.postMessage({type: 'message', data, status: true, receivedAt: latestReceivedAt, replaced});
      replaced = 0;
    } else self.postMessage({type: 'message', data, status: true});
  } else if (message.type === 'statusApplied') {
    notifyStatus();
  } else if (message.type === 'diagTiming') {
    stamp = message.on === true;
    timingMailbox = stamp && message.mailbox ? new Float64Array(message.mailbox) : null;
    latestReceivedAt = receivedCount = replaced = 0;
  } else if (message.type === 'cadence') {
    clear();
    epoch = message.epoch;
    if (!message.intervalMs) return;
    timer = setInterval(() => {
      // Replace rather than accumulate: queued UI work cannot authorize a
      // later tick, and a consumed token can never refresh the watchdog twice.
      pending = {epoch, challenge: ++challenge, expires: performance.now() + message.intervalMs};
      self.postMessage({type: 'progress', epoch, challenge});
    }, message.intervalMs);
  } else if (message.type === 'ack') {
    if (!pending || message.epoch !== pending.epoch || message.challenge !== pending.challenge
        || performance.now() >= pending.expires) {
      self.postMessage({type: 'ackResult', epoch: message.epoch, challenge: message.challenge, sent: false});
      return;
    }
    pending = null;
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(message.data);
      self.postMessage({type: 'ackResult', epoch: message.epoch, challenge: message.challenge, sent: true});
    }
  } else if (message.type === 'send') {
    if (socket.readyState === WebSocket.OPEN) socket.send(message.data);
  } else if (message.type === 'close') {
    clear();
    socket.close();
  }
};
`

/** A delivered frame. With DRO timing on, a status frame from the worker also
 * carries its worker receipt time and how many older statuses it replaced. */
export type BridgeSocketMessage = MessageEvent & { receivedAt?: number; replaced?: number }

/** The existing transport owns parsing, retry and close semantics. Only this
 * small WebSocket-shaped boundary moves bytes and scheduling off the UI. */
export interface BridgeSocket {
  readyState: number
  onopen: ((event: Event) => void) | null
  onmessage: ((event: MessageEvent) => void) | null
  onerror: ((event: Event) => void) | null
  onclose: ((event: CloseEvent) => void) | null
  send(data: string): Promise<boolean> | void
  close(): void
  startKeepAlive?: (intervalMs: number, onTick: () => void) => void
  stopKeepAlive?: () => void
  subscribePositionReadout?: (listener: (event: BridgeSocketMessage) => void) => () => void
}

export class BridgeWorkerSocket implements BridgeSocket {
  readyState = 0
  onopen: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null
  private readonly worker: Worker
  private epoch = 0
  private statusMailbox: { buffer: SharedArrayBuffer; header: Int32Array; bytes: Uint8Array; decoder: TextDecoder } | null = null
  private timingMailbox: Float64Array | null = null
  private timingReceivedCount = 0
  private appliedStatusVersion = 0
  private readoutStatusVersion = 0
  private readoutFrame: number | null = null
  private readonly readouts = new Set<(event: BridgeSocketMessage) => void>()
  private statusRequestPending = false
  private statusFrame: number | null = null
  private statusTimer: ReturnType<typeof setTimeout> | null = null
  private onTick: (() => void) | null = null
  private readonly deliveries = new Map<string, (sent: boolean) => void>()
  private authorization: { epoch: number; challenge: number } | null = null
  private readonly stopTimingFollow: () => void

  constructor(url: string) {
    // The desktop already serves an isolated origin. A shared latest slot
    // avoids a payload ageing behind renderer tasks after a worker round trip.
    if (typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated && typeof SharedArrayBuffer === 'function') {
      const buffer = new SharedArrayBuffer(8 + 64 * 1024)
      this.statusMailbox = { buffer, header: new Int32Array(buffer, 0, 2), bytes: new Uint8Array(buffer, 8), decoder: new TextDecoder() }
    }
    const blob = URL.createObjectURL(new Blob([BRIDGE_SOCKET_WORKER_SOURCE], { type: 'text/javascript' }))
    try { this.worker = new Worker(blob) }
    finally { URL.revokeObjectURL(blob) }
    this.worker.onmessage = ({ data }) => {
      if (this.readyState === 3) return
      if (data.type === 'open') {
        if (this.readyState !== 0) return
        this.readyState = 1
        this.onopen?.(new Event('open'))
      } else if (data.type === 'message') {
        if (data.status) this.statusRequestPending = false
        // A lifecycle/reply task may resume between rendering opportunities.
        // Refresh the small readout before its other work, without consuming
        // the status that the native path will apply at its next frame.
        if (!data.status) this.presentPositionReadout()
        try { this.onmessage?.(droTimingEnabled()
          ? { data: data.data, receivedAt: data.receivedAt, replaced: data.replaced } as BridgeSocketMessage
          : { data: data.data } as MessageEvent) }
        finally {
          if (!data.status) this.presentPositionReadout()
          if (data.status && this.readyState === 1) this.worker.postMessage({ type: 'statusApplied' })
        }
      } else if (data.type === 'statusMailboxFallback') {
        this.statusMailbox = null
      } else if (data.type === 'statusReady' && this.readyState === 1) {
        this.scheduleStatusPull()
      } else if (data.type === 'error') {
        this.onerror?.(new Event('error'))
      } else if (data.type === 'close') {
        this.finish(data.code, data.reason)
      } else if (data.type === 'ackResult') {
        const key = `${data.epoch}:${data.challenge}`
        const settle = this.deliveries.get(key)
        this.deliveries.delete(key)
        settle?.(data.sent)
      } else if (data.type === 'progress' && this.readyState === 1 && data.epoch === this.epoch && this.onTick) {
        this.authorization = { epoch: data.epoch, challenge: data.challenge }
        try { this.onTick() }
        finally { this.authorization = null }
      }
    }
    this.worker.onerror = () => {
      this.onerror?.(new Event('error'))
      this.finish(1006, 'machine bridge worker failed')
    }
    const followTiming = (on: boolean) => {
      if (this.readyState >= 2) return
      this.timingMailbox = on && this.statusMailbox ? new Float64Array(new SharedArrayBuffer(16)) : null
      this.timingReceivedCount = 0
      this.worker.postMessage({ type: 'diagTiming', on, mailbox: this.timingMailbox?.buffer })
    }
    if (droTimingEnabled()) followTiming(true)
    this.stopTimingFollow = onDroTimingChange(followTiming)
    this.worker.postMessage({ type: 'connect', url, mailbox: this.statusMailbox?.buffer })
  }

  private scheduleStatusPull(): void {
    if (this.readyState !== 1 || this.statusRequestPending || this.statusFrame !== null || this.statusTimer !== null) return
    const pull = () => {
      this.statusFrame = null
      this.statusTimer = null
      if (this.readyState !== 1) return
      if (this.statusMailbox) {
        try {
          // Lifecycle/reply delivery has its own ordered worker messages. A
          // DRO paint reads only the latest status slot; it never drains job
          // callbacks or waits for their store/React work in this frame.
          if (this.readyState !== 1 || !this.statusMailbox) return
          const status = this.readSharedStatus()
          if (status !== null) this.onmessage?.(status)
        } finally {
          // Read again AFTER the ordinary controller/session work, without
          // advancing its consumed version. Only small DRO writers run here;
          // a newer worker position does not publish general store state.
          this.presentPositionReadout()
          this.scheduleStatusPull()
        }
      } else {
        this.statusRequestPending = true
        this.worker.postMessage({ type: 'takeStatus' })
      }
    }
    // One outstanding request, issued only at a paint opportunity. The worker
    // reads its newest slot then; acknowledgements cannot drain a burst in the
    // same frame. Non-status payloads retain their FIFO order; cadence tokens
    // and their single-use delivery acknowledgements remain immediate.
    if (typeof requestAnimationFrame === 'function') {
      this.statusFrame = droTimingEnabled()
        ? requestAnimationFrame(time => inDroTimingFrame(pull, time))
        : requestAnimationFrame(pull)
    } else this.statusTimer = setTimeout(pull, 16)
  }

  subscribePositionReadout(listener: (event: BridgeSocketMessage) => void): () => void {
    this.readouts.add(listener)
    const present = (time: number) => {
      this.readoutFrame = null
      if (this.readyState >= 2 || !this.readouts.size) return
      if (droTimingEnabled()) inDroTimingFrame(() => this.presentPositionReadout(), time)
      else this.presentPositionReadout()
      if (this.readyState < 2 && this.readouts.size) this.readoutFrame = requestAnimationFrame(present)
    }
    // Register during connection, before other UI frame observers. The DRO
    // can read the worker even when the ordinary status callback runs later.
    if (this.readoutFrame === null && typeof requestAnimationFrame === 'function') {
      this.readoutFrame = requestAnimationFrame(present)
    }
    return () => {
      this.readouts.delete(listener)
      if (!this.readouts.size && this.readoutFrame !== null) {
        cancelAnimationFrame(this.readoutFrame)
        this.readoutFrame = null
      }
    }
  }

  private presentPositionReadout(): void {
    if (this.readyState !== 1 || !this.statusMailbox || !this.readouts.size) return
    const readout = this.readSharedStatus(false)
    if (readout) for (const listener of this.readouts) listener(readout)
  }

  private readSharedStatus(consume = true): BridgeSocketMessage | null {
    const mailbox = this.statusMailbox!
    const before = Atomics.load(mailbox.header, 0)
    if ((before & 1) !== 0 || before === (consume ? this.appliedStatusVersion : this.readoutStatusVersion)) return null
    const length = Atomics.load(mailbox.header, 1)
    if (length <= 0 || length > mailbox.bytes.length) return null
    const bytes = mailbox.bytes.slice(0, length)
    // Metadata belongs to the same seqlock transaction as the JSON sample.
    const timing = droTimingEnabled() ? this.timingMailbox : null
    const receivedAt = timing?.[0]
    const count = timing?.[1] ?? 0
    if (Atomics.load(mailbox.header, 0) !== before) return null
    if (consume) this.appliedStatusVersion = before
    else this.readoutStatusVersion = before
    const data = mailbox.decoder.decode(bytes)
    if (timing && receivedAt && count > 0) {
      const replaced = Math.max(0, count - this.timingReceivedCount - 1)
      if (consume) this.timingReceivedCount = count
      return { data, receivedAt, replaced } as BridgeSocketMessage
    }
    return { data } as BridgeSocketMessage
  }

  send(data: string): Promise<boolean> | void {
    if (this.readyState !== 1) throw new Error('Transport not started')
    // Only that tick's query is authorized. Report its local delivery outcome
    // separately from bridge replies; stale authorizations never reach the wire.
    if (this.authorization && JSON.parse(data).m === 'queryStatus') {
      const authorization = this.authorization
      this.authorization = null
      const key = `${authorization.epoch}:${authorization.challenge}`
      const result = new Promise<boolean>(resolve => { this.deliveries.set(key, resolve) })
      try { this.worker.postMessage({ type: 'ack', ...authorization, data }) }
      catch (err) { this.deliveries.delete(key); throw err }
      return result
    } else {
      this.worker.postMessage({ type: 'send', data })
    }
  }

  startKeepAlive(intervalMs: number, onTick: () => void): void {
    this.onTick = onTick
    this.worker.postMessage({ type: 'cadence', epoch: ++this.epoch, intervalMs })
  }

  stopKeepAlive(): void {
    this.onTick = null
    this.authorization = null
    this.worker.postMessage({ type: 'cadence', epoch: ++this.epoch, intervalMs: 0 })
  }

  close(): void {
    if (this.readyState >= 2) return
    this.readyState = 2
    this.onTick = null
    // Termination closes the worker-owned WebSocket, including during startup.
    this.worker.terminate()
    this.finish(1000, '')
  }

  private finish(code: number, reason: string): void {
    if (this.readyState === 3) return
    this.readyState = 3
    if (this.statusFrame !== null) cancelAnimationFrame(this.statusFrame)
    if (this.readoutFrame !== null) cancelAnimationFrame(this.readoutFrame)
    if (this.statusTimer !== null) clearTimeout(this.statusTimer)
    this.statusFrame = null
    this.readoutFrame = null
    this.statusTimer = null
    this.statusMailbox = null
    this.readouts.clear()
    this.timingMailbox = null
    this.statusRequestPending = false
    this.onTick = null
    this.authorization = null
    this.stopTimingFollow()
    this.worker.terminate()
    // Controller teardown owns connection-loss failures. Release all local
    // outcome waiters too, so none can retain a dead socket/session.
    for (const settle of this.deliveries.values()) settle(false)
    this.deliveries.clear()
    this.onclose?.({ code, reason } as CloseEvent)
  }
}

export function createBridgeSocket(url: string): BridgeSocket {
  if (typeof Worker !== 'undefined' && typeof URL.createObjectURL === 'function') {
    try { return new BridgeWorkerSocket(url) }
    catch { /* Same renderer timer/socket fallback as before if workers are unavailable. */ }
  }
  return new WebSocket(url)
}
