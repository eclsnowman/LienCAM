// WO-3259 (WO-3181 phase A): A GAMEPAD STEP-JOGS THE MACHINE, WITH A HELD DEADMAN.
//
// This module is the input adapter's logic and nothing else: no timers, no
// controller, no React. useControlGamepadJog reads the pad through a snapshot
// provider, hands each sample here with what the app is doing, and carries out
// the actions this returns through the SAME wrapped controller.jog the Jog
// panel's step mode calls - so every refusal, kept stop and E-STOP door the
// pointer jog meets, the pad meets too. No keyboard emulation, no new G-code,
// no new transport.
//
// THE CONTRACT (WO-3181's proposals, adjustable in Settings, not the operator's approved numbers):
//   dead zone     q(a, d) = 0 if |a| <= d, else sign(a) * (|a| - d) / (1 - d)
//                 0 <= d < 1; default 0.20; Settings offers 0.05..0.50.
//   step          delta = sign(q) * machineJogStepMm - never |q| * step. The
//                 pad asks for the Jog panel's step, in mm as stored.
//   feed          machineJogFeedMmMin * speedScale, 0 < speedScale <= 1.
//   one gesture   one step per fresh gesture: a direction leaving neutral
//                 while armed. Holding it, or moving further, sends nothing
//                 more until it returns to neutral (a mapped stick: neutral for
//                 GAMEPAD_STICK_SETTLE_MS, so its spring-back is not a press).
//   deadman       a fresh press at neutral arms; release disarms and cancels a
//                 step this adapter still owns. A deadman already held when the
//                 adapter is enabled, focused or returned to never arms. While
//                 it stays held the arm stays: our own step moving is not lost
//                 eligibility (operator ruling 2026-10-30, "unless I let go of the dead
//                 man it doesn't disable the step").
//   one axis      two Step axes at once, or both directions of one, send
//                 nothing and say once that simultaneous axes are not
//                 implemented. A direction on an axis the machine does not
//                 enable sends nothing and says so once.
//
// WO-3260: HOLD. A second mapping set, Continuous, lives beside Step with
// no mode switch on the pad (the owner, 2026-11-01: "the d-pads and shoulder
// buttons would be step and the analog sticks could be continuous"). One
// shared deadman arms both. A fresh Continuous gesture starts ONE held jog
// (heldJog.startHeldJog) whose axis, sign, feed and configuration revision are
// fixed at its start and never restarted per read:
//   release       the direction back to neutral, or the deadman up, stops it.
//   reversal      another direction, another axis or two at once stops it;
//                 the next hold needs neutral and a fresh gesture.
//   revision      a mapping, speed or feed edit, a machine or WCS switch stops
//                 it before it can affect another jog.
//   eligibility   losing jog eligibility stops it - except our own hold
//                 reading as 'jog' or 'run' (the UCCNC bridge reports a jog as
//                 'run'), which is not lost eligibility.
//   lease         every usable read renews a GAMEPAD_HOLD_LEASE_MS lease; a
//                 read further apart than that stops the hold before anything
//                 else, and the hook's own expiry check (every
//                 GAMEPAD_HOLD_EXPIRY_CHECK_MS, independent of the reads)
//                 stops it if the reads cease altogether.
//
// Owner ruling 11-20 (the approved 11-01 design: "a stick diagonal = two per-axis
// JogOnSpeed jogs"): A CONTINUOUS DIAGONAL JOGS TWO AXES. Every mapped
// direction is read raw; the strongest is the major axis, and another axis
// joins it only when it is at least GAMEPAD_DIAGONAL_START of the major (10 deg
// off the axis since 11-21; 25 deg before). Below that it is thumb wobble and the hold stays single-axis
// on the major axis, so a held straight push never stutters or refuses. A
// diagonal starts one held jog per axis, each at its share of the push (raw
// component / length), and they are ONE hold: a release, the deadman up, any
// stop, a refusal of either start, or one axis arriving at the end of its
// travel stops them all together. A running hold keeps going inside a wider
// band (GAMEPAD_DIAGONAL_KEEP / GAMEPAD_DIAGONAL_DROP) so the boundary does
// not chatter. Step stays one axis at a time (a diagonal STEP is not built):
// two Step directions at once still send nothing and say so once.

import { create } from 'zustand'
import { textFor } from '../../i18n'

export type GamepadJogAxis = 'X' | 'Y' | 'Z'
export type GamepadJogDirection = 'X+' | 'X-' | 'Y+' | 'Y-' | 'Z+' | 'Z-'
export const GAMEPAD_JOG_DIRECTIONS: readonly GamepadJogDirection[] = ['X+', 'X-', 'Y+', 'Y-', 'Z+', 'Z-']
export const GAMEPAD_JOG_AXES: readonly GamepadJogAxis[] = ['X', 'Y', 'Z']

export type GamepadJogSet = 'step' | 'continuous'
export const GAMEPAD_JOG_SETS: readonly GamepadJogSet[] = ['step', 'continuous']

export const GAMEPAD_JOG_SCHEMA_VERSION = 1
export const GAMEPAD_DEAD_ZONE_DEFAULT = 0.2
export const GAMEPAD_DEAD_ZONE_MIN = 0.05
export const GAMEPAD_DEAD_ZONE_MAX = 0.5
export const GAMEPAD_SPEED_SCALE_DEFAULT = 1
/** How often the Control hook reads the pad (ms). */
export const GAMEPAD_POLL_MS = 20
/** Two reads further apart than this mean the reads stopped (a throttled
 *  background tab, a stalled page): what was held may no longer be held. */
export const GAMEPAD_STALE_READ_MS = 250
/** How far a raw axis must travel from where it rested for Settings to
 *  capture it. A capture threshold only; jogging uses the dead zone. */
export const GAMEPAD_CAPTURE_TRAVEL = 0.5
/** A mapped stick must stay inside the dead zone this long (ms) before its
 *  next push counts as fresh. The operator's pad (machine PC, 2026-10-30) let go from a
 *  full push overshot to -0.33 for one 30 ms sample past the 0.20 dead zone;
 *  without this the spring-back is an opposite step. Buttons do not bounce
 *  and need no settle (his fastest D-pad re-press was 88 ms). */
export const GAMEPAD_STICK_SETTLE_MS = 100
/** Operator 11-21: how long the pad's own released hold may still read as
 *  moving ('run' on the board, the clamped toward-the-travel-end move) before
 *  a refused jog counts as lost eligibility again. */
export const GAMEPAD_OWN_WIND_DOWN_MS = 3000
/** Operator 11-21: a Continuous push's direction is decided once the stick
 *  is this far out (0..1 of full travel)... */
export const GAMEPAD_DECIDE_PUSH = 0.9
/** ...or this long (ms) after it left the dead zone, for a gentle push. */
export const GAMEPAD_DECIDE_WAIT_MS = 120
/** WO-3260: a held jog lives only this long (ms) past the last usable read. */
export const GAMEPAD_HOLD_LEASE_MS = 100
/** Operator 11-21: after the pad's own held jog is stopped to follow the
 *  stick, the next one starts no sooner than this - the controller refuses a
 *  jog while the last one is still stopping. */
export const GAMEPAD_RESTART_GAP_MS = 150
/** A held jog refused this many times in one push is not tried again until
 *  the stick changes direction or rests. */
export const GAMEPAD_START_TRIES = 3
/** WO-3260: how often the hook checks the lease, independent of the reads. */
export const GAMEPAD_HOLD_EXPIRY_CHECK_MS = 20
/** Another axis joins a fresh Continuous push as a diagonal when its raw value
 *  is at least this share of the major axis's. Operator 11-21 at the board:
 *  "I could only go at a diagonal if I hit it perfectly ... if I'm 80% on X
 *  and 20% on Y we should be mixing those" - only a push within 10 deg of an
 *  axis is straight (was 25 deg, 11-20); 80/20 (14 deg) now mixes. */
export const GAMEPAD_DIAGONAL_START = Math.tan((10 * Math.PI) / 180)
/** A running single-axis hold ignores another axis below this share (tan 14
 *  deg): wobble on a straight push never stops it. */
export const GAMEPAD_DIAGONAL_KEEP = Math.tan((14 * Math.PI) / 180)
/** A running diagonal keeps both axes while the smaller is at least this
 *  share of the larger (tan 6 deg). */
export const GAMEPAD_DIAGONAL_DROP = Math.tan((6 * Math.PI) / 180)

// Operator 11-21, at the board: "full analog vector mixing" - every angle
// mixes, each axis's speed follows the stick while it is held, and the total
// is the Continuous feed. Built where the controller can change a running held
// jog's speed and stop one axis alone (capabilities.heldJogMix, the UCCNC
// bridge); elsewhere the hold keeps the fixed shares above.
/** An axis takes part in a mixed push when its raw value is at least this
 *  share of the push length (sin 3 deg): every angle but stick noise mixes. */
