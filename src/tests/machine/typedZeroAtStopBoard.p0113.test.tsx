// @vitest-environment jsdom
// Plan K, Owner 2026-11-22: typed registers never answer a tool-change stop.
// Real UccncController and session; only the bridge transport is mocked. No hardware.
import { afterEach, expect, it, vi } from 'vitest'
import type { BridgeCallMessage, BridgeMessage, BridgeTransportEvents } from '../../lib/machine/bridgeTransport'
import type { MachinePosition, MachineStatus } from '../../lib/machine/controller'
import { createDefaultControllerDefinition } from '../../types'
import { axisSoftLimitStatementKey } from '../../lib/machine/resolvedMachineMotion'
import { typedMock } from '../support/typedMock'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return memory.size }, clear: () => memory.clear(),
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => { memory.set(k, v) },
  removeItem: (k: string) => { memory.delete(k) }, key: (i: number) => [...memory.keys()][i] ?? null,
} as Storage })
const wire: BridgeCallMessage[] = []
let events: BridgeTransportEvents
let delayed: (() => void) | null = null
let delayWrite = false
const offsets: Record<string, MachinePosition> = Object.fromEntries(
  ['G54', 'G55', 'G56', 'G57', 'G58', 'G59'].map(wcs => [wcs, { x: 0, y: 0, z: -10 }]),
)
vi.mock('../../lib/machine/bridgeTransport', async (original) => {
  const actual = await original<typeof import('../../lib/machine/bridgeTransport')>()
  return typedMock<typeof import('../../lib/machine/bridgeTransport')>({ ...actual, BridgeTransport: class extends actual.BridgeTransport {
    static isSupported() { return true }
    async start(next: BridgeTransportEvents) {
      events = next
      events.onMessage({ t: 'hello', v: {
        protocol: 1, bridge: 'p0113 mocked transport', readOnly: false,
        capabilities: { geometryQueue: true, executingMoveId: true, bufferSeconds: true,
          gcodeText: false, machineProgram: true, perAxisHoming: true, ownsSpindle: false, spindleCommands: false },
        workOffsets: { current: offsets, profile: offsets },
      } } as BridgeMessage)
    }
    send(message: BridgeCallMessage) {
      wire.push(message)
      const args = message.a as { wcs: string; x?: number; y?: number; z?: number }
      if (message.m === 'setWorkOffset') {
        const answer = () => {
          const { wcs, ...values } = args
          offsets[wcs] = { ...offsets[wcs], ...values }
          events.onMessage({ t: 'reply', seq: message.seq, ok: true, v: { ok: true, offset: offsets[wcs] } })
        }
        if (delayWrite) delayed = answer
        else answer()
      } else if (message.m === 'selectWcs') {
        events.onMessage({ t: 'reply', seq: message.seq, ok: true, v: true })
      } else if (message.m === 'loadMoves') {
        events.onMessage({ t: 'reply', seq: message.seq, ok: true, v: { ok: true } })
      } else if (message.m === 'startJob') {
        events.onMessage({ t: 'jobEvent', v: { event: 'started', fault: null } } as BridgeMessage)
        events.onMessage({ t: 'reply', seq: message.seq, ok: true, v: true })
      }
    }
    async close() { events.onClose('closed') }
  } })
})

