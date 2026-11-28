import { linkRuntime, type CutterSpec, type FinishedPartMesh, type LinearSweep, type PartPoint } from './runtime'

type P = { x: number; y: number; z: number }
// Numerical contact budget, tighter than finish fitting (0.025 mm at the usual tolerance).
// A flat's radial AND axial erosion, or a ball's normal erosion, bounds the dip by this much.
export const RIDE_CONTACT_MM = 0.001
const dot = (a: P, b: P) => a.x * b.x + a.y * b.y + a.z * b.z
const sub = (a: P, b: P): P => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const cross = (a: P, b: P): P => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x })

/** Squared distance from the origin to a triangle, including degenerate faces. */
function triangleDistance(a: P, b: P, c: P): number {
  const ab = sub(b, a), ac = sub(c, a), n = cross(ab, ac), n2 = dot(n, n)
  if (n2 > 0) {
    const d = dot(n, a) / n2, p = { x: d * n.x, y: d * n.y, z: d * n.z }
    if (dot(cross(ab, sub(p, a)), n) >= 0 && dot(cross(sub(c, b), sub(p, b)), n) >= 0 && dot(cross(sub(a, c), sub(p, c)), n) >= 0)
      return dot(p, p)
  }
  let best = Infinity
  for (const [u, v] of [[a, b], [b, c], [c, a]]) {
    const edge = sub(v, u), len2 = dot(edge, edge), t = len2 ? Math.max(0, Math.min(1, -dot(u, edge) / len2)) : 0
    const p = { x: u.x + t * edge.x, y: u.y + t * edge.y, z: u.z + t * edge.z }
    best = Math.min(best, dot(p, p))
  }
  return best
}

// Edges and boundary triangles of triangle minus a segment: an exact convex triangular prism.
const EDGES = [[0, 1], [1, 2], [2, 0], [3, 4], [4, 5], [5, 3], [0, 3], [1, 4], [2, 5]]
const FACES = [[0, 1, 2], [3, 4, 5], [0, 1, 4], [0, 4, 3], [1, 2, 5], [1, 5, 4], [2, 0, 3], [2, 3, 5]]

/** XY distance to the projection of the WHOLE prism clipped at Z >= 0. All vertices of
 * the clip are original vertices or edge/plane intersections; their convex hull is exact. */
function aboveDistance(prism: P[]): number {
  const pts = prism.filter(p => p.z >= 0)
  for (const [i, j] of EDGES) {
    const a = prism[i], b = prism[j]
    if ((a.z < 0) === (b.z < 0)) continue
    const t = -a.z / (b.z - a.z)
    pts.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), z: 0 })
  }
  if (!pts.length) return Infinity
  pts.sort((a, b) => a.x - b.x || a.y - b.y)
  const turn = (a: P, b: P, c: P) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  const hull: P[] = []
  for (const p of pts) {
    while (hull.length >= 2 && turn(hull[hull.length - 2], hull[hull.length - 1], p) <= 0) hull.pop()
    hull.push(p)
  }
  const lower = hull.length
  for (let i = pts.length - 2; i >= 0; i--) {
    const p = pts[i]
    while (hull.length > lower && turn(hull[hull.length - 2], hull[hull.length - 1], p) <= 0) hull.pop()
    hull.push(p)
  }
  if (hull.length > 1) hull.pop()
  let best = Infinity, inside = hull.length >= 3
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length], dx = b.x - a.x, dy = b.y - a.y
    const len2 = dx * dx + dy * dy, t = len2 ? Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / len2)) : 0
    best = Math.min(best, (a.x + t * dx) ** 2 + (a.y + t * dy) ** 2)
    if (dx * -a.y - dy * -a.x < 0) inside = false
  }
  return inside ? 0 : best
}

/** Continuous bare-cutter/part proof, independent of stock removal and drop sampling.
 * In the moving tool frame each triangle sweeps a convex prism. A flat meets it iff
 * its Z-clipped XY projection meets the disc. A ball (including its cylindrical side)
 * meets it iff the prism is within its radius of the upward axis ray. No time samples.
 * Missing geometry and unsupported cutters cannot certify a ride. */
export function partSweepClear(part: FinishedPartMesh | undefined, move: LinearSweep, cutter: CutterSpec): boolean {
  if (!part || (cutter.kind !== 'flat' && cutter.kind !== 'ball') || !(cutter.diameter > 2 * RIDE_CONTACT_MM) ||
      ![move.x0, move.y0, move.z0, move.x1, move.y1, move.z1, cutter.diameter].every(Number.isFinite)) return false
  // Board #32: the triangle broad phase is the Surface seam's, read through the runtime port.
  const triangles = linkRuntime().partTriangles(part)
  if (!triangles) return false
  const r = cutter.diameter / 2, reach = r - RIDE_CONTACT_MM
  // Leave a small roundoff guard INSIDE the stated contact budget.
  const limit2 = (reach + 1e-9) ** 2, zOffset = cutter.kind === 'ball' ? r : RIDE_CONTACT_MM
  const a = { x: move.x0, y: move.y0, z: move.z0 + zOffset }, b = { x: move.x1, y: move.y1, z: move.z1 + zOffset }
  const near = (tri: readonly PartPoint[]) => {
    if (Math.max(...tri.map(p => p.z)) < Math.min(a.z, b.z) - (cutter.kind === 'ball' ? reach : 0)) return false
    const prism = [...tri.map(p => sub(p, a)), ...tri.map(p => sub(p, b))]
    if (aboveDistance(prism) <= limit2) return true
    if (cutter.kind === 'ball') for (const [i, j, k] of FACES)
      if (triangleDistance(prism[i], prism[j], prism[k]) <= limit2) return true
    return false
  }
  return !triangles.near(Math.min(a.x, b.x) - r, Math.min(a.y, b.y) - r, Math.max(a.x, b.x) + r, Math.max(a.y, b.y) + r, near)
}