export const GAMEPAD_MIX_JOIN = Math.sin((3 * Math.PI) / 180)
/** A running axis leaves the mix below this share (sin 1.5 deg). */
export const GAMEPAD_MIX_LEAVE = Math.sin((1.5 * Math.PI) / 180)
/** A running axis's speed is sent again once it differs from what it was last
 *  sent by this share of the Continuous feed... */
export const GAMEPAD_MIX_FOLLOW_SHARE = 0.04
/** ...and no more often than this (ms) per axis. */
export const GAMEPAD_MIX_FOLLOW_GAP_MS = 80
/** Owner 11-27 (vector jog, GRBL and the simulator): a held vector jog takes
 *  the stick's new direction once it has turned this far (deg) from the one
 *  last given... */
export const GAMEPAD_VECTOR_FOLLOW_DEG = 2
/** ...and a turn of more than this (deg) in one read - a flick to the other
 *  side - is a new push: the hold stops and the new direction starts after
 *  GAMEPAD_RESTART_GAP_MS, so the queue never runs on the old way. */
export const GAMEPAD_VECTOR_TURN_STOP_DEG = 90

/** One raw input on the pad: a button, or one half of an axis. */
export type GamepadRawInput =
  | { kind: 'button'; index: number }
  | { kind: 'axis'; index: number; sign: 1 | -1 }

/** What uiPrefs keeps. Never a slot index, an enable, an arm, a handle or a
 *  sample: those belong to one session and one plug-in. */
export interface GamepadJogPrefs {
  schemaVersion: typeof GAMEPAD_JOG_SCHEMA_VERSION
  /** Which pad these mappings were captured on (gamepadFingerprint). */
  deviceFingerprint: string | null
  /** The Step set: one step per fresh gesture. */
  mappings: Record<GamepadJogDirection, GamepadRawInput | null>
  /** WO-3260: the Continuous set: moves while held. Absent (nothing taught
   *  yet, or a blob from before WO-3260) is nothing mapped. */
  continuous?: Record<GamepadJogDirection, GamepadRawInput | null>
  deadman: { kind: 'button'; index: number } | null
  deadZone: number
  inverted: Record<GamepadJogAxis, boolean>
  speedScale: number
  /** WO-3260: the Continuous set's share of the Jog panel feed, 0 < s <= 1.
   *  Absent is GAMEPAD_SPEED_SCALE_DEFAULT. */
  continuousSpeedScale?: number
}

/** A read of one pad, copied from the browser's Gamepad object. */
export interface GamepadSnapshot {
  id: string
  index: number
  connected: boolean
  timestamp: number
  axes: readonly number[]
  buttons: readonly { pressed: boolean; value: number }[]
}

/** navigator.getGamepads(), or a test's stand-in. A slot may be null. */
export type GamepadSnapshotProvider = () => readonly (GamepadSnapshot | null)[]

export function emptyGamepadJogPrefs(deviceFingerprint: string | null = null): GamepadJogPrefs {
  return {
    schemaVersion: GAMEPAD_JOG_SCHEMA_VERSION,
    deviceFingerprint,
    mappings: noGamepadMappings(),
    deadman: null,
    deadZone: GAMEPAD_DEAD_ZONE_DEFAULT,
    inverted: { X: false, Y: false, Z: false },
    speedScale: GAMEPAD_SPEED_SCALE_DEFAULT,
  }
}

/** A mapping set with nothing mapped. */
export function noGamepadMappings(): Record<GamepadJogDirection, GamepadRawInput | null> {
  return { 'X+': null, 'X-': null, 'Y+': null, 'Y-': null, 'Z+': null, 'Z-': null }
}

/** WO-3260: the defaults for a pad in the browser's standard layout (an Xbox
 *  pad): deadman RT; Step on the D-pad (X, Y) and the bumpers (RB Z+, LB Z-);
 *  Continuous on the left stick (X, Y) and the right stick up/down (Z). The
 *  standard layout reads a stick pushed up as negative. */
export function standardGamepadJogPrefs(deviceFingerprint: string | null = null): GamepadJogPrefs {
  return {
    ...emptyGamepadJogPrefs(deviceFingerprint),
    mappings: {
      'X+': { kind: 'button', index: 15 },
      'X-': { kind: 'button', index: 14 },
      'Y+': { kind: 'button', index: 12 },
      'Y-': { kind: 'button', index: 13 },
      'Z+': { kind: 'button', index: 5 },
      'Z-': { kind: 'button', index: 4 },
    },
    continuous: {
      'X+': { kind: 'axis', index: 0, sign: 1 },
      'X-': { kind: 'axis', index: 0, sign: -1 },
      'Y+': { kind: 'axis', index: 1, sign: -1 },
      'Y-': { kind: 'axis', index: 1, sign: 1 },
      'Z+': { kind: 'axis', index: 3, sign: -1 },
      'Z-': { kind: 'axis', index: 3, sign: 1 },
    },
    deadman: { kind: 'button', index: 7 },
    continuousSpeedScale: GAMEPAD_SPEED_SCALE_DEFAULT,
  }
}

const NO_MAPPINGS: Readonly<Record<GamepadJogDirection, GamepadRawInput | null>> = Object.freeze(noGamepadMappings())

/** The mapping set a gesture reads from. */
export function gamepadSetMappings(prefs: GamepadJogPrefs, set: GamepadJogSet): Readonly<Record<GamepadJogDirection, GamepadRawInput | null>> {
  return set === 'step' ? prefs.mappings : prefs.continuous ?? NO_MAPPINGS
}

/** The Continuous set's share of the Jog panel feed. */
export function gamepadContinuousSpeedScale(prefs: GamepadJogPrefs): number {
  return prefs.continuousSpeedScale ?? GAMEPAD_SPEED_SCALE_DEFAULT
}

/** Every mapped direction input in both sets. */
function mappedInputs(prefs: GamepadJogPrefs): (GamepadRawInput | null)[] {
  return GAMEPAD_JOG_SETS.flatMap((set) => GAMEPAD_JOG_DIRECTIONS.map((d) => gamepadSetMappings(prefs, set)[d]))
}

// ── Numbers ──────────────────────────────────────────────────────────────

/** The dead-zone normalization. A non-finite reading is neutral. */
export function normalizeGamepadAxis(a: number, deadZone: number): number {
  if (!Number.isFinite(a)) return 0
  const clamped = Math.max(-1, Math.min(1, a))
  const magnitude = Math.abs(clamped)
  if (magnitude <= deadZone) return 0
  return Math.sign(clamped) * (magnitude - deadZone) / (1 - deadZone)
}

/** The one step the pad asks for: the Jog panel's step, signed. */
export function gamepadStepDeltaMm(q: number, machineJogStepMm: number): number {
  return q === 0 ? 0 : Math.sign(q) * machineJogStepMm
}

/** The Jog panel's feed scaled by this pad's speed scale. */
export function gamepadStepFeedMmMin(machineJogFeedMmMin: number, speedScale: number): number {
  return machineJogFeedMmMin * speedScale
}

export function validDeadZone(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 1
}

export function validSpeedScale(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1
}

// ── Pads ─────────────────────────────────────────────────────────────────

/** Copy a browser Gamepad into a plain snapshot (the live object mutates). */
export function snapshotOf(pad: Gamepad | null | undefined): GamepadSnapshot | null {
  if (pad === null || pad === undefined) return null
  return {
    id: pad.id,
    index: pad.index,
    connected: pad.connected,
    timestamp: pad.timestamp,
    axes: [...pad.axes],
    buttons: pad.buttons.map((b) => ({ pressed: b.pressed, value: b.value })),
  }
}

/** The browser's pads. Absent API (a host without it) reads as no pads. */
export const browserGamepadSnapshots: GamepadSnapshotProvider = () => {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return []
  try {
    return Array.from(navigator.getGamepads(), (pad) => snapshotOf(pad))
  } catch {
    return []
  }
}

let provider: GamepadSnapshotProvider = browserGamepadSnapshots

/** The provider the Control hook and Settings read through. */
export function gamepadSnapshots(): readonly (GamepadSnapshot | null)[] {
  return provider()
}

/** Tests and desk evidence install a scripted pad here; null restores the browser. */
export function installGamepadSnapshotProvider(next: GamepadSnapshotProvider | null): void {
  provider = next ?? browserGamepadSnapshots
}

/** How a pad is found again: its id and shape, never its slot. */
export function gamepadFingerprint(pad: Pick<GamepadSnapshot, 'id' | 'axes' | 'buttons'>): string {
  return `${pad.id} [${pad.axes.length} axes, ${pad.buttons.length} buttons]`
}

