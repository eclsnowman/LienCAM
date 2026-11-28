import { sameFrame, type FrameRef } from '../geometry/coordinateFrames'
import type { StockSurface } from '../cam/operationStockAuthority'

export type DeviationKind = 'gouge' | 'residual' | 'match' | 'possible-residual' | 'unknown'
export interface TargetSurface {
  readonly frame: FrameRef<'world'>
  /** Highest intended triangle intersection in world mm; null where nothing is
   * intended (outside the footprint). WO-3096: bounded stock there is excess. */
  topAt(x: number, y: number): number | null
  /** WO-3345: the same hit with how far the true surface may lie above and
   * below that facet (its chord error, one-sided: a chord sits inside a convex
   * curve, outside a concave one). 0 on planar facets. Absent: exact surface. */
  sampleAt?(x: number, y: number): { readonly z: number; readonly aboveMm: number; readonly belowMm: number } | null
  /** WO-3345: the mesh's largest chord error, the XY radius of the window. */
  readonly chordToleranceMm?: number
}
/** WO-3345: how far below and above the cell's target the true surface may lie. */
export interface DeviationWindow { readonly belowMm: number; readonly aboveMm: number }
export interface DeviationCell {
  readonly x: number; readonly y: number; readonly width: number; readonly height: number
  readonly stockZ: number; readonly targetZ: number | null
  /** Signed upper bound: positive = possible excess; negative = missing. */
  readonly upperMm: number | null
  readonly lowerMm: number | null
  readonly kind: DeviationKind
  /** Straight down it reads more than the tolerance below the part, yet it is
   * no gouge: the part lies within tolerance beside it (the sideways rule) or
   * within its facets' chord window. On a steep flank the drop is not stock left. */
  readonly cleared?: true
}
/** WO-3297: the least stock left above the intended surface, over the cells that have one and a
 * known upper bound (negative when the stock is cut below it); null when no cell qualifies.
 * A cleared cell is left out: its straight-down height on a steep flank is not stock
 * left (11-27, knob end check: -10.99 mm with no gouge). Every gouge still counts. */
export function minRemainingMm(result: Pick<DeviationResult, 'cells'>): number | null {
  let least: number | null = null
  for (const cell of result.cells) {
    if (cell.targetZ === null || cell.upperMm === null || cell.cleared) continue
    if (least === null || cell.upperMm < least) least = cell.upperMm
  }
  return least
}
export interface DeviationResult {
  readonly frame: FrameRef<'world'>
  readonly cells: readonly DeviationCell[]
  readonly counts: Readonly<Record<DeviationKind, number>>
  /** WO-3096: plan area per class (mm^2) and the material volume (mm^3) the
   * signed distance encloses: excess above the part, gouge cut into it. */
  readonly areas: Readonly<Record<DeviationKind, number>>
  readonly volumes: Readonly<{ residual: number; gouge: number }>
  readonly cellMm: number
  readonly sourceCellMm: number
  readonly elapsedMs: number
  readonly estimatedBytes: number
}
/** Interval control fixtures may supply bounded material evidence. The live
 * authority currently supplies null, never a guessed bound from sampling. */
export type ComparisonSurface = Omit<StockSurface, 'quality' | 'token'> & {
  /** Present on an authority surface; a point-sampled surface has none. */
  readonly token?: StockSurface['token']
  readonly quality: Omit<StockSurface['quality'], 'maxVerticalOverRetentionMm' | 'capability'> & {
    /** WO-3096: 'point-sample-v1' is exact at each sample within its bound. */
    readonly capability: StockSurface['quality']['capability'] | 'point-sample-v1'
    readonly maxVerticalOverRetentionMm: number | null
  }
}
/** WO-3345: a gouge is below the window's lowest part height, a residual above
 * its highest; with no window (exact or planar target) both are the cell's own. */
export function classifyDeviation(upper: number, overRetention: number | null, toleranceMm: number, coarse = false,
  window: DeviationWindow = { belowMm: 0, aboveMm: 0 }): DeviationKind {
  const below = toleranceMm + window.belowMm, above = toleranceMm + window.aboveMm
  if (upper < -below) return 'gouge'
  if (overRetention === null || coarse) return upper > above ? 'possible-residual' : 'unknown'
  if (upper - overRetention > above) return 'residual'
  if (upper <= above && upper - overRetention >= -below) return 'match'
  return 'unknown'
}

