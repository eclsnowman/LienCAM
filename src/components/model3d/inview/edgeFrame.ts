// In-view handles (B2): where an edge tool's handle goes. A fillet's radius or a chamfer's distance
// is drawn as an arrow from the middle of the picked edge, lying on one of the edge's two faces and
// pointing away from the edge: the line the rounded or cut face meets that face along. Read from
// the body the view already draws (its tessellation and edge polylines), so nothing is computed
// by the kernel. Pure: plain arrays in, plain numbers out.
import type { Vec3Tuple } from './handleSpec'

/** The parts of a drawn body this needs (viewport3d's CachedBody carries them). */
export interface EdgeFrameBody {
  readonly positions: ArrayLike<number>
  /** Triangle vertex indices (three per triangle). */
  readonly index: ArrayLike<number>
  /** Per triangle: its face's local index. */
  readonly triFace: ArrayLike<number>
  readonly edgeIds: readonly string[]
  /** CSR table: edge i's polyline is points [edgeOffsets[i], edgeOffsets[i + 1]). */
  readonly edgeOffsets: ArrayLike<number>
  readonly edgePositions: ArrayLike<number>
}

export interface EdgeFrame {
  /** The middle of the edge (world, mm). */
  readonly anchor: Vec3Tuple
  /** On the chosen face, perpendicular to the edge, away from it (unit). */
  readonly dir: Vec3Tuple
  /** A face's rim only: the face's outward normal there (unit) and the rim side's length (mm). */
  readonly normal?: Vec3Tuple
  readonly length?: number
  /** A source plane only: its own X direction (an angled plane's hinge). */
  readonly xDir?: Vec3Tuple
  /** An edge between two faces: the bisector of the wedge they close (unit; for a convex edge into
   *  the material, for a concave one into the open corner), which is where a fillet's arc and a
   *  chamfer's face sit, and the wedge's angle (radians). */
  readonly bisector?: Vec3Tuple
  readonly wedge?: number
}

type V = [number, number, number]
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const len = (a: V): number => Math.hypot(a[0], a[1], a[2])
const unit = (a: V): V | null => {
  const l = len(a)
  return l < 1e-12 ? null : [a[0] / l + 0, a[1] / l + 0, a[2] / l + 0]
}

/** Distance from p to the segment a-b. */
function segDist(p: V, a: V, b: V): number {
  const ab = sub(b, a)
  const l2 = dot(ab, ab)
  const f = l2 < 1e-24 ? 0 : Math.min(1, Math.max(0, dot(sub(p, a), ab) / l2))
  return len(sub(p, [a[0] + ab[0] * f, a[1] + ab[1] * f, a[2] + ab[2] * f]))
}

/** The edge's middle point and the arrow direction, or null when the edge or its faces are not in
 *  this body. `up` breaks the tie between the two faces: the face whose normal leans most along it
 *  carries the arrow (the view's "up", so the arrow lies on the face you see best). */