/** The first connected pad with this fingerprint, or null. */
export function findGamepad(
  pads: readonly (GamepadSnapshot | null)[],
  fingerprint: string | null,
): GamepadSnapshot | null {
  if (fingerprint === null) return null
  for (const pad of pads) {
    if (pad !== null && pad.connected && gamepadFingerprint(pad) === fingerprint) return pad
  }
  return null
}

export function connectedGamepads(pads: readonly (GamepadSnapshot | null)[]): GamepadSnapshot[] {
  return pads.filter((pad): pad is GamepadSnapshot => pad !== null && pad.connected)
}

// ── Stored preferences ───────────────────────────────────────────────────

export type GamepadJogPrefsRead =
  | { status: 'unmapped' }
  | { status: 'ok'; prefs: GamepadJogPrefs }
  /** A version this build does not know, or a blob it cannot read. Inactive
   *  until the operator edits and applies, or resets. */
  | { status: 'unreadable' }

function rawInput(value: unknown): GamepadRawInput | null | undefined {
  if (value === null) return null
  if (typeof value !== 'object') return undefined
  const v = value as Record<string, unknown>
  if (!Number.isInteger(v.index) || (v.index as number) < 0) return undefined
  if (v.kind === 'button') return { kind: 'button', index: v.index as number }
  if (v.kind === 'axis' && (v.sign === 1 || v.sign === -1)) {
    return { kind: 'axis', index: v.index as number, sign: v.sign }
  }
  return undefined
}

/** Read what uiPrefs holds. Absent (an older blob) is unmapped. */
export function readGamepadJogPrefs(stored: unknown): GamepadJogPrefsRead {
  if (stored === null || stored === undefined) return { status: 'unmapped' }
  if (typeof stored !== 'object') return { status: 'unreadable' }
  const s = stored as Record<string, unknown>
  if (s.schemaVersion !== GAMEPAD_JOG_SCHEMA_VERSION) return { status: 'unreadable' }
  const prefs = emptyGamepadJogPrefs(typeof s.deviceFingerprint === 'string' ? s.deviceFingerprint : null)
  const mappings = s.mappings
  if (mappings === null || typeof mappings !== 'object') return { status: 'unreadable' }
  for (const direction of GAMEPAD_JOG_DIRECTIONS) {
    const input = rawInput((mappings as Record<string, unknown>)[direction] ?? null)
    if (input === undefined) return { status: 'unreadable' }
    prefs.mappings[direction] = input
  }
  const continuous = s.continuous ?? null
  if (continuous !== null) {
    if (typeof continuous !== 'object') return { status: 'unreadable' }
    prefs.continuous = noGamepadMappings()
    for (const direction of GAMEPAD_JOG_DIRECTIONS) {
      const input = rawInput((continuous as Record<string, unknown>)[direction] ?? null)
      if (input === undefined) return { status: 'unreadable' }
      prefs.continuous[direction] = input
    }
  }
  if (s.continuousSpeedScale !== undefined) {
    if (!validSpeedScale(s.continuousSpeedScale)) return { status: 'unreadable' }
    prefs.continuousSpeedScale = s.continuousSpeedScale
  }
  const deadman = rawInput(s.deadman ?? null)
  if (deadman === undefined || (deadman !== null && deadman.kind !== 'button')) return { status: 'unreadable' }
  prefs.deadman = deadman
  if (!validDeadZone(s.deadZone) || !validSpeedScale(s.speedScale)) return { status: 'unreadable' }
  prefs.deadZone = s.deadZone
  prefs.speedScale = s.speedScale
  const inverted = s.inverted
  if (inverted === null || typeof inverted !== 'object') return { status: 'unreadable' }
  for (const axis of GAMEPAD_JOG_AXES) {
    const flag = (inverted as Record<string, unknown>)[axis]
    if (typeof flag !== 'boolean') return { status: 'unreadable' }
    prefs.inverted[axis] = flag
  }
  return { status: 'ok', prefs }
}

export function sameRawInput(a: GamepadRawInput | null, b: GamepadRawInput | null): boolean {
  if (a === null || b === null || a.kind !== b.kind || a.index !== b.index) return false
  return a.kind === 'button' || (b.kind === 'axis' && a.sign === b.sign)
}

/** A clash names its set only when the Continuous set is in it (WO-3260). */
export type GamepadMappingClash =
  | { kind: 'deadman-is-direction'; direction: GamepadJogDirection; set?: 'continuous' }
  | {
    kind: 'shared'
    first: GamepadJogDirection
    second: GamepadJogDirection
    firstSet?: 'continuous'
    secondSet?: 'continuous'
  }

/** The first raw input two roles share, or null. A deadman that is also a
 *  direction would arm and move on one press; two directions on one input -
 *  in one set or across Step and Continuous - would make every press a
 *  conflict. */
export function gamepadMappingClash(prefs: GamepadJogPrefs): GamepadMappingClash | null {
  const roles = GAMEPAD_JOG_SETS.flatMap((set) =>
    GAMEPAD_JOG_DIRECTIONS.map((direction) => ({ set, direction, input: gamepadSetMappings(prefs, set)[direction] })))
  for (const { set, direction, input } of roles) {
    if (prefs.deadman !== null && input !== null && input.kind === 'button' && input.index === prefs.deadman.index) {
      return set === 'step' ? { kind: 'deadman-is-direction', direction } : { kind: 'deadman-is-direction', direction, set }
    }
  }
  for (let i = 0; i < roles.length; i++) {
    for (let j = i + 1; j < roles.length; j++) {
      const first = roles[i]
      const second = roles[j]
      if (!sameRawInput(first.input, second.input)) continue
      return {
        kind: 'shared',
        first: first.direction,
        second: second.direction,
        ...(first.set === 'continuous' ? { firstSet: 'continuous' as const } : {}),
        ...(second.set === 'continuous' ? { secondSet: 'continuous' as const } : {}),
      }
    }
  }
  return null
}

// ── Reading a sample ─────────────────────────────────────────────────────

/** How far one mapped direction is pressed, 0..1. Unreadable input is 0. */
export function directionLevel(
  pad: GamepadSnapshot,
  input: GamepadRawInput | null,
  deadZone: number,
): number {
  if (input === null) return 0
  if (input.kind === 'button') return pad.buttons[input.index]?.pressed === true ? 1 : 0
  const raw = pad.axes[input.index]
  if (raw === undefined) return 0
  return Math.max(0, input.sign * normalizeGamepadAxis(raw, deadZone))
}

/** One XYZ axis's signed value: plus level minus minus level, inverted if set.
 *  `opposed` is both directions pressed at once. */
export function axisSignal(
  pad: GamepadSnapshot,
  prefs: GamepadJogPrefs,
  axis: GamepadJogAxis,
  set: GamepadJogSet = 'step',
): { value: number; opposed: boolean } {
  const mappings = gamepadSetMappings(prefs, set)
  const plus = directionLevel(pad, mappings[`${axis}+`], prefs.deadZone)
  const minus = directionLevel(pad, mappings[`${axis}-`], prefs.deadZone)
  const value = plus - minus
  return { value: prefs.inverted[axis] ? -value : value, opposed: plus > 0 && minus > 0 }
}

/** Owner ruling 11-20: one XYZ axis's signed RAW value in a set - no dead zone, so
 *  the push's true angle can be read. Buttons are 1 or 0. */
export function rawAxisSignal(
  pad: GamepadSnapshot,
  prefs: GamepadJogPrefs,
  axis: GamepadJogAxis,
  set: GamepadJogSet,
): number {
  const mappings = gamepadSetMappings(prefs, set)
  const level = (input: GamepadRawInput | null): number => {
    if (input === null) return 0
    if (input.kind === 'button') return pad.buttons[input.index]?.pressed === true ? 1 : 0
    const raw = pad.axes[input.index]
    return raw === undefined || !Number.isFinite(raw) ? 0 : Math.max(0, Math.min(1, input.sign * raw))
  }
  const value = level(mappings[`${axis}+`]) - level(mappings[`${axis}-`])
  return prefs.inverted[axis] ? -value : value
}

/** Owner 11-24 (P3-20): non-linear throw for low-end control. Square the raw
 *  vector radius, preserving its angle and full feed at full throw. Keep the
 *  existing centre dead zone; cap square-gate corners before applying the curve. */
function continuousThrowScale(pad: GamepadSnapshot, prefs: GamepadJogPrefs): number {
  const radius = Math.min(1, Math.hypot(...GAMEPAD_JOG_AXES.map((axis) => rawAxisSignal(pad, prefs, axis, 'continuous'))))
  return radius * radius
}

/** One axis of a Continuous diagonal: its direction and its share of the
 *  push (0..1; the shares' squares sum to 1). */
export interface GamepadDiagonalMove { axis: GamepadJogAxis; sign: 1 | -1; share: number }

