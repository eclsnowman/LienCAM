// @vitest-environment jsdom
//
// P0-79 (the owner 11-22): A FILE THAT TURNS ON A TOOL LENGTH WITHOUT NAMING THE TOOL.
//
// `G43 H3` with no T word before it used to take T3's length from the tool table, however old,
// with no measure and no Z zero: the start owed no tool change because the file named no tool.
// The owner's model: the tool offset is its own register on top of the work offset, and the tool in
// the spindle at a start is unknown. So the start runs the same tool change for T3 that a file
// naming `T3` gets: measured with a setter, or held for its Z zero without one. The old table
// length is never what the cut runs at. Real UCCNC controller over a fake bridge socket; the
// start's tool change is NOT bypassed here.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup } from '@testing-library/react'
import type {
  BridgeCallMessage,
  BridgeMessage,
  BridgeTransport,
  BridgeTransportEvents,
} from '../../lib/machine/bridgeTransport'
import type { ControllerCapabilities, MachineStatus } from '../../lib/machine/controller'
import { createDefaultControllerDefinition, type MachineConfig, type Project } from '../../types'
import { makeMachine, makeTool } from '../post/helpers'
import { axisSoftLimitStatementKey } from '../../lib/machine/resolvedMachineMotion'
import { typedMock } from '../support/typedMock'

const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

/** Operator's AXBB-E as the bridge reports it: no G-code interpreter. */
const PROGRAM_BRIDGE_CAPABILITIES: ControllerCapabilities = {
  geometryQueue: true,
  executingMoveId: true,
  bufferSeconds: true,
  gcodeText: false,
  machineProgram: true,
  perAxisHoming: true,
  ownsSpindle: false,
  spindleCommands: false,
}

const G54_OFFSET = { x: 10, y: 5, z: 2 }
const UNSET = { x: 0, y: 0 }

interface FakeBridgeTransport extends BridgeTransport {
  sent: BridgeCallMessage[]
  emit(message: BridgeMessage): void
}

const bridgeSockets: FakeBridgeTransport[] = []

vi.mock('../../lib/machine/bridgeTransport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/machine/bridgeTransport')>()
  class FakeBridgeTransport extends actual.BridgeTransport {
    static isSupported(): boolean { return true }
    sent: BridgeCallMessage[] = []
    private fakeEvents: BridgeTransportEvents | null = null

    constructor() {
      super()
      bridgeSockets.push(this)
    }

    async start(events: BridgeTransportEvents): Promise<void> {
      this.fakeEvents = events
      const offsets = {
        G54: { ...G54_OFFSET },
        G55: { ...UNSET },
        G56: { ...UNSET },
        G57: { ...UNSET },
        G58: { ...UNSET },
        G59: { ...UNSET },
      }
      this.fakeEvents.onMessage({
        t: 'hello',
        v: {
          protocol: 1,
          bridge: 'wo-1677-review-fake 0.0',
          capabilities: PROGRAM_BRIDGE_CAPABILITIES,
          readOnly: false,
          workOffsets: { current: offsets, profile: offsets },
        },
      } as BridgeMessage)
    }

    send(message: BridgeCallMessage): void {
      this.sent.push(message)
      if (message.m === 'loadMoves' || message.m === 'startJob') {
        this.fakeEvents?.onMessage({ t: 'reply', seq: message.seq, ok: true, v: { ok: true } })
      }
      if (message.m === 'selectWcs') {
        this.fakeEvents?.onMessage({ t: 'reply', seq: message.seq, ok: true, v: true })
      }
      // The board's receipt echoes the whole row, as the real bridge does.
      if (message.m === 'setWorkOffset') {
        const a = message.a as { wcs: string; x?: number; y?: number; z?: number }
        this.fakeEvents?.onMessage({
          t: 'reply',
          seq: message.seq,
          ok: true,
          v: { ok: true, offset: { x: a.x ?? G54_OFFSET.x, y: a.y ?? G54_OFFSET.y, z: a.z ?? G54_OFFSET.z } },
        })
      }
    }

    async close(): Promise<void> {
      this.fakeEvents?.onClose('closed')
    }

    emit(message: BridgeMessage): void {
      this.fakeEvents?.onMessage(message)
    }
  }

  return typedMock<typeof import('../../lib/machine/bridgeTransport')>({
    ...actual,
    BridgeTransport: FakeBridgeTransport,
  })
})

const { useMachineControl } = await import('../../store/machineControlStore')
const { useMachineActions } = await import('../../store/machineActionsStore')
const { useMachineToolTable } = await import('../../store/machineToolTableStore')
const { useCamStore } = await import('../../store')
const { executeOperatorCycleStart } = await import('../../lib/machine/operatorTransport')
const {
  __resetEstopInterlockForTest,
  clearPathFidelity,
  connectMachine,
  disconnectMachine,
  getMachineController,
  loadGcodeTextToolpathProgram,
  setWorkOffsetValue,
} = await import('../../lib/machine/machineSession')

const MACHINE_ID = 'wo1677-review-machine'