const WINDOW_DIRECTIONS = Array.from({ length: 8 }, (_, k) => [Math.cos(k * Math.PI / 4), Math.sin(k * Math.PI / 4)] as const)
/** WO-3345 (after the SolidCraft ivisaf CAM fork's `deviations_within`, MIT): on
 * a facet with chord error the true surface lies within that error of the mesh,
 * so the cell is compared with the part's lowest and highest heights over a disc
 * of the mesh's chord tolerance around it (bounded by the cell, so a coarse mesh
 * on a fine grid stays a local window), widened by those facets' own chord
 * error, on the side the curve puts it: over a dome the true surface is above
 * the facets, never below, so an overcut there still reads as a gouge. Stock
 * and target are sampled at the same point, so the window is that disc, not
 * whole neighbouring cells: a one-cell window would hide a real overcut on any
 * flank steeper than overcut/cell. Only curved facets join the window; a planar
 * floor or wall is the part exactly and compares as before. */
export function sampleTarget(target: TargetSurface, x: number, y: number, cellMm: number): { z: number | null; window: DeviationWindow } {
  const none = { belowMm: 0, aboveMm: 0 }
  const tolerance = target.chordToleranceMm ?? 0
  if (!target.sampleAt || !(tolerance > 0)) return { z: target.topAt(x, y), window: none }
  const centre = target.sampleAt(x, y)
  if (centre === null) return { z: null, window: none }
  const radius = Math.min(cellMm, tolerance)
  let lo = centre.z, hi = centre.z, above = centre.aboveMm, below = centre.belowMm
  for (const [dx, dy] of WINDOW_DIRECTIONS) {
    const hit = target.sampleAt(x + dx * radius, y + dy * radius)
    if (hit === null || !Number.isFinite(hit.z)) continue
    if (hit.aboveMm > 0) { hi = Math.max(hi, hit.z); above = Math.max(above, hit.aboveMm) }
    if (hit.belowMm > 0) { lo = Math.min(lo, hit.z); below = Math.max(below, hit.belowMm) }
  }
  return { z: centre.z, window: { belowMm: below > 0 ? centre.z - lo + below : 0, aboveMm: above > 0 ? hi - centre.z + above : 0 } }
}

const SIDEWAYS_DIRECTIONS = Array.from({ length: 16 }, (_, k) => [Math.cos(k * Math.PI / 8), Math.sin(k * Math.PI / 8)] as const)
/** The tolerance is a distance from the part surface, not a height. On a steep
 * flank a cutter brushing the wall by microns lowers the stock tenths of a mm
 * below the part straight down (knob waterline, 11-13: 0.003 mm sideways read
 * as 0.7 mm). If within `reachMm` sideways the part's true top (the facet plus
 * its chord allowance) stands no higher than the stock, or there is no part,
 * the surface crosses the stock height within that
 * distance, so the stock point is within it of the part: not a gouge. A probe
 * that misses such a point only keeps the cell red: it cannot hide a gouge. */
function nearSurfaceSideways(target: TargetSurface, x: number, y: number, stockZ: number, reachMm: number): boolean {
  return sidewaysClearZ(target, x, y, reachMm) <= stockZ
}
/** LATER-13: the sideways rule as a height. Stock at or above it is within `reachMm` of the
 * part sideways (nearSurfaceSideways true); -Infinity when a probe misses the part, which
 * clears any height. One rule for the end check and the live part map. */
export function sidewaysClearZ(target: TargetSurface, x: number, y: number, reachMm: number): number {
  let least = Infinity
  for (const step of [0.25, 0.5, 0.75, 1]) {
    for (const [dx, dy] of SIDEWAYS_DIRECTIONS) {
      const px = x + dx * reachMm * step, py = y + dy * reachMm * step
      // On a curved facet the true surface may stand up to its chord allowance above it.
      const hit = target.sampleAt ? target.sampleAt(px, py) : null
      const z = target.sampleAt ? (hit === null ? null : hit.z + hit.aboveMm) : target.topAt(px, py)
      if (z === null || !Number.isFinite(z)) return -Infinity
      if (z < least) least = z
    }
  }
  return least
}

/** At most 65,536 display cells. Coarse blocks take the MAX stock envelope;
 * they can lose gouge evidence but cannot invent it. Yield to cancel/input
 * edits between chunks; no comparison work belongs to playback frames. */