export type GamepadGesture =
  | { kind: 'neutral' }
  /** `set` is which mapping set the direction came from (WO-3260). */
  | { kind: 'direction'; axis: GamepadJogAxis; sign: 1 | -1; q: number; set: GamepadJogSet }
  /** Owner ruling 11-20: a Continuous push off its axis - two (or three) axes held
   *  together, each at its share of the push. */
  | { kind: 'diagonal'; set: 'continuous'; moves: GamepadDiagonalMove[] }
  /** Two Step directions, both directions of one axis, or a Step and a
   *  Continuous input at once: no motion. */
  | { kind: 'simultaneous' }

/** `mix` (capabilities.heldJogMix): a Continuous push mixes at every angle
 *  (GAMEPAD_MIX_JOIN of the push length), not only beyond 10 deg. */
export function readGamepadGesture(pad: GamepadSnapshot, prefs: GamepadJogPrefs, mix = false): GamepadGesture {
  const active: { axis: GamepadJogAxis; value: number; set: GamepadJogSet }[] = []
  for (const set of GAMEPAD_JOG_SETS) {
    for (const axis of GAMEPAD_JOG_AXES) {
      const { value, opposed } = axisSignal(pad, prefs, axis, set)
      if (opposed) return { kind: 'simultaneous' }
      if (value !== 0) active.push({ axis, value, set })
    }
  }
  if (active.length === 0) return { kind: 'neutral' }
  if (new Set(active.map((a) => a.set)).size > 1) return { kind: 'simultaneous' }
  const set = active[0].set
  // The push's axes, read raw: the strongest, and any other at least
  // GAMEPAD_DIAGONAL_START of it. Weaker ones are wobble, not a second axis.
  const raw = GAMEPAD_JOG_AXES.map((axis) => ({ axis, value: rawAxisSignal(pad, prefs, axis, set) }))
  const major = Math.max(...raw.map((r) => Math.abs(r.value)))
  const floor = mix && set === 'continuous'
    ? Math.hypot(...raw.map((r) => r.value)) * GAMEPAD_MIX_JOIN
    : major * GAMEPAD_DIAGONAL_START
  const carried = raw.filter((r) => r.value !== 0 && Math.abs(r.value) >= floor)
  if (carried.length <= 1) {
    const lead = active.reduce((a, b) => (Math.abs(b.value) > Math.abs(a.value) ? b : a))
    return { kind: 'direction', axis: lead.axis, sign: lead.value > 0 ? 1 : -1, q: lead.value, set }
  }
  if (set === 'step') return { kind: 'simultaneous' }
  const length = Math.hypot(...carried.map((c) => c.value))
  return {
    kind: 'diagonal',
    set: 'continuous',
    moves: carried.map((c) => ({ axis: c.axis, sign: c.value > 0 ? 1 : -1, share: Math.abs(c.value) / length })),
  }
}

/** Owner ruling 11-20: whether a running Continuous hold of `held` still matches the
 *  pad, inside the wider keep band so the diagonal boundary does not chatter.
 *  Every held axis must still be pushed the same way, at least one of them
 *  past the dead zone; no Step input, no opposed pair, no axis joining. */
export function holdStillMatches(
  pad: GamepadSnapshot,
  prefs: GamepadJogPrefs,
  held: readonly { axis: GamepadJogAxis; sign: 1 | -1 }[],
): boolean {
  for (const axis of GAMEPAD_JOG_AXES) {
    if (axisSignal(pad, prefs, axis, 'step').value !== 0) return false
    if (axisSignal(pad, prefs, axis, 'continuous').opposed) return false
  }
  const raw = (axis: GamepadJogAxis) => rawAxisSignal(pad, prefs, axis, 'continuous')
  const isHeld = (axis: GamepadJogAxis) => held.some((h) => h.axis === axis)
  if (held.length === 1) {
    const [{ axis, sign }] = held
    const own = axisSignal(pad, prefs, axis, 'continuous').value
    if (own === 0 || Math.sign(own) !== sign) return false
    return GAMEPAD_JOG_AXES.every((other) => other === axis
      || Math.abs(raw(other)) < Math.abs(raw(axis)) * GAMEPAD_DIAGONAL_KEEP)
  }
  const values = held.map((h) => raw(h.axis))
  if (held.some((h, i) => values[i] === 0 || Math.sign(values[i]) !== h.sign)) return false
  if (!held.some((h) => axisSignal(pad, prefs, h.axis, 'continuous').value !== 0)) return false
  const big = Math.max(...values.map(Math.abs))
  if (Math.min(...values.map(Math.abs)) < big * GAMEPAD_DIAGONAL_DROP) return false
  return GAMEPAD_JOG_AXES.every((other) => isHeld(other) || Math.abs(raw(other)) < big * GAMEPAD_DIAGONAL_START)
}

/** A held direction as one comparable word: "X+ Y-". */
function holdDirection(parts: readonly { axis: GamepadJogAxis; sign: 1 | -1 }[]): string {
  return parts.map((p) => `${p.axis}${p.sign > 0 ? '+' : '-'}`).sort().join(' ')
}

export function deadmanHeld(pad: GamepadSnapshot, prefs: GamepadJogPrefs): boolean {
  return prefs.deadman !== null && pad.buttons[prefs.deadman.index]?.pressed === true
}

/** A sample the adapter must not act on, or null when it is usable. */
export function unusableSample(
  pad: GamepadSnapshot,
  prefs: GamepadJogPrefs,
  lastTimestamp: number | null,
): 'disconnected' | 'invalid' | 'went-back' | null {
  if (!pad.connected) return 'disconnected'
  if (!Number.isFinite(pad.timestamp)) return 'invalid'
  if (lastTimestamp !== null && pad.timestamp < lastTimestamp) return 'went-back'
  const inputs = [...mappedInputs(prefs), prefs.deadman]
  for (const input of inputs) {
    if (input === null) continue
    if (input.kind === 'button') {
      const b = pad.buttons[input.index]
      if (b === undefined || typeof b.pressed !== 'boolean') return 'invalid'
    } else if (!Number.isFinite(pad.axes[input.index])) {
      return 'invalid'
    }
  }
  return null
}

/** Settings' capture: the first input that moved from where it rested. */
export function capturedRawInput(
  baseline: GamepadSnapshot,
  now: GamepadSnapshot,
  buttonsOnly = false,
): GamepadRawInput | null {
  for (let i = 0; i < now.buttons.length; i++) {
    if (now.buttons[i]?.pressed && !baseline.buttons[i]?.pressed) return { kind: 'button', index: i }
  }
  if (buttonsOnly) return null
  for (let i = 0; i < now.axes.length; i++) {
    const from = baseline.axes[i] ?? 0
    const to = now.axes[i]
    if (!Number.isFinite(to) || !Number.isFinite(from)) continue
    if (Math.abs(to - from) >= GAMEPAD_CAPTURE_TRAVEL) return { kind: 'axis', index: i, sign: to > from ? 1 : -1 }
  }
  return null
}

// ── The state machine ────────────────────────────────────────────────────

export type GamepadJogPhase =
  /** Enable is off for this session, or nothing usable is mapped. */
  | 'session-disabled'
  /** Enabled; waiting for the deadman released and every direction at rest. */
  | 'waiting-neutral'
  /** At rest: a fresh deadman press arms. */
  | 'ready'
  /** Deadman held: a fresh direction sends one step. */
  | 'armed'
  /** A direction is held and its one step has been asked for. */
  | 'active-step'
  /** WO-3260: a Continuous direction is held and its held jog runs. */
  | 'active-hold'

/** Why the adapter is not armed, for the status line. */
export type GamepadJogHoldReason =
  | 'disabled'
  | 'unmapped'
  | 'unreadable'
  | 'no-pad'
  | 'stale'
  | 'invalid'
  | 'away'
  | 'not-eligible'
  | 'stopped'
  | null

export interface GamepadJogContext {
  /** Monotonic time of this read (performance.now). */
  now: number
  enabled: boolean
  prefs: GamepadJogPrefsRead
  /** The pad found by fingerprint this read, or null. */
  pad: GamepadSnapshot | null
  /** Control is not the visible, focused, undisturbed workspace: another
   *  workspace, a dialog, typing focus, a hidden or blurred page. */
  away: boolean
  /** authorize('jog', currentJogAuthorityFacts(...)). */
  jogAllowed: boolean
  jogRefusal: string | null
  enabledAxes: readonly string[]
  machineState: string
  machineJogStepMm: number
  machineJogFeedMmMin: number
  /** WO-3260: everything a held jog was started under - the stored mapping,
   *  the Jog panel feed, the machine and its WCS. A held jog stops when this
   *  changes. Absent reads as one unchanging revision. */
  configRevision?: string
  /** Operator 11-21: the controller changes a running held jog's speed and
   *  stops one axis alone (capabilities.heldJogMix): the stick mixes at every
   *  angle and each axis follows it while held. Absent is false. */
  canMix?: boolean
  /** Owner 11-27: the controller has no held jog of its own but takes one
   *  straight jog of several axes (`jogVector`: GRBL, the simulator). A
   *  Continuous push is ONE held vector jog whose direction and speed follow
   *  the stick (throw curve, every angle mixes). Ignored when canMix. Absent
   *  is false. */
  vectorJog?: boolean
}

