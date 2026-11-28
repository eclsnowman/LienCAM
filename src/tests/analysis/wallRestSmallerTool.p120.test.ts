// P1-20 (relief medallion): 209.8 of the 235.6 mm2 of wall rest left after Scallop + Contour stands in grooves a 3 mm
// flat cannot enter. The wall-rest read reports that as rest for a smaller tool (spec T4, like the corner within the
// corner radius), beside the rest this cutter owes; a fin the cutter can reach stays owed.
import { describe, expect, it } from 'vitest'
import { ZDexelField } from '../../cam3d/stock'
import { cutterReach, measureFinishPasses } from '../../lib/analysis/finishMeasures'

const TOP = 8, FLOOR = 4
// A 20 x 20 block with two slots along Y: 2 mm wide (x 5..7, narrower than the 3 mm cutter) and 6 mm wide (x 12..18).
const inSlot = (x: number) => (x > 5 && x < 7) || (x > 12 && x < 18)

function wall(x: number, positions: number[], indices: number[]) {
  const base = positions.length / 3
  positions.push(x, 0, FLOOR, x, 20, FLOOR, x, 20, TOP, x, 0, TOP)
  indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
}

function setup(cell = 0.25) {
  const field = ZDexelField.fromBox({ minX: -2, minY: -2, minZ: 0, maxX: 22, maxY: 22, maxZ: TOP }, cell, 2_000_000)
  const partTop = new Float64Array(field.nx * field.ny)
  for (let j = 0; j < field.ny; j++) for (let i = 0; i < field.nx; i++) {
    const x = field.centerX(i), y = field.centerY(j), c = field.colIndex(i, j)
    const onPart = x > 0 && x < 20 && y > 0 && y < 20
    partTop[c] = !onPart ? -Infinity : inSlot(x) ? FLOOR : TOP
  }
  const positions: number[] = [], indices: number[] = []
  for (const x of [5, 7, 12, 18]) wall(x, positions, indices)
  return { field, partTop, part: { positions, indices } }
}

const cuts = [{ type: 'linear', role: 'cut', x: 0, y: 0, z: TOP }, { type: 'linear', role: 'cut', x: 20, y: 20, z: TOP }] as never
const opts = { floorZ: FLOOR, stockTopZ: TOP, radius: 1.5, cornerRadius: 0 }

describe('P1-20 wall rest a smaller tool owes', () => {
  it('rest in a groove narrower than the cutter is rest for a smaller tool; a reachable fin stays owed', () => {
    const { field, partTop, part } = setup()
    // The finish left the narrow slot full and a 1 mm fin on the wide slot's x = 12 wall; the rest is cut to the part.
    for (let j = 0; j < field.ny; j++) for (let i = 0; i < field.nx; i++) {
      const x = field.centerX(i), c = field.colIndex(i, j)
      const keep = (x > 5 && x < 7) || (x > 12 && x < 13)
      field.top[c] = keep ? TOP : Math.max(field.bottom[c], partTop[c] === -Infinity ? field.bottom[c] : partTop[c])
    }
    const rest = measureFinishPasses(field, partTop, part, cuts, opts).wallRest
    // Four walls 4 mm tall and 20 mm long, all open from above on their slot side.
    expect(rest.sampledAreaMm2).toBeCloseTo(320, 0)
    expect(rest.smallerTool.areaMm2).toBeCloseTo(160, 0) // both narrow-slot walls
    expect(rest.missedAreaMm2).toBeCloseTo(80, 0) // the fin on x = 12 only
    expect(rest.at!.x).toBeCloseTo(12, 1)
    expect(Math.abs(rest.smallerTool.at!.x - 6)).toBeCloseTo(1, 1)
  })

  it('a cutter that fits the narrow slot owes its rest', () => {
    const { field, partTop, part } = setup()
    for (let c = 0; c < field.top.length; c++) {
      const x = field.centerX(c % field.nx)
      field.top[c] = x > 5 && x < 7 ? TOP : Math.max(field.bottom[c], partTop[c] === -Infinity ? field.bottom[c] : partTop[c])
    }
    const rest = measureFinishPasses(field, partTop, part, cuts, { ...opts, radius: 0.75 }).wallRest
    expect(rest.smallerTool.areaMm2).toBe(0)
    expect(rest.missedAreaMm2).toBeCloseTo(160, 0)
  })

  it('reach: a flat reaches the wide slot floor beside its wall, not the narrow one; a ball reaches less of the foot', () => {
    const { field, partTop } = setup()
    const flat = cutterReach(field, partTop, 1.5, 0)
    expect(flat(12.1, 10, FLOOR + 0.05)).toBe(true)
    expect(flat(5.1, 10, FLOOR + 0.05)).toBe(false)
    expect(flat(5.1, 10, TOP)).toBe(true) // at the top the cutter rides the part beside the slot
    const ball = cutterReach(field, partTop, 1.5, 1.5)
    expect(ball(12.1, 10, FLOOR + 0.05)).toBe(false) // the foot of the wall is inside the ball's radius
    expect(ball(12.1, 10, FLOOR + 1.6)).toBe(true)
  })
})
