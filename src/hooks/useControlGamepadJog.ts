import { machineControllerDefinition } from '../types'
// useControlGamepadJog - the gamepad's step jog, scoped to the Control
// workspace (WO-3259, WO-3181 phase A).
//
// Mounted once in ControlPage beside useControlJogKeys, as
// `useEffect(() => startControlGamepadJog(kind), [kind])`: the architecture
// boundary keeps React out of src/hooks for new code, so this file exports the
// installer and its teardown, and the page owns the effect. ControlPage stays
// mounted under display:none when another workspace shows, so the installer
// subscribes to the workspace itself and stops the moment Control is left.
//
// It follows the session Enable on its own (useGamepadJogSession) and reads
// the pad through gamepadJogInput's snapshot provider every
// GAMEPAD_POLL_MS while the session Enable is on (and not at all otherwise),
// hands each read to GamepadJogMachine, and carries out what comes back:
//   jog     the SAME wrapped controller.jog the Jog panel's step mode calls,
//           asked first with the Jog panel's own question,
//           authorize('jog', currentJogAuthorityFacts(...)); sent inside this
//           step's WO-3258 gesture token so the session knows it is ours.
//   cancel  controller.jogCancel inside the same token - only for a step this
//           adapter still owns. Another input's intent or any stop ends that
//           ownership first (subscribeManualMotionInput), so a late release
//           never cancels someone else's move.
//   say     one sentence on the console, the machine's message surface.
//   hold    WO-3260: a Continuous gesture starts ONE held jog through
//           heldJog.startHeldJog - the same held route the Jog panel and the
//           phone use - with every send it makes (start, keepalive, burst,
//           release) run inside that hold's own gesture token. Released by its
//           handle's stop on neutral, deadman up, reversal, a revision change,
//           lost eligibility, another input's intent, any stop, leaving, and
//           by the lease check below if the reads cease.
//
// The lease check runs on its own timer (GAMEPAD_HOLD_EXPIRY_CHECK_MS),
// independent of the reads: a held jog lives GAMEPAD_HOLD_LEASE_MS past the
// last usable read and no longer, so reads that stop while timers still run
// end it by lease + check interval.
//
// Leaving Control, a dialog, typing focus, blur, a hidden page, pagehide and a
// pad disconnect stop the owned step now (not at the next read) and drop the
// arm; coming back needs every button let go first, so nothing replays.

import { create } from 'zustand'
import { textFor } from '../i18n'
import { controlMachine, useCamStore } from '../store'
import { parkCarrierMachine } from '../store/machineActionsStore'
import { useMachineControl } from '../store/machineControlStore'
import { useUiPrefs, GAMEPAD_ADJUSTMENTS, GAMEPAD_BUTTON_ACTION_SLOTS, JOG_STEP_CHOICES, JOG_FEED_INCREMENT, readGamepadAdjustments, readGamepadButtonActions, type GamepadAdjustment, type GamepadButtonActionSlot } from '../store/uiPrefs'
import { runGamepadButtonAction, sayGamepadActionNeedsDeadman, sayGamepadActionRefusal } from '../lib/machine/gamepadButtonActions'

/** Operator 11-22: the Deadman is held at least this long (ms) before an action button counts. */
export const GAMEPAD_ACTION_DEADMAN_LEAD_MS = 150
import { MM_PER_INCH } from '../lib/ui/unitFormat'
import { getMachineController } from '../lib/machine/machineSession'
import { enabledControlAxes } from '../lib/machine/controller'
import { authorize } from '../lib/machine/operatorAuthority'
import {
  currentJogAuthorityFacts,
  currentPauseTakesCommands,
  type SelectedConnectionKind,
} from '../lib/machine/jogAuthorityFacts'
import {
  createManualJogGesture,
  subscribeManualMotionInput,
  withManualJogGesture,
  type ManualJogGesture,
} from '../lib/machine/manualJogInputContext'
import {
  GAMEPAD_HOLD_EXPIRY_CHECK_MS,
  GAMEPAD_POLL_MS,
  GAMEPAD_STICK_SETTLE_MS,
  GamepadJogMachine,
  findGamepad,
  gamepadSnapshots,
  readGamepadJogPrefs,
  normalizeGamepadAxis,
  deadmanHeld,
  sameRawInput,
  useGamepadJogSession,
  type GamepadJogAction,
  type GamepadJogHoldReason,
} from '../lib/machine/gamepadJogInput'
import { startHeldJog, startHeldVectorJog, type HeldJog } from '../lib/machine/heldJog'
import { dialogOpen } from './useControlJogKeys'

