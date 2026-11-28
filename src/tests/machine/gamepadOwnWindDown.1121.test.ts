// Operator 11-21 at the machine (board, Xbox pad, RT deadman): "it's going to
// tell me ... to let go of the trigger and then if I retrigger it will work
// but there's nothing that should have caused that." The recorder caught it
// at 07:59:20 PM: stick X+ (toward the travel end, sent as a clamped move, so
// the board reads 'run'), stick released, the board still reads 'run' for
// ~0.6 s while that move stops, and 23 ms after the release the pad said
// "jog is not available now", then "let go of every button" - locked until
// the deadman was pressed again. Evidence: the padlog of 2026-11-22T01-58-50Z
// in the machine-seat kit (sl1121/out).
//
// The pad's own released hold still stopping is not lost eligibility. A
// stop, an E-STOP or another input's motion still drops the arm.
import { beforeEach, describe, expect, it } from 'vitest'
import {
  GAMEPAD_OWN_WIND_DOWN_MS,
  GamepadJogMachine,
  emptyGamepadJogPrefs,
  type GamepadJogAction,
  type GamepadJogContext,
  type GamepadJogPrefs,
  type GamepadSnapshot,
} from '../../lib/machine/gamepadJogInput'

const PAD_ID = 'Desk Pad (STANDARD GAMEPAD Vendor: 0000 Product: 0000)'
const RT = 7
const RIGHT = [1, 0, 0, 0]
const LEFT = [-1, 0, 0, 0]
const CENTRE = [0, 0, 0, 0]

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

let now = 1000
const BUSY = { machineState: 'run', jogAllowed: false, jogRefusal: null } as const
const ESTOP = { machineState: 'estop', jogAllowed: false, jogRefusal: null } as const

class Harness {
  machine = new GamepadJogMachine()
  actions: GamepadJogAction[] = []
  ctx: Omit<GamepadJogContext, 'now' | 'pad'> = {
    enabled: true, prefs: { status: 'ok', prefs: prefs() }, away: false, jogAllowed: true, jogRefusal: null,
    enabledAxes: ['X', 'Y', 'Z'], machineState: 'idle', machineJogStepMm: 1, machineJogFeedMmMin: 3000, configRevision: 'r1',
  }
  read(axes: number[], press: number[] = [RT], over: Partial<GamepadJogContext> = {}, dt = 20): GamepadJogAction[] {
    now += dt
    const pad: GamepadSnapshot = {
      id: PAD_ID, index: 0, connected: true, timestamp: now, axes,
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: press.includes(i), value: press.includes(i) ? 1 : 0 })),
    }
    const got = this.machine.step({ ...this.ctx, now, pad, ...over })
    this.actions.push(...got)
    return got
  }
  starts() { return this.actions.filter((a) => a.type === 'hold-start').map((a) => a.type === 'hold-start' && `${a.axis}${a.sign > 0 ? '+' : '-'}`) }
  /** His 07:59:20 sequence up to the release, the board still stopping. */
  holdRightThenRelease(): void {
    this.read(CENTRE, [])
    this.read(CENTRE)
    this.read(RIGHT)
    this.read(RIGHT, [RT], BUSY)
    this.read(CENTRE, [RT], BUSY)
    this.read(CENTRE, [RT], BUSY, 120)
  }
}

beforeEach(() => { now = 1000 })

