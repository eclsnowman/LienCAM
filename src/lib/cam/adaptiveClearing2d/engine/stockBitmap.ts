// SPDX-License-Identifier: Apache-2.0
// The cleared-stock bitmap for adaptive load (Speed and Visual Pack v4, METHOD-SPEC M4).
//
// One bit per 0.05 mm cell of a level: 1 = already cleared, 0 = material. This is the
// same statement the engine's polygon `cleared` makes (everything not in it is material),
// so load keeps its meaning: the area of the swept crescent that is not yet cleared.
// Only the measurement gets cheap: a count of bits under row spans instead of a polygon
// boolean per probe.
//
// Why it is updated step by step and never rebuilt from polygons: the earlier attempt
// (PR #1162) kept the polygons as the authority and re-rasterised them whenever the
// cleared set changed, so every union stayed on the hot path. Here a bitmap is DERIVED
// from its parent by sweeping the cutter along the new path, sharing every untouched tile
// (copy on write), so a snapshot per pass or per step costs only the tiles that changed.
//
// The crescent is not a precomputed stamp per heading: the engine's step length varies
// from 2 x tolerance to R / 2, so the row spans are computed for the exact step. The ends
// of each span count by the fraction of the cell they cover, which keeps the count smooth
// as the candidate heading turns.

export interface BitmapPt { x: number; y: number }
export interface BitmapCutArea { area: number; areaPerDist: number; leftArea: number; rightArea: number; sideBalance: number }

const TILE_BITS = 7
const TILE = 1 << TILE_BITS          // 128 cells square
const TILE_WORDS = (TILE * TILE) >> 5 // 512 words, 2 KB
const ROW_WORDS = TILE >> 5           // 4 words per tile row

function popcount32(v: number): number {
  v = v - ((v >>> 1) & 0x55555555)
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333)
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
}

/** [x0, x1] of a disk on the row y, or null. */
function diskSpan(cx: number, cy: number, r: number, y: number): [number, number] | null {
  const dy = y - cy, h2 = r * r - dy * dy
  if (h2 < 0) return null
  const h = Math.sqrt(h2)
  return [cx - h, cx + h]
}

/** [x0, x1] of the capsule a -> b (radius r) on the row y, or null. A capsule is convex: one span. */
function capsuleSpan(a: BitmapPt, b: BitmapPt, r: number, y: number): [number, number] | null {
  let lo = Infinity, hi = -Infinity
  const da = diskSpan(a.x, a.y, r, y), db = diskSpan(b.x, b.y, r, y)
  if (da) { lo = da[0]; hi = da[1] }
  if (db) { lo = Math.min(lo, db[0]); hi = Math.max(hi, db[1]) }
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy)
  if (len > 0) {
    // The rectangle between the two disks: 0 <= t <= len along travel, |s| <= r across it.
    const ux = dx / len, uy = dy / len, ry = y - a.y
    let x0 = -Infinity, x1 = Infinity
    if (Math.abs(ux) > 1e-12) {
      const p = a.x + (0 - ry * uy) / ux, q = a.x + (len - ry * uy) / ux
      x0 = Math.max(x0, Math.min(p, q)); x1 = Math.min(x1, Math.max(p, q))
    } else if (ry * uy < 0 || ry * uy > len) x1 = -Infinity
    if (Math.abs(uy) > 1e-12) {
      const p = a.x + (ry * ux - r) / uy, q = a.x + (ry * ux + r) / uy
      x0 = Math.max(x0, Math.min(p, q)); x1 = Math.min(x1, Math.max(p, q))
    } else if (Math.abs(ry * ux) > r) x1 = -Infinity
    if (x0 <= x1) { lo = Math.min(lo, x0); hi = Math.max(hi, x1) }
  }
  return lo <= hi ? [lo, hi] : null
}

export class StockBitmap {
  readonly cell: number
  readonly originX: number
  readonly originY: number
  readonly nx: number
  readonly ny: number
  private readonly tnx: number
  private readonly tny: number
  /** null = nothing cleared in that tile. Tiles are shared with the parent until written. */
  private readonly tiles: (Uint32Array | null)[]
  private readonly owned: Uint8Array

