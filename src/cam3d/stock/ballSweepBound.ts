import type { ZDexelField } from './zdexel'
import type { LinearMove } from './removeSweep'

/** BETA-PLAN S8 (Pencil stock stamping): the rows of the replay window [i0, i1] x
 * [j0, j0 + rowMaxima.length - 1] that a ball sweep along `move` might lower, as offsets
 * [first, last] from j0, or undefined when it can lower none. Replaying the sweep over only those
 * rows (or not at all) leaves every stored top exactly as a replay over the whole window would.
 *
 * Every pose of the ball has its tip at or above min(z0, z1). A column at XY distance d from the
 * tip's path is reached no lower than tip + R - sqrt(R^2 - d^2), and not at all past R. d is at
 * least the distance from the row's cell centres to the move's XY bounding box. A row whose
 * literal maximum (rowMaxima: an upper bound of every top in the row) is at or below that height
 * cannot change: a sweep writes a column only when its envelope is strictly below the stored top.
 * The margins dwarf the rounding in removeSweep's pose and envelope arithmetic. */
export function ballSweepRows(field: ZDexelField, move: LinearMove, R: number,
  i0: number, i1: number, j0: number, rowMaxima: Float64Array): [number, number] | undefined {
  const { cell, originX, originY } = field
  const tip = Math.min(move.z0, move.z1)
  const scale = 1 + Math.abs(tip) + R + Math.abs(move.x0) + Math.abs(move.y0) + Math.abs(move.x1) + Math.abs(move.y1)
  const margin = 1e-9 * scale
  const reach2 = (R + margin) * (R + margin), r2 = R * R
  const sx0 = Math.min(move.x0, move.x1), sx1 = Math.max(move.x0, move.x1)
  const sy0 = Math.min(move.y0, move.y1), sy1 = Math.max(move.y0, move.y1)
  const minX = originX + (i0 + 0.5) * cell, maxX = originX + (i1 + 0.5) * cell
  const gx = sx0 > maxX ? sx0 - maxX : minX > sx1 ? minX - sx1 : 0
  let first = -1, last = -1
  for (let k = 0; k < rowMaxima.length; k++) {
    const cy = originY + (j0 + k + 0.5) * cell
    const gy = sy0 > cy ? sy0 - cy : cy > sy1 ? cy - sy1 : 0
    const d2 = gx * gx + gy * gy
    if (d2 > reach2) continue
    // rowMaxima[k] > tip + R - sqrt(R^2 - d^2) - margin, without a square root: the replay's
    // work is measured in square roots, and this test must stay cheaper than the sweep it skips.
    const q = tip + R - margin - rowMaxima[k]
    if (q <= 0 || r2 - d2 > q * q) { if (first < 0) first = k; last = k }
  }
  return first < 0 ? undefined : [first, last]
}
