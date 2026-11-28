import { machineControllerDefinition } from '../../types'
// P2-13 (the owner 11-21): "could we add the ability to run a macro or some of the other buttons... It
// could be home all or a macro or safe Z etc... they could choose from a drop-down list."
//
// What a gamepad action button can run, and running it. Every action goes through the same route
// and the same operator gate as the Control screen's own button for it (Home all, the axis Home
// buttons, Safe Z, Unlock, Goto XY0, the Spindle/Coolant buttons, a Macros-panel button). The
// caller (useControlGamepadJog) only asks while the Deadman is held, on a fresh press, with no
// gamepad jog moving - a pad never runs an action by itself.
import { useMachineActions } from '../../store/machineActionsStore'
import { useMachineControl } from '../../store/machineControlStore'
import { GAMEPAD_BUILTIN_BUTTON_ACTIONS, type GamepadBuiltinButtonAction, type GamepadButtonActionId } from '../../store/uiPrefs'
import { resolveHomingOrder } from './controller'
import { currentJogAuthorityFacts, currentPauseTakesCommands, type SelectedConnectionKind } from './jogAuthorityFacts'
import { machineParkList, machineSafeZValue, parkMacroPositions, type ParkPosition } from './machineActions'
import { currentMachineActionContext, getMachineController, gotoWorkXYZero, jogToSafeZ, runParkMove } from './machineSession'
import { machineMacros, runUserMacro } from './macros/macroRuntime'
import { authorize, type OperatorAuthority, type OperatorCommand } from './operatorAuthority'
import { runBuiltinAction } from './pendantMachine'
import type { MachineMacro } from '../../types'
import { operatorText } from '../../i18n/locales/en/console-and-operator-messages'

export type GamepadActionOutcome = { ok: true } | { ok: false; reason: string }

/** One macro a button can run: the machine's own macros and, where the machine has no park
 *  macros of its own, its park buttons - the Macros panel's list. Hidden macros are left out. */
export type GamepadMacroChoice =
  | { id: `macro:${string}`; name: string; kind: 'macro'; macro: MachineMacro }
  | { id: `macro:${string}`; name: string; kind: 'park'; park: ParkPosition }

export function gamepadMacroChoices(): GamepadMacroChoice[] {
  const { machine, parkMachine } = currentMachineActionContext()
  const config = useMachineActions.getState().configFor(machine.id ?? 'default')
  const parks: GamepadMacroChoice[] = parkMacroPositions(parkMachine).length > 0 ? []
    : machineParkList(parkMachine, config).map((park) => ({ id: `macro:fallback-park:${park.id}`, name: park.label, kind: 'park', park }))
  const macros: GamepadMacroChoice[] = machineMacros(machine).filter((m) => !m.hidden)
    .map((macro) => ({ id: `macro:${macro.id}`, name: macro.name, kind: 'macro', macro }))
  return [...parks, ...macros]
}

export function isBuiltinButtonAction(id: GamepadButtonActionId): id is GamepadBuiltinButtonAction {
  return (GAMEPAD_BUILTIN_BUTTON_ACTIONS as readonly string[]).includes(id)
}

const GATE: Record<GamepadBuiltinButtonAction, OperatorCommand | null> = {
  homeAll: 'home', homeX: 'home', homeY: 'home', homeZ: 'home',
  safeZ: 'safeZ', unlock: 'unlock', gotoXY0: 'gotoWorkXY0',
  // The Spindle and Coolant buttons' own route answers for these (runMachineAction's refusals).
  spindleCw: null, spindleCcw: null, spindleOff: null, coolantMist: null, coolantFlood: null, coolantOff: null,
}

const LABEL: Record<GamepadBuiltinButtonAction, string> = {
  homeAll: 'Home all', homeX: 'Home X', homeY: 'Home Y', homeZ: 'Home Z', safeZ: 'Safe Z', unlock: 'Unlock', gotoXY0: 'Goto XY0',
  spindleCw: 'Spindle CW', spindleCcw: 'Spindle CCW', spindleOff: 'Spindle off',
  coolantMist: 'Mist', coolantFlood: 'Flood', coolantOff: 'Coolant off',
}

/** A gate that refuses without a sentence greys its Control button out. A pad has no grey, so it
 *  says why in the same plain words. */
function unspokenRefusal(label: string, refusedBy: string | null): string {
  if (refusedBy === 'somethingToUnlock') return `${label}: nothing to unlock. The machine is not in alarm or limit.`
  if (refusedBy === 'safeZSet') return `${label}: no Safe Z is set for this machine.`
  if (refusedBy === 'programNotRunning' || refusedBy === 'programNotRunningUnlessToolChangeHold') {
    return `${label} not run: a program is running.`
  }
  if (refusedBy === 'idle' || refusedBy === 'idleOrJog') return `${label} not run: the machine is busy. Wait until it is idle.`
  if (refusedBy === 'connected') return `${label} not run: the machine is not connected.`
  if (refusedBy === 'notHomingInFlight') return `${label} not run: the machine is homing.`
  if (refusedBy === 'bridgeReachable') return `${label} not run: the controller bridge is not reachable.`
  return `${label} is not available right now.`
}

