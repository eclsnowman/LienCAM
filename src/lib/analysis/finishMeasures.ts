// Spec F6 (owner 11-18: "We can't have uncleaned up areas. We can't have weird retracts that make no sense
// transitioning between paths." and "unevenly clearing the sides"). The finish measures a column height map seen
// from above cannot make: rest standing against walls (read sideways along each wall), pass ends hanging down a wall
// at an arbitrary height, and lifts between cutting runs that start next to each other. One implementation, used by
// the acceptance oracle and the quality scorer. Taught by the knob finishes 11-18 (WHY on fable/knob-finish-why).
import type { ToolpathMove } from '../../types'
import type { ZDexelField } from '../../cam3d/stock'

export interface FinishMeasure {
  /** Rest standing against walls and sides (part surface steeper than WALL_MIN_SLOPE_DEG, above the op's floor,
   *  open from above), read sideways along the surface normal through the stock field. */
  wallRest: { sampledAreaMm2: number; missedAreaMm2: number; maxMm: number; at: { x: number; y: number; z: number } | null
    /** P1-20: rest this cutter cannot reach anywhere on the part (a groove or corner narrower than the tool): rest
     *  for a smaller tool (spec T4), like the corner within the corner radius. Reported beside the owed rest, never
     *  counted in missedAreaMm2, maxMm or at. */
    smallerTool: { areaMm2: number; maxMm: number; at: { x: number; y: number; z: number } | null } }
  /** Cutting-run ends that fall (or start with a climb of) more than RAGGED_DROP_MM at a mean slope of at least
   *  RAGGED_STEEP, looking back as far as the wall drop reaches: a pass hanging down a wall at an arbitrary height. */
  raggedEnds: number; raggedAt: { x: number; y: number; z: number; move: number } | null
  /** Transitions between cutting runs that start within NEAR_LIFT_GAP_MM of each other yet rise more than
   *  NEEDLESS_LIFT_MM above the higher end. */
  nearLifts: number; nearLiftAt: { x: number; y: number; z: number; move: number } | null
  cuttingRuns: number
}

/** Board #43: material removed below the part, through the stock (the #1410 Feature Tour trench: Waterline rings
 *  ran to the op bottom inside the through-openings and cut the rough's skin loose, seen only in pictures). */
export interface ThroughStockMeasure {
  /** Columns with no part under them that held stock before the op and are empty after it, mm2. */
  areaMm2: number
  /** Stock the op removed in those columns, mm3. */
  removedMm3: number
  /** Centre of the first such column, for a picture. */
  at: { x: number; y: number } | null
}
/** A column cut to within this of its bottom is cut through (owner 11-12/11-14: <= 0.01 mm is identical; a ball's
 *  sampled ring at the stock bottom leaves 0.0014 mm), and incoming stock this thin is not stock. */
const THROUGH_EPS_MM = .01
/** Board #43: a column with no part under it (partTop at or below noPartZ) that held stock before the op and holds
 *  none after it has been cut through: a stock column is one span, so empty means cut to its bottom. A part column is
 *  never counted: what stands over the part is rest, a cut into it a gouge. */
export function measureThroughStock(after: ZDexelField, incomingTop: ArrayLike<number>, partTop: ArrayLike<number>,
  noPartZ: number): ThroughStockMeasure {
  const area = after.cell * after.cell
  let cells = 0, removed = 0, at: ThroughStockMeasure['at'] = null
  for (let c = 0; c < after.top.length; c++) {
    if (partTop[c] > noPartZ + 1e-6) continue
    const bottom = after.bottom[c]
    if (!(incomingTop[c] - bottom > THROUGH_EPS_MM) || after.top[c] - bottom > THROUGH_EPS_MM) continue
    cells++
    removed += (incomingTop[c] - after.top[c]) * area
    if (!at) { const i = c % after.nx, j = (c - i) / after.nx; at = { x: after.centerX(i), y: after.centerY(j) } }
  }
  return { areaMm2: cells * area, removedMm3: removed, at }
}