function machine(): MachineConfig {
  const controllerDefinition = createDefaultControllerDefinition()
  for (const axis of controllerDefinition.axes) {
    axis.softLimitMin = axis.axis === 'Z' ? -150 : 0
    axis.softLimitMax = axis.axis === 'X' ? 600 : axis.axis === 'Y' ? 400 : 150
  }
  controllerDefinition.stated = controllerDefinition.axes.flatMap((axis) =>
    (['min', 'max'] as const).map((end) => ({
      controller: 'uccnc' as const,
      key: axisSoftLimitStatementKey(axis.axis, end),
    })),
  )
  controllerDefinition.outputs = []
  return makeMachine({
    id: MACHINE_ID,
    name: 'WO-1677 Review Machine',
    travel: { x: 600, y: 400, z: 300 },
    homeConvention: {
      x: { homesToward: 'min', machineZeroAt: 'min' },
      y: { homesToward: 'min', machineZeroAt: 'min' },
      z: { homesToward: 'min', homePositionMm: -150 },
    },
    rapidRate: 5000,
    controllerDefinition,
  })
}

const TOOLS = [
  makeTool({ id: 't1', toolNumber: 1, name: '6 mm flat end mill' }),
  makeTool({ id: 't3', toolNumber: 3, name: 'long reach', overallLength: 80 }),
]

/** Tool 3 measured on the pad 45.2 mm HIGHER in machine Z than the reference
 *  tool 1 - it sticks 45.2 mm further out of the holder. This is what the
 *  tool-length measure writes (`recordProbedZ`) and what the table stores. */
const REF_PROBED_Z = -60
const T3_PROBED_Z = -14.8

function idleBridgeStatus(machineZ = 0): MachineStatus {
  return {
    state: 'idle',
    subState: null,
    machinePos: { x: 0, y: 0, z: machineZ },
    workPos: { x: 0, y: 0, z: 0 },
    feedMmMin: 0,
    spindleRpm: null,
    overrides: null,
    executingMoveId: 0,
    buffer: { moves: null, capacitySeconds: null },
    inputs: null,
    homed: null,
    spindle: null,
  }
}

let originalProject: Project
let originalToolLibrary: ReturnType<typeof useCamStore.getState>['toolLibrary']

beforeEach(() => {
  vi.useFakeTimers()
  bridgeSockets.length = 0
  useMachineActions.setState({ byMachine: {} })
  useMachineToolTable.setState({ byMachine: {} })
  originalProject = useCamStore.getState().project
  originalToolLibrary = useCamStore.getState().toolLibrary
  useCamStore.setState({
    project: { ...originalProject, machine: machine(), setups: [], toolLibrary: TOOLS },
    toolLibrary: TOOLS,
  })
})

afterEach(async () => {
  cleanup()
  if (getMachineController().connectionPhase() !== 'disconnected') {
    const pending = disconnectMachine()
    await vi.advanceTimersByTimeAsync(300)
    await pending
  }
  useCamStore.setState({ project: originalProject, toolLibrary: originalToolLibrary, machineWorkOffsets: {} })
  clearPathFidelity()
  useMachineControl.setState({ consoleLines: [] })
  vi.useRealTimers()
})

async function connect(kind: 'simulator' | 'bridge'): Promise<void> {
  const pending = connectMachine(kind)
  await vi.advanceTimersByTimeAsync(300)
  await pending
  act(() => { __resetEstopInterlockForTest() })
  if (kind === 'bridge') {
    act(() => {
      socket().emit({ t: 'status', v: idleBridgeStatus() } as BridgeMessage)
      socket().emit({ t: 'homed', v: { axes: ['X', 'Y', 'Z'] } } as BridgeMessage)
    })
  } else {
    if (!getMachineController().home()) throw new Error('The simulator refused the homed fixture.')
    await vi.advanceTimersByTimeAsync(2_000)
  }
}

function socket(): FakeBridgeTransport {
  return bridgeSockets[bridgeSockets.length - 1]
}

function consoleText(): string {
  return useMachineControl.getState().consoleLines.map((line) => line.text).join('\n')
}

/** Every call that left for the bridge, as `method` or `setWorkOffset(G54 z=..)`. */
function wire(from = 0): string[] {
  return socket().sent.slice(from).map((m) => {
    if (m.m !== 'setWorkOffset') return m.m
    const a = m.a as { wcs: string; x?: number; y?: number; z?: number }
    const axes = (['x', 'y', 'z'] as const)
      .filter((k) => a[k] !== undefined)
      .map((k) => `${k}=${Number(a[k]!.toFixed(4))}`)
    return `setWorkOffset(${a.wcs} ${axes.join(' ')})`
  })
}

function offsetFrames(from = 0): string[] {
  return wire(from).filter((call) => call.startsWith('setWorkOffset'))
}

