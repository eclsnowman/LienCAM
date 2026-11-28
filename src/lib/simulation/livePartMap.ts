// LATER-13 row A (plan docs/planning/proposals/LATER-13-LIVE-DEVIATION.md): the part map the
// sim engines read while Simulate plays, so the stock can be coloured stock left / at part /
// gouge as it is cut. Built once, before play, on the sim engine's own XY grid; playback only
// compares a cell's height with two numbers. No new rules: each cell's thresholds are the end
// check's own (compareDeviation: classifyDeviation + the chord window + the sideways rule),
// rewritten as heights.
import { sampleTarget, sidewaysClearZ, type TargetSurface } from './deviationComparison'

/** The sim engine's grid: cell (i, j) is centred on (x0 + (i + 0.5) cellMm, y0 + (j + 0.5) cellMm),
 * index j * nx + i, as HeightmapSimulator samples it. */
export interface LivePartMapGrid {
  readonly x0: number; readonly y0: number; readonly cellMm: number
  readonly nx: number; readonly ny: number
  /** The stock's bottom: outside the part, material above it is stock left (WO-3096). */
  readonly stockBottomZ: number
}
export interface LivePartMap {
  readonly grid: LivePartMapGrid
  readonly toleranceMm: number
  /** Stock below this is a gouge. min(part - tol - chord window below, the sideways rule's
   * height); -Infinity where a sideways probe misses the part (never a gouge there). */
  readonly gougeBelowZ: Float64Array
  /** Stock above this is stock left: part + tol + chord window above; stock bottom + tol outside. */
  readonly residualAboveZ: Float64Array
  /** What stock left is measured from: the part's top, or the stock bottom outside it. */
  readonly floorZ: Float64Array
  /** 1 where the part lies under the cell centre. */
  readonly inPart: Uint8Array
  readonly elapsedMs: number
}
export type LiveDeviationKind = 'gouge' | 'residual' | 'match'

/** The cell's class at stock height z: the end check's three classes for exact stock. */
export function liveDeviationKind(map: LivePartMap, index: number, z: number): LiveDeviationKind {
  return z < map.gougeBelowZ[index] ? 'gouge' : z > map.residualAboveZ[index] ? 'residual' : 'match'
}
/** #2513: a part cell that reads more than the tolerance below the part straight down yet is
 * no gouge (the sideways rule or the chord window cleared it): a steep flank, not a cut-in. */
export function liveCleared(map: LivePartMap, index: number, z: number): boolean {
  return map.inPart[index] === 1 && z >= map.gougeBelowZ[index] && z < map.floorZ[index] - map.toleranceMm
}
/** The least stock left over the part (negative = cut in), leaving out cleared flank cells as
 * minRemainingMm does after #2513; null when no cell is on the part. `heights` is the sim's. */
export function liveMinRemainingMm(map: LivePartMap, heights: ArrayLike<number>): number | null {
  let least: number | null = null
  for (let k = 0; k < map.inPart.length; k++) {
    if (!map.inPart[k]) continue
    const z = heights[k]
    if (!Number.isFinite(z) || liveCleared(map, k, z)) continue
    const left = z - map.floorZ[k]
    if (least === null || left < least) least = left
  }
  return least
}

export interface LivePartMapOptions {
  readonly toleranceMm: number
  readonly signal?: AbortSignal
  /** Yield to the frame loop after this long (ms) of work; default 8. */
  readonly sliceMs?: number
  onProgress?(fraction: number): void
}

/** Build the map in slices, yielding between them so playback and input never wait on it;
 * an abort stops it at the next cell row. Same target the end check loads (deviationTarget). */
export async function buildLivePartMap(target: TargetSurface, grid: LivePartMapGrid, options: LivePartMapOptions): Promise<LivePartMap> {
  const start = performance.now()
  const { toleranceMm, signal } = options
  const { x0, y0, cellMm, nx, ny, stockBottomZ } = grid
  if (!Number.isFinite(toleranceMm) || toleranceMm < 0) throw new Error('Invalid comparison tolerance.')
  if (!Number.isSafeInteger(nx) || !Number.isSafeInteger(ny) || nx < 1 || ny < 1 || !(cellMm > 0) ||
      ![x0, y0, stockBottomZ].every(Number.isFinite)) throw new Error('Invalid simulation grid.')
  const count = nx * ny, sliceMs = options.sliceMs ?? 8
  const gougeBelowZ = new Float64Array(count), residualAboveZ = new Float64Array(count)
  const floorZ = new Float64Array(count), inPart = new Uint8Array(count)
  let sliceStart = performance.now()
  for (let j = 0; j < ny; j++) {
    signal?.throwIfAborted()
    if (performance.now() - sliceStart > sliceMs) {
      options.onProgress?.(j / ny)
      await new Promise<void>(resolve => setTimeout(resolve, 0))
      signal?.throwIfAborted()
      sliceStart = performance.now()
    }
    const y = y0 + (j + 0.5) * cellMm
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i, x = x0 + (i + 0.5) * cellMm
      const { z, window } = sampleTarget(target, x, y, cellMm)
      if (z === null || !Number.isFinite(z)) {
        // WO-3096: no part here; the stock is measured down to its bottom, no window, no sideways rule.
        floorZ[k] = stockBottomZ
        gougeBelowZ[k] = stockBottomZ - toleranceMm
        residualAboveZ[k] = stockBottomZ + toleranceMm
        continue
      }
      inPart[k] = 1
      floorZ[k] = z
      gougeBelowZ[k] = Math.min(z - toleranceMm - window.belowMm, sidewaysClearZ(target, x, y, toleranceMm))
      residualAboveZ[k] = z + toleranceMm + window.aboveMm
    }
  }
  signal?.throwIfAborted()
  options.onProgress?.(1)
  return Object.freeze({ grid: Object.freeze({ ...grid }), toleranceMm, gougeBelowZ, residualAboveZ, floorZ, inPart,
    elapsedMs: performance.now() - start })
}
