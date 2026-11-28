// @vitest-environment jsdom
//
// A STEP JOG NEVER LEAVES WITH A TARGET PAST A STATED SOFT LIMIT.
//
// The real board, 2026-10-30: Z sat at machine 128.9, the definition's Z soft
// max is 129.1, and a gamepad Z+ step of 1 mm went out whole (target 129.9).
// The controller clamped it at 129.1, latched SOFT LIMIT, and buffered motion
// stayed dead until the bridge restarted. The session now shortens the step to
// stop JOG_SOFT_LIMIT_MARGIN_MM inside the limit and says so; at the limit it
// sends nothing and says so; an axis with no stated limit is untouched.
//
// Driven through the real session singleton and the real SimulatedController
// on the shipped V2 machine profile (Z soft limits 0..129.1, UCCNC-stated). The spy
// sits on the controller's own jog - the call that becomes the bridge
// command - so what it records is what the board would be sent.
//
// Every step route reaches that call through getMachineController().jog: the
// Control panel step buttons (JogPanel), keyboard step jog (useControlJogKeys),
// the gamepad step (useControlGamepadJog), the held-jog bursts (heldJog) and
// the phone pendant step (pendantMachine). The panel/keyboard/gamepad call
// getMachineController().jog directly; the pendant goes through its own
// executor, so it is driven here as a second entry point.

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { MachineConfig } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (key: string) => mem.get(key) ?? null,
    key: (index: number) => [...mem.keys()][index] ?? null,
    removeItem: (key: string) => { mem.delete(key) },
    setItem: (key: string, value: string) => { mem.set(key, String(value)) },
  } as Storage,
  configurable: true,
})

const { useCamStore } = await import('../../store')
const { useMachineControl } = await import('../../store/machineControlStore')
const session = await import('../../lib/machine/machineSession')
const { SimulatedController } = await import('../../lib/machine/simulatedController')
const { executePendantMachineCommand } = await import('../../lib/machine/pendantMachine')
const {
  __resetEstopInterlockForTest, connectMachine, disconnectMachine, getMachineController,
  jogStepWithinSoftLimits, JOG_SOFT_LIMIT_MARGIN_MM,
} = session

const PROFILE = JSON.parse(readFileSync(
  resolve('docs/machine/profiles/LienCNCV2.machine.json'),
  'utf8',
)) as MachineConfig

/** The same machine with its Z soft limits no longer stated. */
function withoutStatedZSoftLimits(machine: MachineConfig): MachineConfig {
  const def = machine.controllerDefinition!
  const isZSoftLimit = (entry: { key: string; appKey?: string }) =>
    /axessettingscontrolZ\.Softlimit|axes\.Z\.softLimit/i.test(entry.key)
    || (entry.appKey !== undefined && /axes\.Z\.softLimit/i.test(entry.appKey))
  return {
    ...machine,
    controllerDefinition: {
      ...def,
      settings: (def.settings ?? []).filter((entry) => !isZSoftLimit(entry)),
      stated: (def.stated ?? []).filter((entry) => !isZSoftLimit(entry)),
    },
  }
}

function install(target: MachineConfig): void {
  useCamStore.setState((state) => ({
    machineLibrary: [target],
    project: { ...state.project, machine: target, setups: [], activeSetupId: null },
    control: {
      ...state.control,
      activeMachineId: target.id,
      sessionMachine: null,
      appliedMachine: null,
      sessionActiveMachineId: undefined,
    },
  }))
}

let originalState: ReturnType<typeof useCamStore.getState>
let sent: MockInstance

beforeEach(() => {
  vi.useFakeTimers()
  originalState = useCamStore.getState()
  useMachineControl.setState({ consoleLines: [], alarm: null, singleBlock: false })
  sent = vi.spyOn(SimulatedController.prototype, 'jog')
})

afterEach(async () => {
  if (getMachineController().connectionPhase() !== 'disconnected') {
    const pending = disconnectMachine()
    await vi.advanceTimersByTimeAsync(300)
    await pending
  }
  useCamStore.setState({
    project: originalState.project,
    machineLibrary: originalState.machineLibrary,
    control: originalState.control,
  })
  __resetEstopInterlockForTest()
  useMachineControl.setState({ consoleLines: [], alarm: null })
  sent.mockRestore()
  vi.useRealTimers()
})

/** Connect the simulator on `machine`, home it, park Z at machine `z`. */
async function connectAtZ(machine: MachineConfig, z: number) {
  install(machine)
  const pending = connectMachine('simulator')
  await vi.advanceTimersByTimeAsync(1)
  await pending
  __resetEstopInterlockForTest()
  const ctrl = getMachineController()
  expect(ctrl.home()).toBe(true)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(ctrl.machineState()).toBe('idle')
  expect(ctrl.jog('Z', z - ctrl.status().machinePos!.z, 60_000)).toBe(true)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(ctrl.machineState()).toBe('idle')
  expect(ctrl.status().machinePos!.z).toBeCloseTo(z, 6)
  useMachineControl.setState({ consoleLines: [] })
  sent.mockClear()
  return ctrl
}