export type GamepadJogAction =
  | { type: 'jog'; axis: GamepadJogAxis; deltaMm: number; feedMmMin: number; gesture: number }
  /** Cancel the step this adapter owns (sent inside its own gesture). */
  | { type: 'cancel'; gesture: number }
  | { type: 'say'; text: GamepadJogSentence; axis?: GamepadJogAxis; refusal?: string }
  /** WO-3260: start one held jog (startHeldJog) inside its own gesture. */
  | { type: 'hold-start'; axis: GamepadJogAxis; sign: 1 | -1; feedMmMin: number; gesture: number }
  /** WO-3260: release the held jog this adapter started (its handle's stop). */
  | { type: 'hold-stop'; gesture: number }
  /** Operator 11-21 (mixing): a new speed for the running held jog `gesture`. */
  | { type: 'hold-speed'; gesture: number; feedMmMin: number }
  /** Operator 11-21 (mixing): stop the held jog `gesture`'s axis only. */
  | { type: 'hold-axis-stop'; gesture: number }
  /** Owner 11-27: start one held vector jog (startHeldVectorJog): every axis
   *  the stick carries in one straight line, `direction` signed shares of
   *  length 1, `feedMmMin` along the line. Released by 'hold-stop'. */
  | { type: 'vector-start'; gesture: number; direction: GamepadJogVector; feedMmMin: number }
  /** Owner 11-27: the stick's new direction and speed for vector jog `gesture`. */
  | { type: 'vector-update'; gesture: number; direction: GamepadJogVector; feedMmMin: number }

/** Owner 11-27: a held vector jog's direction, signed shares of each axis (length 1). */
export type GamepadJogVector = Partial<Record<GamepadJogAxis, number>>

export type GamepadJogSentence = 'simultaneous' | 'axis-not-enabled' | 'refused'

/** One axis of the held jog: its gesture id, direction, the feed it was last
 *  sent at and when (mixing follows the stick from these). */
export interface GamepadHoldPart {
  id: number
  axis: GamepadJogAxis
  sign: 1 | -1
  feed?: number
  sentAt?: number
}

/** The feed one axis of a mixed push runs at: its share of the total. */
function mixFeed(total: number, share: number): number {
  return Math.max(1, Math.round(total * share * 10) / 10)
}

export class GamepadJogMachine {
  phase: GamepadJogPhase = 'session-disabled'
  hold: GamepadJogHoldReason = 'disabled'
  /** The gesture number of a step this adapter sent and still owns. */
  ownedStep: number | null = null
  /** WO-3260: the held jog this adapter started and has not released. Owner ruling
   *  11-20: a diagonal is one hold of several parts, one held jog per axis,
   *  each with its own gesture id; they start, run and stop together. */
  ownedHold: { parts: GamepadHoldPart[]; revision: string; vector?: { direction: GamepadJogVector; feed: number } } | null = null
  /** Operator 11-21 (mixing): an axis stopped out of a running hold starts
   *  again no sooner than this (performance.now), as after a full stop. */
  private axisRestartAt: Partial<Record<GamepadJogAxis, number>> = {}
  /** When the last usable read was taken: the held jog's lease. */
  private lastGoodRead: number | null = null
  private ownedSawMotion = false
  private gestureConsumed = false
  private nextGesture = 1
  private lastRead: number | null = null
  private lastTimestamp: number | null = null
  private lastPadIndex: number | null = null
  /** When a mapped stick was last outside the dead zone (performance.now). */
  private stickOutAt = Number.NEGATIVE_INFINITY
  /** Operator 11-21: our own held jog was just released and may still be
   *  stopping. Set when a hold is released; stamped on the next read. */
  private windDownPending = false
  /** When the current Continuous push left the dead zone, while its
   *  direction is not yet decided. */
  private pushStartAt: number | null = null
  private windDownAt: number | null = null
  /** Operator 11-21: no new held jog before this (performance.now). */
  private restartAt = Number.NEGATIVE_INFINITY
  /** Set by a refused start; stamped into restartAt on the next read. */
  private retryPending = false
  /** Refused starts in this push. */
  private refusedStarts = 0
  /** A Continuous direction that ended at its travel end, or was refused
   *  GAMEPAD_START_TRIES times: not started again until the stick turns or rests. */
  private blockedDirection: string | null = null

  private clearWindDown(): void {
    this.windDownPending = false
    this.windDownAt = null
  }

  /** Drop the arm. A step still owned is cancelled when `cancel` (a release,
   *  leaving, a dead read); a stop or another input already ended it. */
  private disarm(actions: GamepadJogAction[], cancel: boolean, next: GamepadJogPhase, hold: GamepadJogHoldReason): void {
    if (this.ownedStep !== null) {
      if (cancel) actions.push({ type: 'cancel', gesture: this.ownedStep })
      this.ownedStep = null
    }
    // A held jog's own timers keep it alive, so it is released whatever ended
    // it: its handle's stop is the only thing that stops them.
    this.releaseHold(actions)
    this.phase = next
    this.hold = hold
    this.gestureConsumed = false
  }

  /** Every part of the held jog is released, together. */
  private releaseHold(actions: GamepadJogAction[]): void {
    if (this.ownedHold === null) return
    // A vector hold's parts share one gesture: one release.
    for (const id of new Set(this.ownedHold.parts.map((p) => p.id))) actions.push({ type: 'hold-stop', gesture: id })
    this.ownedHold = null
    this.windDownPending = true
  }

  /** Another input is about to move the machine (WO-3258 intent, not ours).
   *  A held jog is released now, before that input sends anything, and the
   *  pad stays unarmed until everything is let go. */
  noteExternalIntent(): GamepadJogAction[] {
    this.ownedStep = null
    const actions: GamepadJogAction[] = []
    if (this.ownedHold !== null) this.disarm(actions, false, 'waiting-neutral', 'stopped')
    this.clearWindDown()
    return actions
  }

  /** A stop went out or arrived (Feed Hold, Stop, Reset, E-STOP, another
   *  input's jog cancel). It already stopped what was moving; a held jog's
   *  timers are released too, so nothing restarts it. */
  noteStop(kind: string): GamepadJogAction[] {
    this.ownedStep = null
    const actions: GamepadJogAction[] = []
    if (this.ownedHold !== null) {
      // A stop arriving while we hold came from elsewhere: a later refusal is real.
      this.disarm(actions, false, 'waiting-neutral', 'stopped')
      this.clearWindDown()
      return actions
    }
    // A jog stop or cancel after our release is our own hold ending: the wind-down stays.
    if (kind === 'jog-cancel' || kind === 'jog-stop') return []
    this.clearWindDown()
    if (this.phase === 'session-disabled') return []
    this.disarm(actions, false, 'waiting-neutral', 'stopped')
    return actions
  }

  /** WO-3260: the held jog `gesture` was not taken (a native start refused,
   *  a first burst refused). The controller already said why, once. Its
   *  handle is released; no fallback, no retry: the next hold needs neutral
   *  and a fresh gesture. A late answer for a hold already released, or for
   *  an older one, changes nothing. */
  noteHoldNotStarted(gesture: number): GamepadJogAction[] {
    const actions: GamepadJogAction[] = []
    if (this.ownedHold === null || !this.ownedHold.parts.some((p) => p.id === gesture)) return actions
    // Owner ruling 11-20: one part of a diagonal refused (a soft limit, a feed over
    // the axis maximum) stops the other part too.
    // Operator 11-21: the usual refusal is the controller still stopping the
    // last jog ("a movement is already in progress"). The stick is still
    // pushed, so the start is tried again shortly - a few times, not forever.
    const direction = holdDirection(this.ownedHold.parts)
    this.releaseHold(actions)
    this.phase = 'armed'
    this.gestureConsumed = false
    this.retryPending = true
    this.refusedStarts++
    if (this.refusedStarts >= GAMEPAD_START_TRIES) this.blockedDirection = direction
    return actions
  }

