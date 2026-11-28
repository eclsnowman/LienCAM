import { runInNewContext } from 'node:vm'
import { afterEach, expect, it, vi } from 'vitest'
import { BridgeWorkerSocket, BRIDGE_SOCKET_WORKER_SOURCE } from '../../lib/machine/bridgeWorkerSocket'
import { BridgeTransport } from '../../lib/machine/bridgeTransport'
import { UccncController } from '../../lib/machine/uccncController'
import { registerMachineBackend } from '../../lib/machine/backendRegistry'
import { connectMachine, disconnectMachine } from '../../lib/machine/machineSession'
import { useCamStore } from '../../store'
import { useMachineControl } from '../../store/machineControlStore'

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })

it('keeps the production session DRO current under 40/400 Hz ramps and 60/120 ms renderer work', async () => {
  // Deterministic independent worker/source clock. A main-thread task takes
  // 60/120 ms of virtual time while the socket worker keeps receiving frames.
  // No controller, transport, session callback or store reducer is replaced.
  vi.useFakeTimers()
  vi.stubGlobal('crossOriginIsolated', true)
  let now = 0
  const tasks: Array<() => void> = []
  let animationFrame = 0
  let nextFrameId = 0
  const frames = new Map<number, FrameRequestCallback>()
  const applicationsByFrame = new Map<number, number>()
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = ++nextFrameId
    frames.set(id, callback)
    tasks.push(() => {
      if (!frames.delete(id)) return
      animationFrame++
      callback(now)
    })
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  const fifo: number[] = []
  const sentFifo: number[] = []
  let socket!: Socket
  const hello = { t: 'hello', v: { protocol: 1, bridge: 'lag-desk', readOnly: false,
    capabilities: { geometryQueue: false, executingMoveId: false, bufferSeconds: false,
      gcodeText: false, perAxisHoming: false, ownsSpindle: false, spindleCommands: false } } }
  class Socket {
    static OPEN = 1
    readyState = 1
    onopen = () => {}
    onmessage = (_event: { data: string }) => {}
    onclose = (_event: { code: number; reason: string }) => {}
    onerror = () => {}
    constructor() { socket = this }
    receive(frame: unknown) { this.onmessage({ data: JSON.stringify(frame) }) }
    send(data: string) {
      const call = JSON.parse(data)
      this.receive({ t: 'reply', seq: call.seq, ok: true, v: {} })
    }
    close() {}
  }
  class DeskWorker {
    onmessage = (_event: { data: unknown }) => {}
    onerror = () => {}
    private readonly self = {
      onmessage: (_event: { data: unknown }) => {},
      postMessage: (data: unknown) => { tasks.push(() => this.onmessage({ data })) },
    }
    constructor() {
      runInNewContext(BRIDGE_SOCKET_WORKER_SOURCE, { self: this.self, WebSocket: Socket,
        performance: { now: () => now }, TextEncoder, setInterval, clearInterval })
    }
    postMessage(data: { type: string }) {
      this.self.onmessage({ data })
      if (data.type === 'connect') { socket.onopen(); socket.receive(hello) }
    }
    terminate() { tasks.length = 0 }
  }
  vi.stubGlobal('Worker', DeskWorker)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:lag-desk')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  useCamStore.setState(state => ({ project: { ...state.project,
    machine: { ...state.project.machine, controller: 'uccnc' } } }))
  // Only the connection setup is desk-specific: install the production backend
  // through the real registry/session so its real onStatus reaches the DRO store.
  const unregister = registerMachineBackend({ controller: 'uccnc', controllerDisplayName: 'Desk',
    backend: 'bridge', connectionKind: 'dro-lag-desk', sessionController: 'uccnc',
    capabilities: { physicalConnection: false, simulator: false, serialPermission: false, grblSettings: false },
    connect: async context => {
      const installed = context.install(events => new UccncController(events))
      await installed.controller.connect({ kind: 'messages', transport: new BridgeTransport() })
      return installed.controller
    } })
  const unsubscribe = useMachineControl.subscribe((state, previous) => {
    if (state.statusRevision !== previous.statusRevision) {
      applicationsByFrame.set(animationFrame, (applicationsByFrame.get(animationFrame) ?? 0) + 1)
    }
    if (state.consoleLines !== previous.consoleLines) {
      const match = /^lag-fifo-(\d+)$/.exec(state.consoleLines.at(-1)?.text ?? '')
      if (match) fifo.push(Number(match[1]))
    }
  })
  try {
    let connected = false
    const connecting = connectMachine('dro-lag-desk').then(() => { connected = true })
    for (let i = 0; i < 100 && !connected; i++) {
      for (let pending = 0; pending < 20 && tasks.length; pending++) tasks.shift()!()
      await Promise.resolve()
    }
    await connecting
    applicationsByFrame.clear()
    const results: Array<{ hz: number; busyMs: number; applied: number; maxAgeMs: number; slopeRatio: number }> = []
    for (const [hz, busyMs] of [[40, 60], [400, 120]]) {
      const interval = 1000 / hz
      const start = now
      const end = start + 4000
      let nextAt = now
      let frame = 0
      const samples: Array<{ at: number; x: number }> = []
      const receiveUntil = (until: number) => {
        while (nextAt <= until) {
          now = nextAt
          const position = { x: now / 100, y: 0, z: 0 } // 10 mm/s linear ramp
          socket.receive({ t: 'status', readAtMs: now, v: { state: 'run', subState: null,
            machinePos: position, workPos: position, feedMmMin: 600, spindleRpm: null,
            overrides: null, inputs: null } })
          // Non-status messages share the same socket and must all survive in order.
          if (++frame % 40 === 0) {
            const id = sentFifo.length
            sentFifo.push(id)
            socket.receive({ t: 'console', v: { dir: 'rx', severity: 'info', text: `lag-fifo-${id}` } })
          }
          nextAt += interval
        }
        now = until
        vi.setSystemTime(now)
      }
      if (hz === 400) {
        // A large, otherwise valid status switches to the same bounded pull
        // path used outside isolated origins; neither JSON nor FIFO is lost.
        const position = { x: now / 100, y: 0, z: 0 }
        socket.receive({ t: 'status', extension: 'x'.repeat(70_000), v: { state: 'run', subState: null,
          machinePos: position, workPos: position, feedMmMin: 600, spindleRpm: null, overrides: null, inputs: null } })
      }
      receiveUntil(now)
      while (now < end) {
        if (!tasks.length) receiveUntil(nextAt)
        const previous = useMachineControl.getState().mpos?.x
        tasks.shift()!()
        const state = useMachineControl.getState()
        if (state.mpos?.x !== previous && state.mpos) {
          samples.push({ at: now, x: state.mpos.x })
          expect(state.wpos?.x).toBe(state.mpos.x)
          receiveUntil(now + busyMs)
        }
      }
      const first = samples[0], last = samples.at(-1)!
      expect(samples.every((sample, index) => index === 0 || sample.x > samples[index - 1].x)).toBe(true)
      const result = { hz, busyMs, applied: samples.length,
        maxAgeMs: Math.max(...samples.map(sample => sample.at - sample.x * 100)),
        slopeRatio: (last.x - first.x) / ((last.at - first.at) / 100) }
      results.push(result)
      // Flush the terminal source value without creating more source frames:
      // there must be no FIFO tail of old positions replayed after it stops.
      for (let i = 0; i < 20 && tasks.length; i++) tasks.shift()!()
      expect(useMachineControl.getState().mpos?.x).toBe((nextAt - interval) / 100)
    }
    console.log('DRO lag measurements', JSON.stringify(results))
    expect(Math.max(...applicationsByFrame.values()), 'status applications in one animation frame').toBe(1)
    expect(fifo).toEqual(sentFifo)
    for (const result of results) {
      expect(result.applied).toBeGreaterThan(20)
      expect(result.maxAgeMs).toBeLessThanOrEqual(1000 / result.hz)
      expect(Math.abs(result.slopeRatio - 1)).toBeLessThanOrEqual(0.03)
    }
  } finally {
    unsubscribe()
    await disconnectMachine()
    unregister()
  }
})