describe('operator 11-21: the pad\'s own released hold winding down does not lock the pad', () => {
  it('his case: X+ released while the board still reads run, then X- jogs without re-pressing the deadman', () => {
    const h = new Harness()
    h.holdRightThenRelease()
    expect(h.machine.hold).not.toBe('not-eligible')
    expect(h.machine.phase).toBe('armed')
    // He pushes left while the move is still stopping: it waits, not consumed...
    h.read(LEFT, [RT], BUSY)
    expect(h.starts()).toEqual(['X+'])
    // ...and is taken the moment the board is idle, deadman never let go.
    h.read(LEFT)
    expect(h.starts()).toEqual(['X+', 'X-'])
  })

  it('a deadman pressed again during the wind-down arms without a "let go" lock', () => {
    const h = new Harness()
    h.holdRightThenRelease()
    h.read(CENTRE, [], BUSY)
    h.read(CENTRE, [RT], BUSY)
    expect(h.machine.phase).toBe('armed')
    h.read(LEFT)
    expect(h.starts()).toEqual(['X+', 'X-'])
  })

  it('an E-STOP during the wind-down still drops the arm: let go of everything first', () => {
    const h = new Harness()
    h.holdRightThenRelease()
    h.read(CENTRE, [RT], ESTOP)
    expect(h.machine.phase).toBe('waiting-neutral')
    expect(h.machine.hold).toBe('not-eligible')
    h.read(LEFT)
    expect(h.starts()).toEqual(['X+'])
  })

  it('a Stop pressed during the wind-down drops the arm', () => {
    const h = new Harness()
    h.holdRightThenRelease()
    h.machine.noteStop('stop')
    h.read(CENTRE, [RT], BUSY)
    expect(h.machine.phase).toBe('waiting-neutral')
    h.read(LEFT)
    expect(h.starts()).toEqual(['X+'])
  })

  it('another input starting motion during the wind-down drops the arm', () => {
    const h = new Harness()
    h.holdRightThenRelease()
    h.machine.noteExternalIntent()
    h.read(CENTRE, [RT], BUSY)
    expect(h.machine.phase).toBe('waiting-neutral')
  })

  it('operator 11-21: an up-right push that leaves centre straight up and rolls right starts ONE diagonal', () => {
    // Recorded 02:32:23: the first read past the dead zone was nearly straight
    // up; a straight Y+ hold started and the diagonal stopped it 60 ms later.
    const h = new Harness()
    h.read(CENTRE, [])
    h.read(CENTRE)
    h.read([0.05, -0.3, 0, 0])
    h.read([0.3, -0.5, 0, 0])
    h.read([0.7, -0.8, 0, 0])
    h.read([0.7, -0.8, 0, 0])
    expect(h.starts()).toEqual(['X+', 'Y+'])
    expect(h.actions.filter((a) => a.type === 'hold-stop')).toEqual([])
  })

  it('a gentle half push still starts after a short wait', () => {
    const h = new Harness()
    h.read(CENTRE, [])
    h.read(CENTRE)
    h.read([0.4, 0, 0, 0])
    expect(h.starts()).toEqual([])
    for (let i = 0; i < 7; i++) h.read([0.4, 0, 0, 0])
    expect(h.starts()).toEqual(['X+'])
  })

  it('a run that outlasts the wind-down is somebody else\'s: the arm drops as before', () => {
    const h = new Harness()
    h.holdRightThenRelease()
    for (let t = 0; t <= GAMEPAD_OWN_WIND_DOWN_MS; t += 50) h.read(CENTRE, [RT], BUSY, 50)
    expect(h.machine.phase).toBe('waiting-neutral')
    expect(h.machine.hold).toBe('not-eligible')
  })
})

describe('operator 11-21: the held jog follows the stick, no return to centre', () => {
  // "If I pull the dead man and I push the stick it goes ... in the direction
  // ... that I pushed until I stopped pushing or release the dead man."
  const UP_RIGHT = [0.7, -0.7, 0, 0]
  it('right, then rolled to up-right without centring: X+ stops, the diagonal starts once the board has stopped', () => {
    const h = new Harness()
    h.read(CENTRE, [])
    h.read(CENTRE)
    h.read(RIGHT)
    expect(h.starts()).toEqual(['X+'])
    h.read(UP_RIGHT, [RT], { machineState: 'jog', jogAllowed: false, jogRefusal: null })
    expect(h.actions.filter((a) => a.type === 'hold-stop')).toHaveLength(1)
    // still stopping: waits, nothing consumed
    h.read(UP_RIGHT, [RT], { machineState: 'jog', jogAllowed: false, jogRefusal: null })
    expect(h.starts()).toEqual(['X+'])
    for (let i = 0; i < 8; i++) h.read(UP_RIGHT)
    expect(h.starts()).toEqual(['X+', 'X+', 'Y+'])
  })

  it('a start refused while the board is still stopping is tried again', () => {
    const h = new Harness()
    h.read(CENTRE, [])
    h.read(CENTRE)
    const got = h.read(RIGHT)
    const id = got.find((a) => a.type === 'hold-start')!.type === 'hold-start' ? (got[0] as { gesture: number }).gesture : 0
    h.actions.push(...h.machine.noteHoldNotStarted(id))
    for (let i = 0; i < 10; i++) h.read(RIGHT)
    expect(h.starts()).toEqual(['X+', 'X+'])
  })

  it('a diagonal arrived at the travel end: pushing on does nothing, another direction goes at once', () => {
    const h = new Harness()
    h.read(CENTRE, [])
    h.read(CENTRE)
    const got = h.read(UP_RIGHT)
    const first = got.find((a) => a.type === 'hold-start') as { gesture: number }
    h.actions.push(...h.machine.noteHoldArrived(first.gesture))
    for (let i = 0; i < 10; i++) h.read(UP_RIGHT)
    expect(h.starts()).toEqual(['X+', 'Y+'])
    for (let i = 0; i < 10; i++) h.read(LEFT)
    expect(h.starts()).toEqual(['X+', 'Y+', 'X-'])
  })
})

describe('operator 11-21 05:44: a quick flick straight left is straight X-, never a small diagonal', () => {
  it('the thumb passes 0.7 slightly off-axis on its way out: the direction is read once the stick is nearly full', () => {
    // Recorded at the X- soft limit: each tap left also started Y+ at 370-880
    // mm/min and Y crept 3.4 mm. The read that decided was mid-swing.
    const h = new Harness()
    h.read(CENTRE, [])
    h.read(CENTRE)
    h.read([-0.4, 0, 0, 0])
    h.read([-0.7, -0.14, 0, 0])
    h.read([-1, 0, 0, 0])
    expect(h.starts()).toEqual(['X-'])
  })
})
