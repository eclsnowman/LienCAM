import { ADAPTIVE_3D_ACTIVE } from '../../kernel/ops/adaptive/mode'
// P1-T2 (spec T2): the stock a worker hands the shared load-feed pass (src/kernel/estimators/loadFeed.ts).
// The operation's remaining stock (or its stock block when nothing ran before it), measured with
// the scorecard's own flat-cutter engagement (radialEngagement: the occupied leading rim against
// the stock columns, less every earlier sweep tested exactly), so the pass and the T2 check agree.
// Only the sweep lookup differs: small XY bins sorted by lowest Z skip sweeps above the rim.
import { ZDexelField, removeSweep, type LinearMove } from '../../cam3d/stock'
import { radialEngagement } from '../analysis/toolpathEngagement'
import type { StockState } from './stockState'
import type { ToolpathStockBlock } from './types'
import type { ChipProbe } from '../../kernel/estimators/chipFeed'
import { estimateProgrammedCut } from '../../kernel/estimators/cuttingLoad'

/** Families whose normal cut is their stepover (the scorecard's T2 set, less Adaptive 3D,
 *  which plans outside this worker). */
export const LOAD_FEED_REQUESTS = new Set(['COMPUTE_ADAPTIVE_CLEARING', 'COMPUTE_POCKET', 'COMPUTE_FACE'])

/** The scorecard's grid and sample spacing (toolpathQuality: sampleMm = min(0.5, cell), cell 0.25). */
export const PROBE_CELL_MM = 0.25
const EPS = 0.05

export function loadFeedProbe(diameter: number, remaining: StockState | undefined, block: ToolpathStockBlock | undefined) {
  const field = remaining && remaining.topZ.length === remaining.nx * remaining.ny
    ? ZDexelField.fromColumnTops({ originX: remaining.bounds.minX, originY: remaining.bounds.minY,
      nx: remaining.nx, ny: remaining.ny, cell: remaining.resolutionMm }, remaining.topZ, remaining.bottomZ)
    : block
      ? ZDexelField.fromBox({ minX: block.min.x, minY: block.min.y, minZ: block.min.z, maxX: block.max.x, maxY: block.max.y, maxZ: block.max.z }, PROBE_CELL_MM)
      : null
  return field ? loadFeedProbeOnField(field, diameter) : null
}

/** The probe on a stock field the caller already holds (the 3D worker's starting stock). The
 *  field is only read; removal is kept beside it. */
export function loadFeedProbeOnField(field: ZDexelField, diameter: number, adaptive3d = false) {
  if (adaptive3d && ADAPTIVE_3D_ACTIVE && LOAD_FEED_ON_FIELD) return loadFeedProbeOnCarvedField(field, diameter)
  // The sweep index is exact for every flat-cutter family. Skip higher cuts
  // before the continuous rim proof, and reuse each sweep's fixed geometry.
  const R = diameter / 2, bin = Math.max(PROBE_CELL_MM * 2, R / 2)
  const lookup = new LoadFeedSweepLookup(R, bin)
  const covers = (s: LinearMove, x: number, y: number, z: number, geometry: SweepGeometry): boolean => {
    // Lowest Z was checked by the index. Cache only query-independent arithmetic;
    // the continuous intersection and linear tip-Z test below are unchanged.
    const { dx, dy, dz, A } = geometry
    const ux = s.x0 - x, uy = s.y0 - y
    const C = ux * ux + uy * uy - R * R
    if (A === 0) return C <= 0
    const B = 2 * (ux * dx + uy * dy), disc = B * B - 4 * A * C
    if (disc < 0) return false
    const root = Math.sqrt(disc)
    const lo = Math.max(0, (-B - root) / (2 * A)), hi = Math.min(1, (-B + root) / (2 * A))
    return lo <= hi && s.z0 + dz * (dz >= 0 ? lo : hi) <= z + EPS
  }
  const cleared = (x: number, y: number, z: number) => lookup.some(x, y, z, covers)
  const cutter = { kind: 'flat' as const, diameter }
  return {
    sampleMm: Math.min(0.5, PROBE_CELL_MM),
    measure: (x: number, y: number, z: number, dx: number, dy: number) => radialEngagement(field, x, y, z, dx, dy, cutter, cleared),
    remove: (a: Point, b: Point) => lookup.remove(a, b),
  }
}