function gateRefusal(label: string, gate: OperatorAuthority): GamepadActionOutcome {
  return { ok: false, reason: gate.refusal === null ? unspokenRefusal(label, gate.refusedBy) : `${label} not run: ${gate.refusal}` }
}

/** Run one action, as its Control-screen button would. A refusal is returned in that button's words. */
export function runGamepadButtonAction(id: GamepadButtonActionId, selectedConnectionKind?: SelectedConnectionKind): GamepadActionOutcome {
  const { machine, parkMachine } = currentMachineActionContext()
  const config = useMachineActions.getState().configFor(machine.id ?? 'default')
  const safeZ = machineSafeZValue(parkMachine, config)
  const rapid = machine.rapidRate ?? 3000
  const facts = currentJogAuthorityFacts({ pauseTakesCommands: currentPauseTakesCommands(), machine, parkMachine, selectedConnectionKind })
  if (!isBuiltinButtonAction(id)) {
    const choice = gamepadMacroChoices().find((c) => c.id === id)
    if (choice === undefined) return { ok: false, reason: 'that macro is no longer on this machine. Pick another in Set up gamepad.' }
    if (choice.kind === 'park') {
      // A park is motion: it asks the Safe Z gate (O69).
      const gate = authorize('safeZ', facts)
      if (!gate.allowed) return gateRefusal(choice.name, gate)
      const r = runParkMove(choice.park, safeZ)
      return r.ok ? { ok: true } : { ok: false, reason: r.reason ?? `${choice.name} was refused.` }
    }
    // A user macro is gated as the Macros panel button is: connected, no program streaming or paused.
    const ms = useMachineControl.getState()
    if (ms.connectionPhase !== 'connected') return { ok: false, reason: `${choice.name} not run: the machine is not connected.` }
    if (ms.job.phase === 'streaming' || ms.job.phase === 'paused') return { ok: false, reason: `${choice.name} not run: a program is running.` }
    // runUserMacro says its own refusal on the console (hidden, another macro running, a bad body).
    return runUserMacro(choice.macro) ? { ok: true } : { ok: false, reason: `macro "${choice.name}" did not start.` }
  }
  const command = GATE[id]
  if (command !== null) {
    const gate = authorize(command, facts)
    if (!gate.allowed) return gateRefusal(LABEL[id], gate)
  }
  // The Home gate only checks connection, E-STOP, tool change and homing in flight.
  // Ask the program gate too, so the action returns its own named refusal without
  // entering a controller route that may silence a repeated jog refusal.
  const programGate = authorize('mdiInput', facts)
  if (!programGate.allowed) return gateRefusal(LABEL[id], programGate)
  const ctrl = getMachineController()
  switch (id) {
    case 'homeAll': {
      // Home all, as the Jog panel sends it: the definition's order where the controller homes
      // per axis, else the controller's own homing cycle.
      if (ctrl.capabilities.perAxisHoming && typeof ctrl.homeAxes === 'function') {
        return ctrl.homeAxes(resolveHomingOrder(machineControllerDefinition(machine) ?? null)) ? { ok: true } : { ok: false, reason: 'Home all was refused.' }
      }
      return ctrl.home() ? { ok: true } : { ok: false, reason: 'Home all was refused.' }
    }
    case 'homeX': case 'homeY': case 'homeZ': {
      const axis = id === 'homeX' ? 'X' : id === 'homeY' ? 'Y' : 'Z'
      if (!ctrl.capabilities.perAxisHoming || typeof ctrl.homeAxes !== 'function') {
        return { ok: false, reason: `this controller homes all axes together, so Home ${axis} alone is not sent. Use Home all.` }
      }
      return ctrl.homeAxes([axis]) ? { ok: true } : { ok: false, reason: `Home ${axis} was refused.` }
    }
    case 'safeZ': {
      const r = jogToSafeZ(safeZ, rapid)
      return r.ok ? { ok: true } : { ok: false, reason: r.reason ?? 'Safe Z was refused.' }
    }
    case 'unlock':
      ctrl.unlock()
      return { ok: true }
    case 'gotoXY0':
      // gotoWorkXYZero says its own refusal on the console.
      return gotoWorkXYZero(rapid) ? { ok: true } : { ok: false, reason: 'Goto XY0 was refused.' }
    default: {
      const r = runBuiltinAction(id)
      return r.ok ? { ok: true } : { ok: false, reason: r.error ?? 'the action was refused.' }
    }
  }
}

/** An action's name as its button and the console say it. */
export function gamepadButtonActionName(id: GamepadButtonActionId): string {
  if (isBuiltinButtonAction(id)) return LABEL[id]
  return gamepadMacroChoices().find((c) => c.id === id)?.name ?? 'That action'
}

/** Operator 11-22 board, P2-13 checks 2 and 4: an action button pressed without the Deadman
 *  already held (alone, or at the same moment as the Deadman) runs nothing and says so once. */
export function sayGamepadActionNeedsDeadman(id: GamepadButtonActionId): void {
  sayGamepadActionRefusal(`${gamepadButtonActionName(id)} not run: hold the Deadman first, then press the button.`)
}

/** Say an action's refusal on the console, the machine's message surface. */
export function sayGamepadActionRefusal(reason: string): void {
  useMachineControl.getState().pushConsole('tx', operatorText('gamepadActionRefused', { reason }), 'error')
}
