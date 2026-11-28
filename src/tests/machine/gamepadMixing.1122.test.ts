// Operator 11-21 at the board, his next ask after the diagonal fixes: "full
// analog vector mixing" - every angle mixes, each axis's speed follows the
// stick while it is held, and the total is the Continuous feed. "We can try
// the other stuff once you've got the mixing done."
//
// Built where the controller changes a running held jog's speed and stops one
// axis alone (capabilities.heldJogMix, the UCCNC bridge: canMix in the
// context). Without it the hold keeps its fixed shares and the 10 deg band.
import { beforeEach, describe, expect, it } from 'vitest'
import {
  GAMEPAD_MIX_FOLLOW_GAP_MS,
  GAMEPAD_RESTART_GAP_MS,
  GamepadJogMachine,
  emptyGamepadJogPrefs,
  type GamepadJogAction,
  type GamepadJogContext,
  type GamepadJogPrefs,
  type GamepadSnapshot,
} from '../../lib/machine/gamepadJogInput'

const PAD_ID = 'Desk Pad (STANDARD GAMEPAD Vendor: 0000 Product: 0000)'
const RT = 7
const FEED = 3000

function prefs(): GamepadJogPrefs {
  return {
    ...emptyGamepadJogPrefs(PAD_ID),
    mappings: {
      'X+': { kind: 'button', index: 15 }, 'X-': { kind: 'button', index: 14 },
      'Y+': { kind: 'button', index: 12 }, 'Y-': { kind: 'button', index: 13 },
      'Z+': { kind: 'button', index: 5 }, 'Z-': { kind: 'button', index: 4 },
    },
    continuous: {
      'X+': { kind: 'axis', index: 0, sign: 1 }, 'X-': { kind: 'axis', index: 0, sign: -1 },
      'Y+': { kind: 'axis', index: 1, sign: -1 }, 'Y-': { kind: 'axis', index: 1, sign: 1 },
      'Z+': { kind: 'axis', index: 3, sign: -1 }, 'Z-': { kind: 'axis', index: 3, sign: 1 },
    },
    deadman: { kind: 'button', index: RT },
  } as GamepadJogPrefs
}

/** The left stick pushed fully at `deg` (0 = X+, 90 = Y+, the pad reads up as negative). */
function stick(deg: number, r = 1): number[] {
  const a = (deg * Math.PI) / 180
  return [r * Math.cos(a), -r * Math.sin(a), 0, 0]
}

let now = 1000

class Harness {
  machine = new GamepadJogMachine()
  actions: GamepadJogAction[] = []
  /** Each axis's feed as the controller would run it, by gesture. */
  running = new Map<number, { axis: string; sign: number; feed: number }>()
  ctx: Omit<GamepadJogContext, 'now' | 'pad'> = {
    enabled: true, prefs: { status: 'ok', prefs: prefs() }, away: false, jogAllowed: true, jogRefusal: null,
    enabledAxes: ['X', 'Y', 'Z'], machineState: 'idle', machineJogStepMm: 1, machineJogFeedMmMin: FEED,
    configRevision: 'r1', canMix: true,
  }
  read(axes: number[], press: number[] = [RT], dt = 20, over: Partial<GamepadJogContext> = {}): GamepadJogAction[] {
    now += dt
    const pad: GamepadSnapshot = {
      id: PAD_ID, index: 0, connected: true, timestamp: now, axes,
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: press.includes(i), value: press.includes(i) ? 1 : 0 })),
    }
    const got = this.machine.step({ ...this.ctx, now, pad, ...over })
    this.apply(got)
    return got
  }
  apply(got: GamepadJogAction[]): void {
    this.actions.push(...got)
    for (const a of got) {
      if (a.type === 'hold-start') this.running.set(a.gesture, { axis: a.axis, sign: a.sign, feed: a.feedMmMin })
      if (a.type === 'hold-speed') this.running.get(a.gesture)!.feed = a.feedMmMin
      if (a.type === 'hold-stop' || a.type === 'hold-axis-stop') this.running.delete(a.gesture)
    }
    if (this.running.size > 0) this.ctx = { ...this.ctx, machineState: 'run', jogAllowed: false }
  }
  arm(): void {
    this.read([0, 0, 0, 0], [])
    this.read([0, 0, 0, 0])
  }
  /** Hold the stick at `deg` long enough for the follow gap. */
  hold(deg: number, reads = 6): void {
    for (let i = 0; i < reads; i++) this.read(stick(deg))
  }
  /** The tool's direction (deg) and speed from what is running. */
  vector(): { deg: number; speed: number } {
    let x = 0, y = 0
    for (const r of this.running.values()) {
      if (r.axis === 'X') x += r.sign * r.feed
      if (r.axis === 'Y') y += r.sign * r.feed
    }
    return { deg: (Math.atan2(y, x) * 180) / Math.PI, speed: Math.hypot(x, y) }
  }
  count(type: GamepadJogAction['type']): number { return this.actions.filter((a) => a.type === type).length }
}