export function edgeFrame(body: EdgeFrameBody, edgeId: string, up: Vec3Tuple = [0, 0, 1]): EdgeFrame | null {
  const e = body.edgeIds.indexOf(edgeId)
  if (e < 0) return null
  const p0 = body.edgeOffsets[e]
  const p1 = body.edgeOffsets[e + 1]
  if (p1 - p0 < 2) return null
  const pt = (i: number): V => [body.edgePositions[i * 3], body.edgePositions[i * 3 + 1], body.edgePositions[i * 3 + 2]]
  // the segment holding the polyline's half-length point
  let total = 0
  for (let i = p0; i < p1 - 1; i += 1) total += len(sub(pt(i + 1), pt(i)))
  let walked = 0
  let a = pt(p0)
  let b = pt(p0 + 1)
  let mid: V = a
  for (let i = p0; i < p1 - 1; i += 1) {
    const s = len(sub(pt(i + 1), pt(i)))
    if (walked + s >= total / 2 || i === p1 - 2) {
      a = pt(i)
      b = pt(i + 1)
      const f = s < 1e-12 ? 0 : (total / 2 - walked) / s
      mid = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]
      break
    }
    walked += s
  }
  const tangent = unit(sub(b, a))
  if (tangent === null) return null
  // The two faces that meet along the edge: per face, the triangle with a side passing closest to
  // the edge's middle. The mesh's vertices need not sit on the edge polyline's points (each is
  // sampled on its own), so this measures distance to triangle sides, not vertex matches.
  const tol = Math.max(1e-3, total * 0.01)
  const vtx = (i: number): V => [body.positions[i * 3], body.positions[i * 3 + 1], body.positions[i * 3 + 2]]
  const faces = new Map<number, { normal: V; centroid: V; d: number }>()
  for (let t = 0; t < body.triFace.length; t += 1) {
    const tri = [vtx(body.index[t * 3]), vtx(body.index[t * 3 + 1]), vtx(body.index[t * 3 + 2])]
    const d = Math.min(segDist(mid, tri[0], tri[1]), segDist(mid, tri[1], tri[2]), segDist(mid, tri[2], tri[0]))
    if (d > tol) continue
    const face = body.triFace[t]
    const had = faces.get(face)
    if (had !== undefined && had.d <= d) continue
    const normal = unit(cross(sub(tri[1], tri[0]), sub(tri[2], tri[0])))
    if (normal === null) continue
    faces.set(face, { normal, centroid: [(tri[0][0] + tri[1][0] + tri[2][0]) / 3, (tri[0][1] + tri[1][1] + tri[2][1]) / 3, (tri[0][2] + tri[1][2] + tri[2][2]) / 3], d })
  }
  let best: { dir: V; score: number } | null = null
  // each face's direction away from the edge, in the face (the two closest faces' only)
  const across: { dir: V; d: number }[] = []
  for (const { normal, centroid, d: near } of faces.values()) {
    let d = unit(cross(normal, tangent))
    if (d === null) continue
    if (dot(sub(centroid, mid), d) < 0) d = [-d[0] + 0, -d[1] + 0, -d[2] + 0]
    across.push({ dir: d, d: near })
    const score = dot(normal, up as V)
    if (best === null || score > best.score) best = { dir: d, score }
  }
  if (best === null) return null
  // The wedge the two faces close: its bisector is the sum of their directions away from the edge,
  // the same line as the negated sum of their outward normals, read without trusting the mesh's
  // winding. A fillet's arc and a chamfer's face both sit across it.
  across.sort((a, b) => a.d - b.d)
  if (across.length >= 2) {
    const [a, b] = [across[0].dir, across[1].dir]
    const bisector = unit([a[0] + b[0], a[1] + b[1], a[2] + b[2]])
    const wedge = Math.acos(Math.min(1, Math.max(-1, dot(a, b))))
    if (bisector !== null && wedge > 1e-3) return { anchor: mid, dir: best.dir, bisector, wedge }
  }
  return { anchor: mid, dir: best.dir }
}

/** A fillet's radius or a chamfer's distance drawn across the edge, not along one face (the owner, 11-04:
 *  "It should be at the midpoint along the planes or into the midpoint of the fillet curve"): from
 *  the edge's middle along the bisector, scaled so the grip sits at the current value on the fillet
 *  arc's middle (r (1 / sin(w/2) - 1) from the edge) or on the chamfer face's middle (d cos(w/2)).
 *  Null when the edge has no second face in the drawn body. */
export function edgeToolAxis(frame: EdgeFrame, along: 'fillet' | 'chamfer'): { dir: Vec3Tuple; scale: number } | null {
  if (frame.bisector === undefined || frame.wedge === undefined) return null
  const half = frame.wedge / 2
  const scale = along === 'fillet' ? 1 / Math.sin(half) - 1 : Math.cos(half)
  // a near-flat or knife-edge wedge still draws a grip you can take
  return { dir: frame.bisector, scale: Math.min(10, Math.max(0.05, scale)) }
}

