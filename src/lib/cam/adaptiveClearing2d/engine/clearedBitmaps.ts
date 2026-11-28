// SPDX-License-Identifier: Apache-2.0
// The bitmap twins of the engine's polygon `cleared` sets (Pack v4, METHOD-SPEC M4).
//
// The engine names a state of the stock by the identity of a `cleared` polygon set and
// asks its load questions against whichever state it holds (the live one, the one at pass
// start, the one before a given step). Each such set gets a bitmap twin here, and the twin
// of a NEW set is derived from its parent's twin by the same operation that made the
// polygons (sweep a path, unite, intersect). Nothing on the hot path rebuilds a bitmap
// from polygons; a set of unknown origin is rasterised once, counted, and then has a twin.
import type { Loops, Pt } from './clipperEngine'
import { StockBitmap } from './stockBitmap'

export interface ClearedBitmapStats { derived: number; rasterised: number; rasterisedMs: number; probes: number }

export class ClearedBitmaps {
  private readonly twins = new WeakMap<Loops, StockBitmap>()
  private readonly empty: StockBitmap
  readonly stats: ClearedBitmapStats = { derived: 0, rasterised: 0, rasterisedMs: 0, probes: 0 }

  /** `bounds` must hold every place the cutter can reach in this feature (cells outside are material). */
  constructor(bounds: { minX: number; minY: number; maxX: number; maxY: number }, cell = 0.05) {
    this.empty = StockBitmap.empty(bounds, cell)
  }

  /** The twin of a cleared set. A set first seen here is rasterised once and remembered. */
  of(cleared: Loops): StockBitmap {
    const known = this.twins.get(cleared)
    if (known) return known
    const twin = this.empty.derive()
    if (cleared.length) {
      const started = performance.now()
      twin.clearLoops(cleared)
      this.stats.rasterised++
      this.stats.rasterisedMs += performance.now() - started
    }
    this.twins.set(cleared, twin)
    return twin
  }

  /**
   * A stand-in for a cleared set that only load questions will read: an empty list that owns the same twin.
   * A pass kept one polygon set per step for its end-of-pass chord check; on a long pass round a large stock that
   * was 1.5 GB of live polygons (six such tray levels at once ended the browser tab). The twin is all that check reads.
   */
  token(cleared: Loops): Loops {
    // A set with no twin yet keeps itself: rasterising it here, for a check that may never ask, cost 8% of the
    // heaviest tray level. Sets made by sweeping (nearly all of them) have a twin and are stood in for.
    const twin = this.twins.get(cleared)
    if (twin === undefined) return cleared
    if (cleared === this.lastSet && this.lastStand !== undefined) return this.lastStand
    const stand: Loops = []
    this.twins.set(stand, twin)
    this.lastSet = cleared; this.lastStand = stand
    return stand
  }
  private lastSet: Loops | undefined
  private lastStand: Loops | undefined

  /** `result` is `parent` plus the cutter swept along `path`. */
  expanded(parent: Loops, path: readonly Pt[], radius: number, result: Loops): void {
    if (result === parent || this.twins.has(result)) return
    const twin = this.of(parent).derive()
    twin.clearPolyline(path, radius)
    this.twins.set(result, twin)
    this.stats.derived++
  }
}