type SweepGeometry = { dx: number; dy: number; dz: number; A: number }
type SweepLevel = { z: number; ids: number[] }
type SweepBin = { levels: SweepLevel[]; queryZ: number; queryEnd: number }

type Point = { x: number; y: number; z: number }

/** XY bins sorted by each sweep's lowest tip Z. A rim query binary-searches past all
 * higher levels, then applies the original continuous sweep test to eligible entries.
 * Only the last sweep can extend, so only its bin membership needs to be retained. */
export class LoadFeedSweepLookup {
  private readonly sweeps: LinearMove[] = []
  private readonly lowZ: number[] = []
  private readonly geometry: SweepGeometry[] = []
  private readonly bins = new Map<number, SweepBin>()
  private readonly lastBins = new Set<number>()
  private readonly radius: number
  private readonly bin: number
  constructor(radius: number, bin: number) { this.radius = radius; this.bin = bin }
  private key(i: number, j: number) { return i * 1_000_003 + j }
  private end(list: readonly SweepLevel[], z: number): number {
    let lo = 0, hi = list.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (list[mid].z <= z) lo = mid + 1; else hi = mid
    }
    return lo
  }
  private insert(bin: SweepBin, id: number, low: number) {
    const list = bin.levels
    bin.queryZ = NaN
    const end = this.end(list, low)
    if (end > 0 && list[end - 1].z === low) list[end - 1].ids.push(id)
    else list.splice(end, 0, { z: low, ids: [id] })
  }
  some(x: number, y: number, z: number, test: (s: LinearMove, x: number, y: number, z: number, geometry: SweepGeometry) => boolean): boolean {
    const bin = this.bins.get(this.key(Math.floor(x / this.bin), Math.floor(y / this.bin)))
    if (!bin) return false
    const list = bin.levels
    // Adjacent rim rays usually query the same bin and height. Cache only the
    // eligible prefix; every insertion/extension invalidates it.
    if (bin.queryZ !== z) { bin.queryZ = z; bin.queryEnd = this.end(list, z + EPS) }
    for (let k = bin.queryEnd - 1; k >= 0; k--) {
      const ids = list[k].ids
      for (let j = ids.length - 1; j >= 0; j--)
        if (test(this.sweeps[ids[j]], x, y, z, this.geometry[ids[j]])) return true
    }
    return false
  }
  remove(a: Point, b: Point): void {
    const R = this.radius, bin = this.bin
    // The next sample of one straight move continues the last sweep: extend it (the same swept
    // volume and linear tip Z) instead of adding a piece, so bins hold one sweep per move.
    const last = this.sweeps[this.sweeps.length - 1]
    let id = this.sweeps.length
    if (last && last.x1 === a.x && last.y1 === a.y && last.z1 === a.z) {
      const ux = last.x1 - last.x0, uy = last.y1 - last.y0, uz = last.z1 - last.z0
      const vx = b.x - a.x, vy = b.y - a.y, vz = b.z - a.z
      const cross = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
      if (ux * vx + uy * vy + uz * vz > 0 && cross <= 1e-12 * Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz)) {
        id = this.sweeps.length - 1
        last.x1 = b.x; last.y1 = b.y; last.z1 = b.z
        const low = Math.min(last.z0, last.z1)
        if (low < this.lowZ[id]) {
          // A descending extension changes the lookup in ALL earlier XY bins, too.
          for (const k of this.lastBins) {
            const target = this.bins.get(k)!
            const list = target.levels
            const level = this.end(list, this.lowZ[id]) - 1
            const ids = list[level].ids
            ids.splice(ids.indexOf(id), 1)
            if (!ids.length) list.splice(level, 1)
            this.insert(target, id, low)
          }
          this.lowZ[id] = low
        }
      }
    }
    if (id === this.sweeps.length) {
      this.sweeps.push({ x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z })
      this.lowZ.push(Math.min(a.z, b.z))
      this.lastBins.clear()
    }
    const sweep = this.sweeps[id]
    const dx = sweep.x1 - sweep.x0, dy = sweep.y1 - sweep.y0, dz = sweep.z1 - sweep.z0
    this.geometry[id] = { dx, dy, dz, A: dx * dx + dy * dy }
    for (let j = Math.floor((Math.min(a.y, b.y) - R) / bin); j <= Math.floor((Math.max(a.y, b.y) + R) / bin); j++)
      for (let i = Math.floor((Math.min(a.x, b.x) - R) / bin); i <= Math.floor((Math.max(a.x, b.x) + R) / bin); i++) {
        const k = this.key(i, j)
        if (this.lastBins.has(k)) continue
        this.lastBins.add(k)
        const target = this.bins.get(k)
        if (!target) this.bins.set(k, { levels: [{ z: this.lowZ[id], ids: [id] }], queryZ: NaN, queryEnd: 0 })
        else this.insert(target, id, this.lowZ[id])
      }
  }
}

