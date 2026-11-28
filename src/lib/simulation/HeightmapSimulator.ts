// HeightmapSimulator.ts — 2.5D stock removal engine
//
// Stores a 2D grid of Z heights representing the top surface of remaining
// material.  Initialised to stockTop; carve() stamps tool footprints into it.
// The viewport reads heights[] to displace mesh vertices.

import { stockShapeTops, type StockVolume } from '../geometry/stockShape'

export class HeightmapSimulator {
  private readonly volume?: StockVolume
  readonly nx: number         // cells in X
  readonly ny: number         // cells in Y
  readonly x0: number         // world min X
  readonly y0: number         // world min Y
  readonly stockTop: number   // initial Z (material surface)
  readonly stockBot: number   // Z floor (can't carve below this)
  readonly cellSize: number   // mm per cell

  heights: Float32Array       // [iy * nx + ix] = current top Z

  // Cells written since the last takeDirty() (stock-sim plan P4-10): an inclusive cell box,
  // empty while dirtyIx0 > dirtyIx1. dirtyAll = every cell may have changed (reset, a whole
  // restore, or a caller writing heights itself). The display re-meshes only this box.
  private dirtyIx0 = Infinity
  private dirtyIx1 = -Infinity
  private dirtyIy0 = Infinity
  private dirtyIy1 = -Infinity
  private dirtyAll = true
  // Per row inside the box: the first and last dirty column (empty row: min > max). A long
  // diagonal move's box covers most of the grid while its cells are a thin band; the display
  // re-meshes and uploads the rows' spans, not the box (#1581).
  private readonly rowMin: Int32Array
  private readonly rowMax: Int32Array
  // What the last takeDirty() handed over, so it can drop cells written and put back
  // since: a playback tick restores the active move's prefix, then re-carves it, and
  // only the tip moved (#1581). peekDirty() stays conservative for the rollback.
  private readonly shown: Float32Array

  constructor(
    x0: number, y0: number,
    width: number, height: number,
    stockTop: number, stockBot: number,
    cellSizeMm: number,
    volume?: StockVolume,
  ) {
    this.volume = volume
    this.x0       = x0
    this.y0       = y0
    this.stockTop = stockTop
    this.stockBot = stockBot
    this.cellSize = cellSizeMm
    this.nx = Math.max(2, Math.ceil(width  / cellSizeMm))
    this.ny = Math.max(2, Math.ceil(height / cellSizeMm))
    this.heights = new Float32Array(this.nx * this.ny).fill(stockTop)
    this.rowMin = new Int32Array(this.ny).fill(this.nx)
    this.rowMax = new Int32Array(this.ny).fill(-1)
    this.shown = new Float32Array(this.nx * this.ny)
    this.reset()
  }

  reset(): void {
    if (this.volume) this.heights.set(stockShapeTops(this.volume, {
      x0: this.x0, y0: this.y0, nx: this.nx, ny: this.ny, cell: this.cellSize,
    }))
    else this.heights.fill(this.stockTop)
    this.dirtyAll = true
  }

  /** The cells changed since the last call, then forgets them: 'all', null (none) or a box. */
  takeDirty(): HeightmapDirty {
    const box = this.dirtyAll ? 'all' : this.changedSinceShown()
    if (this.dirtyAll) this.shown.set(this.heights)
    this.dirtyAll = false
    if (this.dirtyIy0 <= this.dirtyIy1) {
      this.rowMin.fill(this.nx, this.dirtyIy0, this.dirtyIy1 + 1)
      this.rowMax.fill(-1, this.dirtyIy0, this.dirtyIy1 + 1)
    }
    this.dirtyIx0 = this.dirtyIy0 = Infinity
    this.dirtyIx1 = this.dirtyIy1 = -Infinity
    return box
  }

