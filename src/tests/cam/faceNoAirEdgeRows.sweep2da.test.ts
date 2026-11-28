// Spec sweep 2D-A, item 4 (ST4, P5, P2): a straight-pass Face ran a whole row along each
// outer edge with its cutter just touching the faced region, cutting nothing (fixture plate:
// 2 of 24 rows, 274 mm; soft jaws: 2 of 8 rows). The outermost rows now sit inward, where
// each takes one stepover less the 1 mm raw-edge allowance, and still run past the edge.
import { describe, it, expect } from 'vitest'
import { buildFaceToolpath } from '../../lib/cam/face2d'
import { ensureClipperReady } from '../../lib/cam/face2d/clipperOffset'
import type { FaceParams, FaceWorkerPayload, LoopData } from '../../lib/cam/types'
import type { Tool } from '../../types'

await ensureClipperReady()

const W = 100, H = 60
const regionOf = (height: number): LoopData => ({ id: 'r', closed: true, type: 'contour',
  points: [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: height }, { x: 0, y: height }] })

function rows(diameter: number, stepover: number, over: Partial<FaceParams> = {}, height = H): number[] {
  const tool = {
    id: 't1', name: 'flat', type: 'flat_end_mill', diameter, fluteLength: 20, shankDiameter: diameter,
    overallLength: 60, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
    feedsAndSpeeds: { default: { rpm: 10000, feedRate: 1000, plungeRate: 300, depthOfCut: 2, stepover } },
  } as Tool
  const params = {
    boundarySource: 'stock', geometryId: '__stock__', loopIds: [], stockOffset: 0, boundaryContainment: 'outside',
    avoidanceLoopIds: [], pattern: 'zigzag', passAngle: 0, direction: 'both_ways', fromOtherSide: false,
    passExtension: 3, chipThinning: false, bothSidesPerLevel: false, floorStockToLeave: 0, finishPass: false,
    entryType: 'plunge', leadInRadius: 0, leadOutRadius: 0, keepToolDown: true, maxStayDownDistance: Infinity,
    extendBeforeRetract: false, transition: 'straight', tolerance: 0.01, ...over,
  } as FaceParams
  const payload = {
    opId: 'op', setupId: 'su', params,
    heights: { clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 1,
      topHeight: 0, topHeightMode: 'absolute', bottomHeight: -1, bottomHeightMode: 'absolute' },
    passes: { stepdown: 5, stepover, stockToLeave: 0, finishPasses: 0, springPasses: 0 },
    linking: { entryType: 'plunge', rampAngle: 3, rampLength: 0, leadInRadius: 0, leadOutRadius: 0 },
    tool, loops: [regionOf(height)], wcsOrigin: { x: 0, y: 0, z: 0 },
  } as unknown as FaceWorkerPayload
  const moves = buildFaceToolpath(payload)
  const ys = new Set<number>()
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    // A row: a cutting move along X at the face depth.
    if (b.type === 'feed' && b.role === 'cut' && Math.abs(b.y - a.y) < 1e-9 && Math.abs(b.x - a.x) > W / 2) ys.add(+b.y.toFixed(6))
  }
  return [...ys].sort((p, q) => p - q)
}

describe('Face has no row that only touches the edge (ST4)', () => {
  it('every row cuts: no cutter sits wholly off the faced region', () => {
    const R = 3, y = rows(6, 4.2)
    for (const row of y) {
      expect(row - R).toBeLessThan(H - 1)
      expect(row + R).toBeGreaterThan(0 + 1)
    }
    // 60 + 6 mm of range at <= 4.2 mm is 16 gaps of 4.125 mm: 17 rows before. Now the outer
    // rows sit 3.125 mm in (that spacing less 1 mm), 59.75 mm of range, 15 gaps: 16 rows.
    expect(y.length).toBe(16)
    expect(y[0]).toBeCloseTo(-R + 3.125, 6)
    expect(y[y.length - 1]).toBeCloseTo(H + R - 3.125, 6)
  })

  it('still covers the whole region, edge to edge, at no more than the stepover', () => {
    const R = 3, y = rows(6, 4.2)
    expect(y[0] - R).toBeLessThanOrEqual(0)
    expect(y[y.length - 1] + R).toBeGreaterThanOrEqual(H)
    for (let i = 1; i < y.length; i++) expect(y[i] - y[i - 1]).toBeLessThanOrEqual(4.2 + 1e-9)
  })

  it('the edge rows run past the edge by at least the 1 mm raw-edge allowance (P2)', () => {
    const R = 3, y = rows(6, 4.2)
    expect(0 - (y[0] - R)).toBeGreaterThanOrEqual(1)
    expect(y[y.length - 1] + R - H).toBeGreaterThanOrEqual(1)
  })

  it('a stepover too fine to leave the allowance free keeps the old rows', () => {
    // 1.5 mm stepover: one stepover less the 1 mm allowance is under the allowance itself.
    const R = 3, y = rows(6, 1.5)
    expect(y[0]).toBeCloseTo(-R, 2)
    expect(y[y.length - 1]).toBeCloseTo(H + R, 2)
  })

  it('centre and inside containment are unchanged: their edge rows cut', () => {
    const centre = rows(6, 4.2, { boundaryContainment: 'center' })
    expect(centre[0]).toBeCloseTo(0, 2)
    expect(centre[centre.length - 1]).toBeCloseTo(H, 2)
    const inside = rows(6, 4.2, { boundaryContainment: 'inside' })
    expect(inside[0]).toBeCloseTo(3, 2)
    expect(inside[inside.length - 1]).toBeCloseTo(H - 3, 2)
  })
})