// Pack v4 M5 (serial tail), opt-in until graded (build with VITE_LOAD_FEED_STOCK=field): read the engagement
// off a stock field that is carved as the path advances, instead of asking every earlier sweep near each rim
// ray. The sweep history grows with every level and pass (tray rough: about 110 s of one core in the feed
// pass); the field answers each ray with one column read.
const LOAD_FEED_ON_FIELD = import.meta.env.VITE_LOAD_FEED_STOCK === 'field'

/** The carved field's cell. Fine, because the rim is read one cell diagonal past the cutter (see below). */
const CARVED_CELL_MM = 0.125

function loadFeedProbeOnCarvedField(field: ZDexelField, diameter: number) {
  // A finer copy of the starting stock, column for column (nearest column of the source).
  const nx = Math.ceil(field.nx * field.cell / CARVED_CELL_MM), ny = Math.ceil(field.ny * field.cell / CARVED_CELL_MM)
  const tops = new Float32Array(nx * ny)
  for (let j = 0; j < ny; j++) {
    const sj = Math.min(field.ny - 1, Math.floor((j + 0.5) * CARVED_CELL_MM / field.cell))
    for (let i = 0; i < nx; i++) tops[j * nx + i] = field.top[sj * field.nx + Math.min(field.nx - 1, Math.floor((i + 0.5) * CARVED_CELL_MM / field.cell))]
  }
  const carved = ZDexelField.fromColumnTops({ originX: field.originX, originY: field.originY, nx, ny, cell: CARVED_CELL_MM }, tops, field.bottom[0])
  const cutter = { kind: 'flat' as const, diameter }
  // The cutter's own disc has emptied every column whose centre it covers, and a rim point shares a
  // column with points inside the disc. Read half a cell diagonal further out, so the answer is the
  // stock just ahead of the rim and never the cutter's own imprint (0.09 mm at this cell).
  const rimOffset = CARVED_CELL_MM * Math.SQRT1_2 + 1e-6
  return {
    sampleMm: Math.min(0.5, PROBE_CELL_MM),
    measure: (x: number, y: number, z: number, dx: number, dy: number) => radialEngagement(carved, x, y, z, dx, dy, cutter, undefined, rimOffset),
    remove: (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => {
      removeSweep(carved, { x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z }, cutter, 'analytic')
    },
  }
}

/** Spec FD9/FD10 (DRAFT): the flat cutter's chip from the same engagement the load pass reads,
 *  h = fz x Kr(ae/D) at the widest sample of the move. A move with no sideways travel cuts with its
 *  end: its chip is fz. Nothing engaged is air (null). */
export function chipProbeOnLoadProbe(probe: NonNullable<ReturnType<typeof loadFeedProbe>>, diameter: number): ChipProbe {
  return {
    chip: (a, b, fz) => {
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy)
      if (len === 0) return fz
      const n = Math.max(1, Math.ceil(len / probe.sampleMm))
      let width = 0
      for (let k = 0; k < n; k++) {
        const t = k / n
        width = Math.max(width, probe.measure(a.x + dx * t, a.y + dy * t, a.z + (b.z - a.z) * t, dx, dy))
      }
      if (!(width > 1e-9)) return null
      // The flat model's chip (kernel estimateProgrammedCut): fz x the radial thinning factor.
      const h = estimateProgrammedCut({ toolType: 'flat_end_mill', diameterMm: diameter, flutes: 1, rpm: 1, feedMmMin: fz, axialDepthMm: 0, radialDepthMm: Math.min(width, diameter) }).maxChipMm
      return h.status === 'available' ? h.value : fz
    },
    remove: (a, b) => probe.remove(a, b),
  }
}
