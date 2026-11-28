// Speed S5 (after S2): building the simulation frames of the tray scallop (0.9 M moves) was one
// page task of about 1.1 s with its garbage, and it ran even outside Simulate. Now a large
// toolpath's frames are built a slice at a time; the frames are the same ones, in the same order,
// to the last bit of every time, and a newer build abandons an older one.
import { expect, it } from 'vitest'
import { buildFrames, buildFramesSliced, SIM_FRAME_SLICE } from '../../components/simulation/SimulationPanel'
import type { ToolpathMove } from '../../types'

const moves: ToolpathMove[] = []
for (let i = 0; i < 2 * SIM_FRAME_SLICE + 1234; i++) {
  const row = Math.floor(i / 300)
  moves.push(i % 300 === 0
    ? { type: 'rapid', x: 0, y: row * 0.4, z: 3 }
    : { type: 'feed', x: (i % 300) * 0.3, y: row * 0.4, z: -Math.cos(i / 40), feed: 900 + (i % 11) * 37.5 })
}
const args = [moves, 4800, 1234.5, 3, (d: number) => d * 0.5, undefined, 3000, 1500, undefined] as const

it('the sliced build gives the frames of the one-go build, byte for byte; a stale build stops', async () => {
  const whole = buildFrames(...args)
  const sliced = await buildFramesSliced(() => false, ...args)
  expect(sliced).not.toBeNull()
  expect(sliced!.frames.length).toBe(whole.frames.length)
  expect(sliced!.totalMs).toBe(whole.totalMs)
  expect(sliced!.frames.every((frame, i) => {
    const other = whole.frames[i]
    return frame.sourceMove === other.sourceMove && frame.profile === other.profile
      && JSON.stringify(frame) === JSON.stringify(other) && Object.is(frame.startMs, other.startMs)
  })).toBe(true)

  let checks = 0
  expect(await buildFramesSliced(() => ++checks > 1, ...args)).toBeNull()
  expect(checks).toBe(2)
})
