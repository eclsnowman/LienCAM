// Smart Dimension between two PARALLEL lines: placement is symmetric whichever
// end of the lines the label is pulled past, the witness lines come off the
// END of each line (never run back over it), and dragging is smooth.
//
// Owner's report (11-03): pulled one way, the bar stayed inside the part with a
// long leader back to the label; pulled the other way it followed, but the
// leaders did not come off the lines smoothly. Cause: a line-to-line distance
// is stored as (first line's START point, second line), and both the initial
// drop clamp and the witness lines were measured from that one endpoint.

import { describe, it, expect } from 'vitest'
import { resolveDimPlacement } from '../../lib/sketch/tools/dimPlacement'
import type { SketchEntity, Vec2 } from '../../lib/sketch/types'

function line(id: string, x1: number, y1: number, x2: number, y2: number): SketchEntity {
  return { id, kind: 'line', construction: false, start: { x: x1, y: y1 }, end: { x: x2, y: y2 } }
}

// The fixture-plate case: top and bottom edges of a 120 x 86 rectangle, drawn
// as a rectangle tool draws them (top runs right-to-left, so its START is the
// RIGHT end; bottom runs left-to-right).
const TOP_R2L = line('top', 60, 43, -60, 43)
const BOTTOM = line('bottom', -60, -43, 60, -43)
// Same lines with the top drawn the other way (START on the LEFT).
const TOP_L2R = line('top', -60, 43, 60, 43)

const TICK = 1.5

function place(ents: SketchEntity[], cursor: Vec2) {
  const r = resolveDimPlacement(ents, ['top', 'bottom'], cursor, { tickWorld: TICK, clampInitial: true })
  if (!r || r.kind !== 'distancePL') throw new Error('expected a parallel-line distancePL')
  return r
}
const mirror = (p: Vec2): Vec2 => ({ x: -p.x, y: p.y })

describe.each([
  ['top drawn right-to-left', TOP_R2L],
  ['top drawn left-to-right', TOP_L2R],
])('parallel-line Smart Dimension (%s)', (_name, top) => {
  const ents = [top, BOTTOM]

  it('measures the true gap', () => {
    expect(place(ents, { x: 0, y: 0 }).value).toBeCloseTo(86, 9)
  })

  it('pull LEFT: the bar follows the label out past the left ends', () => {
    const r = place(ents, { x: -80, y: 5 })
    // 20 mm past the left ends is inside the initial-drop band: no clamp.
    expect(r.labelAnchor.x).toBeCloseTo(-80, 9)
    const bar = r.guides[2]
    expect(bar[0].x).toBeCloseTo(-80, 9)
    expect(bar[1].x).toBeCloseTo(-80, 9)
    expect(Math.abs(bar[1].y - bar[0].y)).toBeCloseTo(86, 9)
  })

  it('pull RIGHT: the bar follows the label out past the right ends', () => {
    const r = place(ents, { x: 80, y: 5 })
    expect(r.labelAnchor.x).toBeCloseTo(80, 9)
    const bar = r.guides[2]
    expect(bar[0].x).toBeCloseTo(80, 9)
    expect(bar[1].x).toBeCloseTo(80, 9)
  })

  it('left and right pulls are exact mirror images (clamped too)', () => {
    for (const d of [5, 20, 40, 200]) {
      const left = place(ents, { x: -60 - d, y: 7 })
      const right = place(ents, { x: 60 + d, y: 7 })
      const la = mirror(left.labelAnchor)
      expect(la.x).toBeCloseTo(right.labelAnchor.x, 9)
      expect(la.y).toBeCloseTo(right.labelAnchor.y, 9)
      // Same witness + bar polylines, mirrored (arrowheads too).
      expect(left.guides).toHaveLength(5)
      expect(right.guides).toHaveLength(5)
      for (let i = 0; i < 5; i++) {
        // A mirrored chevron lists its two barbs in the opposite order;
        // compare arrowheads (indexes 3, 4) as point sets.
        const byXY = (a: Vec2, b: Vec2) => a.x - b.x || a.y - b.y
        const l = i >= 3 ? left.guides[i].map(mirror).sort(byXY) : left.guides[i].map(mirror)
        const r = i >= 3 ? [...right.guides[i]].sort(byXY) : right.guides[i]
        expect(l).toHaveLength(r.length)
        for (let k = 0; k < r.length; k++) {
          expect(l[k].x).toBeCloseTo(r[k].x, 9)
          expect(l[k].y).toBeCloseTo(r[k].y, 9)
        }
      }
    }
  })

  it('witness feet sit on BOTH lines, at the end nearest the label', () => {
    const left = place(ents, { x: -75, y: 0 })
    expect(left.guides[0][0]).toEqual({ x: -60, y: 43 })
    expect(left.guides[1][0]).toEqual({ x: -60, y: -43 })
    // Each witness runs straight out from its line end to the bar (+ overshoot),
    // never back across the line.
    expect(left.guides[0][1].y).toBeCloseTo(43, 9)
    expect(left.guides[0][1].x).toBeLessThanOrEqual(-75)
    expect(left.guides[1][1].x).toBeLessThanOrEqual(-75)

    const right = place(ents, { x: 75, y: 0 })
    expect(right.guides[0][0]).toEqual({ x: 60, y: 43 })
    expect(right.guides[1][0]).toEqual({ x: 60, y: -43 })
    expect(right.guides[0][1].x).toBeGreaterThanOrEqual(75)
    expect(right.guides[1][1].x).toBeGreaterThanOrEqual(75)
  })

  it('inside the lines the bar spans the gap with no witness length', () => {
    const r = place(ents, { x: 12, y: -3 })
    expect(r.guides[2][0].x).toBeCloseTo(12, 9)
    for (const w of [r.guides[0], r.guides[1]]) {
      expect(Math.hypot(w[1].x - w[0].x, w[1].y - w[0].y)).toBeCloseTo(0, 9)
    }
  })

  it('dragging across the line ends is smooth: no jumps in the bar or witnesses', () => {
    let prev: ReturnType<typeof place> | null = null
    const step = 0.25
    for (let x = -120; x <= 120; x += step) {
      const cur = place(ents, { x, y: 10 })
      if (prev) {
        // Anchor moves no faster than the cursor (a clamp may slow it, never jump).
        expect(Math.hypot(cur.labelAnchor.x - prev.labelAnchor.x,
          cur.labelAnchor.y - prev.labelAnchor.y)).toBeLessThanOrEqual(step + 1e-9)
        // Witness + bar endpoints move continuously too (overshoot capped).
        for (let i = 0; i < 3; i++) {
          for (let k = 0; k < 2; k++) {
            const a = prev.guides[i][k], b = cur.guides[i][k]
            expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThanOrEqual(2 * step + 1e-9)
          }
        }
      }
      prev = cur
    }
  })

  it('dragging around the band corners stays continuous (no flip between lines)', () => {
    // Sweep a circle around the left end at a radius past the clamp band.
    let prev: Vec2 | null = null
    for (let t = 0; t <= Math.PI * 2 + 1e-9; t += Math.PI / 360) {
      const cur = place(ents, { x: -60 + 60 * Math.cos(t), y: 60 * Math.sin(t) }).labelAnchor
      if (prev) expect(Math.hypot(cur.x - prev.x, cur.y - prev.y)).toBeLessThan(1)
      prev = cur
    }
  })
})