function consoleTexts(): string[] {
  return useMachineControl.getState().consoleLines.map((line) => line.text)
}

describe('jogStepWithinSoftLimits (machine coordinates)', () => {
  const Z = { min: 0, max: 129.1 }
  it('the board case: Z 128.9 + 1.00 becomes 0.19 (stops at 129.09)', () => {
    expect(JOG_SOFT_LIMIT_MARGIN_MM).toBe(0.01)
    expect(jogStepWithinSoftLimits(128.9, 1, Z)).toEqual({ kind: 'clamped', deltaMm: 0.19, limitMm: 129.1 })
  })
  it('at the limit or within the margin of it: nothing to send', () => {
    expect(jogStepWithinSoftLimits(129.1, 1, Z)).toEqual({ kind: 'at-limit', limitMm: 129.1 })
    expect(jogStepWithinSoftLimits(129.09, 1, Z)).toEqual({ kind: 'at-limit', limitMm: 129.1 })
    expect(jogStepWithinSoftLimits(0.005, -1, Z)).toEqual({ kind: 'at-limit', limitMm: 0 })
  })
  it('inside the limits, or moving away from a limit, the step is unchanged', () => {
    expect(jogStepWithinSoftLimits(100, 1, Z)).toEqual({ kind: 'send' })
    expect(jogStepWithinSoftLimits(129.1, -1, Z)).toEqual({ kind: 'send' })
    expect(jogStepWithinSoftLimits(0, 5, Z)).toEqual({ kind: 'send' })
  })
  it('a step ending exactly at either limit stops inside the margin', () => {
    expect(jogStepWithinSoftLimits(128.1, 1, Z)).toEqual({ kind: 'clamped', deltaMm: 0.99, limitMm: 129.1 })
    expect(jogStepWithinSoftLimits(1, -1, Z)).toEqual({ kind: 'clamped', deltaMm: -0.99, limitMm: 0 })
  })
  it('the minimum end clamps the same way', () => {
    expect(jogStepWithinSoftLimits(0.5, -1, Z)).toEqual({ kind: 'clamped', deltaMm: -0.49, limitMm: 0 })
  })
})

describe('a step jog through the session never targets past a stated soft limit', () => {
  it('Z 128.9, soft max 129.1: a 1.00 mm Z+ step sends 0.19 mm and says so', async () => {
    const ctrl = await connectAtZ(PROFILE, 128.9)
    expect(ctrl.jog('Z', 1, 600)).toBe(true)
    expect(sent).toHaveBeenCalledTimes(1)
    expect(sent.mock.calls[0][0]).toBe('Z')
    expect(sent.mock.calls[0][1]).toBeCloseTo(0.19, 9)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(ctrl.status().machinePos!.z).toBeCloseTo(129.09, 6)
    expect(consoleTexts().filter((t) => t.startsWith('Jog stopped at the Z soft limit ('))).toHaveLength(1)
    expect(consoleTexts().some((t) => t.includes('129.1'))).toBe(true)
    expect(useMachineControl.getState().alarm).toBeNull()
  })

  it('at the limit (within the margin): nothing is sent, one line says why', async () => {
    const ctrl = await connectAtZ(PROFILE, 129.09)
    expect(ctrl.jog('Z', 1, 600)).toBe(true)
    expect(sent).not.toHaveBeenCalled()
    const lines = consoleTexts()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/^Jog Z not sent: Z is at its soft limit \(129\.1/)
    // The other way still moves.
    expect(ctrl.jog('Z', -1, 600)).toBe(true)
    expect(sent).toHaveBeenCalledWith('Z', -1, 600)
  })

  it('a second step pressed while the first is still moving is measured from where the first will end', async () => {
    const ctrl = await connectAtZ(PROFILE, 128)
    expect(ctrl.jog('Z', 1, 600)).toBe(true)
    expect(ctrl.jog('Z', 1, 600)).toBe(true)
    expect(sent).toHaveBeenCalledTimes(2)
    expect(sent.mock.calls[0][1]).toBe(1)
    expect(sent.mock.calls[1][1]).toBeCloseTo(0.09, 9)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(ctrl.status().machinePos!.z).toBeCloseTo(129.09, 6)
  })

  it('no stated Z soft limit: the step goes exactly as asked', async () => {
    const ctrl = await connectAtZ(withoutStatedZSoftLimits(PROFILE), 128.9)
    ctrl.jog('Z', 1, 600)
    expect(sent).toHaveBeenCalledTimes(1)
    expect(sent).toHaveBeenCalledWith('Z', 1, 600)
    expect(consoleTexts().some((t) => t.includes('soft limit'))).toBe(false)
  })

  it('the phone pendant step (its own entry point) is shortened the same way', async () => {
    await connectAtZ(PROFILE, 128.9)
    const answer = await executePendantMachineCommand(
      { kind: 'jog-step', axis: 'Z', deltaMm: 1, feedMmMin: 600 },
      { clientId: 'phone-softlimit', emit: vi.fn() },
    )
    expect(answer).toMatchObject({ ok: true })
    expect(sent).toHaveBeenCalledTimes(1)
    expect(sent.mock.calls[0][1]).toBeCloseTo(0.19, 9)
  })
})