const holdText = textFor('gamepad-jog-hold.wo3260')

// Display detail only: the motion machine keeps its existing 'away' hold.
// Publish separately so typing -> dialog -> blur updates even while it stays away.
type GamepadJogPauseReason = 'typing' | 'dialog' | 'focus' | null
export const useGamepadJogPauseReason = create<{ reason: GamepadJogPauseReason }>(() => ({ reason: null }))

/** One line of the desk trace: what was read, asked, sent and cancelled, on
 *  the same monotonic clock (performance.now). Bounded; evidence only. */
export interface GamepadJogTraceEvent {
  t: number
  event: 'read' | 'jog' | 'cancel' | 'say' | 'leave' | 'intent' | 'stop' | 'connection' | 'phase' | 'hold' | 'release' | 'action'
  detail: string
}

const TRACE_LIMIT = 500
const trace: GamepadJogTraceEvent[] = []

function note(event: GamepadJogTraceEvent['event'], detail: string): void {
  trace.push({ t: performance.now(), event, detail })
  if (trace.length > TRACE_LIMIT) trace.splice(0, trace.length - TRACE_LIMIT)
}

export function gamepadJogTrace(): readonly GamepadJogTraceEvent[] {
  return trace.slice()
}

export function clearGamepadJogTrace(): void {
  trace.length = 0
}

/** A field being typed in has focus. A <select> is NOT typing (WO-3364): a
 *  mouse pick leaves it focused - the Jog panel's step dropdown, which
 *  Continuous disables, so going back to Step is where the operator picks a
 *  size - and a pad press cannot reach it. Counting it held the pad away
 *  until focus moved; the operator had to cycle the gamepad icon to jog.
 *  (The keyboard jog keeps yielding to a focused select in useControlJogKeys:
 *  there the arrows really do change it.) */
function typingFocused(): boolean {
  if (typeof document === 'undefined') return false
  const el = document.activeElement
  if (!(el instanceof HTMLElement)) return false
  const tag = el.tagName.toLowerCase()
  return tag === 'input' || tag === 'textarea' || el.isContentEditable
}

/** Control is not the workspace in use: another workspace, a dialog, typing,
 *  a hidden page. (A blurred window is tracked by the hook's own blur/focus
 *  listeners: document.hasFocus is not dependable in every host.) */
export function gamepadJogAway(): boolean {
  return useCamStore.getState().workspace !== 'control'
    || dialogOpen()
    || typingFocused()
    || (typeof document !== 'undefined' && document.hidden)
}

/** Operator 11-21: the connected controller can change a running held jog's
 *  speed and stop one axis alone, so the stick mixes at every angle. */
function canMixHeldJogs(): boolean {
  const ctrl = getMachineController()
  return ctrl.capabilities.heldJogMix === true && typeof ctrl.jogAxisStop === 'function'
    && typeof ctrl.jogStartContinuous === 'function'
}

/** Owner 11-27: no held jog of its own, but one straight jog of several axes
 *  (GRBL, the simulator): the stick drives one held vector jog. */
function canVectorJog(): boolean {
  const ctrl = getMachineController()
  return typeof ctrl.jogVector === 'function' && typeof ctrl.jogStartContinuous !== 'function'
}

/** "X+0.707 Y+0.707" - a vector hold's direction for the trace. */
function vectorWord(direction: Partial<Record<string, number>>): string {
  return Object.entries(direction)
    .filter(([, v]) => v !== undefined && v !== 0)
    .map(([axis, v]) => `${axis}${v! > 0 ? '+' : ''}${v!.toFixed(3)}`)
    .join(' ')
}

/** Install the gamepad step jog for Control; returns its teardown. Reads the
 *  pad only while the session Enable is on. */
export function startControlGamepadJog(selectedConnectionKind?: SelectedConnectionKind): () => void {
  let stopReading: (() => void) | null = null
  const follow = (enabled: boolean) => {
    if (enabled && stopReading === null) stopReading = startReading(selectedConnectionKind)
    if (!enabled && stopReading !== null) {
      stopReading()
      stopReading = null
    }
    if (!enabled) useGamepadJogSession.setState({ phase: 'session-disabled', hold: 'disabled' })
  }
  follow(useGamepadJogSession.getState().enabled)
  const unsubscribe = useGamepadJogSession.subscribe((state, previous) => {
    if (state.enabled !== previous.enabled) follow(state.enabled)
  })
  return () => {
    unsubscribe()
    follow(false)
  }
}

