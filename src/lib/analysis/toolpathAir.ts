import type { ToolpathMove } from '../../types'
import { removeSweep, type LinearMove, type ZDexelField } from '../../cam3d/stock'
import { sampleArcMovesForLinearConsumers } from '../cam/toolpathArcSampling'
import { isReplayTravel, replayRemove, type ReplayCutter } from './toolpathReplay'

export interface AirAttribution {
  method: 'collinear-stock-replay-v1'
  engagedLengthMm: number
  airLengthMm: number
}

function removesStock(field: ZDexelField, segment: LinearMove, cutter: ReplayCutter): boolean {
  // The clearance query uses the lowest tip over a ramp: a conservative safety
  // bound, not physical engagement. Use actual continuous envelope removal.
  // Its volume is the STORED Float32 top delta, so a recut earns no engagement
  // from roundoff and a shallow skim needs no contact-depth threshold.
  if (!cutter.undercut && cutter.kind !== 'vbit') {
    return removeSweep(field, segment, cutter, 'analytic').removedVolumeMm3 > 0
  }
  // Cone and undercut replays expose no volume result. Read their finite swept
  // window before/after the same profile removal, including tooth/neck bands.
  const radius = cutter.diameter / 2
  const i0 = Math.max(0, Math.floor((Math.min(segment.x0, segment.x1) - radius - field.originX) / field.cell) - 1)
  const i1 = Math.min(field.nx - 1, Math.ceil((Math.max(segment.x0, segment.x1) + radius - field.originX) / field.cell))
  const j0 = Math.max(0, Math.floor((Math.min(segment.y0, segment.y1) - radius - field.originY) / field.cell) - 1)
  const j1 = Math.min(field.ny - 1, Math.ceil((Math.max(segment.y0, segment.y1) + radius - field.originY) / field.cell))
  const before: number[] = []
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) before.push(field.top[j * field.nx + i])
  replayRemove(field, segment, cutter)
  let k = 0, removed = false
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    if (field.top[j * field.nx + i] < before[k++]) removed = true
  }
  return removed
}

/** Only erase redundant linear vertices, at arithmetic noise, with identical
 * move semantics. Arcs, reversals, feeds, roles and events remain boundaries.
 * This is a measuring stream; the published program is never modified. */
function runs(moves: ToolpathMove[]) {
  const result: { first: number; last: number }[] = []
  const semantics = (move: ToolpathMove) => JSON.stringify(Object.entries(move)
    .filter(([key]) => !['x', 'y', 'z'].includes(key)).sort(([a], [b]) => a.localeCompare(b)))
  let first = 1
  while (first < moves.length) {
    let last = first
    const start = moves[first - 1], end = moves[first]
    const dx = end.x - start.x, dy = end.y - start.y, dz = end.z - start.z
    const length = Math.hypot(dx, dy, dz), key = semantics(end)
    if ((end.type === 'feed' || end.type === 'rapid') && length > 1e-9 && !end.dwellMs) {
      const ux = dx / length, uy = dy / length, uz = dz / length
      let along = length
      while (last + 1 < moves.length) {
        const next = moves[last + 1]
        if (next.dwellMs || semantics(next) !== key) break
        const x = next.x - start.x, y = next.y - start.y, z = next.z - start.z
        const t = x * ux + y * uy + z * uz
        if (t <= along || Math.hypot(x - t * ux, y - t * uy, z - t * uz) > 1e-9) break
        along = t
        last++
      }
    }
    result.push({ first, last })
    first = last + 1
  }
  return result
}

/** Physical engagement is any stock removal, including a skim below the contact
 * threshold. Replay a fixed phase on each maximal collinear run, independently
 * of the program's subdivision and the safety replay's sample history.
 * Fractions are shared by the run's source moves: multiplying each fragment's
 * own fraction by its duration otherwise changes the measuring quadrature.
 * Durations still come from the original program and its controller model.
 */
export function attributeAir(moves: ToolpathMove[], stock: ZDexelField, cutter: ReplayCutter, sampleMm: number) {
  const field = stock.clone(), fractions = new Float64Array(moves.length)
  const attribution: AirAttribution = { method: 'collinear-stock-replay-v1', engagedLengthMm: 0, airLengthMm: 0 }
  for (const run of runs(moves)) {
    const path = sampleArcMovesForLinearConsumers([moves[run.first - 1], moves[run.last]],
      { maxChordMm: .25, maxAngleDeg: 2, maxSegmentsPerArc: 65536 })
    let length = 0, engaged = 0
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i], span = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
      length += span
      if (isReplayTravel(b)) continue
      const n = Math.max(1, Math.ceil(span / sampleMm))
      for (let k = 0; k < n; k++) {
        const segment = { x0: a.x + (b.x - a.x) * k / n, y0: a.y + (b.y - a.y) * k / n, z0: a.z + (b.z - a.z) * k / n,
          x1: a.x + (b.x - a.x) * (k + 1) / n, y1: a.y + (b.y - a.y) * (k + 1) / n, z1: a.z + (b.z - a.z) * (k + 1) / n }
        if (removesStock(field, segment, cutter)) engaged += span / n
      }
    }
    const fraction = length > 0 ? Math.min(1, engaged / length) : 0
    for (let i = run.first; i <= run.last; i++) fractions[i] = fraction
    attribution.engagedLengthMm += engaged
    attribution.airLengthMm += Math.max(0, length - engaged)
  }
  return { fractions, attribution }
}
