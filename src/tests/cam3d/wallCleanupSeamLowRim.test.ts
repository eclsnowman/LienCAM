// R5 (Architect 11-19): under SEAM=edge the wall-cleanup seam goes where the rim stands lowest. A straight lead meets
// the rim across its whole height (about 3 mm wide for a 0.4 mm rim and a 6 mm cutter), so a seam in front of a 20 mm
// sheet starts the ring with a spike (tray 25%: 39.4 mm2 on a 13.5 limit) where a seam in a gap would start at nothing.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { ensureGeom2dReady } from '../../cam3d/geom2d'
import type { CutterSpec } from '../../cam3d/kernel/types'
import { ZDexelField, type Box3 } from '../../cam3d/stock'

const cutter: CutterSpec = { kind: 'flat', diameter: 6 }
const cell = 0.1, sheet = 0.4, top = 20, floor = 0
const bounds: Box3 = { minX: -5, minY: -5, minZ: -1, maxX: 35, maxY: 35, maxZ: top }

/** A 30 x 30 pocket cut to the floor, a 0.4 mm sheet standing on every wall, except a gap on the x = 30 wall. */
function pocket(sheetTop = top): ZDexelField {
  const field = ZDexelField.fromBox(bounds, cell)
  for (let j = 0; j < field.ny; j++) for (let i = 0; i < field.nx; i++) {
    const x = field.originX + (i + 0.5) * cell, y = field.originY + (j + 0.5) * cell
    const inside = x > sheet && x < 30 - sheet && y > sheet && y < 30 - sheet
    const gap = x >= 30 - sheet && x < 30 && y > 8 && y < 22
    if (inside || gap) field.top[j * field.nx + i] = floor
    else if (sheetTop < top && x > 0 && x < 30 && y > 0 && y < 30) field.top[j * field.nx + i] = sheetTop
  }
  return field
}
// The cutter-contact ring of the pocket wall, clockwise, with a vertex every 3 mm so a seam can sit anywhere.
const ring = (() => {
  const pts: number[] = []
  const side = (x0: number, y0: number, x1: number, y1: number) => { for (let k = 0; k < 8; k++) pts.push(x0 + (x1 - x0) * k / 8, y0 + (y1 - y0) * k / 8) }
  side(3, 3, 3, 27); side(3, 27, 27, 27); side(27, 27, 27, 3); side(27, 3, 3, 3)
  return Float64Array.from(pts)
})()

describe('wall cleanup seam sits where the rim is lowest (R5)', () => {
  beforeAll(async () => { await ensureGeom2dReady() })

  it('starts the ring in the gap, not in front of the sheet nearest the cursor', async () => {
    vi.stubEnv('VITE_ADAPTIVE_3D_SEAM', 'edge')
    vi.resetModules()
    const { planWallCleanup } = await import('../../cam3d/rough/wallCleanup')
    // The cursor stands by the x = 0 wall, as far from the gap as the pocket allows.
    const plan = planWallCleanup([ring], pocket(), cutter, floor, { x: 6, y: 15, z: floor + 1 }, 1, 'conventional', 0, 0, 0.05)
    const wall = plan.moves.find(m => m.t === 'feed' && m.z === floor)!
    // The wall pose of the seam: on the x = 30 wall's contact line (x = 27), inside the gap (y 8..22, less a radius).
    expect(wall.x).toBeCloseTo(27, 6)
    expect(wall.y).toBeGreaterThan(8 + 3 - 1e-9)
    expect(wall.y).toBeLessThan(22 - 3 + 1e-9)
    vi.unstubAllEnvs()
  })

  // Seam reach (P1-A3D, X part rapid XY +685 mm): the lowest rim buys a lighter entry, never a longer trip for nothing.
  // With the operation's normal cut given, a nearer seam whose straight lead meets no more than it wins.
  const guard = (limit: number) => ({ stockBounds: bounds, cellSize: cell, capFraction: 1, seamLoadLimitMm2: limit })
  const firstWallPose = async (field: ZDexelField, limit: number) => {
    vi.stubEnv('VITE_ADAPTIVE_3D_SEAM', 'edge')
    vi.resetModules()
    const { planWallCleanup } = await import('../../cam3d/rough/wallCleanup')
    const plan = planWallCleanup([ring], field, cutter, floor, { x: 6, y: 15, z: floor + 1 }, 1, 'conventional', 0, 0, 0.05, guard(limit))
    vi.unstubAllEnvs()
    return plan.moves.find(m => m.t === 'feed' && m.z === floor)!
  }

  it('enters by the cursor when the near rim is a skim within the normal cut', async () => {
    // A 1 mm high, 0.4 mm deep rim: the straight lead meets 3 mm x 1 mm = 3 mm2, within a 7.2 mm2 normal cut.
    const wall = await firstWallPose(pocket(floor + 1), 7.2)
    expect(wall.x).toBeCloseTo(3, 6)
    expect(Math.abs(wall.y - 15)).toBeLessThan(3)
  })

  it('uses a measured gradual lead when it costs less than travelling to the low rim', async () => {
    vi.stubEnv('VITE_ADAPTIVE_3D_SEAM', 'edge')
    vi.resetModules()
    const { planWallCleanup } = await import('../../cam3d/rough/wallCleanup')
    const { measurePathEngagement, slotCrossSectionMm2 } = await import('../../cam3d/rough/pathEngagement')
    const field = pocket(5.4)
    const limit = 7.2
    const plan = planWallCleanup([ring], field, cutter, floor, { x: 6, y: 15, z: floor + 1 }, 1,
      'conventional', 0, 0, 0.05, { ...guard(limit), leadWidthCapMm: 3.6,
        seamMotion: { rapidRate: 3000, feedRate: 1500 } })
    const first = plan.moves.find(m => m.t === 'feed')!
    expect(first.x).toBeLessThan(10)
    // P1-101 / C10a: the seam limit guards the gradual entry up to the
    // first cutter-contact ring vertex, not later turns of the whole contour.
    // The old whole-move averaging hid those separate corner windows.
    const leadEnd = plan.moves.findIndex(m => m.t === 'feed' &&
      Array.from({ length: ring.length / 2 }, (_, i) =>
        Math.hypot(m.x - ring[2 * i], m.y - ring[2 * i + 1])).some(d => d < 1e-8))
    expect(leadEnd).toBeGreaterThan(plan.moves.findIndex(m => m.t === 'feed'))
    const load = measurePathEngagement(plan.moves.slice(0, leadEnd + 1), bounds, cell, cutter,
      { startingStock: field, windowMm: 0.25, capFraction: 1 })
    expect(load.peakFraction * slotCrossSectionMm2(cutter, top - floor)).toBeLessThanOrEqual(limit)
    vi.unstubAllEnvs()
  })

  it('still goes to the gap when the near rim is a tall sheet', async () => {
    // The 20 mm sheet: 3 mm x 20 mm = 60 mm2, far over the normal cut; the low seam keeps the entry light.
    const wall = await firstWallPose(pocket(), 7.2)
    expect(wall.x).toBeCloseTo(27, 6)
    expect(wall.y).toBeGreaterThan(8 + 3 - 1e-9)
    expect(wall.y).toBeLessThan(22 - 3 + 1e-9)
  })
})