/** A fixed tool setter on the definition: the tool-length card can measure on it. */
function withToolSetter(): void {
  const withSetter = <T extends { probing?: object }>(m: T): T => ({ ...m, probing: { ...m.probing, toolSetter: { x: 10, y: 10, z: -5 } } })
  useCamStore.setState((state) => ({
    project: { ...state.project, machine: withSetter(state.project.machine) },
    machineLibrary: state.machineLibrary.map((m) => m.id === state.project.machine.id ? withSetter(m) : m),
    control: { ...state.control,
      sessionMachine: state.control.sessionMachine ? withSetter(state.control.sessionMachine) : state.control.sessionMachine },
  }))
}

async function load(name: string, text: string): Promise<void> {
  const loaded = loadGcodeTextToolpathProgram(name, text)
  await act(async () => { await vi.advanceTimersByTimeAsync(20) })
  expect(loaded).toEqual({ ok: true, reason: null })
}

const round = (z: number): number => Number(z.toFixed(4))


const H_ONLY_NC = 'G21 G90 G54\nG43 H3\nG0 X0 Y0 Z10\nG1 Z-1 F300\nG0 Z10\nG49\nM30\n'

/** A T3 length left in the table by an EARLIER session (a day old), never re-measured. */
function dayOldTool3(): void {
  const table = useMachineToolTable.getState()
  table.addTool(MACHINE_ID, 1)
  table.addTool(MACHINE_ID, 3)
  table.recordProbedZ(MACHINE_ID, 1, REF_PROBED_Z, Date.now() - 86_400_000)
  table.recordProbedZ(MACHINE_ID, 3, T3_PROBED_Z, Date.now() - 86_400_000)
  table.setReference(MACHINE_ID, 1)
}

async function press(): Promise<void> {
  await act(async () => { await executeOperatorCycleStart(); await vi.advanceTimersByTimeAsync(50) })
  for (let i = 0; i < 20; i++) {
    act(() => { socket().emit({ t: 'status', v: idleBridgeStatus() } as BridgeMessage) })
    await act(async () => { await vi.advanceTimersByTimeAsync(100) })
  }
}

/** The Z of the LAST staged move list before `startJob` - the one the board runs. */
function runZ(from: number): number[] {
  const sent = socket().sent.slice(from)
  const start = sent.findIndex((m) => m.m === 'startJob')
  const loads = sent.slice(0, start === -1 ? sent.length : start).filter((m) => m.m === 'loadMoves')
  const last = loads.at(-1)
  if (!last) return []
  return (last.a as { moves: { kind: string; to?: { z?: number } }[] }).moves
    .filter((move) => move.kind === 'line' && typeof move.to?.z === 'number')
    .map((move) => round(move.to!.z!))
}

describe('P0-79: G43 H3 with no T word, a day-old T3 length in the table', () => {
  beforeEach(async () => {
    (await import('../../lib/machine/machineSession')).__answerStartToolChangesForTest(false)
    await connect('bridge')
  })
  afterEach(async () => {
    (await import('../../lib/machine/machineSession')).__answerStartToolChangesForTest(false)
  })

  it('no tool setter: the start stops for T3 and its Z zero; after it the cut runs at the file Z, never +45.2', async () => {
    dayOldTool3()
    useMachineControl.getState().setActiveTool(1)
    await load('h-only.nc', H_ONLY_NC)
    const mark = socket().sent.length
    await press()
    expect(wire(mark)).not.toContain('startJob')
    expect(consoleText()).toContain('T3 on line 2: fit T3, set its Z zero, then press CYCLE START.')
    expect(consoleText()).not.toContain('Tool length 45.20 mm applied (T3)')
    // The operator fits T3 and touches off the stock top.
    expect(setWorkOffsetValue('G54', 'Z', 7)).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })
    const started = socket().sent.length
    await press()
    expect(consoleText()).toContain('T3 fitted.')
    expect(wire(started)).toContain('startJob')
    expect(runZ(started)).toEqual([10, -1, 10])
    // The tool length never writes a work offset.
    expect(offsetFrames(started)).toEqual([])
  })

  it('a tool setter on the machine: the start still owes the change for T3 before anything cuts', async () => {
    dayOldTool3()
    withToolSetter()
    useMachineControl.getState().setActiveTool(1)
    await load('h-only.nc', H_ONLY_NC)
    const mark = socket().sent.length
    await press()
    expect(wire(mark)).not.toContain('startJob')
    expect(consoleText()).not.toContain('Tool length 45.20 mm applied (T3)')
  })

  it('unchanged: a LienCAM-post file (T3, then G43 H3) runs the same start change and cuts at the file Z', async () => {
    dayOldTool3()
    useMachineControl.getState().setActiveTool(1)
    await load('post.nc', 'G21 G90 G54\nT3\nG43 H3\nG0 X0 Y0 Z10\nG1 Z-1 F300\nG0 Z10\nM30\n')
    await press()
    expect(consoleText()).toContain('T3 on line 2: fit T3, set its Z zero, then press CYCLE START.')
    expect(setWorkOffsetValue('G54', 'Z', 7)).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })
    const started = socket().sent.length
    await press()
    expect(wire(started)).toContain('startJob')
    expect(runZ(started)).toEqual([10, -1, 10])
  })
})
