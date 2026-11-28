// Owner 11-22: the stick's throw sets the Continuous speed, along the stick.
// Owner 11-24 (P3-20, board PASS 11-26): the speed follows the squared throw,
// so half throw creeps at a quarter of the feed and full throw stays full.
import { expect, it } from 'vitest'
import {
  GamepadJogMachine,
  standardGamepadJogPrefs,
  type GamepadJogAction,
  type GamepadSnapshot,
} from '../../lib/machine/gamepadJogInput'

it('scales the running vector by the squared throw, at start and as the held stick moves', () => {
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
  hold(0.5, 0)
  const straightHalf = vector()
  hold(0.4, 0.3)
  const diagonalHalf = vector()
  hold(0.8, 0.6)
  const full = vector()
  hold(0.3, 0.4)
  const turnedHalf = vector()
  console.log(JSON.stringify({ continuousFeed, straightHalf, diagonalHalf, full, turnedHalf }))
  expect(straightHalf).toEqual({ x: 375, y: 0 })
  expect(diagonalHalf).toEqual({ x: 300, y: 225 })
  expect(full).toEqual({ x: 1200, y: 900 })
  expect(turnedHalf).toEqual({ x: 225, y: 300 })
  expect(sent.filter((a) => a.type === 'hold-start')).toHaveLength(2)
  expect(sent.filter((a) => a.type === 'hold-stop' || a.type === 'hold-axis-stop')).toHaveLength(0)
  read(0.3, 0.4, false)
  expect(running.size).toBe(0)
})
