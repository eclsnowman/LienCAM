// SPDX-License-Identifier: Apache-2.0
// P1-130: per-tile top maxima for the link emitter's stock, refreshed lazily.
//
// The emitter asks tens of thousands of "is this traverse clear?" questions per
// feature, most of them over floor it already cleared. TraverseTopTiles lets the
// exact Boolean query skip a whole 8x8 tile whose highest top cannot reach the
// tool, but keeping every tile current after every cut costs as much as the cut.
// Here a cut only marks the tiles it may have lowered; a query refreshes just the
// marked tiles it is about to read. A marked tile still holds an upper bound
// (removal only lowers tops), so a missed refresh only skips less: answers stay
// exactly those of the untiled scan.
import type { LinearMove } from '../../../../cam3d/stock/removeSweep'
import { TraverseTopTiles } from '../../../../cam3d/stock/traverseTopTiles'
import type { ZDexelField } from '../../../../cam3d/stock/zdexel'

export class LazyTopTiles {
  readonly tiles: TraverseTopTiles
  private readonly dirty: Uint8Array
  private readonly rows: number
  private readonly field: ZDexelField

  constructor(field: ZDexelField) {
    this.field = field
    this.tiles = new TraverseTopTiles(field)
    this.tiles.update(0, field.nx - 1, 0, field.ny - 1)
    this.rows = Math.ceil(field.ny / this.tiles.pitch)
    this.dirty = new Uint8Array(this.tiles.nx * this.rows)
  }

  /** Tile index range a radius-`r` sweep along `move` can reach (one spare cell each side). */
  private range(move: Pick<LinearMove, 'x0' | 'y0' | 'x1' | 'y1'>, r: number): [number, number, number, number] | null {
    const { originX, originY, cell, nx, ny } = this.field, p = this.tiles.pitch
    const i0 = Math.max(0, Math.floor((Math.min(move.x0, move.x1) - r - originX) / cell) - 1)
    const i1 = Math.min(nx - 1, Math.ceil((Math.max(move.x0, move.x1) + r - originX) / cell) + 1)
    const j0 = Math.max(0, Math.floor((Math.min(move.y0, move.y1) - r - originY) / cell) - 1)
    const j1 = Math.min(ny - 1, Math.ceil((Math.max(move.y0, move.y1) + r - originY) / cell) + 1)
    if (!(i0 <= i1 && j0 <= j1)) return null
    return [Math.floor(i0 / p), Math.floor(i1 / p), Math.floor(j0 / p), Math.floor(j1 / p)]
  }

  /** A removal of radius `r` along `move` may have lowered these tiles. */
  touch(move: Pick<LinearMove, 'x0' | 'y0' | 'x1' | 'y1'>, r: number): void {
    const t = this.range(move, r)
    if (!t) return
    for (let y = t[2]; y <= t[3]; y++) this.dirty.fill(1, y * this.tiles.nx + t[0], y * this.tiles.nx + t[1] + 1)
  }

  /** The tiles, current wherever a radius-`r` query along `move` will read them. */
  for(move: Pick<LinearMove, 'x0' | 'y0' | 'x1' | 'y1'>, r: number): TraverseTopTiles {
    const t = this.range(move, r)
    if (!t) return this.tiles
    const p = this.tiles.pitch
    for (let y = t[2]; y <= t[3]; y++) {
      for (let x = t[0], k = y * this.tiles.nx + x; x <= t[1]; x++, k++) {
        if (!this.dirty[k]) continue
        this.tiles.update(x * p, x * p, y * p, y * p)
        this.dirty[k] = 0
      }
    }
    return this.tiles
  }
}