function startReading(selectedConnectionKind?: SelectedConnectionKind): () => void {
  const machine = new GamepadJogMachine()
  const tokens = new Map<number, ManualJogGesture>()
  const ours = new Set<ManualJogGesture>()
  /** WO-3260: the held jogs started and not yet released, by gesture. */
  const holds = new Map<number, HeldJog>()
  const say = (text: string, severity: 'info' | 'error') =>
    useMachineControl.getState().pushConsole('tx', text, severity)
  let lastRead = ''
  let blurred = false
  let previousAdjustments = new Set<GamepadAdjustment>()
  let previousMapping = ''
  let adjustmentAxisOutAt = Number.NEGATIVE_INFINITY
  let previousActions = new Set<GamepadButtonActionSlot>()
  let previousActionMapping = ''
  /** When the Deadman went down (performance.now), or null while it is up. */
  let deadmanDownAt: number | null = null

  const publish = () => {
    const reason: GamepadJogPauseReason = machine.hold !== 'away' ? null
      : blurred || (typeof document !== 'undefined' && document.hidden) ? 'focus'
      : useCamStore.getState().workspace !== 'control' ? null
      : dialogOpen() ? 'dialog'
      : typingFocused() ? 'typing' : 'focus'
    if (useGamepadJogPauseReason.getState().reason !== reason) useGamepadJogPauseReason.setState({ reason })
    const session = useGamepadJogSession.getState()
    if (session.phase !== machine.phase || session.hold !== machine.hold) {
      note('phase', `${machine.phase}${machine.hold === null ? '' : ` (${machine.hold})`}`)
      useGamepadJogSession.setState({ phase: machine.phase, hold: machine.hold })
    }
  }

  const run = (actions: GamepadJogAction[]) => {
    for (const action of actions) {
      if (action.type === 'vector-start') {
        // Owner 11-27: one held vector jog for every axis the stick carries.
        const id = action.gesture
        const token = createManualJogGesture(`gamepad hold ${id}`)
        tokens.set(id, token)
        ours.add(token)
        const handle = withManualJogGesture(token, () => startHeldVectorJog(
          { direction: action.direction, feedMmMin: action.feedMmMin }, say,
          {
            sendContext: (send) => withManualJogGesture(token, send),
            onArrived: () => run(machine.noteHoldArrived(id)),
          },
        ))
        holds.set(id, handle)
        note('hold', `vector ${vectorWord(action.direction)} F${action.feedMmMin} hold ${id}`)
        handle.started.then(
          (ok) => { if (!ok) run(machine.noteHoldNotStarted(id)) },
          () => run(machine.noteHoldNotStarted(id)),
        )
      } else if (action.type === 'vector-update') {
        const handle = holds.get(action.gesture)
        if (handle?.setVector === undefined) continue
        note('hold', `follow ${vectorWord(action.direction)} F${action.feedMmMin} hold ${action.gesture}`)
        handle.setVector({ direction: action.direction, feedMmMin: action.feedMmMin })
      } else if (action.type === 'hold-start') {
        const id = action.gesture
        const token = createManualJogGesture(`gamepad hold ${id}`)
        tokens.set(id, token)
        ours.add(token)
        // Refused (a native start or the first burst): released once, no
        // fallback, no retry. A late answer for a released hold does nothing.
        const notStarted = () => run(machine.noteHoldNotStarted(id))
        const handle = withManualJogGesture(token, () => startHeldJog(
          action.axis, action.sign, action.feedMmMin, say, notStarted,
          {
            sendContext: (send) => withManualJogGesture(token, send),
            // Owner ruling 11-20: one axis of a diagonal at its travel end stops both.
            onArrived: () => run(machine.noteHoldArrived(id)),
          },
        ))
        holds.set(id, handle)
        note('hold', `${action.axis}${action.sign > 0 ? '+' : '-'} F${action.feedMmMin} hold ${id}`)
        handle.started.then(
          (ok) => { if (!ok) notStarted() },
          () => notStarted(),
        )
      } else if (action.type === 'hold-stop') {
        const handle = holds.get(action.gesture)
        if (handle === undefined) continue
        holds.delete(action.gesture)
        handle.stop()
        note('release', `hold ${action.gesture}`)
      } else if (action.type === 'hold-speed') {
        // Operator 11-21 (mixing): the axis follows the stick. Refused: the
        // controller already stopped this hold (travel edge, soft limit) -
        // every part is released and the same direction is not retried.
        const handle = holds.get(action.gesture)
        if (handle?.setFeed === undefined) continue
        const id = action.gesture
        note('hold', `speed F${action.feedMmMin} hold ${id}`)
        handle.setFeed(action.feedMmMin).then(
          (ok) => { if (!ok) run(machine.noteHoldStopped(id)) },
          () => run(machine.noteHoldStopped(id)),
        )
      } else if (action.type === 'hold-axis-stop') {
        const handle = holds.get(action.gesture)
        if (handle === undefined) continue
        holds.delete(action.gesture)
        note('release', `axis of hold ${action.gesture}`)
        // No stopAxis (should not happen with canMix): the full release.
        if (handle.stopAxis === undefined) {
          handle.stop()
          continue
        }
        handle.stopAxis().then(
          (ok) => { if (!ok) run(machine.noteAxisStopFailed()) },
          () => run(machine.noteAxisStopFailed()),
        )
      } else if (action.type === 'jog') {
        const token = createManualJogGesture(`gamepad step ${action.gesture}`)
        tokens.set(action.gesture, token)
        ours.add(token)
        const sent = withManualJogGesture(token, () =>
          getMachineController().jog(action.axis, action.deltaMm, action.feedMmMin))
        note('jog', `${action.axis} ${action.deltaMm} F${action.feedMmMin} -> ${sent ? 'sent' : 'refused'}`)
      } else if (action.type === 'cancel') {
        const token = tokens.get(action.gesture)
        if (token === undefined) continue
        withManualJogGesture(token, () => getMachineController().jogCancel())
        note('cancel', `step ${action.gesture}`)
      } else {
        const text = action.text === 'simultaneous'
          ? holdText('saySimultaneous')
          : action.text === 'axis-not-enabled'
            ? holdText('sayAxisNotEnabled', { axis: action.axis ?? '' })
            : holdText('sayRefused', { refusal: action.refusal ?? '' })
        useMachineControl.getState().pushConsole('tx', text, 'error')
        note('say', action.text)
      }
    }
    publish()
  }

  const leave = (hold: GamepadJogHoldReason, why: string) => {
    note('leave', why)
    run(machine.leave(hold))
  }

  const tick = () => {
    const prefs = readGamepadJogPrefs(useUiPrefs.getState().gamepadJog)
    const pad = prefs.status === 'ok' ? findGamepad(gamepadSnapshots(), prefs.prefs.deviceFingerprint) : null
    const mc = useMachineControl.getState()
    const cam = useCamStore.getState()
    const gate = authorize('jog', currentJogAuthorityFacts({
      pauseTakesCommands: currentPauseTakesCommands(),
      machine: controlMachine(cam),
      parkMachine: parkCarrierMachine(cam),
      selectedConnectionKind,
    }))
    const uiPrefs = useUiPrefs.getState()
    const machineConfig = controlMachine(cam)
    // WO-3260: what a held jog was started under. Any change stops it.
    const configRevision = [
      JSON.stringify(uiPrefs.gamepadJog),
      uiPrefs.machineJogFeedMmMin,
      machineConfig.id,
      mc.activeWcs ?? '',
    ].join('|')
    if (pad !== null) {
      const read = `${pad.index}:${pad.buttons.map((b) => (b.pressed ? 1 : 0)).join('')}:${pad.axes.map((a) => a.toFixed(2)).join(',')}`
      if (read !== lastRead) note('read', read)
      lastRead = read
    }
    const priorPhase = machine.phase
    run(machine.step({
      now: performance.now(),
      enabled: true,
      prefs,
      pad,
      away: blurred || gamepadJogAway(),
      jogAllowed: gate.allowed,
      jogRefusal: gate.refusal,
      enabledAxes: enabledControlAxes(machineControllerDefinition(machineConfig) ?? null),
      machineState: mc.machineState,
      machineJogStepMm: uiPrefs.machineJogStepMm,
      machineJogFeedMmMin: uiPrefs.machineJogFeedMmMin,
      configRevision,
      canMix: canMixHeldJogs(),
      vectorJog: canVectorJog(),
    }))
    // WO-3412: preference actions never enter a motion route. Consume edges
    // even when away/disarmed so a held button cannot replay on return. Only
    // a fresh press between two usable armed/neutral reads changes a value.
    const mappings = readGamepadAdjustments(uiPrefs.gamepadJog)
    const down = new Set<GamepadAdjustment>()
    if (pad !== null && prefs.status === 'ok') {
      for (const action of GAMEPAD_ADJUSTMENTS) {
        const input = mappings[action]
        if (input === undefined || input === null) continue
        const motionInputs = [prefs.prefs.deadman, ...Object.values(prefs.prefs.mappings), ...Object.values(prefs.prefs.continuous ?? {})]
        if (motionInputs.some((other) => sameRawInput(input, other))) continue
        if (input.kind === 'button' ? pad.buttons[input.index]?.pressed === true
          : normalizeGamepadAxis(pad.axes[input.index] ?? 0, prefs.prefs.deadZone) * input.sign > 0) down.add(action)
      }
    }
    // A control already held before arming counts as non-neutral too. The
    // motion machine does not read these optional preference mappings.
    if (machine.hold === null && down.size > 0 && (priorPhase === 'session-disabled' || priorPhase === 'waiting-neutral' || priorPhase === 'ready')) {
      run(machine.leave('stopped'))
    }
    const mapping = JSON.stringify(mappings)
    const now = performance.now()
    const fresh = [...down].filter((action) => !previousAdjustments.has(action)
      && (mappings[action]?.kind !== 'axis' || now - adjustmentAxisOutAt >= GAMEPAD_STICK_SETTLE_MS))
    if ([...down].some((action) => mappings[action]?.kind === 'axis')) adjustmentAxisOutAt = now
    if (mapping === previousMapping && down.size === 1 && fresh.length === 1
      && gate.allowed && priorPhase === 'armed' && machine.phase === 'armed' && machine.hold === null
      && machine.ownedStep === null && machine.ownedHold === null) {
      const action = fresh[0]
      const units = uiPrefs.machineDisplayUnits === 'default' ? cam.appSettings.displayUnits : uiPrefs.machineDisplayUnits
      const factor = units === 'inch' ? MM_PER_INCH : 1
      const sign = action === 'speedUp' || action === 'stepUp' ? 1 : -1
      if (action === 'speedUp' || action === 'speedDown') {
        const feed = Math.max(factor, uiPrefs.machineJogFeedMmMin + sign * JOG_FEED_INCREMENT[units] * factor)
        if (Number.isFinite(feed)) useUiPrefs.setState({ machineJogFeedMmMin: feed })
      } else {
        const choices = JOG_STEP_CHOICES[units].map((value) => value * factor)
        const step = sign === 1
          ? choices.find((value) => value > uiPrefs.machineJogStepMm + 1e-9) ?? choices[choices.length - 1]
          : choices.slice().reverse().find((value) => value < uiPrefs.machineJogStepMm - 1e-9) ?? choices[0]
        useUiPrefs.setState({ machineJogStepMm: step })
      }
    }
    previousAdjustments = down
    previousMapping = mapping

    // P2-13: an action button (Home all, Safe Z, a macro...) runs on a fresh press made while the
    // Deadman is already held - never by itself, never while a gamepad jog of ours moves, never
    // away from Control. Its own Control-screen gate decides (Unlock works in an alarm, where the
    // jog does not). A button that is also a direction, the Deadman or a speed/step button is skipped.
    const buttonActions = readGamepadButtonActions(uiPrefs.gamepadJog)
    const actionDown = new Set<GamepadButtonActionSlot>()
    const deadmanNow = pad !== null && prefs.status === 'ok' && deadmanHeld(pad, prefs.prefs)
    if (pad !== null && prefs.status === 'ok') {
      const taken = [prefs.prefs.deadman, ...Object.values(prefs.prefs.mappings), ...Object.values(prefs.prefs.continuous ?? {}),
        ...Object.values(mappings)]
      for (const slot of GAMEPAD_BUTTON_ACTION_SLOTS) {
        const entry = buttonActions[slot]
        const input = entry?.input ?? null
        if (input === null || entry?.action == null) continue
        if (taken.some((other) => sameRawInput(input, other ?? null))) continue
        if (input.kind === 'button' ? pad.buttons[input.index]?.pressed === true
          : normalizeGamepadAxis(pad.axes[input.index] ?? 0, prefs.prefs.deadZone) * input.sign > 0) actionDown.add(slot)
      }
    }
    const actionMapping = JSON.stringify(buttonActions)
    const freshActions = [...actionDown].filter((slot) => !previousActions.has(slot))
    // Operator 11-22 at the board: RT and View pressed "at the same moment" ran Home all - the pad
    // is read every 20 ms, so a joint press lands the Deadman one read early. The Deadman must have
    // been held GAMEPAD_ACTION_DEADMAN_LEAD_MS before the action button counts.
    if (deadmanNow && deadmanDownAt === null) deadmanDownAt = now
    if (!deadmanNow) deadmanDownAt = null
    const deadmanFirst = deadmanDownAt !== null && now - deadmanDownAt >= GAMEPAD_ACTION_DEADMAN_LEAD_MS
    if (actionMapping === previousActionMapping && freshActions.length === 1 && actionDown.size === 1 && down.size === 0
      && !blurred && !gamepadJogAway()
      && machine.ownedStep === null && machine.ownedHold === null
      && machine.phase !== 'active-step' && machine.phase !== 'active-hold') {
      const id = buttonActions[freshActions[0]]!.action!
      if (!deadmanFirst) {
        // Alone, or with the Deadman at the same moment: nothing runs, and the console says why.
        note('action', `${freshActions[0]} ${id} -> refused: deadman not held first`)
        sayGamepadActionNeedsDeadman(id)
      } else {
        const outcome = runGamepadButtonAction(id, selectedConnectionKind)
        note('action', `${freshActions[0]} ${id} -> ${outcome.ok ? 'sent' : `refused: ${outcome.reason}`}`)
        if (!outcome.ok) sayGamepadActionRefusal(outcome.reason)
      }
    }
    previousActions = actionDown
    previousActionMapping = actionMapping

  }

  const expire = () => run(machine.expire(performance.now()))

  const unsubscribeMotion = subscribeManualMotionInput((event) => {
    if (event.type === 'intent') {
      if (event.gesture !== null && ours.has(event.gesture)) return
      note('intent', `${event.kind} ${event.what}`)
      // Before that input sends anything: a held jog is released now.
      run(machine.noteExternalIntent())
    } else if (event.type === 'stop') {
      if (event.gesture !== null && ours.has(event.gesture)) return
      note('stop', event.kind)
      run(machine.noteStop(event.kind))
    } else {
      note('connection', String(event.generation))
      run(machine.noteConnection())
    }
  })
  const unsubscribeWorkspace = useCamStore.subscribe((state, previous) => {
    if (state.workspace !== previous.workspace && state.workspace !== 'control') leave('away', 'workspace')
    else if (state.activeModal && !previous.activeModal) leave('away', 'dialog')
  })
  const onBlur = () => { blurred = true; leave('away', 'blur') }
  const onFocus = () => { blurred = false }
  const onHidden = () => { if (document.hidden) leave('away', 'hidden') }
  const onPageHide = () => leave('away', 'pagehide')
  const onFocusIn = () => { if (typingFocused()) leave('away', 'typing') }
  const onPadGone = () => tick()
  window.addEventListener('blur', onBlur)
  window.addEventListener('focus', onFocus)
  window.addEventListener('pagehide', onPageHide)
  window.addEventListener('gamepaddisconnected', onPadGone)
  document.addEventListener('visibilitychange', onHidden)
  document.addEventListener('focusin', onFocusIn)

  tick()
  const timer = setInterval(tick, GAMEPAD_POLL_MS)
  const expiry = setInterval(expire, GAMEPAD_HOLD_EXPIRY_CHECK_MS)
  return () => {
    clearInterval(timer)
    clearInterval(expiry)
    window.removeEventListener('blur', onBlur)
    window.removeEventListener('focus', onFocus)
    window.removeEventListener('pagehide', onPageHide)
    window.removeEventListener('gamepaddisconnected', onPadGone)
    document.removeEventListener('visibilitychange', onHidden)
    document.removeEventListener('focusin', onFocusIn)
    unsubscribeWorkspace()
    unsubscribeMotion()
    leave('disabled', 'disabled')
    useGamepadJogSession.setState({ phase: 'session-disabled', hold: 'disabled' })
  }
}