export async function compareDeviation(stock: ComparisonSurface, target: TargetSurface,
  options: { toleranceMm: number; maxCellMm: number; signal?: AbortSignal; maxCells?: number; maxMs?: number
    /** WO-3096: fraction of rows compared, 0..1. */
    onProgress?(fraction: number): void },
): Promise<DeviationResult> {
  const start = performance.now()
  const { toleranceMm, maxCellMm, signal } = options
  const budget = options.maxCells ?? 65_536
  if (!sameFrame(stock.frame, target.frame)) throw new Error('Intended geometry and stock frame mismatch.')
  if (!Number.isFinite(toleranceMm) || toleranceMm < 0 || !Number.isFinite(maxCellMm) || maxCellMm <= 0 ||
      !Number.isSafeInteger(budget) || budget < 1 || budget > 65_536) throw new Error('Invalid comparison resolution or tolerance.')
  if (stock.topZ.length !== stock.nx * stock.ny || stock.cellMm <= 0) throw new Error('Invalid stock surface.')
  const check = () => {
    signal?.throwIfAborted()
    if (performance.now() - start > (options.maxMs ?? 3000)) throw new Error('Comparison exceeded its 3 s time budget; use a smaller target.')
  }
  let stride = Math.max(1, Math.ceil(Math.sqrt(stock.nx * stock.ny / budget)))
  while (Math.ceil(stock.nx / stride) * Math.ceil(stock.ny / stride) > budget) stride++
  const cells: DeviationCell[] = []
  const counts: Record<DeviationKind, number> = { gouge: 0, residual: 0, match: 0, 'possible-residual': 0, unknown: 0 }
  const areas: Record<DeviationKind, number> = { gouge: 0, residual: 0, match: 0, 'possible-residual': 0, unknown: 0 }
  const volumes = { residual: 0, gouge: 0 }
  for (let j = 0; j < stock.ny; j += stride) {
    check()
    options.onProgress?.(j / stock.ny)
    for (let i = 0; i < stock.nx; i += stride) {
      if (cells.length >= budget) throw new Error('Comparison cell budget exceeded.')
      const x = stock.bounds.minX + i * stock.cellMm, y = stock.bounds.minY + j * stock.cellMm
      const width = Math.min(stride * stock.cellMm, stock.bounds.maxX - x)
      const height = Math.min(stride * stock.cellMm, stock.bounds.maxY - y)
      let stockZ = -Infinity
      for (let b = j; b < Math.min(stock.ny, j + stride); b++) for (let a = i; a < Math.min(stock.nx, i + stride); a++) {
        stockZ = Math.max(stockZ, stock.topZ[b * stock.nx + a])
      }
      const { z, window } = sampleTarget(target, x + width / 2, y + height / 2, stride * stock.cellMm)
      const targetZ = z !== null && Number.isFinite(z) ? z : null
      const bound = stock.quality.maxVerticalOverRetentionMm
      // WO-3096 (architect 2026-10-23, the owner's reference-comparison-1.png): with
      // bounded stock samples, material left where nothing is intended is
      // excess, measured down to the stock bottom; cut through, it is within
      // tolerance. An unbounded envelope proves no material there: unknown.
      const floorZ = targetZ ?? (bound !== null ? stock.bounds.minZ : null)
      const upperMm = floorZ !== null && Number.isFinite(stockZ) ? stockZ - floorZ : null
      let kind = upperMm === null ? 'unknown' : classifyDeviation(upperMm, bound, toleranceMm, stride * stock.cellMm > maxCellMm, targetZ === null ? undefined : window)
      if (kind === 'gouge' && targetZ !== null && nearSurfaceSideways(target, x + width / 2, y + height / 2, stockZ, toleranceMm)) kind = 'match'
      const cleared = kind !== 'gouge' && targetZ !== null && upperMm !== null && upperMm < -toleranceMm
      const lowerMm = upperMm !== null && bound !== null ? upperMm - bound : null
      counts[kind]++
      areas[kind] += width * height
      if ((kind === 'residual' || kind === 'gouge') && upperMm !== null) volumes[kind] += width * height * Math.abs(upperMm)
      cells.push(Object.freeze({ x, y, width, height, stockZ, targetZ, upperMm, lowerMm, kind, ...(cleared ? { cleared: true as const } : {}) }))
      if (cells.length % 256 === 0) { check(); await new Promise<void>(resolve => setTimeout(resolve, 0)) }
    }
  }
  check()
  return Object.freeze({ frame: stock.frame, cells: Object.freeze(cells), counts: Object.freeze(counts),
    areas: Object.freeze(areas), volumes: Object.freeze(volumes),
    cellMm: stride * stock.cellMm, sourceCellMm: stock.cellMm, elapsedMs: performance.now() - start,
    estimatedBytes: cells.length * 640 + stock.topZ.length * 8 })
}

export interface FinalStockDomain {
  readonly authority: import('../cam/operationStockAuthority').OperationStockAuthority
  readonly frame: FrameRef<'world'>
  readonly finalOperationId: string
}
/** The adapter owns the canonical end boundary, including the last enabled
 * operation. The viewer must never replace it with last-op.id (before-last). */
export function readFinalStockSurface(domain: FinalStockDomain) {
  const read = domain.authority.readBefore({ beforeOperationId: domain.finalOperationId,
    frame: domain.frame, maxCellMm: Number.MAX_VALUE })
  if (read.status !== 'ready') return read
  const exported = domain.authority.exportSurface(read.token)
  return exported.status === 'ready' ? exported : { status: 'unavailable' as const, reason: exported.reason }
}
