// LATER-78: the part model of a 2D job, for the Chamfer's reach trim.
//
// A drawing carries no part body, so the stock an earlier Pocket left over the
// Chamfer's top face - the corners its round cutter could not reach - looked to
// the trim exactly like a wall the part keeps (P1-126/P1-128 stopped the cut
// there and named it). What the job MEANS to keep is known, though: every region
// an earlier Pocket clears is the part only below that Pocket's floor. Stock over
// that floor inside the region is waste the program set out to remove.
//
// Only regions whose Pocket actually ran count (enabled, generated, nothing left
// uncut by its own reach trim, no wall or floor stock left on purpose); the store
// decides that (earlierPocketCutRegions in src/store/index.ts). Everywhere else
// the stock as left IS the part, as before.

import { pointInPolygon } from './geometry'
import type { LoopData } from './types'

/** One earlier Pocket as the store sends it: its loops (world XY), its picks, its floor. */
export interface EarlierPocketCut {
  readonly loops: readonly LoopData[]
  readonly loopIds: readonly string[]
  /** World Z the Pocket clears down to. */
  readonly floorZ: number
}

export interface CutRegion {
  /** Outer bounds, world XY. A point inside one and inside no island is cleared. */
  readonly outer: ReadonlyArray<ReadonlyArray<{ readonly x: number; readonly y: number }>>
  readonly islands: ReadonlyArray<ReadonlyArray<{ readonly x: number; readonly y: number }>>
  /** World Z the region is cleared down to. */
  readonly floorZ: number
}

/** The highest Z the job keeps at (x, y): the lowest floor of the cut regions
 *  covering the point, +Infinity where none does (all the stock there is kept). */
export function keptTopAt(regions: readonly CutRegion[], x: number, y: number): number {
  let kept = Number.POSITIVE_INFINITY
  const pt = { x, y }
  for (const region of regions) {
    if (!(region.floorZ < kept)) continue
    if (!region.outer.some(ring => pointInPolygon(pt, ring as { x: number; y: number }[]))) continue
    if (region.islands.some(ring => pointInPolygon(pt, ring as { x: number; y: number }[]))) continue
    kept = region.floorZ
  }
  return kept
}

/** Whether a value read off a request is a usable list of cut regions. */
export function usableCutRegions(value: unknown): readonly CutRegion[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined
  const ring = (r: unknown) => Array.isArray(r) && r.length >= 3 &&
    r.every(p => p && Number.isFinite((p as { x: number }).x) && Number.isFinite((p as { y: number }).y))
  const ok = value.every(region => region && Number.isFinite((region as CutRegion).floorZ) &&
    Array.isArray((region as CutRegion).outer) && (region as CutRegion).outer.length > 0 &&
    (region as CutRegion).outer.every(ring) &&
    Array.isArray((region as CutRegion).islands) && (region as CutRegion).islands.every(ring))
  return ok ? value as CutRegion[] : undefined
}