/** Finishing operation types (op.type, never a caller's family label). */
export const FINISH_OP_TYPES = /parallel|scallop|waterline|steep_shallow|pencil|flow|spiral|radial/
/** Part surface at least this steep is a wall or side for the sideways rest read. */
export const WALL_MIN_SLOPE_DEG = 30
/** Sample spacing on the wall surface, mm. */
export const WALL_SAMPLE_MM = 0.5
/** How far out from the wall the sideways read looks, mm. */
export const WALL_READ_MM = 3
/** Rest of one full grid cell or more standing against a wall at the wall's own height is missed material: a
 *  one-cell fin (0.25 mm) ten millimetres tall is exactly the uneven side the owner saw on the knob. */
export const WALL_MISSED_CELLS = 1
/** A run end hangs when the stretch behind it falls more than RAGGED_DROP_MM at a mean slope of at least RAGGED_STEEP
 *  (10:1, about 84 degrees: the 1 mm in 0.1 mm the measure first used, now scaled with the drop). */
export const RAGGED_DROP_MM = 1, RAGGED_STEEP = 10
export const NEAR_LIFT_GAP_MM = 2, NEEDLESS_LIFT_MM = 1

export interface FinishMeasureOptions {
  /** The op's lowest cutter-tip Z (its finish floor): below it the op owes nothing. */
  floorZ: number
  /** Stock top: wall samples above it are not owed. */
  stockTopZ: number
  /** Cutter radius: grows the cut extent into the op's region. */
  radius: number
  /** Cutter corner radius (a ball: its radius): a wall's foot within it of the floor is unreachable rest (spec T4). */
  cornerRadius: number
}

/** Spec F6 (owner 11-18): rest on walls read sideways, hanging pass ends, needless lifts between runs. `partTop` is
 *  the part's top per column of `field` (-Infinity or below the floor where there is no part). */
