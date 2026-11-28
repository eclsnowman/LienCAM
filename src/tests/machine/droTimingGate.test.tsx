// @vitest-environment jsdom
//
// DRO release gate instrumentation. The production socket worker source,
// BridgeWorkerSocket, BridgeTransport, UccncController, machineSession, the
// machine-control store and the real Control DRO panel (PositionPanel) run
// unchanged. Only the socket, worker scheduling, animation frames and the
// clock are simulated: a virtual bridge streams a 10 mm/s ramp at 40 Hz and
// 400 Hz while each main-thread status task is held busy for 60/120 ms.
//
// It proves: every applied frame keeps its bridge readSeq in order; worker
// receipt, store apply, commit and paint are all stamped; the report's ages
// equal the true virtual ages; the displayed cells match the exact sample
// with the stored work offset; a stale cell and a wrong offset are reported;
// and with the switch off nothing is stamped or kept.

import { runInNewContext } from 'node:vm'
import { act, Profiler } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'


const { BRIDGE_SOCKET_WORKER_SOURCE } = await import('../../lib/machine/bridgeWorkerSocket')
const { BridgeTransport } = await import('../../lib/machine/bridgeTransport')
const { UccncController } = await import('../../lib/machine/uccncController')
const { registerMachineBackend } = await import('../../lib/machine/backendRegistry')
const { connectMachine, disconnectMachine } = await import('../../lib/machine/machineSession')
const { useCamStore, controlMachine } = await import('../../store')
const { useMachineControl } = await import('../../store/machineControlStore')
const { PositionPanel } = await import('../../components/machine/ControlPage')
const { LiveDroCell } = await import('../../components/machine/LiveDroCell')
const timing = await import('../../lib/machine/droTiming')
const { buildDroTimingReport, formatDroTimingReport } = await import('../../../tools/dro-timing-report.mjs')

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const BRIDGE_CLOCK_OFFSET = 987_654.321 // the bridge Stopwatch shares no origin with the app
const OFFSET = { x: 10, y: -5, z: -50 } // stored G54: machine minus work

