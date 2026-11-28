// Frozen origin/main 210eb73156 numerical oracles; test-only, never imported by production.
type Vec2 = {x:number;y:number}
type Pt = Vec2
type Ring = Float64Array
const EPS=1e-9;
export function orderedSegmentDeviation(points: Vec2[], lo: number, hi: number): { dist: number; index: number } {
  const a = points[lo]
  const b = points[hi]
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  let progress = 0
  let dist = 0
  let index = lo
  for (let k = lo + 1; k < hi; k++) {
    const p = points[k]
    const t = lenSq === 0 ? 0 : Math.max(progress, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq))
    progress = t
    const d = Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
    if (d > dist) {
      dist = d
      index = k
    }
  }
  return { dist, index }
}
export function douglasPeuckerIndexed(points: Vec2[], epsilon: number): number[] {
  const n = points.length
  if (n <= 2) return points.map((_, i) => i)

  // Recurse over the [lo, hi] inclusive index window, returning kept indices.
  const recurse = (lo: number, hi: number): number[] => {
    const { dist: maxDist, index: maxIndex } = orderedSegmentDeviation(points, lo, hi)

    if (maxDist > epsilon) {
      const left = recurse(lo, maxIndex)
      const right = recurse(maxIndex, hi)
      // Stitch, dropping the duplicated split index shared at the seam.
      return left.slice(0, -1).concat(right)
    }

    // Whole window within tolerance of the chord: keep only the endpoints.
    return [lo, hi]
  }

  return recurse(0, n - 1)
}
function decimate(loop: Pt[], epsilonMm: number): Pt[] {
  if (loop.length < 4) return loop
  const keep = new Uint8Array(loop.length)
  keep[0] = 1
  keep[loop.length - 1] = 1
  simplifyRange(loop, 0, loop.length - 1, epsilonMm, keep)
  const out: Pt[] = []
  for (let i = 0; i < loop.length; i++) if (keep[i]) out.push(loop[i])
  return out.length >= 3 ? out : loop
}
function simplifyRange(pts: Pt[], startIdx: number, endIdx: number, epsilon: number, keep: Uint8Array): void {
  if (endIdx <= startIdx + 1) return
  const a = pts[startIdx], b = pts[endIdx]
  const dx = b.x - a.x, dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  let maxDist = -1
  let maxIdx = -1
  for (let i = startIdx + 1; i < endIdx; i++) {
    const p = pts[i]
    // Degenerate (coincident) chord endpoints: fall back to point-to-point
    // distance from `a` rather than dividing by a near-zero length.
    const dist = lenSq < 1e-12
      ? Math.hypot(p.x - a.x, p.y - a.y)
      : Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / Math.sqrt(lenSq)
    if (dist > maxDist) { maxDist = dist; maxIdx = i }
  }
  if (maxDist > epsilon) {
    keep[maxIdx] = 1
    simplifyRange(pts, startIdx, maxIdx, epsilon, keep)
    simplifyRange(pts, maxIdx, endIdx, epsilon, keep)
  }
}
export function simplifyClosedRing(ring: Ring, epsilon: number): Ring {
  const count = ring.length / 2;
  if (count < 4 || !(epsilon > 0)) return ring;
  let far = 0;
  let farDistance = -1;
  for (let i = 1; i < count; i++) {
    const distance = Math.hypot(ring[i * 2] - ring[0], ring[i * 2 + 1] - ring[1]);
    if (distance > farDistance) {
      far = i;
      farDistance = distance;
    }
  }
  const keep = new Uint8Array(count);
  keep[0] = 1;
  keep[far] = 1;
  // Spans as [start, end] vertex indices; `end` may be `count`, the wrap onto vertex 0.
  const spans: Array<[number, number]> = [[0, far], [far, count]];
  while (spans.length > 0) {
    const [start, end] = spans.pop()!;
    if (end - start < 2) continue;
    const ax = ring[start * 2];
    const ay = ring[start * 2 + 1];
    const bx = ring[(end % count) * 2];
    const by = ring[(end % count) * 2 + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    let worst = -1;
    let worstDistance = epsilon;
    for (let i = start + 1; i < end; i++) {
      const px = ring[i * 2] - ax;
      const py = ring[i * 2 + 1] - ay;
      const t = lengthSquared > EPS ? Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSquared)) : 0;
      const distance = Math.hypot(px - t * dx, py - t * dy);
      if (distance > worstDistance) {
        worst = i;
        worstDistance = distance;
      }
    }
    if (worst < 0) continue;
    keep[worst] = 1;
    spans.push([start, worst], [worst, end]);
  }
  let kept = 0;
  for (let i = 0; i < count; i++) kept += keep[i];
  if (kept < 3) return ring;
  const out = new Float64Array(kept * 2);
  let k = 0;
  for (let i = 0; i < count; i++) {
    if (!keep[i]) continue;
    out[k++] = ring[i * 2];
    out[k++] = ring[i * 2 + 1];
  }
  return out;
}
