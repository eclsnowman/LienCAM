// Operator 11-21 at the machine, after a night of driving the Xbox pad:
// "If I pull the dead man and I push the stick it goes and it goes in the
// direction for the analog continuous that I pushed until I stopped pushing or
// release the dead man. ... it should be easy to simulate by sending it those
// inputs. You also have readings of what the inputs might look like that I
// sent in that it didn't obey."
//
// This replays every pad read recorded that night (three sessions, about 43
// minutes) through the real GamepadJogMachine against a board that behaves as
// the controller does: a stop takes a moment to finish, and a jog started
// while the last one is still stopping is refused ("a movement is already in
// progress"). It measures what he asked for, read by read: with the deadman
// held and the stick out, is the machine moving the way the stick points?
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  GAMEPAD_DIAGONAL_DROP,
  GAMEPAD_DIAGONAL_KEEP,
  GamepadJogMachine,
  readGamepadGesture,
  type GamepadJogAction,
  type GamepadJogPrefs,
  type GamepadSnapshot,
} from '../../lib/machine/gamepadJogInput'

interface Session { name: string; rows: [number, number[], number[]][] }
const fixture = JSON.parse(fs.readFileSync(
  path.join(__dirname, '../fixtures/gamepad/operator-1121-pad-reads.json'), 'utf8')) as { sessions: Session[] }

// His stored setup, read from the app that night.
const PREFS = {
  schemaVersion: 1,
  deviceFingerprint: 'Xbox 360 Controller (XInput STANDARD GAMEPAD) [4 axes, 17 buttons]',
  mappings: {
    'X+': { kind: 'button', index: 15 }, 'X-': { kind: 'button', index: 14 },
    'Y+': { kind: 'button', index: 12 }, 'Y-': { kind: 'button', index: 13 },
    'Z+': { kind: 'button', index: 5 }, 'Z-': { kind: 'button', index: 4 },
  },
  deadman: { kind: 'button', index: 7 },
  deadZone: 0.2,
  inverted: { X: false, Y: false, Z: false },
  speedScale: 1,
  continuous: {
    'X+': { kind: 'axis', index: 0, sign: 1 }, 'X-': { kind: 'axis', index: 0, sign: -1 },
    'Y+': { kind: 'axis', index: 1, sign: -1 }, 'Y-': { kind: 'axis', index: 1, sign: 1 },
    'Z+': { kind: 'axis', index: 3, sign: -1 }, 'Z-': { kind: 'axis', index: 3, sign: 1 },
  },
  continuousSpeedScale: 1,
} as unknown as GamepadJogPrefs

const POLL = 20
/** The board: a stop takes this long to finish; a start inside it is refused. */
const STOP_MS = 200
/** The status the app reads lags the board by about one bridge poll. */
const STATUS_LAG_MS = 40
/** How long after the stick settles on a new direction the machine may take
 *  to follow it (a stop, then a start). */
const FOLLOW_MS = 400

function snapshot(t: number, buttons: number[], axes: number[]): GamepadSnapshot {
  return {
    id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)', index: 0, connected: true, timestamp: t,
    axes: [axes[0] ?? 0, axes[1] ?? 0, axes[2] ?? 0, axes[3] ?? 0],
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: buttons.includes(i), value: buttons.includes(i) ? 1 : 0 })),
  }
}

const key = (parts: { axis: string; sign: number }[]) => parts.map((p) => `${p.axis}${p.sign > 0 ? '+' : '-'}`).sort().join(' ')

