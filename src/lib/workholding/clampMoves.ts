// UI M3 lane A2: where a hold-down pinned to an edge goes for the right-click entries Slide along
// edge, Move to another edge and Pattern around stock (plan-clamps.png). Pure: fractions of the
// clamp's own loop (lib/workholding/clamps.ts), which the store's moveClampOnEdge and
// anchorOnBoundary turn into a pose.
//
//   - Slide along edge: one step along the loop, the same step Place another uses (the clamp's
//     length along the edge plus 10 mm), so a slid clamp lands where a copy would.
//   - Move to another edge: the same place on the next side round the loop (the same share of
//     that side's length), so a clamp a quarter of the way along the front sits a quarter of the
//     way along the right side.
//   - Pattern around stock: that same place on every side.

import type { ClampBoundary } from './clamps'
import { wrapFraction } from './clamps'

export interface LoopSide {
  /** Where the side starts and ends, as fractions of the loop (end may be 1). */
  readonly start: number
  readonly end: number
}

/** The loop's straight sides, in order from its start. */
export function loopSides(b: ClampBoundary): LoopSide[] {
  const n = b.points.length
  const out: LoopSide[] = []
  if (!(b.length > 0)) return out
  let walked = 0
  for (let i = 0; i < n; i++) {
    const p = b.points[i]
    const q = b.points[(i + 1) % n]
    const len = Math.hypot(q.x - p.x, q.y - p.y)
    if (len <= 0) continue
    out.push({ start: walked / b.length, end: (walked + len) / b.length })
    walked += len
  }
  return out
}

/** The side a fraction lies on, and how far along it (0..1). */
export function sideAt(b: ClampBoundary, fraction: number): { index: number; share: number } | null {
  const sides = loopSides(b)
  if (sides.length === 0) return null
  const f = wrapFraction(fraction)
  const index = Math.max(0, sides.findIndex((s) => f >= s.start - 1e-12 && f < s.end - 1e-12))
  const s = sides[index]
  return { index, share: (f - s.start) / (s.end - s.start) }
}

/** One step along the loop: `stepMm` further on. */
export function slidFraction(b: ClampBoundary, fraction: number, stepMm: number): number {
  return b.length > 0 ? wrapFraction(fraction + stepMm / b.length) : fraction
}

/** The same place on the side `offset` sides further round (1 = the next side). */
export function fractionOnSide(b: ClampBoundary, fraction: number, offset: number): number {
  const sides = loopSides(b)
  const at = sideAt(b, fraction)
  if (!at || sides.length < 2) return fraction
  const s = sides[(at.index + offset) % sides.length]
  return wrapFraction(s.start + at.share * (s.end - s.start))
}

/** The fractions of the other sides' copies for Pattern around stock (one per side, not its own). */
export function patternFractions(b: ClampBoundary, fraction: number): number[] {
  const count = loopSides(b).length
  return Array.from({ length: Math.max(0, count - 1) }, (_, i) => fractionOnSide(b, fraction, i + 1))
}