  private constructor(cell: number, originX: number, originY: number, nx: number, ny: number, tiles?: (Uint32Array | null)[]) {
    this.cell = cell; this.originX = originX; this.originY = originY; this.nx = nx; this.ny = ny
    this.tnx = Math.ceil(nx / TILE); this.tny = Math.ceil(ny / TILE)
    this.tiles = tiles ?? new Array<Uint32Array | null>(this.tnx * this.tny).fill(null)
    this.owned = new Uint8Array(this.tnx * this.tny)
  }

  /** An all-material bitmap over the box (grown by `margin` so sweeps near the edge stay inside). */
  static empty(bounds: { minX: number; minY: number; maxX: number; maxY: number }, cell = 0.05, margin = 0): StockBitmap {
    if (!(cell > 0)) throw new Error('StockBitmap needs a positive cell')
    const x0 = bounds.minX - margin, y0 = bounds.minY - margin
    const nx = Math.max(1, Math.ceil((bounds.maxX + margin - x0) / cell)), ny = Math.max(1, Math.ceil((bounds.maxY + margin - y0) / cell))
    return new StockBitmap(cell, x0, y0, nx, ny)
  }

  /** A snapshot that shares every tile with this one; writes to either copy only the tiles they touch. */
  derive(): StockBitmap {
    this.owned.fill(0)
    return new StockBitmap(this.cell, this.originX, this.originY, this.nx, this.ny, this.tiles.slice())
  }

  private writableTile(t: number): Uint32Array {
    const tile = this.tiles[t]
    if (tile && this.owned[t]) return tile
    const mine = tile ? tile.slice() : new Uint32Array(TILE_WORDS)
    this.tiles[t] = mine; this.owned[t] = 1
    return mine
  }

  /** Set cells i0..i1 (inclusive, clamped) of row j. */
  private setRow(j: number, i0: number, i1: number): void {
    if (j < 0 || j >= this.ny) return
    if (i0 < 0) i0 = 0
    if (i1 >= this.nx) i1 = this.nx - 1
    if (i0 > i1) return
    const tj = j >> TILE_BITS, rowBase = (j & (TILE - 1)) * ROW_WORDS
    for (let ti = i0 >> TILE_BITS; ti <= i1 >> TILE_BITS; ti++) {
      const tile = this.writableTile(tj * this.tnx + ti), base = ti << TILE_BITS
      const a = Math.max(i0, base) - base, b = Math.min(i1, base + TILE - 1) - base
      for (let w = a >> 5; w <= b >> 5; w++) {
        const lo = w === a >> 5 ? a & 31 : 0, hi = w === b >> 5 ? b & 31 : 31
        tile[rowBase + w] |= (hi === 31 ? 0xffffffff : (1 << (hi + 1)) - 1) & ~((1 << lo) - 1)
      }
    }
  }

  /** Cleared cells among i0..i1 (inclusive) of row j. Cells outside the bitmap are material. */
  private countRow(j: number, i0: number, i1: number): number {
    if (j < 0 || j >= this.ny) return 0
    if (i0 < 0) i0 = 0
    if (i1 >= this.nx) i1 = this.nx - 1
    if (i0 > i1) return 0
    const tj = j >> TILE_BITS, rowBase = (j & (TILE - 1)) * ROW_WORDS
    let count = 0
    for (let ti = i0 >> TILE_BITS; ti <= i1 >> TILE_BITS; ti++) {
      const tile = this.tiles[tj * this.tnx + ti]
      if (!tile) continue
      const base = ti << TILE_BITS
      const a = Math.max(i0, base) - base, b = Math.min(i1, base + TILE - 1) - base
      for (let w = a >> 5; w <= b >> 5; w++) {
        const word = tile[rowBase + w]
        if (!word) continue
        const lo = w === a >> 5 ? a & 31 : 0, hi = w === b >> 5 ? b & 31 : 31
        count += popcount32(word & (hi === 31 ? 0xffffffff : (1 << (hi + 1)) - 1) & ~((1 << lo) - 1))
      }
    }
    return count
  }

  private bit(j: number, i: number): number {
    if (j < 0 || j >= this.ny || i < 0 || i >= this.nx) return 0
    const tile = this.tiles[(j >> TILE_BITS) * this.tnx + (i >> TILE_BITS)]
    return tile ? (tile[(j & (TILE - 1)) * ROW_WORDS + ((i & (TILE - 1)) >> 5)] >>> (i & 31)) & 1 : 0
  }

