// Owner 11-24 (P3-20): harder throw goes faster, with better low-end control.
import { expect, it } from 'vitest'
import {
  GamepadJogMachine,
  standardGamepadJogPrefs,
  type GamepadJogAction,
  type GamepadSnapshot,
} from '../../lib/machine/gamepadJogInput'

it('creeps below linear feed at light throw, follows the held direction and reaches full feed', () => {
  const machine = new GamepadJogMachine()
  const prefs = standardGamepadJogPrefs('desk pad')
  prefs.continuousSpeedScale = 0.5
  const continuousFeed = 1500 // Jog feed 3000 x Continuous scale 0.5.
  const running = new Map<number, { axis: string; sign: number; feed: number }>()
  const sent: GamepadJogAction[] = []
  let now = 1000
  const read = (x: number, y: number, deadman = true) => {
    now += 20
    const pad: GamepadSnapshot = {
      id: 'desk pad', index: 0, connected: true, timestamp: now, axes: [x, -y, 0, 0],
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 7 && deadman, value: i === 7 && deadman ? 1 : 0 })),
    }
    const actions = machine.step({
      now, enabled: true, prefs: { status: 'ok', prefs }, pad, away: false,
      jogAllowed: running.size === 0, jogRefusal: null, machineState: running.size ? 'run' : 'idle',
      enabledAxes: ['X', 'Y', 'Z'], machineJogStepMm: 1, machineJogFeedMmMin: 3000,
      configRevision: 'r1', canMix: true,
    })
    sent.push(...actions)
    for (const a of actions) {
      if (a.type === 'hold-start') running.set(a.gesture, { axis: a.axis, sign: a.sign, feed: a.feedMmMin })
      if (a.type === 'hold-speed') running.get(a.gesture)!.feed = a.feedMmMin
      if (a.type === 'hold-stop' || a.type === 'hold-axis-stop') running.delete(a.gesture)
    }
  }
  const hold = (x: number, y: number) => { for (let i = 0; i < 10; i++) read(x, y) }
  const vector = () => {
    const component = (axis: string) => [...running.values()].filter((p) => p.axis === axis)
      .reduce((sum, p) => sum + p.sign * p.feed, 0)
    return { x: component('X'), y: component('Y') }
  }
  read(0, 0, false)
  read(0, 0)
  hold(0.24, 0.18) // Radius 0.30, initial diagonal.
  const lightDiagonal = vector()
  hold(0.264, 0.352) // Radius 0.44, held change in both throw and angle.
  const turned = vector()
  hold(0.8, 0.6)
  const fullDiagonal = vector()
  hold(1, 1) // Square-gate corner must still cap the resultant at full feed.
  const corner = vector()
  hold(0.24, 0.18)
  const slowed = vector()
  read(0, 0, false)
  const released = running.size
  for (let i = 0; i < 10; i++) read(0, 0, false)
  read(0, 0)
  hold(-0.3, 0) // Fresh straight start, opposite sign.
  const lightStraight = vector()
  hold(-0.44, 0)
  const straight44 = vector()
  hold(-1, 0)
  const fullStraight = vector()
  console.log(JSON.stringify({ continuousFeed, lightDiagonal, turned, fullDiagonal, corner, slowed, lightStraight, straight44, fullStraight }))
  expect(lightDiagonal).toEqual({ x: 108, y: 81 }) // 135, previously linear 450.
  expect(turned).toEqual({ x: 174.2, y: 232.3 }) // Resultant ~290.4, previously 660.
  expect(fullDiagonal).toEqual({ x: 1200, y: 900 })
  expect(Math.hypot(corner.x, corner.y)).toBeCloseTo(continuousFeed, 0)
  expect(slowed).toEqual(lightDiagonal)
  expect(released).toBe(0)
  expect(lightStraight).toEqual({ x: -135, y: 0 })
  expect(straight44).toEqual({ x: -290.4, y: 0 })
  expect(fullStraight).toEqual({ x: -1500, y: 0 })
  expect(sent.filter((a) => a.type === 'hold-start')).toHaveLength(3)
  expect(sent.filter((a) => a.type === 'hold-stop')).toHaveLength(2)
})