const { useCamStore } = await import('../../store')
const { useMachineControl } = await import('../../store/machineControlStore')
const { useMachineToolTable } = await import('../../store/machineToolTableStore')
const session = await import('../../lib/machine/machineSession')
const { act } = await import('@testing-library/react')
const notes = () => useMachineControl.getState().consoleLines.map(l => l.text).join('\n')
async function tick(ms = 100) { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
function status(z: number): MachineStatus {
  return { state: 'idle', subState: null, machinePos: { x: 10, y: 10, z }, workPos: { x: 10, y: 10, z: z + 10 },
    feedMmMin: 0, spindleRpm: null, overrides: null, executingMoveId: 0, buffer: { moves: 0, capacitySeconds: null },
    inputs: null, homed: null, spindle: null }
}
afterEach(async () => {
  delayWrite = false
  delayed?.()
  delayed = null
  const pending = session.disconnectMachine()
  await tick(300)
  await pending
  vi.useRealTimers()
})

it('typed start/hold writes wait; touch-off receipts preserve the length and incoming-frame tip equation', async () => {
  vi.useFakeTimers()
  useCamStore.getState().newProject()
  useMachineControl.setState({ consoleLines: [], activeTool: null, toolChange: null, parserModal: null })
  const { useMachineActions } = await import('../../store/machineActionsStore')
  useMachineActions.setState({ byMachine: {}, macroArrangementByMachine: {} })
  const definition = createDefaultControllerDefinition()
  for (const axis of definition.axes) {
    axis.softLimitMin = axis.axis === 'Z' ? -100 : 0
    axis.softLimitMax = 100
  }
  definition.stated = definition.axes.flatMap(axis => (['min', 'max'] as const).map(end => ({
    controller: 'uccnc' as const, key: axisSoftLimitStatementKey(axis.axis, end),
  })))
  const machine = { ...useCamStore.getState().project.machine, id: 'p0113-board', name: 'P0-113 board mock',
    controller: 'uccnc' as const, controllerDefinition: definition, macros: [], rapidRate: 6000,
    unsentSettings: undefined, travel: { x: 100, y: 100, z: 200 },
    geometryToolLength: { activeTloMm: 7, baselineCorrectionMm: 0 },
  }
  useCamStore.getState().setProjectMachine(machine)
  useCamStore.setState(s => ({ control: { ...s.control, activeMachineId: null }, machineWorkOffsets: {} }))
  const pending = session.connectMachine('bridge')
  await tick(300)
  await pending
  session.__resetEstopInterlockForTest()
  events.onMessage({ t: 'status', v: status(-20) } as BridgeMessage)
  events.onMessage({ t: 'homed', v: { axes: ['X', 'Y', 'Z'] } } as BridgeMessage)
  const tools = useMachineToolTable.getState()
  tools.recordProbedZ(machine.id, 1, -40, 1)
  tools.recordProbedZ(machine.id, 19, -60, 1)
  tools.setReference(machine.id, 1)
  for (const wcs of ['G54', 'G55'] as const) {
    for (const axis of ['X', 'Y', 'Z'] as const) {
      expect(session.setWorkOffsetValue(wcs, axis, axis === 'Z' ? -10 : 0, undefined, { typed: true })).toBe(true)
      await tick()
    }
  }
  const program = ['G21 G90 G54', 'T1 M6', 'G43 H1', 'G0 X10 Y10 Z-1', 'G1 X20 Z-5 F300', 'G0 Z-1',
    'T19 M6', 'G55', 'G43 H19', 'G0 X40 Y10 Z-1', 'G1 X60 Z-5 F300', 'G0 Z-1', 'M30'].join('\n')
  expect(session.loadGcodeFile('board-k.nc', program, null), notes()).toMatchObject({ door: 'program', ok: true })
  await tick()
  session.startMachineJob()
  await tick()
  expect(session.setWorkOffsetValue('G54', 'Z', -12, undefined, { typed: true })).toBe(true)
  await tick()
  const starts = () => wire.filter(m => m.m === 'startJob').length
  session.startMachineJob()
  await tick()
  expect(starts()).toBe(0)
  // Probe-confirmed values are taken through the register, unlike typed offsets.
  expect(session.setWorkOffsetValue('G54', 'Z', -27)).toBe(true)
  await tick()
  expect(session.startMachineJob(), notes()).toBe(true)
  await tick(300)
  expect(starts(), notes() + JSON.stringify(wire.slice(-5))).toBe(1)
  const g54 = { ...offsets.G54 }
  // The mocked board reports the outgoing retract, then its actual completion.
  events.onMessage({ t: 'status', v: status(-20) } as BridgeMessage)
  events.onMessage({ t: 'jobEvent', v: { event: 'completed', fault: null } } as BridgeMessage)
  await tick()
  expect(session.activeToolChangeHold()?.wcs, notes()).toBe('G55')
  expect(session.setWorkOffsetValue('G55', 'Z', -15, undefined, { typed: true })).toBe(true)
  await tick()
  expect(session.getMachineController().cycleResume(), notes()).toBe(false)
  expect(starts()).toBe(1)
  // Predicted at contact -20 with length 7: G55 Z = -27; program -5 -> machine -25.
  const before = wire.length
  delayWrite = true
  expect(session.zeroWorkAxes(['Z']).ok).toBe(true)
  await tick()
  expect(wire.slice(before).filter(m => m.m === 'setWorkOffset').map(m => m.a)).toEqual([{ wcs: 'G55', z: -27 }])
  session.getMachineController().cycleResume()
  await tick()
  expect(starts()).toBe(1)
  expect(offsets.G55.z).toBe(-15)
  delayWrite = false
  delayed!()
  delayed = null
  await tick()
  expect(offsets.G54).toEqual(g54)
  expect(offsets.G55).toEqual({ x: 0, y: 0, z: -27 })
  expect(useCamStore.getState().project.machine.geometryToolLength?.activeTloMm).toBe(7)
  expect(session.getMachineController().cycleResume(), notes()).toBe(true)
  await tick(300)
  expect(starts(), notes() + JSON.stringify(wire.slice(-8))).toBe(2)
  const lastMoves = wire.filter(m => m.m === 'loadMoves').at(-1)!
  const payload = lastMoves.a as { frame: string; moves: Array<{ to: { z?: number } }> }
  expect(payload.frame).toBe('work')
  expect(Math.min(...payload.moves.map(m => m.to.z ?? Infinity)) + offsets.G55.z!).toBe(-25)
}, 120000)