function replay(session: Session) {
  const machine = new GamepadJogMachine()
  const running = new Map<number, { axis: string; sign: number }>()
  let stoppingUntil = -Infinity
  const history: { t: number; state: string }[] = []
  let refusals = 0
  let wantedReads = 0
  let obeyedReads = 0
  let worstStall = 0
  let stallSince: number | null = null
  let wantKey = ''
  let wantSince = 0
  const stalls: string[] = []

  const boardState = (t: number) => (running.size > 0 || t < stoppingUntil ? 'jog' : 'idle')
  const reported = (t: number) => {
    for (let i = history.length - 1; i >= 0; i--) if (history[i].t <= t - STATUS_LAG_MS) return history[i].state
    return 'idle'
  }
  const apply = (t: number, actions: GamepadJogAction[]) => {
    for (const a of actions) {
      if (a.type === 'hold-start') {
        if (t < stoppingUntil) {
          refusals++
          apply(t, machine.noteHoldNotStarted(a.gesture))
        } else running.set(a.gesture, { axis: a.axis, sign: a.sign })
      } else if (a.type === 'hold-stop') {
        // The bridge's stop ends every axis (JogCancel), not only this part.
        if (running.size > 0) stoppingUntil = t + STOP_MS
        running.clear()
      }
    }
  }

  const rows = session.rows
  let r = 0
  let last = rows[0]
  const end = rows[rows.length - 1][0] + 500
  for (let t = rows[0][0]; t <= end; t += POLL) {
    while (r < rows.length && rows[r][0] <= t) last = rows[r++]
    const pad = snapshot(t, last[1], last[2])
    history.push({ t, state: boardState(t) })
    const state = reported(t)
    apply(t, machine.step({
      now: t, enabled: true, prefs: { status: 'ok', prefs: PREFS }, pad, away: false,
      jogAllowed: state === 'idle', jogRefusal: state === 'idle' ? null : 'busy',
      enabledAxes: ['X', 'Y', 'Z'], machineState: state, machineJogStepMm: 1, machineJogFeedMmMin: 2000,
      configRevision: 'r1',
    }))

    // What he asked for on this read.
    const deadman = last[1].includes(7)
    const g = readGamepadGesture(pad, PREFS)
    const stick = Math.max(Math.abs(pad.axes[0]), Math.abs(pad.axes[1]), Math.abs(pad.axes[3]))
    const want = !deadman || stick < 0.3 ? ''
      : g.kind === 'direction' && g.set === 'continuous' ? key([g])
        : g.kind === 'diagonal' ? key(g.moves) : ''
    if (want !== wantKey) { wantKey = want; wantSince = t }
    if (want === '' || t - wantSince < FOLLOW_MS) { stallSince = null; continue }
    wantedReads++
    const moving = key([...running.values()])
    // Between 6 and 14 degrees off an axis either reading is right: a straight
    // push stays straight to 14 (so wobble never stops it), a diagonal stays
    // a diagonal down to 6 (GAMEPAD_DIAGONAL_KEEP / _DROP).
    const xy = [Math.abs(pad.axes[0]), Math.abs(pad.axes[1])].sort((p, q) => q - p)
    const ratio = xy[1] / xy[0]
    const lead = key([{ axis: Math.abs(pad.axes[0]) >= Math.abs(pad.axes[1]) ? "X" : "Y", sign: Math.abs(pad.axes[0]) >= Math.abs(pad.axes[1]) ? Math.sign(pad.axes[0]) : -Math.sign(pad.axes[1]) }])
    const either = ratio >= GAMEPAD_DIAGONAL_DROP && ratio <= GAMEPAD_DIAGONAL_KEEP && (moving === lead || moving === want || want === lead)
    if (moving === want || either) { obeyedReads++; stallSince = null; continue }
    if (stallSince === null) stallSince = t
    const stall = t - stallSince + POLL
    if (stall > worstStall) worstStall = stall
    if (stall === 600) stalls.push(`${session.name} +${(stallSince / 1000).toFixed(2)} s wants ${want}, moving ${moving || 'nothing'} (${machine.phase}${machine.hold ? ' ' + machine.hold : ''})`)
  }
  return { wantedReads, obeyedReads, worstStall, refusals, stalls }
}

describe('operator 11-21: his recorded pad reads, replayed - the stick is obeyed', () => {
  const results = fixture.sessions.map((s) => ({ name: s.name, ...replay(s) }))
  for (const res of results) {
    it(`${res.name}: deadman + stick moves the way the stick points`, () => {
      const share = res.obeyedReads / Math.max(1, res.wantedReads)
      console.log(`${res.name}: obeyed ${res.obeyedReads}/${res.wantedReads} reads (${(share * 100).toFixed(1)}%), `
        + `worst stall ${res.worstStall} ms, refused starts ${res.refusals}\n  ${res.stalls.slice(0, 12).join('\n  ')}`)
      // Before the 11-21 fix: 38.3%, 81.5% and 86.7% obeyed, stalls up to 2.5 s
      // (the stick turned without passing through centre, and the pad waited
      // for centre). What is left is the stop-then-start of a turn while he
      // swings the stick fast, never a stall.
      expect(res.stalls).toEqual([])
      expect(res.worstStall).toBeLessThanOrEqual(300)
      expect(share).toBeGreaterThan(0.93)
    })
  }
})
