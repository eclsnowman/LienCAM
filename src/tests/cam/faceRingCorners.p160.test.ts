// P1-60: Face Offset snaps a corner round the offset shrank to nothing to its corner, and nothing else.
import { describe, expect, it } from 'vitest'

import { squareShrunkCorners } from '../../lib/cam/face2d/ringCorners'

type Pt = { x: number; y: number }
/** A square of half-size h whose corners are rounds of radius r, each as n chords (CCW). */
function roundedSquare(h: number, r: number, n: number): Pt[] {
  const out: Pt[] = []
  for (const [cx, cy, a0] of [[h - r, -(h - r), -Math.PI / 2], [h - r, h - r, 0], [-(h - r), h - r, Math.PI / 2], [-(h - r), -(h - r), Math.PI]] as const)
    for (let k = 0; k <= n; k++) { const a = a0 + (Math.PI / 2) * k / n; out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) }) }
  return out
}

describe('squareShrunkCorners (P1-60)', () => {
  it('a corner round of 0.004 mm becomes the exact corner', () => {
    const out = squareShrunkCorners(roundedSquare(35, 0.004, 6))
    expect(out).toHaveLength(4)
    for (const p of out) { expect(Math.abs(Math.abs(p.x) - 35)).toBeLessThan(1e-9); expect(Math.abs(Math.abs(p.y) - 35)).toBeLessThan(1e-9) }
  })

  it('a real round (3 mm) is left as it is', () => {
    const ring = roundedSquare(38, 3, 12)
    expect(squareShrunkCorners(ring)).toEqual(ring)
  })

  it('a round too big to sit within 0.005 mm of its corner (0.05 mm) is left as it is', () => {
    const ring = roundedSquare(35, 0.05, 6)
    expect(squareShrunkCorners(ring)).toEqual(ring)
  })

  it('a short chord on a gentle bend is not a corner', () => {
    const ring: Pt[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10.1, y: 0.001 }, { x: 20, y: 0.2 }, { x: 20, y: 10 }, { x: 0, y: 10 }]
    expect(squareShrunkCorners(ring)).toEqual(ring)
  })

  it('a reflex corner round join (radius = the offset, 2 mm) is left as it is', () => {
    // An L-shaped ring: the inward offset of an inside (reflex) corner is a round of radius = offset.
    // The round is centred on the inside corner (12, 10), outside the ring; it swings 0.83 mm off (10, 8).
    const r = 2
    const l: Pt[] = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 8 }]
    for (let k = 0; k <= 40; k++) { const a = Math.PI / 2 * k / 40; l.push({ x: 10 + r - r * Math.sin(a), y: 8 + r - r * Math.cos(a) }) }
    l.push({ x: 10, y: 20 }, { x: 0, y: 20 })
    expect(squareShrunkCorners(l)).toEqual(l)
  })

  it('a ring too small to keep three points after a snap is returned unchanged', () => {
    // Two long edges meet at one point, so a real ring always keeps three; these are the degenerate inputs.
    const tri: Pt[] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }]
    expect(squareShrunkCorners(tri)).toEqual(tri)
    const speck = roundedSquare(0.05, 0.004, 6)  // every edge shorter than a long edge
    expect(squareShrunkCorners(speck)).toEqual(speck)
  })

  it('keeps vertex order and the start when a snapped corner spans vertex 0', () => {
    const sq = roundedSquare(35, 0.004, 6)
    const ring = [...sq.slice(3), ...sq.slice(0, 3)]  // vertex 0 is mid-way round the first corner
    const out = squareShrunkCorners(ring)
    const want = [[35, -35], [35, 35], [-35, 35], [-35, -35]]
    expect(out).toHaveLength(4)
    out.forEach((p, k) => { expect(p.x).toBeCloseTo(want[k][0], 9); expect(p.y).toBeCloseTo(want[k][1], 9) })
  })
})
