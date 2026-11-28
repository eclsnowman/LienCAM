import { FINISH_CHORD_BELOW_MM } from './simplifyFinishPass'

/** WO-1: thin a level (constant-Z) pass in XY, one-sided against the
 * material. `materialOnRight` is the side of travel the part is on. A removed
 * vertex may sit up to `epsilon` on the material side of its chord (the chord
 * leaves material there) but at most `belowMm` on the free side (the chord
 * would cut toward the part). Points are only removed. A closed pass keeps
 * vertex 0 and the vertex farthest from it, and thins each half. */
export function simplifyLevelPass(xy: Float64Array, closed: boolean, epsilon: number, materialOnRight: boolean, belowMm = FINISH_CHORD_BELOW_MM): Float64Array {
  const count = xy.length / 2
  if (count <= (closed ? 3 : 2) || !(epsilon > 0)) return xy
  const keep = new Uint8Array(count)
  keep[0] = 1
  const stack: number[] = []
  if (closed) {
    let far = 1, best = -1
    for (let i = 1; i < count; i++) {
      const d = (xy[2 * i] - xy[0]) ** 2 + (xy[2 * i + 1] - xy[1]) ** 2
      if (d > best) { best = d; far = i }
    }
    keep[far] = 1
    // Second half runs far..count, where index `count` is vertex 0 again.
    stack.push(0, far, far, count)
  } else {
    keep[count - 1] = 1
    stack.push(0, count - 1)
  }
  const at = (i: number) => (i === count ? 0 : i)
  const side = materialOnRight ? -1 : 1 // sign of the left-positive cross product on the material side
  while (stack.length) {
    const last = stack.pop()!, first = stack.pop()!
    if (last - first < 2) continue
    const ax = xy[2 * first], ay = xy[2 * first + 1]
    const dx = xy[2 * at(last)] - ax, dy = xy[2 * at(last) + 1] - ay
    const len = Math.hypot(dx, dy)
    let worst = -1, worstAt = -1
    for (let i = first + 1; i < last; i++) {
      const px = xy[2 * i] - ax, py = xy[2 * i + 1] - ay
      const t = len > 0 ? (px * dx + py * dy) / (len * len) : 0
      let d: number
      if (len <= 0 || t < 0 || t > 1) d = Math.hypot(px - Math.max(0, Math.min(1, t)) * dx, py - Math.max(0, Math.min(1, t)) * dy) + epsilon + 1
      else {
        const cross = (dx * py - dy * px) / len // > 0: vertex left of the chord
        d = Math.abs(cross)
        // Vertex on the free side: the chord is nearer the part than it.
        if (cross * side < 0 && d > belowMm) d += epsilon + 1
      }
      if (d > worst) { worst = d; worstAt = i }
    }
    if (worst > epsilon) {
      keep[worstAt] = 1
      stack.push(first, worstAt, worstAt, last)
    }
  }
  let kept = 0
  for (let i = 0; i < count; i++) kept += keep[i]
  if (kept === count) return xy
  const out = new Float64Array(kept * 2)
  for (let i = 0, j = 0; i < count; i++) if (keep[i]) { out[j++] = xy[2 * i]; out[j++] = xy[2 * i + 1] }
  return out
}