afterEach(() => {
  cleanup()
  timing.setDroTimingEnabled(false)
  timing.setDroTimingClockForTest(null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

/** A moving phase streams an X ramp (default 10 mm/s) for 4 s. A still phase is the
 *  bridge's own idle behaviour for 600 ms: it keeps reading at 40 Hz but only
 *  resends the unchanged status every 100 ms (StatusResendFastMs). */
interface Phase { hz: number; busyMs: number; still?: boolean; mmPerSec?: number }
interface DeskOptions {
  phases: Phase[]
  shared?: boolean
  /** Called after each paint frame; lets a negative control tamper with the DOM. */
  beforeFrame?: (frame: number) => void
  storedOffset?: { x: number; y: number; z: number }
}

async function runDesk(options: DeskOptions) {
  vi.useFakeTimers()
  vi.stubGlobal('crossOriginIsolated', options.shared !== false)
  let now = 1_000
  timing.setDroTimingClockForTest(() => now)
  const tasks: Array<() => void> = []
  const frameCallbacks = new Map<number, (t: number) => void>()
  let frameId = 0
  let nextVsync = 0
  const VSYNC = 1000 / 60
  const workerMessages: Array<Record<string, unknown>> = []
  const rendererMessages: Array<Record<string, unknown>> = []
  vi.stubGlobal('requestAnimationFrame', (cb: (t: number) => void) => { frameCallbacks.set(++frameId, cb); return frameId })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frameCallbacks.delete(id))
  vi.stubGlobal('MessageChannel', class {
    port1 = { onmessage: null as null | (() => void), close: () => {} }
    port2 = { close: () => {}, postMessage: () => { tasks.push(() => this.port1.onmessage?.()) } }
  })
  let socket!: Socket
  const hello = { t: 'hello', v: { protocol: 1, bridge: 'gate-desk', readOnly: false,
    capabilities: { geometryQueue: false, executingMoveId: false, bufferSeconds: false,
      gcodeText: false, perAxisHoming: false, ownsSpindle: false, spindleCommands: false } } }
  class Socket {
    static OPEN = 1
    readyState = 1
    onopen = () => {}
    onmessage = (_event: { data: string }) => {}
    onclose = (_event: { code: number; reason: string }) => {}
    onerror = () => {}
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the worker source constructs it; the desk drives it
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
      postMessage: (data: Record<string, unknown>) => {
        rendererMessages.push(data)
        tasks.push(() => this.onmessage({ data }))
      },
    }
    constructor() {
      runInNewContext(BRIDGE_SOCKET_WORKER_SOURCE, { self: this.self, WebSocket: Socket,
        performance: { now: () => now }, TextEncoder, setInterval, clearInterval })
    }
    postMessage(data: Record<string, unknown>) {
      workerMessages.push(data)
      this.self.onmessage({ data })
      if (data.type === 'connect') { socket.onopen(); socket.receive(hello) }
    }
    terminate() { tasks.length = 0 }
  }
  vi.stubGlobal('Worker', DeskWorker)
  // jsdom has no object URLs; the worker source is run directly above.
  Object.assign(URL, { createObjectURL: () => 'blob:gate-desk', revokeObjectURL: () => {} })
  useCamStore.setState(state => ({ project: { ...state.project,
    machine: { ...state.project.machine, controller: 'uccnc' } } }))
  const machineId = controlMachine(useCamStore.getState()).id
  const stored = options.storedOffset ?? OFFSET
  useCamStore.setState(state => ({ machineWorkOffsets: { ...state.machineWorkOffsets,
    [machineId]: { G54: { offset: { ...stored }, state: 'sent' } } } }))
  const unregister = registerMachineBackend({ controller: 'uccnc', controllerDisplayName: 'Desk',
    backend: 'bridge', connectionKind: 'dro-gate-desk', sessionController: 'uccnc',
    capabilities: { physicalConnection: false, simulator: false, serialPermission: false, grblSettings: false },
    connect: async context => {
      const installed = context.install(events => new UccncController(events))
      await installed.controller.connect({ kind: 'messages', transport: new BridgeTransport() })
      return installed.controller
    } })
  const runTask = () => { const task = tasks.shift()!; act(() => task()) }
  const runFrame = () => {
    const callbacks = [...frameCallbacks.values()]
    frameCallbacks.clear()
    options.beforeFrame?.(Math.round(now / VSYNC))
    act(() => { for (const cb of callbacks) cb(now) })
  }
  let readSeq = 0
  const paints: Array<{ at: number; readAt: number }> = []
  let motionX = 0
  try {
    let connected = false
    const connecting = connectMachine('dro-gate-desk').then(() => { connected = true })
    for (let i = 0; i < 100 && !connected; i++) {
      while (tasks.length) runTask()
      if (frameCallbacks.size) runFrame()
      await Promise.resolve()
    }
    await connecting
    let commits = 0
    render(<Profiler id="dro" onRender={() => { commits++ }}><PositionPanel announceNoDatum twoDecimalMm /></Profiler>)
    expect(document.querySelector('.control-dro-body .control-dro-work[data-testid="control-dro-work-x"]')).not.toBeNull()
    for (const { hz, busyMs, still, mmPerSec = 10 } of options.phases) {
      const interval = still ? 100 : 1000 / hz
      const end = now + (still ? 600 : 4000)
      let nextAt = now
      const receiveUntil = (until: number) => {
        while (nextAt <= until) {
          now = nextAt
          if (still) readSeq += 3 // three unchanged reads the bridge did not send
          else motionX += (interval / 1000) * mmPerSec
          const machinePos = { x: Math.round(motionX * 1e6) / 1e6, y: 1.25, z: 30 }
          const workPos = { x: machinePos.x - OFFSET.x, y: machinePos.y - OFFSET.y, z: machinePos.z - OFFSET.z }
          socket.receive({ t: 'status', readAtMs: now + BRIDGE_CLOCK_OFFSET, readSeq: ++readSeq,
            v: { state: still ? 'idle' : 'run', subState: null, machinePos, workPos, feedMmMin: still ? 0 : mmPerSec * 60,
              spindleRpm: null, overrides: null, inputs: null, homed: { X: true, Y: true, Z: true } } })
          nextAt += interval
        }
        now = until
        vi.setSystemTime(now)
      }
      receiveUntil(now)
      while (now < end) {
        if (frameCallbacks.size && now >= nextVsync) {
          const previous = useMachineControl.getState().mpos?.x
          runFrame()
          // Desktop status application now happens in rAF, not a message task.
          if (useMachineControl.getState().mpos?.x !== previous) receiveUntil(now + busyMs)
          while (nextVsync <= now) nextVsync += VSYNC
          continue
        }
        if (!tasks.length) {
          receiveUntil(frameCallbacks.size ? Math.min(nextAt, nextVsync) : nextAt)
          continue
        }
        const previous = useMachineControl.getState().mpos?.x
        runTask()
        const after = useMachineControl.getState().mpos?.x
        if (after !== previous) receiveUntil(now + busyMs) // the status task holds the main thread
      }
      // Drain: no new source frames; let the last one paint.
      for (let i = 0; i < 50 && (tasks.length || frameCallbacks.size); i++) {
        if (tasks.length) runTask()
        else { now = Math.max(now, nextVsync); runFrame(); nextVsync = now + VSYNC }
      }
    }
    for (const sample of timing.droTimingSession().samples) {
      if (sample.paintedAt !== null && sample.readAtMs !== null) {
        paints.push({ at: sample.paintedAt, readAt: sample.readAtMs - BRIDGE_CLOCK_OFFSET })
      }
    }
    return { session: timing.droTimingSession(), paints, workerMessages, rendererMessages, readSeq, commits }
  } finally {
    cleanup()
    await disconnectMachine()
    unregister()
  }
}

it('records read-to-paint timing and checks every painted DRO sample at 40 Hz and 400 Hz on a busy main thread', async () => {
  timing.setDroTimingEnabled(true)
  // 300 mm/min at 40 Hz, a pause, then 3600 mm/min at 400 Hz.
  const phases = [{ hz: 40, busyMs: 60, mmPerSec: 5 }, { hz: 40, busyMs: 60, still: true },
    { hz: 400, busyMs: 120, mmPerSec: 60 }]
  const { session, paints, readSeq, commits } = await runDesk({ phases })
  const timed = session.samples.filter(s => s.seq !== null)
  expect(timed.length).toBeGreaterThan(40)
  // Every applied bridge frame carries its read counter, strictly in read order.
  expect(timed.every((s, i) => i === 0 || s.seq! > timed[i - 1].seq!)).toBe(true)
  expect(timed.at(-1)!.seq).toBe(readSeq)
  // Every stage is stamped, in order, on one clock.
  for (const s of timed) {
    expect(s.receivedAt).not.toBeNull()
    expect(s.deliveredAt!).toBeGreaterThanOrEqual(s.receivedAt!)
    expect(s.appliedAt).toBeGreaterThanOrEqual(s.deliveredAt!)
    if (s.paintedAt !== null) {
      expect(s.committedAt!).toBeGreaterThanOrEqual(s.appliedAt)
      expect(s.frameAt!).toBeGreaterThanOrEqual(s.committedAt!)
      expect(s.paintedAt).toBeGreaterThanOrEqual(s.frameAt!)
    }
  }
  expect(paints.length).toBeGreaterThan(40)
  // Instrumentation must keep tracking direct writes while the React panel stays idle.
  expect(commits).toBeLessThan(15)
  expect(timed.filter(s => s.paintedAt !== null).every(s => s.frameAt === s.committedAt)).toBe(true)
  // The real DRO showed every painted sample digit for digit, offset included.
  expect(session.mismatches).toEqual([])

  const report = buildDroTimingReport(session)
  console.log('DRO gate report\n' + formatDroTimingReport(report))
  expect(report.failures).toEqual([])
  expect(report.clock.aligned).toBe(true)
  expect(report.sequence.backwards).toBe(0)
  // The report aligns the two clocks itself; its age equals the true virtual age.
  const trueWorst = Math.max(...paints.map(p => p.at - p.readAt))
  expect(report.ageReadToPaintMs.worst!).toBeCloseTo(trueWorst, 1)
  // Bounded by one busy task, one source interval and two frames; no backlog.
  expect(trueWorst).toBeLessThanOrEqual(120 + 25 + 2 * (1000 / 60) + 1)
  expect(report.longestVisibleGapMs!).toBeLessThanOrEqual(120 + 2 * (1000 / 60) + 26)
  expect(report.updatesPerSecond!).toBeGreaterThan(5)
  // Per speed band: the 40 Hz phase lands in 1-600, the 400 Hz phase in 3000-6000.
  const slow = report.bands.find(b => b.band === 'slow')!
  const fast = report.bands.find(b => b.band === 'fast')!
  expect(slow.painted).toBeGreaterThan(30)
  expect(fast.painted).toBeGreaterThan(20)
  // A phase-boundary sample can still be classified slow during the 120 ms task.
  expect(slow.worstAgeMs!).toBeLessThanOrEqual(120 + 25 + 2 * (1000 / 60) + 1)
  expect(fast.worstAgeMs!).toBeLessThanOrEqual(120 + 2.5 + 2 * (1000 / 60) + 1)
  expect(fast.updatesPerSecond!).toBeGreaterThan(5)
}, 60_000)

it('reports a DRO cell that does not show its sample, and a work offset that is not the stored one', async () => {
  timing.setDroTimingEnabled(true)
  let tampered = 0
  const { session } = await runDesk({
    phases: [{ hz: 40, busyMs: 60 }],
    shared: false, // Exercise the non-isolated takeStatus path as well.
    storedOffset: { x: 10, y: -5.02, z: -50 }, // Y differs from the bridge by 0.02 mm, two shown digits
    beforeFrame: () => {
      const cell = document.querySelector<HTMLInputElement>('[data-testid="control-dro-work-x"]')
      if (cell && tampered < 3 && timing.droTimingSession().samples.at(-1)?.frameAt === null) { cell.value = '-999.00'; tampered++ }
    },
  })
  expect(tampered).toBe(3)
  const display = session.mismatches.filter(m => m.kind === 'display')
  expect(display.length).toBe(3)
  expect(display[0]).toMatchObject({ column: 'work', axis: 'X', shown: '-999.00' })
  const offset = session.mismatches.filter(m => m.kind === 'offset')
  expect(offset.length).toBeGreaterThan(10)
  expect(offset.every(m => m.axis === 'Y')).toBe(true)
  expect(offset[0]).toMatchObject({ shown: '-5.00', expected: '-5.02' })
  const report = buildDroTimingReport(session)
  expect(report.failures.join(' ')).toMatch(/mismatches/)
}, 60_000)

it('stamps and keeps nothing with the switch off, its default', async () => {
  timing.clearDroTiming()
  expect(timing.droTimingEnabled()).toBe(false)
  const { session, workerMessages, rendererMessages } = await runDesk({ phases: [{ hz: 400, busyMs: 120 }] })
  expect(session.samples).toEqual([])
  expect(session.mismatches).toEqual([])
  expect(workerMessages.some(m => m.type === 'diagTiming')).toBe(false)
  expect(rendererMessages.some(m => 'receivedAt' in m || 'replaced' in m)).toBe(false)
}, 60_000)

it('records only the final sample when direct writes share a presentation frame', () => {
  // Recorder control: multiple writes within one rAF are one presentation.
  // The integration test above supplies the production-cell/display proof.
  vi.useFakeTimers()
  vi.stubGlobal('MessageChannel', undefined)
  let tick = 0
  timing.setDroTimingClockForTest(() => ++tick)
  timing.setDroTimingEnabled(true)
  const status = new UccncController({}).status()
  const view = { root: document.createElement('div'), axes: [], mpos: null, wpos: null,
    format: () => '---', workDashed: () => true, machineDashed: () => true,
    mmPerUnit: 1, wcs: null, storedOffset: null }
  timing.inDroTimingFrame(() => {
    timing.noteDroStatusApplied(status)
    timing.noteDroCommit(view)
    expect(timing.droTimingSession().samples.at(-1)!.frameAt).toBeNull()
  }, 42)
  timing.inDroTimingFrame(() => {
    timing.noteDroStatusApplied(status)
    timing.noteDroCommit(view)
    timing.noteDroStatusApplied(status)
    timing.noteDroCommit(view)
    expect(timing.droTimingSession().samples.at(-1)!.frameAt).toBeNull()
  }, 42)
  vi.runAllTimers()
  const samples = timing.droTimingSession().samples
  expect(samples.map(s => s.superseded)).toEqual([true, true, false])
  expect(samples.filter(s => s.paintedAt !== null)).toEqual([samples[2]])
})

it('presents the DRO before continuous UI work while native status and held boundaries stay synchronous', () => {
  vi.useFakeTimers()
  const frames = new Map<number, FrameRequestCallback>()
  let id = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(++id, callback); return id })
  vi.stubGlobal('cancelAnimationFrame', (key: number) => { frames.delete(key) })
  const before = useMachineControl.getState()
  useMachineControl.setState({ connectionPhase: 'connected', machineState: 'idle', singleBlock: false,
    alarm: null, inputs: null, toolChange: null, fitTrace: null,
    job: { ...before.job, phase: 'ready', error: null }, mpos: null, wpos: null })
  function StateLabel() {
    return <span data-testid="presentation-state">{useMachineControl(s => `${s.machineState}:${s.job.phase}`)}</span>
  }
  const native: string[] = []
  const off = useMachineControl.subscribe(state => { native.push(state.machineState) })
  const surface = () => <><StateLabel /><LiveDroCell className="control-dro-work" testId="presentation-dro"
    read={() => ({ shown: useMachineControl.getState().wpos?.x.toFixed(2) ?? '---', editable: true })}
    onCommit={() => {}} /></>
  try {
    const screen = render(surface())
    // An idle heartbeat already used the first half of the presentation handoff.
    act(() => {
      useMachineControl.setState(state => ({ statusRevision: state.statusRevision + 1 }))
      const callbacks = [...frames.values()]
      frames.clear()
      callbacks.forEach(callback => callback(0))
    })
    native.length = 0
    act(() => {
      useMachineControl.getState().applyStatus('run', null, { x: 12.34, y: 0, z: 0 },
        { x: 12.34, y: 0, z: 0 }, 1000, null, null, null, useMachineControl.getState().reportedAccessories)
      useMachineControl.setState({ executingMoveId: 1, stagedExecutingMoveId: 1, stoppedAtMoveId: null })
    })
    expect(native).toEqual(['run', 'run'])
    expect((screen.getByTestId('presentation-dro') as HTMLInputElement).value).toBe('12.34')
    expect(screen.getByTestId('presentation-state').textContent).toBe('idle:ready')
    screen.rerender(surface())
    expect(screen.getByTestId('presentation-state').textContent).toBe('idle:ready')
    act(() => {
      const callbacks = [...frames.values()]
      frames.clear()
      callbacks.forEach(callback => callback(16))
    })
    act(() => { vi.runOnlyPendingTimers() })
    expect(screen.getByTestId('presentation-state').textContent).toBe('idle:ready')
    act(() => {
      const callbacks = [...frames.values()]
      frames.clear()
      callbacks.forEach(callback => callback(32))
    })
    expect(screen.getByTestId('presentation-state').textContent).toBe('idle:ready')
    act(() => { vi.runOnlyPendingTimers() })
    expect(screen.getByTestId('presentation-state').textContent).toBe('run:ready')
    act(() => {
      useMachineControl.getState().applyStatus('run', null, { x: 20, y: 0, z: 0 },
        { x: 20, y: 0, z: 0 }, 1000, null, null, null, useMachineControl.getState().reportedAccessories)
      useMachineControl.setState({ machineState: 'hold' })
    })
    expect(screen.getByTestId('presentation-state').textContent).toBe('hold:ready')
    expect((screen.getByTestId('presentation-dro') as HTMLInputElement).value).toBe('20.00')
    expect(frames.size).toBe(0)
  } finally {
    cleanup()
    off()
    useMachineControl.setState(before, true)
  }
})