  /** Material length (in cells, fractional at both ends) on row j between x0 and x1. */
  private materialSpan(j: number, x0: number, x1: number): number {
    if (!(x1 > x0)) return 0
    const g0 = (x0 - this.originX) / this.cell, g1 = (x1 - this.originX) / this.cell
    const i0 = Math.floor(g0), i1 = Math.floor(g1)
    if (i0 === i1) return (g1 - g0) * (1 - this.bit(j, i0))
    let cells = (i0 + 1 - g0) * (1 - this.bit(j, i0)) + (g1 - i1) * (1 - this.bit(j, i1))
    if (i1 - i0 > 1) cells += (i1 - i0 - 1) - this.countRow(j, i0 + 1, i1 - 1)
    return cells
  }

  private rowsOf(yMin: number, yMax: number): [number, number] {
    // Rows whose centre lies in [yMin, yMax]: the midpoint rule across the shape.
    return [Math.ceil((yMin - this.originY) / this.cell - 0.5), Math.floor((yMax - this.originY) / this.cell - 0.5)]
  }
  private rowY(j: number): number { return this.originY + (j + 0.5) * this.cell }
  /** Cells whose centre lies in [x0, x1]. */
  private cellsOf(x0: number, x1: number): [number, number] {
    return [Math.ceil((x0 - this.originX) / this.cell - 0.5), Math.floor((x1 - this.originX) / this.cell - 0.5)]
  }

  /** The cutter swept a -> b clears its capsule (a == b clears one disk). */
  clearCapsule(a: BitmapPt, b: BitmapPt, r: number): void {
    const [j0, j1] = this.rowsOf(Math.min(a.y, b.y) - r, Math.max(a.y, b.y) + r)
    for (let j = Math.max(0, j0); j <= Math.min(this.ny - 1, j1); j++) {
      const span = capsuleSpan(a, b, r, this.rowY(j))
      if (!span) continue
      const [i0, i1] = this.cellsOf(span[0], span[1])
      this.setRow(j, i0, i1)
    }
  }

  clearPolyline(path: readonly BitmapPt[], r: number): void {
    for (let i = 1; i < path.length; i++) this.clearCapsule(path[i - 1], path[i], r)
  }