export function measureFinishPasses(field: ZDexelField, partTop: ArrayLike<number>, part: { positions: ArrayLike<number>; indices: ArrayLike<number> },
  moves: readonly ToolpathMove[], opts: FinishMeasureOptions): FinishMeasure {
  const { radius, cornerRadius } = opts
  // The op's region, as far as the grader can know it: the XY extent its cuts reach, plus the cutter radius.
  let rx0 = Infinity, ry0 = Infinity, rx1 = -Infinity, ry1 = -Infinity
  for (const m of moves) if (m.role === 'cut') { rx0 = Math.min(rx0, m.x); rx1 = Math.max(rx1, m.x); ry0 = Math.min(ry0, m.y); ry1 = Math.max(ry1, m.y) }
  rx0 -= radius; ry0 -= radius; rx1 += radius; ry1 += radius
  // The op's own floor: below it the finish owes nothing. Within the cutter's corner radius above it, the wall's
  // foot is a corner the cutter cannot reach while resting on the floor: rest for a smaller tool (spec T4), not owed.
  const floor = opts.floorZ + cornerRadius
  const column = (x: number, y: number) => {
    const i = Math.floor((x - field.originX) / field.cell), j = Math.floor((y - field.originY) / field.cell)
    return i < 0 || j < 0 || i >= field.nx || j >= field.ny ? -1 : field.colIndex(i, j)
  }
  const stockAt = (c: number, z: number) => c >= 0 && field.top[c] > z + 1e-3 && field.bottom[c] < z - 1e-3
  const P = part.positions, I = part.indices, minH = Math.sin(WALL_MIN_SLOPE_DEG * Math.PI / 180)
  let sampled = 0, missed = 0, maxMm = 0
  let at: FinishMeasure['wallRest']['at'] = null
  const reach = cutterReach(field, partTop, radius, cornerRadius)
  let smallArea = 0, smallMax = 0
  let smallAt: FinishMeasure['wallRest']['at'] = null
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, len = Math.hypot(nx, ny, nz)
    if (!(len > 1e-12)) continue
    const h = Math.hypot(nx, ny) / len
    if (h < minH) continue
    const area = len / 2, m = Math.max(1, Math.ceil(Math.sqrt(area) / WALL_SAMPLE_MM)), count = (m * (m + 1)) / 2
    const dx = nx / Math.hypot(nx, ny), dy = ny / Math.hypot(nx, ny)
    // The read runs along the surface normal itself (on a wall it is level; on a 30-60 degree slope it tilts up), so
    // the thickness is the rest's own thickness, not its level width (that overstates it by up to 1/sin(slope)).
    const ux3 = nx / len, uy3 = ny / len, uz3 = nz / len
    for (let u = 0; u < m; u++) for (let v = 0; u + v < m; v++) {
      const fu = (u + 1 / 3) / m, fv = (v + 1 / 3) / m
      const x = P[a] + fu * ux + fv * vx, y = P[a + 1] + fu * uy + fv * vy, z = P[a + 2] + fu * uz + fv * vz
      if (z < floor + 1e-6 || z > opts.stockTopZ || x < rx0 || x > rx1 || y < ry0 || y > ry1) continue
      // Outward is the side open from above at the wall's height (the mesh winding is not trusted).
      const open = (sx: number, sy: number) => { const k = column(x + sx * field.cell, y + sy * field.cell); return k >= 0 && partTop[k] <= z + 1e-3 }
      const sign = open(dx, dy) ? 1 : open(-dx, -dy) ? -1 : 0
      if (sign === 0) continue
      sampled += area / count
      // Columns whose centre is still inside the part (the cell straddling the wall) are stepped over; the read
      // starts at the first open column and ends at the first one without stock at this height.
      // The outward normal's height component follows the side chosen open (the mesh winding is not trusted).
      const oz = sign * (ux3 * dx + uy3 * dy) >= 0 ? Math.abs(uz3) : -Math.abs(uz3), h3 = Math.hypot(ux3, uy3)
      let thick = 0, out = -1
      for (let d = field.cell / 2; d <= WALL_READ_MM; d += field.cell / 2) {
        const px = x + sign * dx * h3 * d, py = y + sign * dy * h3 * d, pz = z + oz * d
        const k = column(px, py)
        if (k < 0) break
        if (partTop[k] > pz + 1e-3) { if (out >= 0) break; continue }
        if (out < 0) out = d
        if (!stockAt(k, pz)) break
        thick = d - out + field.cell / 2
      }
      if (thick < WALL_MISSED_CELLS * field.cell - 1e-9) {
        if (thick > maxMm) { maxMm = thick; at = { x, y, z } }
        continue
      }
      // The rest's first point beside the wall: if no position of this cutter on the part touches it, it is rest
      // for a smaller tool, not this finish's miss.
      if (!reach(x + sign * dx * h3 * out, y + sign * dy * h3 * out, z + oz * out)) {
        smallArea += area / count
        if (thick > smallMax) { smallMax = thick; smallAt = { x, y, z } }
        continue
      }
      missed += area / count
      if (thick > maxMm) { maxMm = thick; at = { x, y, z } }
    }
  }
  // Cutting runs, their ends, and the transitions between them.
  const runs: [number, number][] = []
  for (let i = 0; i < moves.length; i++) {
    if (moves[i].role !== 'cut') continue
    let j = i
    while (j + 1 < moves.length && moves[j + 1].role === 'cut') j++
    runs.push([i, j]); i = j
  }
  let raggedEnds = 0, nearLifts = 0
  let raggedAt: FinishMeasure['raggedAt'] = null, nearLiftAt: FinishMeasure['nearLiftAt'] = null
  // A run end hangs when the stretch behind it falls more than RAGGED_DROP_MM at a mean slope of at least
  // RAGGED_STEEP (rise over sideways travel): the look-back is as long as the wall drop, not a fixed XY window.
  // (11-19, Fable on #1402: a fixed 0.1 mm window flipped on 4.6 um when the fit restored one wall sample.)
  // Measured from the end, so the samples along the wall do not change the verdict: the same 3 mm drop over
  // 0.105 mm or over 0.095 mm hangs either way. No end can qualify once RAGGED_STEEP x the travel so far
  // exceeds the run's highest point above the end, so the walk stops there.
  const hangs = (from: number, step: number, stop: number) => {
    const e = moves[from]
    let top = -Infinity
    for (let k = from + step; step > 0 ? k <= stop : k >= stop; k += step) top = Math.max(top, moves[k].z)
    const reach = top - e.z
    if (!(reach > RAGGED_DROP_MM)) return false
    for (let k = from + step, run = 0; step > 0 ? k <= stop : k >= stop; k += step) {
      const q = moves[k - step]
      run += Math.hypot(moves[k].x - q.x, moves[k].y - q.y)
      if (run * RAGGED_STEEP > reach) return false
      const drop = moves[k].z - e.z
      if (drop > RAGGED_DROP_MM && drop >= run * RAGGED_STEEP) return true
    }
    return false
  }
  for (const [s, e] of runs) {
    // The first cut leaves from the move before it (the entry point).
    const head = s > 0 ? s - 1 : s
    if (hangs(head, 1, e)) { raggedEnds++; raggedAt ??= { x: moves[head].x, y: moves[head].y, z: moves[head].z, move: head } }
    if (hangs(e, -1, head)) { raggedEnds++; raggedAt ??= { x: moves[e].x, y: moves[e].y, z: moves[e].z, move: e } }
  }
  for (let k = 0; k + 1 < runs.length; k++) {
    // The next run starts where its first cut leaves from (the move before it), not where that cut ends.
    const a = moves[runs[k][1]], b = moves[Math.max(runs[k + 1][0] - 1, 0)]
    if (Math.hypot(a.x - b.x, a.y - b.y) > NEAR_LIFT_GAP_MM) continue
    let peak = -Infinity
    for (let i = runs[k][1] + 1; i < runs[k + 1][0]; i++) peak = Math.max(peak, moves[i].z)
    if (peak - Math.max(a.z, b.z) > NEEDLESS_LIFT_MM) { nearLifts++; nearLiftAt ??= { x: a.x, y: a.y, z: a.z, move: runs[k][1] } }
  }
  return { wallRest: { sampledAreaMm2: sampled, missedAreaMm2: missed, maxMm, at, smallerTool: { areaMm2: smallArea, maxMm: smallMax, at: smallAt } }, raggedEnds, raggedAt, nearLifts, nearLiftAt, cuttingRuns: runs.length }
}