let h: Harness
beforeEach(() => {
  now = 1000
  h = new Harness()
  h.arm()
})

describe('operator 11-21: full analog vector mixing (controller with heldJogMix)', () => {
  it('a push 5 deg off X mixes both axes at the Continuous feed (was straight X below 10 deg)', () => {
    h.hold(5)
    expect(h.running.size).toBe(2)
    const v = h.vector()
    expect(v.deg).toBeCloseTo(5, 0)
    expect(v.speed).toBeCloseTo(FEED, -1)
  })

  it('a straight push stays one axis (stick noise below 3 deg does not mix)', () => {
    h.hold(1)
    expect([...h.running.values()].map((r) => r.axis)).toEqual(['X'])
  })

  it('turning the stick from 20 to 70 deg changes each axis speed while held - no stop, no restart', () => {
    h.hold(20)
    const starts = h.count('hold-start')
    for (let deg = 20; deg <= 70; deg += 2) h.hold(deg, 2)
    h.hold(70)
    expect(h.count('hold-start')).toBe(starts)
    expect(h.count('hold-stop')).toBe(0)
    expect(h.count('hold-axis-stop')).toBe(0)
    expect(h.count('hold-speed')).toBeGreaterThan(4)
    const v = h.vector()
    expect(v.deg).toBeGreaterThan(66)
    expect(v.deg).toBeLessThan(74)
    expect(v.speed).toBeCloseTo(FEED, -2)
  })

  it('every follow keeps the total at the Continuous feed', () => {
    h.hold(10)
    for (let deg = 10; deg <= 80; deg += 5) {
      h.hold(deg, 6)
      expect(Math.abs(h.vector().speed - FEED)).toBeLessThan(FEED * 0.06)
    }
  })

  it('speed changes go no more often than the follow gap per axis', () => {
    h.hold(20)
    const sent = h.actions.length
    for (let i = 0; i < 4; i++) h.read(stick(20 + 10 * (i + 1)), [RT], 10)
    const speeds = h.actions.slice(sent).filter((a) => a.type === 'hold-speed')
    const perAxis = new Map<number, number>()
    for (const a of speeds) if (a.type === 'hold-speed') perAxis.set(a.gesture, (perAxis.get(a.gesture) ?? 0) + 1)
    for (const n of perAxis.values()) expect(n).toBeLessThanOrEqual(Math.ceil(40 / GAMEPAD_MIX_FOLLOW_GAP_MS) + 1)
  })

  it('rolling up-right through straight up to up-left: X+ stops alone, Y never stops, X- starts after the gap', () => {
    h.hold(45)
    const yStart = h.actions.find((a) => a.type === 'hold-start' && a.axis === 'Y')
    for (let deg = 45; deg <= 135; deg += 3) h.read(stick(deg))
    for (let i = 0; i < Math.ceil(GAMEPAD_RESTART_GAP_MS / 20) + 2; i++) h.read(stick(135))
    expect(h.count('hold-stop')).toBe(0)
    expect(h.count('hold-axis-stop')).toBe(1)
    const ys = [...h.running.entries()].filter(([, r]) => r.axis === 'Y')
    expect(ys.map(([id]) => id)).toEqual([yStart!.type === 'hold-start' ? yStart!.gesture : -1])
    expect([...h.running.values()].find((r) => r.axis === 'X')?.sign).toBe(-1)
    expect(h.vector().deg).toBeCloseTo(135, -1)
  })

  it('letting go of the stick stops every axis together', () => {
    h.hold(30)
    h.read([0, 0, 0, 0])
    expect(h.running.size).toBe(0)
    expect(h.count('hold-stop')).toBe(2)
  })

  it('a refused speed change (the controller stopped the hold at a limit) stops every axis and is not retried', () => {
    // Sim 11-22: X reached its soft limit, the bridge stopped both axes, the
    // next Y speed change was refused; a retry restarted Y alone (14.9 mm).
    h.hold(20)
    const yPart = [...h.running.entries()].find(([, r]) => r.axis === 'Y')![0]
    h.apply(h.machine.noteHoldStopped(yPart))
    expect(h.running.size).toBe(0)
    h.ctx = { ...h.ctx, machineState: 'idle', jogAllowed: true }
    for (let i = 0; i < 40; i++) h.read(stick(20 + 6 * Math.sin(i / 3)))
    expect(h.running.size).toBe(0)
    expect(h.count('hold-start')).toBe(2)
  })

  it('after a stop at the limit, another direction still goes; rest clears it', () => {
    h.hold(20)
    const xPart = [...h.running.entries()].find(([, r]) => r.axis === 'X')![0]
    h.apply(h.machine.noteHoldStopped(xPart))
    h.ctx = { ...h.ctx, machineState: 'idle', jogAllowed: true }
    h.hold(160, 12)
    expect([...h.running.values()].find((r) => r.axis === 'X')?.sign).toBe(-1)
    h.read([0, 0, 0, 0])
    h.ctx = { ...h.ctx, machineState: 'idle', jogAllowed: true }
    for (let i = 0; i < 8; i++) h.read([0, 0, 0, 0])
    h.hold(20, 12)
    expect(h.running.size).toBe(2)
  })

  it('a refused start of a part (controller still stopping) is retried as before', () => {
    h.hold(30)
    const yPart = [...h.running.entries()].find(([, r]) => r.axis === 'Y')![0]
    h.apply(h.machine.noteHoldNotStarted(yPart))
    expect(h.running.size).toBe(0)
    h.ctx = { ...h.ctx, machineState: 'idle', jogAllowed: true }
    for (let i = 0; i < 12; i++) h.read(stick(30))
    expect(h.running.size).toBe(2)
  })

  it('a refused one-axis stop stops everything and waits for everything to be let go', () => {
    h.hold(30)
    h.apply(h.machine.noteAxisStopFailed())
    expect(h.running.size).toBe(0)
    expect(h.machine.phase).toBe('waiting-neutral')
  })

  it('a Step button during a mixed hold stops it (as before)', () => {
    h.hold(30)
    h.read(stick(30), [RT, 15])
    expect(h.running.size).toBe(0)
  })
})

describe('without heldJogMix the hold keeps its fixed shares (GRBL, the browser simulator)', () => {
  it('a push 5 deg off X is straight X', () => {
    h.ctx = { ...h.ctx, canMix: false }
    h.hold(5)
    expect([...h.running.values()].map((r) => r.axis)).toEqual(['X'])
    expect(h.count('hold-speed')).toBe(0)
  })

  it('turning a diagonal sends no speed changes', () => {
    h.ctx = { ...h.ctx, canMix: false }
    h.hold(40)
    h.hold(50)
    expect(h.count('hold-speed')).toBe(0)
    expect(h.count('hold-axis-stop')).toBe(0)
  })
})
