// Measurement only: locally refined stock for the acceptance oracle's I3 peak.
import { ZDexelField, removeSweep, type Box3, type LinearMove } from '../../cam3d/stock'
import { replayRemove, type ReplayCutter } from './toolpathReplay'

type LoadTile = { field: ZDexelField; mask: Uint32Array; height: number; occupiedRows: number }
const bitRange = (first: number, last: number) => first <= last ? (-1 << first) & (-1 >>> (31 - last)) : 0

/** Short-window volume uses its own local stock samples, independent of the
 * residual/travel grid. Refinement starts at the uncut box and retains every
 * physical cut (including earlier operations), never interpolated coarse tops.
 * Tiles are allocated only where a swept window reaches. There is no global
 * cell-budget coarsening of this ruler. */
export class LocalLoadReplay {
  readonly cell: number
  private readonly pitch = 32
  private readonly tilesX: number
  private readonly nx: number
  private readonly ny: number
  private readonly tiles: (LoadTile | undefined)[]
  private readonly bounds: Box3

  constructor(bounds: Box3, stepMm: number) {
    this.bounds = { ...bounds }
    if (!(stepMm > 0) || !Number.isFinite(stepMm)) throw new Error('Load step must be positive and finite')
    this.cell = stepMm / 4
    this.nx = Math.ceil((bounds.maxX - bounds.minX) / this.cell - 1e-9)
    this.ny = Math.ceil((bounds.maxY - bounds.minY) / this.cell - 1e-9)
    this.tilesX = Math.ceil(this.nx / this.pitch)
    this.tiles = new Array(this.tilesX * Math.ceil(this.ny / this.pitch))
  }

  private tile(x: number, y: number): LoadTile {
    const key = y * this.tilesX + x
    let tile = this.tiles[key]
    if (!tile) {
      const minX = this.bounds.minX + x * this.pitch * this.cell
      const minY = this.bounds.minY + y * this.pitch * this.cell
      const field = ZDexelField.fromBox({ ...this.bounds, minX, minY,
        maxX: minX + Math.min(this.pitch, this.nx - x * this.pitch) * this.cell,
        maxY: minY + Math.min(this.pitch, this.ny - y * this.pitch) * this.cell }, this.cell)
      tile = { field, mask: new Uint32Array(this.pitch), height: NaN, occupiedRows: 0 }
      this.tiles[key] = tile
    }
    return tile
  }