  /** Owner ruling 11-20: one axis of a diagonal arrived at the end of its travel.
   *  Both stop there together; the next motion needs neutral and a fresh
   *  gesture. A single-axis hold stops at its end as it always did. */
  noteHoldArrived(gesture: number): GamepadJogAction[] {
    const actions: GamepadJogAction[] = []
    // Owner 11-27: a vector hold, one axis or several, stops at the end too:
    // its sender sends nothing more there, so the stick turning away needs a
    // fresh hold.
    if (this.ownedHold === null || (this.ownedHold.parts.length < 2 && this.ownedHold.vector === undefined)
      || !this.ownedHold.parts.some((p) => p.id === gesture)) return actions
    // Pushing on into the end does nothing; any other direction still goes.
    this.blockedDirection = holdDirection(this.ownedHold.parts)
    this.releaseHold(actions)
    this.phase = 'armed'
    this.gestureConsumed = false
    return actions
  }

  /** Operator 11-21 (mixing): a speed change for part `gesture` was refused -
   *  the controller has already stopped that held jog (the travel-edge or
   *  soft-limit watch stops every axis). Like a diagonal arriving at its end
   *  (noteHoldArrived): every part is released and pushing on the same way
   *  does nothing until the stick turns or rests. Never retried: a retry
   *  restarted the other axis alone (sim 11-22: X stopped at its soft limit,
   *  the retried X start was "nothing sent", and Y crept on 14.9 mm). */
  noteHoldStopped(gesture: number): GamepadJogAction[] {
    const actions: GamepadJogAction[] = []
    if (this.ownedHold === null || !this.ownedHold.parts.some((p) => p.id === gesture)) return actions
    this.blockedDirection = holdDirection(this.ownedHold.parts)
    this.refusedStarts = 0
    this.releaseHold(actions)
    this.phase = 'armed'
    this.gestureConsumed = false
    return actions
  }

  /** Operator 11-21 (mixing): stopping one axis of the hold was refused. The
   *  whole hold is released (the release's own stop ends every axis) and the
   *  pad waits for everything to be let go. */
  noteAxisStopFailed(): GamepadJogAction[] {
    const actions: GamepadJogAction[] = []
    if (this.ownedHold === null) return actions
    this.disarm(actions, true, 'waiting-neutral', 'stopped')
    return actions
  }

  /** Operator 11-21: "full analog vector mixing" - each axis of the running
   *  hold follows the stick. An axis the push still carries the same way gets
   *  its new share of the throw-scaled Continuous feed (Owner 11-22); an axis the push
   *  left or reversed stops alone; an axis the push now carries joins. A
   *  reversed axis starts its new direction after GAMEPAD_RESTART_GAP_MS. */
  private followStick(pad: GamepadSnapshot, prefs: GamepadJogPrefs, ctx: GamepadJogContext, actions: GamepadJogAction[]): void {
    const hold = this.ownedHold!
    const raw = GAMEPAD_JOG_AXES.map((axis) => ({ axis, value: rawAxisSignal(pad, prefs, axis, 'continuous') }))
    const push = Math.hypot(...raw.map((r) => r.value))
    const heldWay = (axis: GamepadJogAxis) => hold.parts.find((p) => p.axis === axis)?.sign
    const carried = raw.filter((r) => {
      if (r.value === 0 || !ctx.enabledAxes.includes(r.axis)) return false
      const keep = heldWay(r.axis) === Math.sign(r.value)
      return Math.abs(r.value) >= push * (keep ? GAMEPAD_MIX_LEAVE : GAMEPAD_MIX_JOIN)
    })
    const length = Math.hypot(...carried.map((c) => c.value))
    const total = gamepadStepFeedMmMin(ctx.machineJogFeedMmMin, gamepadContinuousSpeedScale(prefs)) * continuousThrowScale(pad, prefs)
    const kept: GamepadHoldPart[] = []
    for (const part of hold.parts) {
      const target = carried.find((c) => c.axis === part.axis)
      if (target === undefined || Math.sign(target.value) !== part.sign) {
        actions.push({ type: 'hold-axis-stop', gesture: part.id })
        this.axisRestartAt[part.axis] = ctx.now + GAMEPAD_RESTART_GAP_MS
        continue
      }
      kept.push(part)
      const feed = mixFeed(total, Math.abs(target.value) / length)
      if (Math.abs(feed - (part.feed ?? 0)) >= total * GAMEPAD_MIX_FOLLOW_SHARE
        && ctx.now - (part.sentAt ?? Number.NEGATIVE_INFINITY) >= GAMEPAD_MIX_FOLLOW_GAP_MS) {
        actions.push({ type: 'hold-speed', gesture: part.id, feedMmMin: feed })
        part.feed = feed
        part.sentAt = ctx.now
      }
    }
    for (const c of carried) {
      if (kept.some((p) => p.axis === c.axis)) continue
      if (ctx.now < (this.axisRestartAt[c.axis] ?? Number.NEGATIVE_INFINITY)) continue
      const sign: 1 | -1 = c.value > 0 ? 1 : -1
      const part: GamepadHoldPart = { id: this.nextGesture++, axis: c.axis, sign, feed: mixFeed(total, Math.abs(c.value) / length), sentAt: ctx.now }
      kept.push(part)
      actions.push({ type: 'hold-start', axis: c.axis, sign, feedMmMin: part.feed!, gesture: part.id })
    }
    hold.parts = kept
  }

  /** Owner 11-27: the stick's vector now - every enabled axis it carries
   *  (GAMEPAD_MIX_JOIN of the push to join, GAMEPAD_MIX_LEAVE to stay, as the
   *  mixed hold reads it), its direction (length 1) and the throw-scaled
   *  Continuous feed along it. Null when it carries no enabled axis. */
  private stickVector(
    pad: GamepadSnapshot,
    prefs: GamepadJogPrefs,
    ctx: GamepadJogContext,
    held: GamepadJogVector | null,
  ): { direction: GamepadJogVector; feed: number; parts: { axis: GamepadJogAxis; sign: 1 | -1 }[] } | null {
    const raw = GAMEPAD_JOG_AXES.map((axis) => ({ axis, value: rawAxisSignal(pad, prefs, axis, 'continuous') }))
    const push = Math.hypot(...raw.map((r) => r.value))
    const carried = raw.filter((r) => {
      if (r.value === 0 || !ctx.enabledAxes.includes(r.axis)) return false
      const keep = held !== null && Math.sign(held[r.axis] ?? 0) === Math.sign(r.value)
      return Math.abs(r.value) >= push * (keep ? GAMEPAD_MIX_LEAVE : GAMEPAD_MIX_JOIN)
    })
    if (carried.length === 0) return null
    const length = Math.hypot(...carried.map((c) => c.value))
    const direction: GamepadJogVector = {}
    for (const c of carried) direction[c.axis] = c.value / length
    const feed = Math.max(1, Math.round(gamepadStepFeedMmMin(ctx.machineJogFeedMmMin, gamepadContinuousSpeedScale(prefs))
      * continuousThrowScale(pad, prefs) * 10) / 10)
    return { direction, feed, parts: carried.map((c) => ({ axis: c.axis, sign: c.value > 0 ? 1 : -1 })) }
  }

  /** Owner 11-27: the held vector jog follows the stick - a new speed (by
   *  GAMEPAD_MIX_FOLLOW_SHARE of the Continuous feed) or a new direction (by
   *  GAMEPAD_VECTOR_FOLLOW_DEG) goes to the running hold, with no stop. A
   *  flick past GAMEPAD_VECTOR_TURN_STOP_DEG in one read stops it, and the
   *  new direction starts after the restart gap. */
  private followVector(pad: GamepadSnapshot, prefs: GamepadJogPrefs, ctx: GamepadJogContext, actions: GamepadJogAction[]): void {
    const hold = this.ownedHold!
    const was = hold.vector!
    const now = this.stickVector(pad, prefs, ctx, was.direction)
    const cos = now === null ? -1 : GAMEPAD_JOG_AXES.reduce((sum, a) => sum + (now.direction[a] ?? 0) * (was.direction[a] ?? 0), 0)
    if (now === null || cos < Math.cos((GAMEPAD_VECTOR_TURN_STOP_DEG * Math.PI) / 180) - 1e-9) {
      this.releaseHold(actions)
      this.phase = 'armed'
      this.gestureConsumed = false
      this.pushStartAt = null
      this.refusedStarts = 0
      this.blockedDirection = null
      this.restartAt = ctx.now + GAMEPAD_RESTART_GAP_MS
      return
    }
    const total = gamepadStepFeedMmMin(ctx.machineJogFeedMmMin, gamepadContinuousSpeedScale(prefs))
    const turned = cos <= Math.cos((GAMEPAD_VECTOR_FOLLOW_DEG * Math.PI) / 180) + 1e-12
    const sped = Math.abs(now.feed - was.feed) >= total * GAMEPAD_MIX_FOLLOW_SHARE
    if (!turned && !sped) return
    const id = hold.parts[0].id
    hold.vector = { direction: now.direction, feed: now.feed }
    hold.parts = now.parts.map((p) => ({ id, axis: p.axis, sign: p.sign, feed: now.feed, sentAt: ctx.now }))
    actions.push({ type: 'vector-update', gesture: id, direction: { ...now.direction }, feedMmMin: now.feed })
  }

