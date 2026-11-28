// Board #28 (R2 leftover lifts): after a level peel the cutter stands at the peel's end, and a ring whose seam is picked
// nearest the cursor then ends there too, across the pocket from the next entry (tray 25%: three bottom-level rings left
// with a lift where the ring without the peel ended beside the next ramp and linked fed). With `exitToward` the seam,
// which is where a closed ring also leaves, goes beside the next entry instead.
import { beforeAll, describe, expect, it } from 'vitest'
import { ensureGeom2dReady } from '../../cam3d/geom2d'
import type { CutterSpec } from '../../cam3d/kernel/types'
import { ZDexelField, type Box3 } from '../../cam3d/stock'
import { planWallCleanup } from '../../cam3d/rough/wallCleanup'

const cutter: CutterSpec = { kind: 'flat', diameter: 6 }
const cell = 0.1, sheet = 0.4, top = 20, floor = 0
const bounds: Box3 = { minX: -5, minY: -5, minZ: -1, maxX: 35, maxY: 35, maxZ: top }

/** A 30 x 30 pocket cut to the floor with an even 0.4 mm sheet on every wall. */
function pocket(): ZDexelField {
  const field = ZDexelField.fromBox(bounds, cell)
  for (let j = 0; j < field.ny; j++) for (let i = 0; i < field.nx; i++) {
    const x = field.originX + (i + 0.5) * cell, y = field.originY + (j + 0.5) * cell
    if (x > sheet && x < 30 - sheet && y > sheet && y < 30 - sheet) field.top[j * field.nx + i] = floor
  }
  return field
}
const ring = (() => {
  const pts: number[] = []
  const side = (x0: number, y0: number, x1: number, y1: number) => { for (let k = 0; k < 8; k++) pts.push(x0 + (x1 - x0) * k / 8, y0 + (y1 - y0) * k / 8) }
  side(3, 3, 3, 27); side(3, 27, 27, 27); side(27, 27, 27, 3); side(27, 3, 3, 3)
  return Float64Array.from(pts)
})()
const guard = { stockBounds: bounds, cellSize: cell, capFraction: 10 }
const firstWallPose = (moves: ReturnType<typeof planWallCleanup>['moves']) => moves.find(m => m.t === 'feed' && m.z === floor)!

describe('wall cleanup seam after a level peel (board #28)', () => {
  beforeAll(async () => { await ensureGeom2dReady() })

  it('starts and ends the ring beside the next entry, not beside the cursor', () => {
    // The cursor (the peel's end) stands by the x = 0 wall; the next entry is by the x = 30 wall.
    const cursor = { x: 6, y: 15, z: floor + 1 }
    const before = planWallCleanup([ring], pocket(), cutter, floor, cursor, 1, 'conventional', 0, 0, 0.05, guard)
    expect(firstWallPose(before.moves).x).toBeCloseTo(3, 6)
    const after = planWallCleanup([ring], pocket(), cutter, floor, cursor, 1, 'conventional', 0, 0, 0.05,
      { ...guard, exitToward: { x: 24, y: 15 } })
    const seam = firstWallPose(after.moves)
    expect(seam.x).toBeCloseTo(27, 6)
    const last = after.moves.filter(m => m.t === 'feed' && m.z === floor).at(-1)!
    expect(Math.hypot(last.x - 24, last.y - 15)).toBeLessThan(6)
  })
})