  /** Commit a physical sweep and return its removed mm3. Unsupported load
   * profiles can still establish stock history through the normal replay. */
  remove(move: LinearMove, cutter: ReplayCutter): number {
    if (cutter.kind === 'flat' && !cutter.undercut && move.z0 === move.z1) {
      return this.flat(move, cutter.diameter / 2)
    }
    const r = cutter.diameter / 2, size = this.pitch * this.cell
    const x0 = Math.max(0, Math.floor((Math.min(move.x0, move.x1) - r - this.bounds.minX) / size))
    const x1 = Math.min(this.tilesX - 1, Math.floor((Math.max(move.x0, move.x1) + r - this.bounds.minX) / size))
    const y0 = Math.max(0, Math.floor((Math.min(move.y0, move.y1) - r - this.bounds.minY) / size))
    const y1 = Math.min(Math.ceil(this.ny / this.pitch) - 1, Math.floor((Math.max(move.y0, move.y1) + r - this.bounds.minY) / size))
    let volume = 0
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const local = this.tile(x, y), tile = local.field
      local.height = NaN
      if ((cutter.kind === 'flat' || cutter.kind === 'ball') && !cutter.undercut) {
        volume += removeSweep(tile, move, cutter).removedVolumeMm3
      } else replayRemove(tile, move, cutter)
    }
    return volume
  }

  /** Build literal occupancy at this stored height once per tile and level.
   * Generic profile/ramp writes invalidate it. Row bits are cleared only after
   * the corresponding fine columns have actually been lowered. */
  private activate(local: LoadTile, height: number): void {
    if (local.height === height) return
    const f = local.field
    let occupied = 0
    for (let row = 0; row < f.ny; row++) {
      let mask = 0
      for (let k = 0; k < f.nx; k++) if (f.top[row * f.nx + k] > height) mask |= 1 << k
      local.mask[row] = mask
      if (mask) occupied |= 1 << row
    }
    local.height = height; local.occupiedRows = occupied
  }

  // Intersect the swept capsule with fine rows only in tiles/rows that still
  // contain stock above this cut. Empty tiles skip the geometry as well as the
  // column scan. The masks are an index of literal tops, never clearance credit.
  private flat(m: LinearMove, r: number): number {
    const { cell, bounds, pitch } = this, dx = m.x1 - m.x0, dy = m.y1 - m.y0
    const length = Math.hypot(dx, dy), r2 = r * r, size = pitch * cell
    const j0 = Math.max(0, Math.ceil((Math.min(m.y0, m.y1) - r - bounds.minY) / cell - .5))
    const j1 = Math.min(this.ny - 1, Math.floor((Math.max(m.y0, m.y1) + r - bounds.minY) / cell - .5))
    const x0 = Math.max(0, Math.floor((Math.min(m.x0, m.x1) - r - bounds.minX) / size))
    const x1 = Math.min(this.tilesX - 1, Math.floor((Math.max(m.x0, m.x1) + r - bounds.minX) / size))
    const next = Math.fround(Math.max(Math.fround(bounds.minZ), m.z0))
    const ox = length ? -r * dy / length : 0, oy = length ? r * dx / length : 0
    let removed = 0
    for (let ty = Math.floor(j0 / pitch); ty <= Math.floor(j1 / pitch); ty++) {
      const rowRange = bitRange(Math.max(0, j0 - ty * pitch), Math.min(pitch - 1, j1 - ty * pitch))
      for (let tx = x0; tx <= x1; tx++) {
        const local = this.tile(tx, ty), f = local.field
        this.activate(local, next)
        let rows = local.occupiedRows & rowRange
        while (rows) {
          const row = 31 - Math.clz32(rows & -rows), base = row * f.nx
          rows &= rows - 1
          const y = bounds.minY + (ty * pitch + row + .5) * cell, ya = y - m.y0, yb = y - m.y1
          let lo = Infinity, hi = -Infinity
          const a2 = r2 - ya * ya, b2 = r2 - yb * yb
          if (a2 >= 0) { const span = Math.sqrt(a2); lo = m.x0 - span; hi = m.x0 + span }
          if (b2 >= 0) { const span = Math.sqrt(b2); lo = Math.min(lo, m.x1 - span); hi = Math.max(hi, m.x1 + span) }
          if (dy !== 0) {
            const t = (ya - oy) / dy, u = (ya + oy) / dy
            if (t >= 0 && t <= 1) { const x = m.x0 + t * dx + ox; lo = Math.min(lo, x); hi = Math.max(hi, x) }
            if (u >= 0 && u <= 1) { const x = m.x0 + u * dx - ox; lo = Math.min(lo, x); hi = Math.max(hi, x) }
          }
          const first = Math.max(0, Math.ceil((lo - bounds.minX) / cell - .5) - tx * pitch)
          const last = Math.min(f.nx - 1, Math.floor((hi - bounds.minX) / cell - .5) - tx * pitch)
          const coverage = bitRange(first, last)
          let bits = local.mask[row] & coverage
          while (bits) {
            const k = 31 - Math.clz32(bits & -bits), c = base + k
            removed += f.top[c] - next; f.top[c] = next
            bits &= bits - 1
          }
          local.mask[row] &= ~coverage
          if (!local.mask[row]) local.occupiedRows &= ~(1 << row)
        }
      }
    }
    return removed * cell * cell
  }
}
