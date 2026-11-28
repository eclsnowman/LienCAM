// LATER-14: the deviation check sampled a bull nose as a ball of its full
// diameter, so beside a 6 mm r1 pass it reported up to 2 mm of stock the cutter
// had removed (false excess). It now samples the real corner radius.
import { describe, expect, it } from 'vitest'
import { sampleFinalStock } from '../../lib/simulation/finalStockSampler'
import { frameRef } from '../../lib/geometry/coordinateFrames'
import type { ToolpathMove } from '../../types'

const world = frameRef({ kind: 'world', projectEpoch: 'later14', entityId: 'project-world', revision: 'scene-mm-v1' })
const block = { minX: 0, minY: 0, minZ: 0, maxX: 20, maxY: 20, maxZ: 15 }
// One level pass along Y at x = 10, z = 5 (cells 0.5 mm, centres at k + 0.25 / k + 0.75).
const pass: ToolpathMove[] = [{ type: 'rapid', x: 10, y: -5, z: 20 }, { type: 'feed', x: 10, y: -5, z: 5, role: 'cut' },
  { type: 'feed', x: 10, y: 25, z: 5, role: 'cut' }]

async function profileAcross(cutter: Parameters<typeof sampleFinalStock>[0][number]['cutter']) {
  const s = await sampleFinalStock([{ moves: pass, cutter, liftMm: 0 }], { frame: world, bounds: block, cellMm: 0.5 })
  const row = 20
  return (x: number) => s.topZ[row * s.nx + Math.floor(x / s.cellMm)]
}

describe('LATER-14 deviation check samples a bull nose as a bull nose', () => {
  it('6 mm r1 bull: flat 2 mm either side of the path, the corner radius beyond; ball and flat unchanged', async () => {
    const bull = await profileAcross({ kind: 'bull', diameter: 6, cornerRadiusMm: 1 })
    const ball = await profileAcross({ kind: 'ball', diameter: 6 })
    const flat = await profileAcross({ kind: 'flat', diameter: 6 })
    // Cell centre x = 11.75 sits 1.75 mm off the path: inside the bull's 2 mm flat.
    expect(bull(11.75)).toBeCloseTo(5, 6)
    // x = 12.75: 2.75 mm off, 0.75 into the corner -> 1 - sqrt(1 - 0.5625).
    expect(bull(12.75)).toBeCloseTo(5 + 1 - Math.sqrt(1 - 0.75 ** 2), 6)
    expect(ball(12.75)).toBeCloseTo(5 + 3 - Math.sqrt(9 - 2.75 ** 2), 6)
    expect(ball(12.75) - bull(12.75)).toBeGreaterThan(1)
    expect(flat(12.75)).toBeCloseTo(5, 6)
    // Outside the cutter the stock is untouched for every shape.
    for (const f of [bull, ball, flat]) expect(f(13.25)).toBe(15)
    // r >= radius is a ball; r = 0 is a flat end mill.
    const asBall = await profileAcross({ kind: 'bull', diameter: 6, cornerRadiusMm: 3 })
    const asFlat = await profileAcross({ kind: 'bull', diameter: 6, cornerRadiusMm: 0 })
    for (const x of [10.25, 11.75, 12.75]) { expect(asBall(x)).toBeCloseTo(ball(x), 9); expect(asFlat(x)).toBeCloseTo(flat(x), 9) }
  })
})