  /** The dirty spans narrowed to cells that differ from what the last takeDirty() handed
   *  over (bitwise, so -0 and NaN patterns count), and `shown` brought up to date. */
  private changedSinceShown(): HeightmapDirty {
    if (this.dirtyIx0 > this.dirtyIx1) return null
    const { nx, heights, shown, rowMin, rowMax, dirtyIy0, dirtyIy1 } = this
    const hb = new Uint32Array(heights.buffer, heights.byteOffset, heights.length)
    const sb = new Uint32Array(shown.buffer, shown.byteOffset, shown.length)
    const outMin = new Int32Array(dirtyIy1 - dirtyIy0 + 1).fill(nx)
    const outMax = new Int32Array(dirtyIy1 - dirtyIy0 + 1).fill(-1)
    let ix0 = Infinity, ix1 = -Infinity, iy0 = Infinity, iy1 = -Infinity
    for (let iy = dirtyIy0; iy <= dirtyIy1; iy++) {
      const lo = rowMin[iy], hi = rowMax[iy]
      if (lo > hi) continue
      const row = iy * nx
      let a = lo
      while (a <= hi && hb[row + a] === sb[row + a]) a++
      if (a > hi) continue
      let z = hi
      while (hb[row + z] === sb[row + z]) z--
      shown.set(heights.subarray(row + a, row + z + 1), row + a)
      outMin[iy - dirtyIy0] = a
      outMax[iy - dirtyIy0] = z
      if (a < ix0) ix0 = a
      if (z > ix1) ix1 = z
      if (iy < iy0) iy0 = iy
      iy1 = iy
    }
    if (ix0 > ix1) return null
    return {
      ix0, ix1, iy0, iy1,
      rowMin: outMin.subarray(iy0 - dirtyIy0, iy1 - dirtyIy0 + 1),
      rowMax: outMax.subarray(iy0 - dirtyIy0, iy1 - dirtyIy0 + 1),
    }
  }

  /** takeDirty() without forgetting. */
  peekDirty(): HeightmapDirty {
    if (this.dirtyAll) return 'all'
    if (this.dirtyIx0 > this.dirtyIx1) return null
    const { dirtyIy0: iy0, dirtyIy1: iy1 } = this
    return {
      ix0: this.dirtyIx0, ix1: this.dirtyIx1, iy0, iy1,
      rowMin: this.rowMin.slice(iy0, iy1 + 1), rowMax: this.rowMax.slice(iy0, iy1 + 1),
    }
  }

  /** Mark every cell changed: for a caller that writes `heights` directly. */
  markAllDirty(): void { this.dirtyAll = true }

  private growDirty(ix0: number, ix1: number, iy0: number, iy1: number): void {
    if (ix0 < this.dirtyIx0) this.dirtyIx0 = ix0
    if (ix1 > this.dirtyIx1) this.dirtyIx1 = ix1
    if (iy0 < this.dirtyIy0) this.dirtyIy0 = iy0
    if (iy1 > this.dirtyIy1) this.dirtyIy1 = iy1
    const { rowMin, rowMax } = this
    for (let iy = iy0; iy <= iy1; iy++) {
      if (ix0 < rowMin[iy]) rowMin[iy] = ix0
      if (ix1 > rowMax[iy]) rowMax[iy] = ix1
    }
  }

  // Carve a cylindrical footprint centred at world (wx, wy) cutting down to cutZ.
  // Only lowers material — never raises it.
  carve(wx: number, wy: number, cutZ: number, toolRadius: number): void {
    if (cutZ >= this.stockTop) return   // tool above stock, nothing to remove
    const { x0, y0, cellSize, nx, ny, stockBot, heights } = this
    const rSq = toolRadius * toolRadius
    const ix0 = Math.max(0,    Math.floor((wx - toolRadius - x0) / cellSize))
    const ix1 = Math.min(nx-1, Math.ceil ((wx + toolRadius - x0) / cellSize))
    const iy0 = Math.max(0,    Math.floor((wy - toolRadius - y0) / cellSize))
    const iy1 = Math.min(ny-1, Math.ceil ((wy + toolRadius - y0) / cellSize))
    const floorZ = Math.max(cutZ, stockBot)
    let dIx0 = Infinity, dIx1 = -Infinity, dIy0 = Infinity, dIy1 = -Infinity
    for (let iy = iy0; iy <= iy1; iy++) {
      const cy = y0 + (iy + 0.5) * cellSize
      const dy = cy - wy
      const dySq = dy * dy
      for (let ix = ix0; ix <= ix1; ix++) {
        const cx = x0 + (ix + 0.5) * cellSize
        const dx = cx - wx
        if (dx * dx + dySq <= rSq) {
          const i = iy * nx + ix
          if (floorZ < heights[i]) {
            heights[i] = floorZ
            if (ix < dIx0) dIx0 = ix
            if (ix > dIx1) dIx1 = ix
            if (iy < dIy0) dIy0 = iy
            if (iy > dIy1) dIy1 = iy
          }
        }
      }
    }
    if (dIx0 <= dIx1) this.growDirty(dIx0, dIx1, dIy0, dIy1)
  }

