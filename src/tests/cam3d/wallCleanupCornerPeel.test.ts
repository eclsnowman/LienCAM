// R3 (Fable LOAD-SPIKE-DESIGN 11-18): a wall-cleanup ring that would take more than the planner's limit where it
// passes a column of rest (an inside corner) peels that stretch first, top down, in slices under the limit. Tray 25%: the Z 2.5
// terrace ring took a 20 mm column in its first step past the slot corner (70 mm2 against a set 4.5).
import { beforeAll, describe, expect, it } from 'vitest'
import { ensureGeom2dReady } from '../../cam3d/geom2d'
import type { CutterSpec } from '../../cam3d/kernel/types'
import type { IrMove } from '../../cam3d/ir/types'
import { ZDexelField, type Box3 } from '../../cam3d/stock'
import { planWallCleanup } from '../../cam3d/rough/wallCleanup'
import { replayMovesIntoStock } from '../../cam3d/rough/replayStock'

const cutter: CutterSpec = { kind: 'flat', diameter: 6 }
const cell = 0.1, sheet = 0.4, top = 20, floor = 0
const bounds: Box3 = { minX: -5, minY: -5, minZ: -1, maxX: 35, maxY: 35, maxZ: top }

/** A 30 x 30 pocket cut to the floor, except a 0.4 mm sheet left standing on every wall up to the top. */
function pocket(): ZDexelField {
  const field = ZDexelField.fromBox(bounds, cell)
  for (let j = 0; j < field.ny; j++) for (let i = 0; i < field.nx; i++) {
    const x = field.originX + (i + 0.5) * cell, y = field.originY + (j + 0.5) * cell
    const inside = x > sheet && x < 30 - sheet && y > sheet && y < 30 - sheet
    if (inside) field.top[j * field.nx + i] = floor
  }
  return field
}
// The cutter-contact ring of the pocket wall (x = 0..30, y = 0..30), clockwise: material on its left.
const ring = Float64Array.from([3, 3, 3, 27, 27, 27, 27, 3])

// The planner's limit at a 3 mm stepdown: 0.75 of a 6 mm slot 3 mm deep (LOAD-CAP R1).
const limit = 0.75 * 6 * 3
function plan(peelStepMm?: number) {
  // capFraction 10 keeps the existing rim guard out of the way: this test is about the peel alone.
  return planWallCleanup([ring], pocket(), cutter, floor, null, 1, 'conventional', 0, 0, 0.05,
    { stockBounds: bounds, cellSize: cell, capFraction: 10, ...(peelStepMm !== undefined ? { peelStepMm, peelLimitMm2: limit } : {}) })
}
/** The most material any 0.25 mm step of a cutting move removes, per mm of travel (mm2), as the oracle reads its peak. */
function peak(moves: IrMove[]): number {
  const field = pocket()
  const volume = () => { let v = 0; for (let c = 0; c < field.top.length; c++) v += field.top[c]; return v * cell * cell }
  let at: IrMove | null = null, worst = 0
  for (const move of moves) {
    if (at && move.t === 'feed') {
      const length = Math.hypot(move.x - at.x, move.y - at.y, move.z - at.z), steps = Math.max(1, Math.ceil(length / 0.25))
      for (let k = 1; k <= steps; k++) {
        const from = { ...at, x: at.x + (move.x - at.x) * (k - 1) / steps, y: at.y + (move.y - at.y) * (k - 1) / steps, z: at.z + (move.z - at.z) * (k - 1) / steps }
        const to = { ...move, x: at.x + (move.x - at.x) * k / steps, y: at.y + (move.y - at.y) * k / steps, z: at.z + (move.z - at.z) * k / steps }
        const before = volume()
        replayMovesIntoStock(field, cutter, [to], from)
        worst = Math.max(worst, (before - volume()) / (length / steps))
      }
    } else if (at) replayMovesIntoStock(field, cutter, [move], at)
    at = move
  }
  return worst
}