// Owner 2026-11-20: app travel inside the controller's soft boundary.
it('keeps MDI and held jogging inside travel while home and setter use soft limits', async () => {
  const { machineTravel, machineBoundaryProblem } = await import('../../types')
  const { resolveMachineMotion, machinePositionEnvelope } = await import('../../lib/machine/resolvedMachineMotion')
  const { startHeldJog } = await import('../../lib/machine/heldJog')
  const { withAxisTravelAreaEdited } = await import('../../lib/machine/axisSoftLimitEdit')
  const before = resolveMachineMotion({ machine: PROFILE, connectionKind: 'simulator' })
  // The unchanged default: travel and controller limits coincide without new fields.
  expect(before.envelope.x).toMatchObject({ min: 0, max: 738 })
  expect(machineTravel(PROFILE).x).toBe(738)
  const machine = { ...PROFILE, controllerDefinition: withAxisTravelAreaEdited(PROFILE, 'X', 'max', 730) }
  expect(machineBoundaryProblem(machine.controllerDefinition)).toBeNull()
  const invalid = { ...machine.controllerDefinition!, axes: machine.controllerDefinition!.axes.map(a => a.axis === 'X' ? { ...a, softLimitMax: 729 } : a) }
  expect(machineBoundaryProblem(invalid)).toBe('X soft limit must contain the travel area.')
  const disabled = { ...machine, controllerDefinition: { ...machine.controllerDefinition!,
    axes: machine.controllerDefinition!.axes.map(a => a.axis === 'X' ? { ...a, enabled: false } : a) } }
  expect(machinePositionEnvelope(resolveMachineMotion({ machine: disabled, connectionKind: 'simulator' })).x).toBeNull()
  const ctrl = await connectAtZ(machine, 100)
  expect(ctrl.status().machinePos!.x).toBe(738)
  expect(session.currentResolvedMachineMotion().envelope.x).toMatchObject({ min: 0, max: 730, homePositionMm: 738 })
  expect(session.currentResolvedMachineMotion().axes.x.controller).toMatchObject({ min: 0, max: 738 })
  expect(ctrl.jog('X', -9, 6000)).toBe(true)
  await vi.advanceTimersByTimeAsync(10_000)
  session.sendMdiLine('G21 G90 G53 G0 X735')
  await vi.advanceTimersByTimeAsync(100)
  expect(consoleTexts().join(' ')).toContain('outside the X travel 0..730')
  expect(ctrl.status().machinePos!.x).toBeCloseTo(729, 6)
  const held = startHeldJog('X', 1, 600, () => {}, () => {})
  expect(await held.started).toBe(true)
  await vi.advanceTimersByTimeAsync(5000)
  held.stop()
  expect(ctrl.status().machinePos!.x).toBeCloseTo(730, 6)
  const nativeStart = vi.fn(async () => true)
  ctrl.jogStartContinuous = nativeStart
  ctrl.capabilities.boundedHeldJog = true
  ctrl.jogHold = vi.fn()
  ctrl.jogStop = vi.fn()
  const native = startHeldJog('X', 1, 600, () => {}, () => {})
  expect(await native.started).toBe(true)
  expect(nativeStart).toHaveBeenCalledWith('X', 1, 600, 730)
  native.stop()
  ctrl.capabilities.boundedHeldJog = false
  nativeStart.mockClear()
  const olderBackend = startHeldJog('X', 1, 600, () => {}, () => {})
  expect(await olderBackend.started).toBe(true)
  expect(nativeStart).not.toHaveBeenCalled()
  olderBackend.stop()
  delete ctrl.capabilities.boundedHeldJog
  expect(ctrl.status().machinePos!.x).toBeCloseTo(730, 6)
  for (const axis of ['X', 'Y', 'Z'] as const) expect(session.setWorkOffsetValue('G54', axis, 0)).toBe(true)
  await vi.advanceTimersByTimeAsync(500)
  useMachineControl.getState().setActiveWcs('G54')
  ctrl.capabilities.gcodeText = false
  expect(session.sendMdiLine('G21 G91 G28 X0')).toBe(true)
  await vi.advanceTimersByTimeAsync(10_000)
  ctrl.capabilities.gcodeText = true
  expect(ctrl.status().machinePos!.x).toBeCloseTo(738, 6)
  expect(session.toolSetterPlanContext({} as Parameters<typeof session.toolSetterPlanContext>[0]).envelope.x).toMatchObject({ min: 0, max: 738 })
  expect(useMachineControl.getState().alarm).toBeNull()
  // Default definitions retain main's three-argument continuous-jog request.
  install(PROFILE)
  nativeStart.mockClear()
  ctrl.capabilities.boundedHeldJog = true
  const defaultHeld = startHeldJog('X', -1, 600, () => {}, () => {})
  expect(await defaultHeld.started).toBe(true)
  expect(JSON.stringify(nativeStart.mock.calls)).toBe('[["X",-1,600]]')
  defaultHeld.stop()
})