  // Sweep a move from (x0,y0,z0) → (x1,y1,z1), carving the cylinder along the path.
  sweepMove(
    fromX: number, fromY: number, fromZ: number,
    toX: number,   toY: number,   toZ: number,
    toolRadius: number,
  ): void {
    const dist = Math.hypot(toX - fromX, toY - fromY, toZ - fromZ)
    // Step ≤ half a cell so no cell is ever skipped
    const steps = Math.max(1, Math.ceil(dist / (this.cellSize * 0.5)))
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      this.carve(
        fromX + t * (toX - fromX),
        fromY + t * (toY - fromY),
        fromZ + t * (toZ - fromZ),
        toolRadius,
      )
    }
  }

  // Carve using a radial profile function.
  // profile(d) returns how much HIGHER than tipZ the tool body is at radial distance d.
  //   flat end mill:  profile = () => 0
  //   ball nose R:    profile = d => R - sqrt(R²-d²)   (d<=R), R (d>R)
  //   bull nose r:    profile = d => 0 (d<=Rflat), r-sqrt(r²-(d-Rflat)²) otherwise
  //   v-bit angle α:  profile = d => d / tan(α/2)
  // bodyTop(d) (optional, undercut tools) is the top of the tool body rising from
  // that bottom (toolBodyTopAtRadius). A column whose surface is above it keeps its
  // surface: the tool passes underneath, and a heightmap cannot show the void.
  // bodyResume(d) (optional, with bodyTop) is where the body starts again above
  // that gap (undercutBodyResumeAtRadius): a column taller than it is cut down to
  // it - the resumed body (a shank right over a thread tooth) sweeps that metal,
  // and only the metal in the notch stays.
  carveWithProfile(
    wx: number, wy: number, tipZ: number,
    toolRadius: number,
    profile: (d: number) => number,
    bodyTop?: (d: number) => number,
    bodyResume?: (d: number) => number,
  ): void {
    if (tipZ >= this.stockTop) return
    const { x0, y0, cellSize, nx, ny, stockBot, heights } = this
    const rSq = toolRadius * toolRadius
    const ix0 = Math.max(0,    Math.floor((wx - toolRadius - x0) / cellSize))
    const ix1 = Math.min(nx-1, Math.ceil ((wx + toolRadius - x0) / cellSize))
    const iy0 = Math.max(0,    Math.floor((wy - toolRadius - y0) / cellSize))
    const iy1 = Math.min(ny-1, Math.ceil ((wy + toolRadius - y0) / cellSize))
    let dIx0 = Infinity, dIx1 = -Infinity, dIy0 = Infinity, dIy1 = -Infinity
    for (let iy = iy0; iy <= iy1; iy++) {
      const cy = y0 + (iy + 0.5) * cellSize
      const dy = cy - wy
      const dySq = dy * dy
      for (let ix = ix0; ix <= ix1; ix++) {
        const cx = x0 + (ix + 0.5) * cellSize
        const dx = cx - wx
        const dSq = dx * dx + dySq
        if (dSq <= rSq) {
          const d = Math.sqrt(dSq)
          const floorZ = Math.max(tipZ + profile(d), stockBot)
          const i = iy * nx + ix
          if (floorZ < heights[i]) {
            const before = heights[i]
            if (bodyTop === undefined || heights[i] <= tipZ + bodyTop(d)) heights[i] = floorZ
            else if (bodyResume !== undefined) {
              const resumeZ = Math.max(tipZ + bodyResume(d), stockBot)
              if (resumeZ < heights[i]) heights[i] = resumeZ
            }
            if (heights[i] !== before) {
              if (ix < dIx0) dIx0 = ix
              if (ix > dIx1) dIx1 = ix
              if (iy < dIy0) dIy0 = iy
              if (iy > dIy1) dIy1 = iy
            }
          }
        }
      }
    }
    if (dIx0 <= dIx1) this.growDirty(dIx0, dIx1, dIy0, dIy1)
  }

  sweepMoveWithProfile(
    fromX: number, fromY: number, fromZ: number,
    toX:   number, toY:   number, toZ:   number,
    toolRadius: number,
    profile: (d: number) => number,
    bodyTop?: (d: number) => number,
    bodyResume?: (d: number) => number,
    untilT = 1,
  ): void {
    // untilT < 1 carves the move's elapsed prefix with the WHOLE move's samples up to
    // untilT, plus one at the tip. Playback re-carves the prefix every tick; sharing the
    // samples means only the cells near the tip change, so only those re-mesh and upload
    // (#1581). untilT = 1 is the whole move, as before.
    const dist = Math.hypot(toX - fromX, toY - fromY, toZ - fromZ)
    const steps = Math.max(1, Math.ceil(dist / (this.cellSize * 0.5)))
    const last = untilT >= 1 ? steps : Math.floor(untilT * steps)
    for (let i = 0; i <= last; i++) {
      const t = i / steps
      this.carveWithProfile(
        fromX + t * (toX - fromX),
        fromY + t * (toY - fromY),
        fromZ + t * (toZ - fromZ),
        toolRadius, profile, bodyTop, bodyResume,
      )
    }
    if (last < steps && last / steps < untilT) {
      this.carveWithProfile(
        fromX + untilT * (toX - fromX),
        fromY + untilT * (toY - fromY),
        fromZ + untilT * (toZ - fromZ),
        toolRadius, profile, bodyTop, bodyResume,
      )
    }
  }

  // How deep a move WOULD cut into the standing surface, without cutting it:
  // the largest (surface - tool floor) over the cells sweepMoveWithProfile would
  // lower, same sampling and same body-top rule. 0 when the move clears the
  // stock. Simulate's travel-in-stock check (travelStockContact.ts) reads it.
  // insetMm > 0 counts only cells whose centre lies at least that far inside the
  // tool's radius (a cell the tool covers whole), so a tool riding tangent to a
  // wall or to the stock's side face - or a cell that only exists because the
  // grid overhangs the stock by part of a cell - is not read as contact.
  intrusionWithProfile(
    fromX: number, fromY: number, fromZ: number,
    toX:   number, toY:   number, toZ:   number,
    toolRadius: number,
    profile: (d: number) => number,
    bodyTop?: (d: number) => number,
    bodyResume?: (d: number) => number,
    insetMm = 0,
  ): number {
    const { x0, y0, cellSize, nx, ny, stockBot, heights } = this
    const dist = Math.hypot(toX - fromX, toY - fromY, toZ - fromZ)
    const steps = Math.max(1, Math.ceil(dist / (cellSize * 0.5)))
    const reach = Math.max(0, toolRadius - insetMm)
    const rSq = reach * reach
    let worst = 0
    for (let s = 0; s <= steps; s++) {
      const t = s / steps
      const wx = fromX + t * (toX - fromX)
      const wy = fromY + t * (toY - fromY)
      const tipZ = fromZ + t * (toZ - fromZ)
      if (tipZ >= this.stockTop) continue
      const ix0 = Math.max(0,    Math.floor((wx - toolRadius - x0) / cellSize))
      const ix1 = Math.min(nx-1, Math.ceil ((wx + toolRadius - x0) / cellSize))
      const iy0 = Math.max(0,    Math.floor((wy - toolRadius - y0) / cellSize))
      const iy1 = Math.min(ny-1, Math.ceil ((wy + toolRadius - y0) / cellSize))
      for (let iy = iy0; iy <= iy1; iy++) {
        const dy = y0 + (iy + 0.5) * cellSize - wy
        const dySq = dy * dy
        for (let ix = ix0; ix <= ix1; ix++) {
          const dx = x0 + (ix + 0.5) * cellSize - wx
          const dSq = dx * dx + dySq
          if (dSq > rSq) continue
          const d = Math.sqrt(dSq)
          const h = heights[iy * nx + ix]
          let floor = Math.max(tipZ + profile(d), stockBot)
          if (bodyTop !== undefined && h > tipZ + bodyTop(d)) {
            if (bodyResume === undefined) continue
            floor = Math.max(tipZ + bodyResume(d), stockBot)
          }
          const depth = h - floor
          if (depth > worst) worst = depth
        }
      }
    }
    return worst
  }

  // Save / restore for pre-op rest-machining baseline
  snapshot(): Float32Array {
    return this.heights.slice()
  }

  /**
   * Put `snap` back. With `box` only those cells are copied (the playback prefix rollback,
   * mirroring VoxelField.restore(base, box)); without it every cell, and all are dirty.
   */
  restore(snap: Float32Array, box?: HeightmapDirty): void {
    if (box === undefined || box === 'all') {
      this.heights.set(snap)
      this.dirtyAll = true
      return
    }
    if (box === null) return
    const { nx, heights } = this
    for (let iy = box.iy0; iy <= box.iy1; iy++) {
      const lo = box.rowMin ? box.rowMin[iy - box.iy0] : box.ix0
      const hi = box.rowMax ? box.rowMax[iy - box.iy0] : box.ix1
      if (lo > hi) continue
      const a = iy * nx + lo, b = iy * nx + hi + 1
      heights.set(snap.subarray(a, b), a)
      this.growDirty(lo, hi, iy, iy)
    }
  }
}

/** Changed cells: every cell, none, or an inclusive cell-index box. rowMin/rowMax (index
 *  iy - iy0) narrow each row of the box to its dirty columns; a row with min > max is clean. */
export type HeightmapDirty = 'all' | null | {
  readonly ix0: number; readonly ix1: number; readonly iy0: number; readonly iy1: number
  readonly rowMin?: Int32Array; readonly rowMax?: Int32Array
}