/** P1-20: can the cutter touch the point (x, y, z) from any position resting on the part? The cutter's lowest tip at
 *  a column centre is the highest part column under its face, less its corner profile there (a drop on `partTop`); the
 *  point is reached when some centre within the radius (plus half a cell, so a cell straddling the wall never shields a
 *  wall the tool can finish) puts the cutter's body at or below it (within THROUGH_EPS_MM). Point drops on the grid sit
 *  at or below the true drop between samples, so the read errs towards reachable, i.e. towards owed, never excused. */
export function cutterReach(field: ZDexelField, partTop: ArrayLike<number>, radius: number, cornerRadius: number) {
  const cell = field.cell, cr = Math.min(Math.max(0, cornerRadius), radius), flatR = radius - cr
  const profile = (d: number) => d <= flatR ? 0 : cr - Math.sqrt(Math.max(0, cr * cr - (d - flatR) * (d - flatR)))
  const span = Math.ceil(radius / cell) + 1
  const tip = new Float64Array(field.nx * field.ny).fill(NaN)
  const tipAt = (i: number, j: number) => {
    const k = field.colIndex(i, j)
    if (!Number.isNaN(tip[k])) return tip[k]
    let low = -Infinity
    const cx = field.centerX(i), cy = field.centerY(j)
    for (let jj = Math.max(0, j - span); jj <= Math.min(field.ny - 1, j + span); jj++)
      for (let ii = Math.max(0, i - span); ii <= Math.min(field.nx - 1, i + span); ii++) {
        const d = Math.hypot(field.centerX(ii) - cx, field.centerY(jj) - cy)
        if (d > radius) continue
        const top = partTop[field.colIndex(ii, jj)]
        if (top > -Infinity) low = Math.max(low, top - profile(d))
      }
    return (tip[k] = low)
  }
  return (x: number, y: number, z: number): boolean => {
    const i0 = Math.floor((x - field.originX) / cell), j0 = Math.floor((y - field.originY) / cell)
    for (let j = Math.max(0, j0 - span); j <= Math.min(field.ny - 1, j0 + span); j++)
      for (let i = Math.max(0, i0 - span); i <= Math.min(field.nx - 1, i0 + span); i++) {
        const d = Math.hypot(field.centerX(i) - x, field.centerY(j) - y)
        if (d > radius + cell / 2) continue
        if (tipAt(i, j) + profile(Math.min(d, radius)) <= z + THROUGH_EPS_MM) return true
      }
    return false
  }
}
