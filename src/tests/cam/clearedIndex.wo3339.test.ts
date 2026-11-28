// WO-3339: the cleared-area index (native/cleared-index, Rust -> WASM) may only ever hand the
// planner an interval that holds the number Clipper returns for the same question, and may
// only claim "exactly zero" when Clipper returns no loop at all. Every verdict the planner
// takes from it rests on that (src/lib/cam/geometry/clipper/clearedIndex.ts).
//
// 1. Hand-built cases: inside, outside, straddling, a hole in the cleared set, near-tangent.
// 2. Real runs: every bound handed out while planning two gt fixtures (index forced on for
//    every set) is checked against Clipper's totalArea(difference(p, cleared)) - for a walker
//    probe, against cleared clipped to the probe's box, the set the walker measures against.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import * as fs from 'fs'
import {
  ensureEngineClipperReady, diskPath, difference, union, intersection, totalArea, type Loop, type Loops,
} from '../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import { processFeature } from '../../lib/cam/adaptiveClearing2d/engine/processFeature'
import {
  clearedIndexReady, clearedIndexInside, clearedIndexStats, resetClearedIndexStats,
  setClearedIndexAudit, setClearedIndexMinVertices, uncutBounds,
} from '../../lib/cam/geometry/clipper/clearedIndex'

const square = (x0: number, y0: number, x1: number, y1: number): Loop =>
  [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]

function clipperUncut(p: Loops, cleared: Loops): { area: number; loops: number } {
  const d = difference(p, cleared)
  return { area: totalArea(d), loops: d.length }
}

describe('WO-3339 cleared-area index: bounds hold Clipper\'s number', () => {
  beforeAll(async () => { await ensureEngineClipperReady(); setClearedIndexMinVertices(0) })
  afterAll(() => { setClearedIndexMinVertices(); setClearedIndexAudit(null) })

  it('loads with the Clipper engine', () => {
    expect(clearedIndexReady()).toBe(true)
  })

  it('hand-built cases: inside, outside, straddling, around a hole, near-tangent', () => {
    // a cleared set with an uncut island: Clipper output, so outers CCW and the hole CW
    const cleared = difference(union([square(0, 0, 40, 30)], [square(35, 0, 60, 10)]), [square(18, 12, 22, 16)])
    expect(clearedIndexInside(cleared, { x: 5, y: 5 }, 1)).toBe(1)
    expect(clearedIndexInside(cleared, { x: 20, y: 14 }, 1)).toBe(0)
    expect(clearedIndexInside(cleared, { x: 50, y: 20 }, 1)).toBe(0)
    const cases: Array<{ c: { x: number; y: number }; r: number; expectZero?: boolean }> = [
      { c: { x: 10, y: 10 }, r: 3, expectZero: true }, // deep inside
      { c: { x: 80, y: 80 }, r: 3 },                  // far outside
      { c: { x: 40, y: 20 }, r: 3 },                  // straddles the right wall
      { c: { x: 20, y: 14 }, r: 3 },                  // around the island
      { c: { x: 37, y: 10 }, r: 3 },                  // the inner corner of the tab
      { c: { x: 10, y: 27 - 1e-4 }, r: 3 },           // a hair inside the top wall: tangent
      { c: { x: 10, y: 27.0005 }, r: 3 },             // a hair past it
    ]
    for (const k of cases) {
      const disk = diskPath(k.c, k.r, 0.02)
      const b = uncutBounds(disk, cleared, 1.5)
      const clip = clipperUncut(disk, cleared)
      if (!b) continue // undecided: the planner asks Clipper - always allowed
      expect(clip.area, `${JSON.stringify(k.c)}: ${clip.area} in [${b.lo}, ${b.hi}]`).toBeGreaterThanOrEqual(b.lo)
      expect(clip.area).toBeLessThanOrEqual(b.hi)
      if (b.exactZero) expect(clip.loops).toBe(0)
      if (k.expectZero) expect(b.exactZero).toBe(true)
    }
  })

  it('real runs: every bound handed out while planning holds Clipper\'s number', () => {
    let checked = 0, zeros = 0, worstUse = 0
    const misses: string[] = []
    setClearedIndexAudit((p, cleared, b, box) => {
      // the walker's reference is the cleared set clipped to its box (toolGeometry clearedNear)
      const clip = clipperUncut(p, box ? intersection(cleared, [square(box[0], box[1], box[2], box[3])]) : cleared)
      checked++
      if (b.exactZero) {
        zeros++
        if (clip.loops !== 0) misses.push(`exactZero but Clipper kept ${clip.loops} loop(s), area ${clip.area}`)
        return
      }
      if (clip.area < b.lo || clip.area > b.hi) misses.push(`Clipper ${clip.area} outside [${b.lo}, ${b.hi}]`)
      const mid = (b.lo + b.hi) / 2, half = (b.hi - b.lo) / 2
      if (half > 0 && b.lo > 0) worstUse = Math.max(worstUse, Math.abs(clip.area - mid) / half)
    })
    resetClearedIndexStats()
    try {
      for (const fix of [2, 5]) {
        const d = JSON.parse(fs.readFileSync(`test_fixtures/adaptive-clearing/spirals/_cmp/_gt/gt_fix${fix}.json`, 'utf8'))
        processFeature({
          boundary: (d.boundary as number[][]).map(([x, y]) => ({ x, y })),
          holes: (d.islands ?? []).map((isl: number[][]) => isl.map(([x, y]) => ({ x, y }))),
        }, {
          toolRadius: 2.0, stepOver: 0.2, tolerance: 0.1, helixDiameter: d.helix?.diameter ?? 3, stockToLeave: 0.5,
          integralWallFollow: true, wallCleanupAsWeGo: true, loopbackFilletPct: 25,
        })
      }
    } finally {
      setClearedIndexAudit(null)
    }
    console.log(`[WO-3339 audit] ${checked} bounds checked against Clipper (${zeros} exact-zero proofs); worst use of the margin ${(100 * worstUse).toFixed(1)}%; ${JSON.stringify(clearedIndexStats())}`)
    expect(misses.slice(0, 5)).toEqual([])
    expect(checked).toBeGreaterThan(1000)
  }, 600_000)
})
