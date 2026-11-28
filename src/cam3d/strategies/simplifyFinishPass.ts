/** WO-1: thin a finishing pass to its shape, not its sampling step.
 *
 * Tolerance budget (documented split): half of the operation tolerance is for
 * surface sampling accuracy, half for output simplification. This removes
 * points only; every kept point is an original, already-protected sample, so
 * no point moves off the surface. A point may be removed only while every
 * original sample between the two kept neighbours lies within `epsilon` of the
 * chord joining them (3D distance) and the chord passes at most `belowMm`
 * below it (on steep chords the whole deviation is held to `belowMm`): the
 * thinned path may leave up to epsilon of material but does not cut in.
 *
 * `maxSegmentMm` optionally preserves intermediate support samples on long
 * chords; it never adds points or changes callers that omit the cap.
 *
 * Iterative Douglas-Peucker (no recursion depth limit on long passes).
 */
export function simplifyFinishPass(pass: Float64Array, epsilon: number, belowMm = FINISH_CHORD_BELOW_MM, maxSegmentMm = Infinity): Float64Array {
  const count = pass.length / 3
  if (count <= 2 || !(epsilon > 0)) return pass
  const keep = simplifyFinishPassKeep(pass, epsilon, belowMm, maxSegmentMm)
  let kept = 0
  for (let i = 0; i < count; i++) kept += keep[i]
  if (kept === count) return pass
  const out = new Float64Array(kept * 3)
  for (let i = 0, j = 0; i < count; i++) if (keep[i]) { out[j++] = pass[3 * i]; out[j++] = pass[3 * i + 1]; out[j++] = pass[3 * i + 2] }
  return out
}

/** The kept-sample mask of simplifyFinishPass (1 = kept; the two ends always are). */
export function simplifyFinishPassKeep(pass: Float64Array, epsilon: number, belowMm = FINISH_CHORD_BELOW_MM, maxSegmentMm = Infinity): Uint8Array {
  const count = pass.length / 3
  const keep = new Uint8Array(count)
  if (count <= 2 || !(epsilon > 0)) { keep.fill(1); return keep }
  keep[0] = 1
  keep[count - 1] = 1
  const stack: number[] = [0, count - 1]
  const eps2 = epsilon * epsilon
  while (stack.length) {
    const last = stack.pop()!, first = stack.pop()!
    if (last - first < 2) continue
    const ax = pass[3 * first], ay = pass[3 * first + 1], az = pass[3 * first + 2]
    const dx = pass[3 * last] - ax, dy = pass[3 * last + 1] - ay, dz = pass[3 * last + 2] - az
    const len2 = dx * dx + dy * dy + dz * dz
    let worst = -1, worstAt = -1
    for (let i = first + 1; i < last; i++) {
      const px = pass[3 * i] - ax, py = pass[3 * i + 1] - ay, pz = pass[3 * i + 2] - az
      let d2: number
      if (len2 <= 0) d2 = px * px + py * py + pz * pz
      else {
        const t = Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / len2))
        const ex = px - t * dx, ey = py - t * dy, ez = pz - t * dz
        d2 = ex * ex + ey * ey + ez * ez
        // One-sided: a chord below a dropped sample cuts into the part (Owner
        // 11-08: any cut into the finished part is a bug). Allow at most the
        // protection pass's own 0.005 mm there; above, the full epsilon.
        // On a steep chord the part lies beside it, not under it: there the
        // whole deviation is held to belowMm.
        // A forced split still ranks by deviation, so the split lands on the
        // worst point (ties at Infinity peeled one point at a time).
        if (ez > belowMm || (dz * dz > dx * dx + dy * dy && d2 > belowMm * belowMm)) d2 += eps2 + 1
      }
      if (d2 > worst) { worst = d2; worstAt = i }
    }
    if (worst > eps2 || len2 > maxSegmentMm * maxSegmentMm) {
      if (worst <= eps2) worstAt = (first + last) >> 1
      keep[worstAt] = 1
      stack.push(first, worstAt, worstAt, last)
    }
  }
  return keep
}

/** Largest drop of a chord below a removed sample (protectFinishPasses' own refine threshold). */
export const FINISH_CHORD_BELOW_MM = 0.005

/** Simplification half of the tolerance budget (see simplifyFinishPass). */
export const SIMPLIFY_SHARE_OF_TOLERANCE = 0.5

/** WO-1: thin runs of consecutive surface-following feed moves (cut passes
 * and the connectors between them) in an emitted IR, within `epsilon`. A run
 * is consecutive linear feed moves with the same role, motion role and feed;
 * it starts at the previous move's end point, which is kept. Arcs, rapids,
 * plunges, retracts and certified link geometry are never touched. */
export function thinIrFeedRuns<M extends { t: string; x: number; y: number; z: number; f?: number; role?: string; motionRole?: string; preserveLinkGeometry?: true }>(
  moves: readonly M[], epsilon: number, roles: ReadonlySet<string> = new Set(['cut', 'lead_in']), maxSegmentMm = Infinity): M[] {
  const out: M[] = []
  const eligible = (m: M) => m.t === 'feed' && !m.preserveLinkGeometry && roles.has(m.role ?? '')
  const same = (a: M, b: M) => a.role === b.role && a.f === b.f && a.motionRole === b.motionRole
  let i = 0
  while (i < moves.length) {
    const m = moves[i]
    if (!eligible(m) || i === 0) { out.push(m); i++; continue }
    let j = i + 1
    while (j < moves.length && eligible(moves[j]) && same(m, moves[j])) j++
    if (j - i < 2) { out.push(m); i++; continue }
    const start = moves[i - 1]
    const poly = new Float64Array((j - i + 1) * 3)
    poly.set([start.x, start.y, start.z], 0)
    for (let k = i; k < j; k++) poly.set([moves[k].x, moves[k].y, moves[k].z], (k - i + 1) * 3)
    const thin = simplifyFinishPass(poly, epsilon, FINISH_CHORD_BELOW_MM, maxSegmentMm)
    // Map kept points back to their original moves (they are exact originals).
    let p = 1
    for (let k = i; k < j && p < thin.length / 3; k++) {
      const mk = moves[k]
      if (mk.x === thin[3 * p] && mk.y === thin[3 * p + 1] && mk.z === thin[3 * p + 2]) { out.push(mk); p++ }
    }
    i = j
  }
  return out
}