it('delivers ordered job messages independently of the shared status paint', () => {
  vi.stubGlobal('crossOriginIsolated', true)
  const frames: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  let worker!: DeskWorker
  let mailbox!: SharedArrayBuffer
  class DeskWorker {
    onmessage = (_event: { data: unknown }) => {}
    onerror = () => {}
    constructor() { worker = this }
    postMessage(message: { type: string; mailbox?: SharedArrayBuffer }) {
      if (message.type === 'connect') mailbox = message.mailbox!
    }
    terminate() {}
    receive(data: unknown) { this.onmessage({ data }) }
  }
  vi.stubGlobal('Worker', DeskWorker)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:independent-status')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const bridge = new BridgeWorkerSocket('ws://desk')
  const seen: string[] = []
  const painted: number[] = []
  bridge.subscribePositionReadout(event => { painted.push(JSON.parse(event.data).v.workPos.x) })
  try {
    worker.receive({ type: 'open' })
    const writeStatus = (x: number) => {
      const bytes = new TextEncoder().encode(JSON.stringify({ t: 'status', v: { workPos: { x } } }))
      const header = new Int32Array(mailbox, 0, 2)
      Atomics.add(header, 0, 1)
      new Uint8Array(mailbox, 8).set(bytes)
      Atomics.store(header, 1, bytes.length)
      Atomics.add(header, 0, 1)
    }
    bridge.onmessage = event => {
      if (event.data === 'job-started') {
        expect(painted.at(-1), 'the newest position must precede other message work').toBe(1)
        writeStatus(1.5)
      }
      seen.push(event.data)
      // The worker receives another position while native status subscribers
      // are busy. The final DRO writer sees it without consuming it for them.
      if (event.data.startsWith('{') && JSON.parse(event.data).v.workPos.x === 2) writeStatus(3)
    }
    writeStatus(1)
    worker.receive({ type: 'statusReady' })
    worker.receive({ type: 'message', data: 'job-started' })
    expect(painted.at(-1), 'refresh again after message work without waiting for rAF').toBe(1.5)
    worker.receive({ type: 'message', data: 'job-progress' })
    expect(seen, 'job/reply delivery must not await or occupy the DRO frame').toEqual(['job-started', 'job-progress'])
    writeStatus(2)
    frames.splice(0).forEach(callback => callback(16))
    expect(JSON.parse(seen[2]).v.workPos.x).toBe(2)
    expect(seen).toHaveLength(3)
    expect(painted.at(-1)).toBe(3)
    frames.splice(0).forEach(callback => callback(32))
    expect(JSON.parse(seen[3]).v.workPos.x).toBe(3)
    expect(painted.at(-1)).toBe(3)
  } finally { bridge.close() }
})