describe('wall cleanup peels a tall corner column first (R3)', () => {
  beforeAll(async () => { await ensureGeom2dReady() })

  it('peels each corner top down in slices under the limit, then rides the ring', () => {
    const plain = plan(), peeled = plan(3)
    expect(plain.moves.some(m => m.z > floor + 1e-9 && m.t === 'feed')).toBe(false)
    const slices = peeled.moves.filter(m => m.t === 'feed' && m.z > floor + 1e-9)
    // Four corners, each peeled top down through the corner pose in even slices no deeper than 0.75 x 3 mm, the
    // last one left for the ring: 20 mm of column in 9 slices of 2.22 mm, 8 of them peeled.
    const corners = [[3, 3], [3, 27], [27, 27], [27, 3]]
    const expected = Array.from({ length: 8 }, (_, j) => +(20 * (8 - j) / 9).toFixed(6))
    for (const [x, y] of corners) {
      const zs = slices.filter(m => Math.abs(m.x - x) < 1e-9 && Math.abs(m.y - y) < 1e-9).map(m => +m.z.toFixed(6))
      expect(zs).toEqual(expected)
    }
    // One linker (Fable 11-19): the peel never climbs. All four corners are cut at one height before any goes lower, so
    // after the first slice every move either stays at its height or steps down, until the ring takes over.
    const first = peeled.moves.findIndex(m => m.t === 'feed' && m.z > floor + 1e-9)
    const end = peeled.moves.findIndex((m, i) => i > first && m.t === 'feed' && m.z <= floor + 1e-9)
    for (let i = first + 1; i < end; i++) expect(peeled.moves[i].z).toBeLessThanOrEqual(peeled.moves[i - 1].z + 1e-9)
    // The edge seam may approach a corner through cleared pocket air. Keep the cutter-centre
    // envelope and the independent 0.25 mm load ceiling below, rather than pinning that air lead.
    for (const m of slices) expect(m.x >= 3 - 1e-9 && m.x <= 27 + 1e-9 && m.y >= 3 - 1e-9 && m.y <= 27 + 1e-9).toBe(true)
    // The ring itself is unchanged after the peel.
    const ringOf = (moves: IrMove[]) => moves.filter(m => m.t === 'feed' && m.z === floor).map(m => [m.x, m.y])
    expect(ringOf(peeled.moves)).toEqual(ringOf(plain.moves))
    // The worst 0.25 mm step drops: the ring meets one slice in each corner, not the whole column.
    const before = peak(plain.moves), after = peak(peeled.moves)
    console.log(`[corner peel] worst 0.25 mm step ${before.toFixed(2)} -> ${after.toFixed(2)} mm2 per mm`)
    expect(before).toBeGreaterThan(limit)
    expect(after).toBeLessThanOrEqual(limit)
  })

  it('leaves a ring with no tall column alone', () => {
    const field = pocket()
    for (let c = 0; c < field.top.length; c++) field.top[c] = Math.min(field.top[c], floor + 2)
    const short = planWallCleanup([ring], field, cutter, floor, null, 1, 'conventional', 0, 0, 0.05,
      { stockBounds: bounds, cellSize: cell, capFraction: 10, peelStepMm: 3, peelLimitMm2: limit })
    const field2 = pocket()
    for (let c = 0; c < field2.top.length; c++) field2.top[c] = Math.min(field2.top[c], floor + 2)
    const plain = planWallCleanup([ring], field2, cutter, floor, null, 1, 'conventional', 0, 0, 0.05,
      { stockBounds: bounds, cellSize: cell, capFraction: 10 })
    expect(short.moves).toEqual(plain.moves)
  })
})

describe('R2: a level peel cuts the hot corners at the level only, in one connected pass (#1412)', () => {
  beforeAll(async () => { await ensureGeom2dReady() })

  const level = (leadWidthCapMm?: number) => planWallCleanup([ring], pocket(), cutter, floor, null, 1, 'conventional', 0, 0, 0.05,
    { stockBounds: bounds, cellSize: cell, capFraction: 10, peelStepMm: 3, peelLimitMm2: limit, peelOnly: true,
      ...(leadWidthCapMm !== undefined ? { leadWidthCapMm } : {}) })

  it('peels at the level height only, one pass from the first hot corner to the last, and does not ride the ring', () => {
    const plain = plan(), peeled = level()
    const feeds = peeled.moves.filter(m => m.t === 'feed')
    expect(feeds.length).toBeGreaterThan(0)
    // Every cut is at the level: a slice between levels would read as a level of its own to the slab-depth gate.
    for (const m of peeled.moves) if (m.t === 'feed') expect(m.z).toBeCloseTo(floor, 9)
    // One connected pass: the corners are joined along the wall, not by links, so the peel is entered once.
    const firstFeed = peeled.moves.findIndex(m => m.t === 'feed')
    expect(peeled.moves.slice(firstFeed).some(m => m.t === 'rapid')).toBe(false)
    // The connected pass leaves the widest gap between hot corners out (three walls, not four), and is not the ring.
    expect(peeled.moves).not.toEqual(plain.moves)
    const near = (x: number, y: number) => feeds.some(m => Math.hypot(m.x - x, m.y - y) < 1e-6)
    expect([[3, 3], [3, 27], [27, 27], [27, 3]].filter(([x, y]) => near(x, y)).length).toBe(4)
  })

  it('a side entry over the lead cap spirals in from a clear pose', () => {
    const peeled = level(0.01)
    const feeds = peeled.moves.filter(m => m.t === 'feed')
    for (const m of feeds) expect(m.z).toBeCloseTo(floor, 9)
    // This pocket has a clear pose behind each corner, so it spirals rather than leaving the column to the ring.
    expect(feeds.length).toBeGreaterThan(0)
    // The peel starts held off the wall (inside the pocket, clear of the sheet), never on the corner pose itself.
    const entry = peeled.moves.find(m => m.t === 'feed')!
    expect(entry.x).toBeGreaterThan(3 - 1e-9)
    expect(entry.y).toBeGreaterThan(3 - 1e-9)
  })
})
