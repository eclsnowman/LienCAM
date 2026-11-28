// Operator 11-21: "full analog vector mixing". His recorded pad reads from that
// night (three sessions, ~43 minutes, the same fixture as
// gamepadReplay.1121.test.ts) replayed through GamepadJogMachine with mixing on,
// against a board that behaves as the controller does: a stopped axis takes a
// moment to stop, and a start on it meanwhile is refused; the release's stop
// ends every axis. Measured read by read: with the deadman held and the stick
// out, does the tool move along the stick, at the curved Continuous feed?
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { GamepadJogMachine, type GamepadJogAction, type GamepadJogPrefs, type GamepadSnapshot } from '../../lib/machine/gamepadJogInput'

interface Session { name: string; rows: [number, number[], number[]][] }
const fixture = JSON.parse(fs.readFileSync(
  path.join(__dirname, '../fixtures/gamepad/operator-1121-pad-reads.json'), 'utf8')) as { sessions: Session[] }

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
const FEED = 2000
const STOP_MS = 200
const STATUS_LAG_MS = 40
/** After the stick settles on a direction the tool may take this long to follow. */
const FOLLOW_MS = 400
/** Read as obeyed when the tool's direction is within this of the stick's. */
const ANGLE_OK_DEG = 8

function snapshot(t: number, buttons: number[], axes: number[]): GamepadSnapshot {
  return {
    id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)', index: 0, connected: true, timestamp: t,
    axes: [axes[0] ?? 0, axes[1] ?? 0, axes[2] ?? 0, axes[3] ?? 0],
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: buttons.includes(i), value: buttons.includes(i) ? 1 : 0 })),
  }
}

function replay(session: Session) {
  const machine = new GamepadJogMachine()
  const running = new Map<number, { axis: string; sign: number; feed: number }>()
  const stoppingUntil: Record<string, number> = { X: -Infinity, Y: -Infinity, Z: -Infinity }
  const history: { t: number; state: string }[] = []
  let refusals = 0, wanted = 0, obeyed = 0, speedOk = 0, speedChanges = 0
  let dirSince = 0, lastDir: number | null = null

  const boardState = (t: number) => (running.size > 0 || Object.values(stoppingUntil).some((u) => t < u) ? 'jog' : 'idle')
  const reported = (t: number) => {
    for (let i = history.length - 1; i >= 0; i--) if (history[i].t <= t - STATUS_LAG_MS) return history[i].state
    return 'idle'
  }
  const apply = (t: number, actions: GamepadJogAction[]) => {
    for (const a of actions) {
      if (a.type === 'hold-start') {
        if (t < stoppingUntil[a.axis] || [...running.values()].some((r) => r.axis === a.axis)) {
          refusals++
          apply(t, machine.noteHoldNotStarted(a.gesture))
        } else running.set(a.gesture, { axis: a.axis, sign: a.sign, feed: a.feedMmMin })
      } else if (a.type === 'hold-speed') {
        speedChanges++
        const r = running.get(a.gesture)
        if (r === undefined) apply(t, machine.noteHoldStopped(a.gesture))
        else r.feed = a.feedMmMin
      } else if (a.type === 'hold-axis-stop') {
        const r = running.get(a.gesture)
        if (r !== undefined) { stoppingUntil[r.axis] = t + STOP_MS; running.delete(a.gesture) }
      } else if (a.type === 'hold-stop') {
        for (const r of running.values()) stoppingUntil[r.axis] = t + STOP_MS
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
      enabledAxes: ['X', 'Y', 'Z'], machineState: state, machineJogStepMm: 1, machineJogFeedMmMin: FEED,
      configRevision: 'r1', canMix: true,
    }))

    // The left stick only (X/Y), deadman held, pushed well out.
    const sx = pad.axes[0], sy = -pad.axes[1]
    const out = Math.hypot(sx, sy)
    if (!last[1].includes(7) || out < 0.3 || Math.abs(pad.axes[3]) > 0.2) { lastDir = null; continue }
    const dir = (Math.atan2(sy, sx) * 180) / Math.PI
    // The stick "settles" when its direction stops changing by more than the tolerance.
    if (lastDir === null || Math.abs(((dir - lastDir + 540) % 360) - 180) > ANGLE_OK_DEG) { lastDir = dir; dirSince = t }
    if (t - dirSince < FOLLOW_MS) continue
    wanted++
    let x = 0, y = 0
    for (const p of running.values()) {
      if (p.axis === 'X') x += p.sign * p.feed
      if (p.axis === 'Y') y += p.sign * p.feed
    }
    const speed = Math.hypot(x, y)
    if (speed === 0) continue
    const tool = (Math.atan2(y, x) * 180) / Math.PI
    if (Math.abs(((tool - dir + 540) % 360) - 180) <= ANGLE_OK_DEG) obeyed++
    // Owner 11-24 (P3-20): creep at light throw; full throw stays full feed.
    const radius = Math.min(1, out)
    const wantedFeed = FEED * radius * radius
    if (Math.abs(speed - wantedFeed) <= FEED * 0.06) speedOk++
  }
  return { wanted, obeyed, speedOk, refusals, speedChanges }
}

describe('operator 11-21: his recorded pad reads with full analog mixing - the tool moves along the stick', () => {
  for (const s of fixture.sessions) {
    const res = replay(s)
    it(`${s.name}: direction within ${ANGLE_OK_DEG} deg of the stick, total at the curved Continuous feed`, () => {
      const share = res.obeyed / Math.max(1, res.wanted)
      console.log(`${s.name}: along the stick ${res.obeyed}/${res.wanted} (${(share * 100).toFixed(1)}%), `
        + `at feed ${res.speedOk}, speed changes ${res.speedChanges}, refused starts ${res.refusals}`)
      expect(share).toBeGreaterThan(0.9)
      expect(res.speedOk / Math.max(1, res.wanted)).toBeGreaterThan(0.9)
    })
  }
})
