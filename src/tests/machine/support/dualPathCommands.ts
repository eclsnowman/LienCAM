// Old-UI removal slice 3 (.planning/OLD-UI-REMOVAL-PLAN.md): the machine and jog components still
// branch on the New UI switch (`useNewUi()` / `isNewUiOn()`). Before a branch is deleted, the same
// operator input must send the controller the IDENTICAL command sequence on both paths.
//
// This module is that harness, kept plain so the slice 3 PR (and any later branch removal) can reuse it:
//   - recordControllerCommands(ctrl): wraps every command method of the live controller and records
//     each call in order (method + arguments). Read-only queries (status, phase, progress polls) are
//     not commands and are left out, since they are timing, not operator intent.
//   - onBothPaths(scenario): runs one scenario with the switch off (classic) and on (New UI), each
//     from its own fresh setup, and returns both recorded sequences for an exact comparison.
// It touches no machine code: it only wraps the controller object the session already hands out.
import type { MachineController } from '../../../lib/machine/controller'

/** Every command in the MachineController interface (src/lib/machine/controller.ts): what the
 *  controller is told to do. Its read-only queries (status, phase, progress polls) are timing, not
 *  operator intent, and the simulator's own helpers are not part of the interface; neither is recorded.
 *  A command added to the interface belongs here (the guard test checks the list against it). */
export const CONTROLLER_COMMANDS: readonly string[] = [
  'connect', 'disconnect', 'writeSetting', 'invalidateDatum', 'setMachinePosition',
  'jog', 'jogToWorkXY', 'jogToMachineZ', 'jogToWorkXYAwait', 'jogToMachineZAwait', 'jogCancel',
  'jogStartContinuous', 'jogHold', 'jogStop', 'home', 'homeAxes', 'feedHold', 'cycleResume', 'reset', 'unlock',
  'emergencyStop', 'resetToIdle', 'setOverride', 'spindleOn', 'spindleOff', 'spindleResetFault', 'setOutput',
  'applyMachineDefinition', 'applySkew', 'selectWcs', 'selectWcsAwait', 'zeroWorkAxis', 'zeroWorkAxisAwait',
  'setWorkOffset', 'setWcsRotation', 'probe', 'sendCommand', 'sendCommandAwait', 'loadJob', 'loadJobFrom',
  'loadPreparedJob', 'loadMoves', 'loadProgram', 'startJob', 'pauseJob', 'resumeJob', 'stopJob', 'stepJob',
  'setSingleBlockMode',
]

export interface ControllerCall {
  method: string
  args: unknown[]
}

export interface CommandRecording {
  readonly calls: ControllerCall[]
  /** The method names alone, in order. */
  methods(): string[]
  /** Put the controller's own methods back. */
  restore(): void
}

/** Numbers to 6 decimals and functions by name, so a recording compares exactly and prints readably. */
function plain(value: unknown): unknown {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value * 1e6) / 1e6 : String(value)
  if (typeof value === 'function') return `[fn ${value.name || 'anonymous'}]`
  if (Array.isArray(value)) return value.map(plain)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, plain(v)]))
  }
  return value
}

export function recordControllerCommands(ctrl: MachineController): CommandRecording {
  const calls: ControllerCall[] = []
  const target = ctrl as unknown as Record<string, unknown>
  const owned = new Map<string, PropertyDescriptor | undefined>()
  for (const name of CONTROLLER_COMMANDS) {
    const original = target[name]
    if (typeof original !== 'function') continue // an optional command this controller does not have
    owned.set(name, Object.getOwnPropertyDescriptor(ctrl, name))
    target[name] = (...args: unknown[]) => {
      calls.push({ method: name, args: args.map(plain) })
      return (original as (...a: unknown[]) => unknown).apply(ctrl, args)
    }
  }
  return {
    calls,
    methods: () => calls.map((call) => call.method),
    restore: () => {
      for (const [name, own] of owned) {
        if (own) Object.defineProperty(ctrl, name, own)
        else delete target[name]
      }
    },
  }
}

// WO-3463: retain the New UI controller-command oracle after deleting Classic.
export type UiPath = 'newUi'
export const UI_PATHS: readonly UiPath[] = ['newUi']

/**
 * Run the same scenario on both paths. The scenario does its own fresh setup (connect, render),
 * gives the same input, and returns what it recorded. The switch is put back afterwards.
 */
export async function onBothPaths(
  scenario: (path: UiPath) => Promise<ControllerCall[]>,
): Promise<Record<UiPath, ControllerCall[]>> {
  const out = {} as Record<UiPath, ControllerCall[]>
  for (const path of UI_PATHS) out[path] = await scenario(path)
  return out
}

/** One line per call, for a readable diff when the two paths differ. */
export function describeCalls(calls: readonly ControllerCall[]): string {
  return calls.map((call) => `${call.method}(${call.args.map((a) => JSON.stringify(a)).join(', ')})`).join('\n')
}