  /** Mark the inside of closed loops cleared (even-odd), for seeds the engine hands over as polygons. */
  clearLoops(loops: readonly (readonly BitmapPt[])[]): void {
    let yMin = Infinity, yMax = -Infinity
    for (const loop of loops) for (const p of loop) { yMin = Math.min(yMin, p.y); yMax = Math.max(yMax, p.y) }
    if (!(yMin <= yMax)) return
    const [j0, j1] = this.rowsOf(yMin, yMax)
    const xs: number[] = []
    for (let j = Math.max(0, j0); j <= Math.min(this.ny - 1, j1); j++) {
      const y = this.rowY(j)
      xs.length = 0
      for (const loop of loops) for (let k = 0, n = loop.length; k < n; k++) {
        const p = loop[k], q = loop[(k + 1) % n]
        if ((p.y > y) !== (q.y > y)) xs.push(p.x + (y - p.y) * (q.x - p.x) / (q.y - p.y))
      }
      xs.sort((u, v) => u - v)
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const [i0, i1] = this.cellsOf(xs[k], xs[k + 1])
        this.setRow(j, i0, i1)
      }
    }
  }

  /**
   * Standing stock in the corridor a cutter of radius r sweeps along `path`: the centre of the first
   * 2 x 2 block of material cells that lies wholly inside the corridor shrunk by one cell, or null.
   *
   * Why a 2 x 2 block inside a shrunk corridor and not "any material cell": a ride along the edge of
   * an earlier cut has its corridor edge ON the cleared edge, where a cell can read either way, and
   * the gap between two sweeps that just meet can show as a line one cell wide. Neither is stock a
   * cutter can meet; calling them stock would refuse a keep-down link and manufacture a lift. A real
   * blob is at least two cells (0.1 mm) across in both directions.
   */
  firstMaterialBlock(path: readonly BitmapPt[], r: number): BitmapPt | null {
    const inner = r - this.cell
    if (!(inner > 0)) return null
    for (let s = 1; s < path.length; s++) {
      const a = path[s - 1], b = path[s]
      const [j0, j1] = this.rowsOf(Math.min(a.y, b.y) - inner, Math.max(a.y, b.y) + inner)
      let below: [number, number] | null = null // cells of the corridor on the row before this one
      for (let j = j0; j <= j1 + 1; j++) {
        const span = j <= j1 ? capsuleSpan(a, b, inner, this.rowY(j)) : null
        const cells: [number, number] | null = span ? this.cellsOf(span[0], span[1]) : null
        if (below && cells) {
          const i0 = Math.max(below[0], cells[0]), i1 = Math.min(below[1], cells[1])
          // Skip the pair of rows unless both hold material somewhere in the shared columns.
          if (i1 > i0 && this.countRow(j - 1, i0, i1) < this.clampedWidth(j - 1, i0, i1) && this.countRow(j, i0, i1) < this.clampedWidth(j, i0, i1)) {
            for (let i = i0; i < i1; i++) {
              if (!this.cleared(j - 1, i) && !this.cleared(j - 1, i + 1) && !this.cleared(j, i) && !this.cleared(j, i + 1)) {
                return { x: this.originX + (i + 1) * this.cell, y: this.originY + j * this.cell }
              }
            }
          }
        }
        below = cells
      }
    }
    return null
  }

  /** Cells of i0..i1 on row j that lie inside the bitmap (cells outside are material and are not counted by countRow). */
  private clampedWidth(j: number, i0: number, i1: number): number {
    if (j < 0 || j >= this.ny) return 0
    return Math.max(0, Math.min(i1, this.nx - 1) - Math.max(i0, 0) + 1)
  }

  /** True when the cell is cleared. A cell outside the bitmap is material. */
  private cleared(j: number, i: number): boolean { return this.bit(j, i) === 1 }

  /** Material area inside the disk at c. */
  diskMaterial(c: BitmapPt, r: number): number {
    const [j0, j1] = this.rowsOf(c.y - r, c.y + r)
    let cells = 0
    for (let j = j0; j <= j1; j++) {
      const span = diskSpan(c.x, c.y, r, this.rowY(j))
      if (span) cells += this.materialSpan(j, span[0], span[1])
    }
    return cells * this.cell * this.cell
  }

  /**
   * The load of one step: material inside capsule(from -> to) minus disk(from), the crescent
   * the engine's polygon measure uses, with the same left / right split about the travel axis.
   */
  cutArea(from: BitmapPt, to: BitmapPt, r: number): BitmapCutArea {
    const dx = to.x - from.x, dy = to.y - from.y, d = Math.hypot(dx, dy)
    if (!(d > 0)) return { area: 0, areaPerDist: 0, leftArea: 0, rightArea: 0, sideBalance: 0 }
    const ux = dx / d, uy = dy / d
    const [j0, j1] = this.rowsOf(Math.min(from.y, to.y) - r, Math.max(from.y, to.y) + r)
    let left = 0, right = 0
    for (let j = j0; j <= j1; j++) {
      const y = this.rowY(j)
      const cap = capsuleSpan(from, to, r, y)
      if (!cap) continue
      const disk = diskSpan(from.x, from.y, r, y)
      // Left of travel is (p - from) . (-uy, ux) > 0. On this row that is one side of xAxis.
      const ry = y - from.y
      const horizontal = Math.abs(uy) < 1e-12
      const xAxis = horizontal ? 0 : from.x + ry * ux / uy
      const leftIsBelowAxis = uy > 0 // x < xAxis is left when travel goes up the rows
      const add = (x0: number, x1: number) => {
        if (!(x1 > x0)) return
        if (horizontal) {
          const cells = this.materialSpan(j, x0, x1)
          if (ry * ux > 0) left += cells; else right += cells
          return
        }
        const mid = Math.max(x0, Math.min(x1, xAxis))
        const low = this.materialSpan(j, x0, mid), high = this.materialSpan(j, mid, x1)
        if (leftIsBelowAxis) { left += low; right += high } else { left += high; right += low }
      }
      if (!disk) add(cap[0], cap[1])
      else { add(cap[0], Math.min(cap[1], disk[0])); add(Math.max(cap[0], disk[1]), cap[1]) }
    }
    const scale = this.cell * this.cell
    const leftArea = left * scale, rightArea = right * scale, area = leftArea + rightArea
    return { area, areaPerDist: area / d, leftArea, rightArea, sideBalance: area > 0 ? (leftArea - rightArea) / area : 0 }
  }
}