  /** WO-3260: the lease check, run on its own timer. Reads that stopped
   *  arriving stop the held jog GAMEPAD_HOLD_LEASE_MS after the last usable
   *  one, even though no read comes to notice. */
  expire(now: number): GamepadJogAction[] {
    const actions: GamepadJogAction[] = []
    if (this.ownedHold === null || this.lastGoodRead === null) return actions
    if (now - this.lastGoodRead <= GAMEPAD_HOLD_LEASE_MS) return actions
    this.disarm(actions, true, 'waiting-neutral', 'stale')
    return actions
  }

  /** The controller was replaced or disconnected. */
  noteConnection(): GamepadJogAction[] {
    this.ownedStep = null
    if (this.phase === 'session-disabled') return []
    const actions: GamepadJogAction[] = []
    this.disarm(actions, false, 'waiting-neutral', 'stopped')
    return actions
  }

  /** Leaving Control, a dialog, typing, blur, hidden, pagehide, a pad gone:
   *  stop the owned step now, without waiting for the next read. */
  leave(hold: GamepadJogHoldReason): GamepadJogAction[] {
    const actions: GamepadJogAction[] = []
    if (this.phase === 'session-disabled') return actions
    this.disarm(actions, true, 'waiting-neutral', hold)
    this.lastRead = null
    return actions
  }

  /** One read of the pad. Returns what the hook must do, in order. */
  step(ctx: GamepadJogContext): GamepadJogAction[] {
    const actions: GamepadJogAction[] = []
    const lastRead = this.lastRead
    this.lastRead = ctx.now

    if (this.ownedHold !== null && lastRead !== null && ctx.now - lastRead > GAMEPAD_HOLD_LEASE_MS) {
      // The reads stopped longer than the lease: the gap is found before this
      // read renews anything. Whatever is held now must be let go first.
      this.disarm(actions, true, 'waiting-neutral', 'stale')
      this.lastTimestamp = null
      return actions
    }

    if (this.ownedStep !== null) {
      // The UCCNC bridge reports a jog as 'run' (real board, 2026-10-30).
      if (ctx.machineState === 'jog' || ctx.machineState === 'run') this.ownedSawMotion = true
      else if (this.ownedSawMotion && ctx.machineState === 'idle') this.ownedStep = null
    }

    if (!ctx.enabled || ctx.prefs.status !== 'ok' || ctx.prefs.prefs.deadman === null) {
      const hold: GamepadJogHoldReason = !ctx.enabled
        ? 'disabled'
        : ctx.prefs.status === 'unreadable' ? 'unreadable' : 'unmapped'
      this.disarm(actions, true, 'session-disabled', hold)
      this.lastTimestamp = null
      return actions
    }
    const prefs = ctx.prefs.prefs
    if (this.phase === 'session-disabled') {
      // Just enabled: whatever is already held must be let go first.
      this.phase = 'waiting-neutral'
      this.hold = null
    }

    const pad = ctx.pad
    if (pad === null) {
      this.disarm(actions, true, 'waiting-neutral', 'no-pad')
      this.lastTimestamp = null
      this.lastPadIndex = null
      return actions
    }
    if (this.lastPadIndex !== pad.index) this.lastTimestamp = null
    this.lastPadIndex = pad.index
    const unusable = unusableSample(pad, prefs, this.lastTimestamp)
    if (unusable !== null) {
      this.disarm(actions, true, 'waiting-neutral', unusable === 'disconnected' ? 'no-pad' : 'invalid')
      this.lastTimestamp = null
      return actions
    }
    this.lastTimestamp = pad.timestamp
    if (lastRead !== null && ctx.now - lastRead > GAMEPAD_STALE_READ_MS) {
      this.disarm(actions, true, 'waiting-neutral', 'stale')
      return actions
    }
    if (ctx.away) {
      this.disarm(actions, true, 'waiting-neutral', 'away')
      return actions
    }
    this.lastGoodRead = ctx.now
    if (this.ownedHold !== null && (ctx.configRevision ?? '') !== this.ownedHold.revision) {
      // A mapping, speed or feed edit, another machine or WCS: the held jog
      // was started under something else. Stop it before it can matter.
      this.disarm(actions, true, 'waiting-neutral', 'stopped')
      return actions
    }

    const deadman = deadmanHeld(pad, prefs)
    // Owner 11-27: the vector route mixes at every angle as the mixed hold does.
    const vectorJog = ctx.canMix !== true && ctx.vectorJog === true
    const gesture = readGamepadGesture(pad, prefs, ctx.canMix === true || vectorJog)
    const atRest = gesture.kind === 'neutral'
    for (const input of mappedInputs(prefs)) {
      if (input?.kind === 'axis' && Math.abs(pad.axes[input.index] ?? 0) > prefs.deadZone) this.stickOutAt = ctx.now
    }

    if (!ctx.jogAllowed && this.ownedStep !== null && (this.phase === 'armed' || this.phase === 'active-step')
      && (ctx.machineState === 'run' || ctx.machineState === 'jog')) {
      // Our own step is moving: the gate refuses a second jog until it ends,
      // which is not lost eligibility - a stop, another input or a lost
      // connection clears ownedStep first. Keep the arm; a press now is not
      // queued, it must come fresh once the step has ended.
      if (!deadman) {
        this.disarm(actions, true, 'ready', null)
        return actions
      }
      this.phase = 'active-step'
      this.gestureConsumed = true
      return actions
    }
    // WO-3260: our own held jog reads as 'jog' (the simulator) or 'run' (the
    // UCCNC bridge): the gate refusing a second jog then is not lost
    // eligibility. Anything else that refuses the jog stops the hold below.
    const ownHoldMoving = this.ownedHold !== null && this.phase === 'active-hold'
      && (ctx.machineState === 'run' || ctx.machineState === 'jog')
    // Operator 11-21: a released hold is still stopping (the board reads 'run'
    // for the clamped move toward the travel end) - that is our own motion,
    // not another program. The arm is kept and a push now simply waits: it
    // is not consumed, so it is taken the moment the jog is allowed again.
    if (this.windDownPending) {
      this.windDownAt = ctx.now
      this.windDownPending = false
    }
    if (this.retryPending) {
      this.restartAt = ctx.now + GAMEPAD_RESTART_GAP_MS
      this.retryPending = false
    }
    const ownWindDown = this.windDownAt !== null && this.ownedHold === null
      && ctx.now - this.windDownAt < GAMEPAD_OWN_WIND_DOWN_MS
      && (ctx.machineState === 'run' || ctx.machineState === 'jog')
    if (ctx.jogAllowed || !ownWindDown) this.windDownAt = null
    if (!ctx.jogAllowed && ownWindDown && (this.phase === 'armed' || this.phase === 'ready')) {
      this.hold = null
      if (!deadman) {
        this.phase = 'ready'
        this.gestureConsumed = false
      } else if (this.phase === 'ready' && atRest) {
        this.phase = 'armed'
        this.gestureConsumed = false
      } else if (this.phase === 'armed' && atRest && ctx.now - this.stickOutAt >= GAMEPAD_STICK_SETTLE_MS) {
        this.gestureConsumed = false
      }
      return actions
    }
    if (!ctx.jogAllowed && !ownHoldMoving) {
      // Eligibility lost: E-STOP, alarm, homing, a running program, the
      // bridge gone. The machine side already stopped or another input owns
      // the motion, so nothing is sent; the arm drops.
      if (this.phase === 'ready' && deadman && atRest && ctx.jogRefusal !== null) {
        // A fresh press the jog cannot take says why, once per press.
        actions.push({ type: 'say', text: 'refused', refusal: ctx.jogRefusal })
      }
      this.ownedStep = null
      this.releaseHold(actions)
      this.clearWindDown()
      this.gestureConsumed = false
      // Anything held now must be let go before the pad arms again.
      this.phase = deadman || !atRest ? 'waiting-neutral' : 'ready'
      this.hold = 'not-eligible'
      return actions
    }
    if (this.hold === 'not-eligible') this.hold = null

    switch (this.phase) {
      case 'waiting-neutral':
        if (!deadman && atRest) {
          this.phase = 'ready'
          this.hold = null
        }
        return actions
      case 'ready':
        this.hold = null
        if (!deadman) return actions
        if (atRest) {
          this.phase = 'armed'
          this.gestureConsumed = false
        } else {
          // Pressed with a direction already held: not a fresh arm.
          this.phase = 'waiting-neutral'
        }
        return actions
      case 'armed':
      case 'active-step':
      case 'active-hold': {
        if (!deadman) {
          this.disarm(actions, true, 'ready', null)
          return actions
        }
        if (this.ownedHold !== null) {
          if (this.ownedHold.vector !== undefined
            && (gesture.kind === 'diagonal' || (gesture.kind === 'direction' && gesture.set === 'continuous'))) {
            // Owner 11-27: the one vector hold follows the stick's direction and speed.
            this.followVector(pad, prefs, ctx, actions)
            return actions
          }
          if (ctx.canMix === true
            && (gesture.kind === 'diagonal' || (gesture.kind === 'direction' && gesture.set === 'continuous'))) {
            // Operator 11-21: every axis follows the stick while it is held.
            this.followStick(pad, prefs, ctx, actions)
            return actions
          }
          if (ctx.canMix !== true && this.ownedHold.vector === undefined && holdStillMatches(pad, prefs, this.ownedHold.parts)) {
            // Still held (a diagonal: both axes, inside the keep band): the
            // held jog goes on. Nothing is restarted.
            return actions
          }
          // Operator 11-21: "If I pull the dead man and I push the stick it
          // goes ... in the direction ... that I pushed until I stopped
          // pushing or release the dead man." The stick turned (reversed,
          // another axis, a diagonal turning straight or the other way): stop
          // every part, and the new direction starts as soon as the controller
          // has stopped - no return to centre needed. A Step input or a
          // released stick stops it as before.
          this.releaseHold(actions)
          this.phase = 'armed'
          this.gestureConsumed = gesture.kind === 'simultaneous'
          this.pushStartAt = null
          this.refusedStarts = 0
          this.blockedDirection = null
          this.restartAt = ctx.now + GAMEPAD_RESTART_GAP_MS
          return actions
        }
        if (atRest) {
          if (ctx.now - this.stickOutAt >= GAMEPAD_STICK_SETTLE_MS) this.gestureConsumed = false
          this.pushStartAt = null
          this.refusedStarts = 0
          this.blockedDirection = null
          this.phase = 'armed'
          return actions
        }
        if (this.gestureConsumed) return actions
        if (gesture.kind === 'diagonal' || (gesture.kind === 'direction' && gesture.set === 'continuous')) {
          const direction = holdDirection(gesture.kind === 'diagonal' ? gesture.moves : [gesture])
          if (this.blockedDirection !== null && direction !== this.blockedDirection) {
            this.blockedDirection = null
            this.refusedStarts = 0
          }
          if (direction === this.blockedDirection || ctx.now < this.restartAt) return actions
          // Operator 11-21: a thumb pushing up-right leaves centre almost
          // straight up, then rolls right; deciding at the first read past
          // the dead zone started a straight Y hold that the diagonal then
          // stopped. The direction is read once the stick is well out, or
          // after a short wait for a deliberately gentle push.
          const push = Math.hypot(...GAMEPAD_JOG_AXES.map((a) => rawAxisSignal(pad, prefs, a, 'continuous')))
          if (this.pushStartAt === null) this.pushStartAt = ctx.now
          if (push < GAMEPAD_DECIDE_PUSH && ctx.now - this.pushStartAt < GAMEPAD_DECIDE_WAIT_MS) return actions
        }
        this.pushStartAt = null
        this.gestureConsumed = true
        if (gesture.kind === 'simultaneous') {
          actions.push({ type: 'say', text: 'simultaneous' })
          return actions
        }
        if (gesture.kind === 'diagonal') {
          const off = gesture.moves.find((m) => !ctx.enabledAxes.includes(m.axis))
          if (off !== undefined) {
            actions.push({ type: 'say', text: 'axis-not-enabled', axis: off.axis })
            return actions
          }
        }
        if (vectorJog && (gesture.kind === 'diagonal' || gesture.set === 'continuous')) {
          // Owner 11-27 (GRBL, the simulator): ONE held vector jog, its speed on
          // the throw curve and its direction the stick's, both following it.
          if (gesture.kind === 'direction' && !ctx.enabledAxes.includes(gesture.axis)) {
            actions.push({ type: 'say', text: 'axis-not-enabled', axis: gesture.axis })
            return actions
          }
          const start = this.stickVector(pad, prefs, ctx, null)
          if (start === null) return actions
          const id = this.nextGesture++
          this.ownedHold = {
            parts: start.parts.map((p) => ({ id, axis: p.axis, sign: p.sign, feed: start.feed, sentAt: ctx.now })),
            revision: ctx.configRevision ?? '',
            vector: { direction: start.direction, feed: start.feed },
          }
          this.phase = 'active-hold'
          actions.push({ type: 'vector-start', gesture: id, direction: { ...start.direction }, feedMmMin: start.feed })
          return actions
        }
        if (gesture.kind === 'diagonal') {
          // Owner ruling 11-20: one held jog per axis, each at its share of the push,
          // Owner 11-24 (P3-20): the vector speed follows the non-linear throw curve.
          const feed = gamepadStepFeedMmMin(ctx.machineJogFeedMmMin, gamepadContinuousSpeedScale(prefs))
            * (ctx.canMix === true ? continuousThrowScale(pad, prefs) : 1)
          const parts: GamepadHoldPart[] = gesture.moves.map((m) => ({
            id: this.nextGesture++, axis: m.axis, sign: m.sign, feed: mixFeed(feed, m.share), sentAt: ctx.now,
          }))
          this.ownedHold = { parts, revision: ctx.configRevision ?? '' }
          this.phase = 'active-hold'
          parts.forEach((p) => actions.push({
            type: 'hold-start',
            axis: p.axis,
            sign: p.sign,
            feedMmMin: p.feed!,
            gesture: p.id,
          }))
          return actions
        }
        if (!ctx.enabledAxes.includes(gesture.axis)) {
          actions.push({ type: 'say', text: 'axis-not-enabled', axis: gesture.axis })
          return actions
        }
        const id = this.nextGesture++
        if (gesture.set === 'continuous') {
          const feed = gamepadStepFeedMmMin(ctx.machineJogFeedMmMin, gamepadContinuousSpeedScale(prefs))
            * (ctx.canMix === true ? continuousThrowScale(pad, prefs) : 1)
          this.ownedHold = {
            parts: [{ id, axis: gesture.axis, sign: gesture.sign, feed, sentAt: ctx.now }],
            revision: ctx.configRevision ?? '',
          }
          this.phase = 'active-hold'
          actions.push({
            type: 'hold-start',
            axis: gesture.axis,
            sign: gesture.sign,
            feedMmMin: feed,
            gesture: id,
          })
          return actions
        }
        this.ownedStep = id
        this.ownedSawMotion = false
        this.phase = 'active-step'
        actions.push({
          type: 'jog',
          axis: gesture.axis,
          deltaMm: gamepadStepDeltaMm(gesture.q, ctx.machineJogStepMm),
          feedMmMin: gamepadStepFeedMmMin(ctx.machineJogFeedMmMin, prefs.speedScale),
          gesture: id,
        })
        return actions
      }
      default:
        return actions
    }
  }
}