// Architect ruling 11-18 (steady load, Q1 rank 2): the bench scored the knob Face (55.428 mm
// stock, 6 mm tool, 4.2 mm stepover) at 4.172 mm peak engagement against main's 4.075. With
// the edge row gone, the next row took its whole spacing PLUS whatever stood proud of the
// modelled edge (the bench's stock raster overhangs by 0.07 mm; a raw edge may by 1 mm, P2).
/** What each row takes, in cutting order, from stock standing `proud` beyond each edge. */
function takes(y: number[], R: number, height: number, proud: number): number[] {
  let cutTo = -proud
  return y.map(row => {
    const reach = Math.min(row + R, height + proud)
    const take = Math.max(0, reach - Math.max(cutTo, row - R))
    cutTo = Math.max(cutTo, reach)
    return take
  })
}

describe('Face holds its load at a raw edge (Q1 rank 2, P2)', () => {
  const KNOB = 55.428, R = 3, STEPOVER = 4.2
  const y = rows(6, STEPOVER, {}, KNOB)
  // Main: 17 rows over 61.428 mm of range, 15 gaps.
  const mainSpacing = (KNOB + 2 * R) / Math.ceil((KNOB + 2 * R) / STEPOVER)

  it('with the edge 1 mm proud, no row takes more than the stepover the operator set', () => {
    for (const take of takes(y, R, KNOB, 1)) expect(take).toBeLessThanOrEqual(STEPOVER + 1e-6)
  })

  it('on the modelled stock, no row takes more than main\'s rows did', () => {
    for (const take of takes(y, R, KNOB, 0)) expect(take).toBeLessThanOrEqual(mainSpacing + 1e-6)
  })

  it('with the bench\'s 0.07 mm raster overhang, the peak stays at or under main\'s', () => {
    expect(Math.max(...takes(y, R, KNOB, 0.072))).toBeLessThanOrEqual(mainSpacing + 1e-6)
  })

  it('keeps the air gain: every row cuts the modelled stock, and there are fewer rows than main', () => {
    for (const take of takes(y, R, KNOB, 0)) expect(take).toBeGreaterThan(1)
    expect(y.length).toBeLessThan(Math.ceil((KNOB + 2 * R) / STEPOVER) + 1)
  })
})

// Architect compare 11-18, bench plate Face: 3.977 -> 4.075. The first inward layout held the
// rows to the stepover, not to the spacing main's rows actually had, so a part whose even
// spacing sat well under the stepover got wider rows than on main. The ceiling is main's own
// spacing, on every size.
describe('Face rows never take more than main\'s rows did, on any size (Q1 rank 2)', () => {
  const sizes = [20, 33.3, 41.7, 55.428, 60, 64.9, 73.25, 80, 97.6, 120]
  const cutters: Array<[number, number]> = [[6, 4.2], [6, 3], [10, 7], [10, 5.5], [12, 9], [3, 2.1]]
  for (const [diameter, stepover] of cutters) {
    it(`${diameter} mm cutter at ${stepover} mm stepover`, () => {
      const R = diameter / 2
      for (const height of sizes) {
        const y = rows(diameter, stepover, {}, height)
        const mainSpacing = (height + 2 * R) / Math.ceil((height + 2 * R) / Math.min(stepover, 1.9 * R))
        const label = `height ${height}`
        expect(Math.max(...takes(y, R, height, 0)), label).toBeLessThanOrEqual(mainSpacing + 1e-6)
        expect(Math.max(...takes(y, R, height, 1)), `${label}, edge 1 mm proud`).toBeLessThanOrEqual(mainSpacing + 1e-6)
        for (let i = 1; i < y.length; i++) expect(y[i] - y[i - 1], label).toBeLessThanOrEqual(mainSpacing + 1e-6)
        // Still edge to edge, and never more rows than main.
        expect(y[0] - R, label).toBeLessThanOrEqual(-1 + 1e-6)
        expect(y[y.length - 1] + R, label).toBeGreaterThanOrEqual(height + 1 - 1e-6)
        expect(y.length, label).toBeLessThanOrEqual(Math.ceil((height + 2 * R) / Math.min(stepover, 1.9 * R)) + 1)
      }
    })
  }
})