/** The parts of a drawn body a face's rim needs. */
export interface FaceFrameBody {
  readonly positions: ArrayLike<number>
  readonly index: ArrayLike<number>
  readonly triFace: ArrayLike<number>
  readonly faceIds: readonly string[]
}

/** A face's rim (B3, Shell): the middle of the face's outermost boundary side, and the direction
 *  across the face away from that side (in the face's plane, unit). A shell's wall thickness is
 *  drawn there: the opened face's rim is where the wall shows. Null when the face is not in this
 *  body. The tessellation's own boundary is used (a triangle side no other triangle of the face
 *  shares), so it needs no edge data. */
export function faceRimFrame(body: FaceFrameBody, faceId: string): EdgeFrame | null {
  const local = body.faceIds.indexOf(faceId)
  if (local < 0) return null
  const vtx = (i: number): V => [body.positions[i * 3], body.positions[i * 3 + 1], body.positions[i * 3 + 2]]
  // vertices by position (a tessellation may split a face's vertices), rounded to 1e-6 mm
  const key = (v: V) => `${Math.round(v[0] * 1e6)},${Math.round(v[1] * 1e6)},${Math.round(v[2] * 1e6)}`
  const sides = new Map<string, { a: V; b: V; count: number; tri: V[] }>()
  for (let t = 0; t < body.triFace.length; t += 1) {
    if (body.triFace[t] !== local) continue
    const tri = [vtx(body.index[t * 3]), vtx(body.index[t * 3 + 1]), vtx(body.index[t * 3 + 2])]
    for (let k = 0; k < 3; k += 1) {
      const a = tri[k]
      const b = tri[(k + 1) % 3]
      const ka = key(a)
      const kb = key(b)
      const id = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
      const had = sides.get(id)
      if (had !== undefined) had.count += 1
      else sides.set(id, { a, b, count: 1, tri })
    }
  }
  // the outer rim, not a hole's: the boundary side whose middle lies farthest from the face's middle
  // (vertex average of its boundary), so the arrow lies across the wall a shell leaves there
  const boundary = [...sides.values()].filter((s) => s.count === 1)
  if (boundary.length === 0) return null
  const c: V = [0, 0, 0]
  for (const s of boundary) for (let k = 0; k < 3; k += 1) c[k] += (s.a[k] + s.b[k]) / (2 * boundary.length)
  // among the outer sides (middle at least 35% as far out as the farthest; a hole sits nearer the middle), the longest: a straight
  // side's middle rather than a rounded corner's short chord
  const farOf = (s: { a: V; b: V }) => len(sub([(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2, (s.a[2] + s.b[2]) / 2], c))
  const farthest = Math.max(...boundary.map(farOf))
  let best: { a: V; b: V; tri: V[]; l: number } | null = null
  for (const s of boundary) {
    if (farOf(s) < 0.35 * farthest) continue
    const l = len(sub(s.b, s.a))
    if (best === null || l > best.l + 1e-9) best = { a: s.a, b: s.b, tri: s.tri, l }
  }
  if (best === null) return null
  const { a, b, tri } = best
  const normal = unit(cross(sub(tri[1], tri[0]), sub(tri[2], tri[0])))
  const tangent = unit(sub(b, a))
  if (normal === null || tangent === null) return null
  const mid: V = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
  const centroid: V = [(tri[0][0] + tri[1][0] + tri[2][0]) / 3, (tri[0][1] + tri[1][1] + tri[2][1]) / 3, (tri[0][2] + tri[1][2] + tri[2][2]) / 3]
  let d = unit(cross(normal, tangent))
  if (d === null) return null
  if (dot(sub(centroid, mid), d) < 0) d = [-d[0] + 0, -d[1] + 0, -d[2] + 0]
  return { anchor: mid, dir: d, normal, length: best.l }
}