// ── The session-only switch and status ───────────────────────────────────

/** Session-only: Enable is never persisted, so a reload starts disabled. */
export interface GamepadJogSessionState {
  enabled: boolean
  phase: GamepadJogPhase
  hold: GamepadJogHoldReason
  setEnabled: (enabled: boolean) => void
}

export const useGamepadJogSession = create<GamepadJogSessionState>()((set) => ({
  enabled: false,
  phase: 'session-disabled',
  hold: 'disabled',
  setEnabled: (enabled) => set({ enabled: enabled === true }),
}))

// ── Words ────────────────────────────────────────────────────────────────

const gamepadText = textFor('gamepad-jog.wo3259')
const holdText = textFor('gamepad-jog-hold.wo3260')

/** The Control status line: "Gamepad: armed". The pad steps on its Step set
 *  and holds on its Continuous set (WO-3260), so the line names neither; a
 *  running hold says it is moving while held, never a step. */
export function gamepadJogStatusLine(phase: GamepadJogPhase, hold: GamepadJogHoldReason): string {
  const state = (() => {
    switch (hold) {
      case 'disabled': return gamepadText('stateOff')
      case 'unmapped': return gamepadText('stateUnmapped')
      case 'unreadable': return gamepadText('stateUnreadable')
      case 'no-pad': return gamepadText('stateNoPad')
      case 'stale': return gamepadText('stateStale')
      case 'invalid': return gamepadText('stateInvalid')
      case 'away': return gamepadText('stateAway')
      case 'not-eligible': return gamepadText('stateNotEligible')
      case 'stopped': return gamepadText('stateStopped')
      default: break
    }
    switch (phase) {
      case 'session-disabled': return gamepadText('stateOff')
      case 'waiting-neutral': return gamepadText('stateWaiting')
      case 'ready': return gamepadText('stateReady')
      case 'armed': return gamepadText('stateArmed')
      case 'active-step': return gamepadText('stateActive')
      case 'active-hold': return holdText('stateHolding')
    }
  })()
  return holdText('status', { state })
}
