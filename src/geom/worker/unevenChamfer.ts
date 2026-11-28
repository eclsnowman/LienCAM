// P2-17: uneven chamfer (two distances, or a distance and an angle) on the
// pinned occt-wasm 3.6.1 kernel.
//
// The kernel binds exactly one uneven chamfer: chamferDistAngle(solid, edges,
// d, angleDeg), OCCT's BRepFilletAPI_MakeChamfer::AddDA with the distance on
// the FIRST face of the solid (TopExp_Explorer order) that holds each edge and
// the angle measured from that face. It binds no two-distance call and records
// no history. So, without rebuilding the kernel:
//  - every request becomes (distance, angle) on the kernel's own face per edge,
//    converted from the edge's dihedral angle (law of sines);
//  - edges that need different kernel values run as separate passes, each
//    re-finding the remaining edges in the new shape by position;
//  - the face history the caller needs (input face -> result faces) is matched
//    from surfaces: a chamfer only retrims the faces it touches, so a modified
//    face keeps its plane or cylinder; anything left is a new chamfer face.

import type { OcctKernel, ShapeHandle } from 'occt-wasm'

type V3 = { x: number; y: number; z: number }

export type UnevenChamferKind = 'two-distance' | 'distance-angle'

export interface UnevenChamferSpec {
  kind: UnevenChamferKind
  /** setback on each edge's first face */
  distance: number
  /** two-distance: setback on each edge's second face */
  distance2?: number
  /** distance-angle: chamfer face angle to the first face, degrees */
  angleDeg?: number
  /** swap which face of every edge is its first face */
  flip?: boolean
}

const DEG = Math.PI / 180

/**
 * Pure triangle math. The chamfer cross-section is a triangle with its apex on
 * the edge, legs `dFirst` along the first face and `dSecond` along the second,
 * apex angle `includedDeg` (the wedge the chamfer cuts, 90 on a box corner).
 * Returns the angle at the first face's leg end, between the chamfer and the
 * first face: what OCCT's AddDA takes with distance `dFirst`.
 */
export function angleFromTwoDistances(dFirst: number, dSecond: number, includedDeg: number): number {
  const a = includedDeg * DEG
  return Math.atan2(dSecond * Math.sin(a), dFirst - dSecond * Math.cos(a)) / DEG
}

/** The other two sides of that triangle from one leg and its end angle:
 *  the second leg and the angle at the second leg's end. Null when the angle
 *  leaves no triangle (angle + included >= 180). */
export function swapDistanceAngle(dFirst: number, angleDeg: number, includedDeg: number): { distance: number; angleDeg: number } | null {
  const gamma = 180 - includedDeg - angleDeg
  if (!(gamma > 1e-6) || !(angleDeg > 1e-6)) return null
  return { distance: dFirst * Math.sin(angleDeg * DEG) / Math.sin(gamma * DEG), angleDeg: gamma }
}

/** Kernel (distance, angle) for one edge. `swap` = the kernel's face is the
 *  user's SECOND face. */
export function kernelValuesForEdge(spec: UnevenChamferSpec, scale: number, includedDeg: number, swap: boolean): { distance: number; angleDeg: number } | null {
  const d1 = spec.distance * scale
  if (spec.kind === 'two-distance') {
    const d2 = (spec.distance2 ?? spec.distance) * scale
    if (!(d1 > 0) || !(d2 > 0)) return null
    return swap
      ? { distance: d2, angleDeg: angleFromTwoDistances(d2, d1, includedDeg) }
      : { distance: d1, angleDeg: angleFromTwoDistances(d1, d2, includedDeg) }
  }
  const ang = spec.angleDeg ?? 45
  if (!(d1 > 0) || !(ang > 0) || !(ang < 180 - includedDeg)) return null
  return swap ? swapDistanceAngle(d1, ang, includedDeg) : { distance: d1, angleDeg: ang }
}

const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const dot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z
const len = (a: V3): number => Math.hypot(a.x, a.y, a.z)

interface EdgeTrack {
  /** a point well inside the picked edge (its parameter midpoint) */
  mid: V3
  /** outward normal of the user's FIRST face at `mid` */
  firstNormal: V3
}

function edgeMid(k: OcctKernel, e: ShapeHandle): V3 {
  const cp = k.curveParameters(e)
  return k.curvePointAtParam(e, (cp.first + cp.last) / 2)
}

function normalAt(k: OcctKernel, f: ShapeHandle, p: V3): V3 {
  const uv = k.uvFromPoint(f, p)
  const n = k.surfaceNormal(f, uv.u, uv.v)
  const l = len(n) || 1
  return { x: n.x / l, y: n.y / l, z: n.z / l }
}

/** Faces of `shape` holding `edge`, in the kernel's face order. */
function facesOfEdge(k: OcctKernel, faces: ShapeHandle[], edgeHash: number, hm: number): number[] {
  const out: number[] = []
  faces.forEach((f, i) => {
    const es = k.getSubShapes(f, 'edge')
    try {
      if (es.some((e) => k.hashCode(e, hm) === edgeHash)) out.push(i)
    } finally {
      for (const e of es) { try { k.release(e) } catch { /* released */ } }
    }
  })
  return out
}

/** The edge of `edges` that still runs through `mid` (an earlier pass may have
 *  shortened it at an end, never moved its middle). Shared by the uneven
 *  chamfer and the variable fillet (P5-2). Only edges whose box holds `mid` are
 *  projected: the kernel's projection throws a WebAssembly exception for most
 *  far edges, and thousands of those per pass (a meshed STL's plate has ~2300
 *  edges) leave the kernel's memory broken for the next operation. */
export function findEdgeThrough(k: OcctKernel, edges: ShapeHandle[], mid: V3): number {
  let best = -1
  let bestD = 1e-4
  const pad = 1e-3
  edges.forEach((e, i) => {
    const b = k.getBoundingBox(e, false)
    if (mid.x < b.xmin - pad || mid.x > b.xmax + pad || mid.y < b.ymin - pad || mid.y > b.ymax + pad || mid.z < b.zmin - pad || mid.z > b.zmax + pad) return
    try {
      const d = len(sub(k.projectPointOnEdge(e, mid).point, mid))
      if (d < bestD) { bestD = d; best = i }
    } catch { /* not near */ }
  })
  return best
}

/**
 * Build the uneven chamfer on `edges` of `shape`. Returns the result shape
 * (caller-owned). Throws when the kernel cannot build it, like the equal
 * chamfer does.
 */
export function buildUnevenChamfer(k: OcctKernel, shape: ShapeHandle, edges: ShapeHandle[], spec: UnevenChamferSpec, scale: number, hm: number): ShapeHandle {
  // Pass 0: the user's first face per edge. On a multi-edge pick the face
  // shared by more picked edges comes first (a box's top face for its four top
  // edges), so one Flip moves every edge the same way; a tie keeps the
  // kernel's own order.
  const tracks: EdgeTrack[] = []
  {
    const faces = k.getSubShapes(shape, 'face')
    try {
      const adj = edges.map((e) => facesOfEdge(k, faces, k.hashCode(e, hm), hm))
      const useCount = new Map<number, number>()
      for (const a of adj) for (const i of a) useCount.set(i, (useCount.get(i) ?? 0) + 1)
      edges.forEach((e, n) => {
        const a = adj[n]
        if (a.length !== 2) throw new Error('chamfer edge does not join exactly two faces')
        const [f0, f1] = a
        let first = (useCount.get(f1) ?? 0) > (useCount.get(f0) ?? 0) ? f1 : f0
        if (spec.flip === true) first = first === f0 ? f1 : f0
        const mid = edgeMid(k, e)
        tracks.push({ mid, firstNormal: normalAt(k, faces[first], mid) })
      })
    } finally {
      for (const f of faces) { try { k.release(f) } catch { /* released */ } }
    }
  }

  // The binding casts its input with TopoDS::Solid, so a boolean's result (a
  // compound holding one solid) must be handed over as that solid.
  const solids = k.getSubShapes(shape, 'solid')
  if (solids.length !== 1) {
    for (const x of solids) { try { k.release(x) } catch { /* released */ } }
    throw new Error(`uneven chamfer needs one solid body, found ${solids.length}`)
  }
  let current = solids[0]
  let remaining = tracks.map((_, i) => i)
  const release = (s: ShapeHandle) => { if (s !== shape) { try { k.release(s) } catch { /* released */ } } }
  try {
    for (let pass = 0; remaining.length > 0; pass++) {
      if (pass > edges.length) throw new Error('uneven chamfer did not converge')
      const faces = k.getSubShapes(current, 'face')
      const allEdges = k.getSubShapes(current, 'edge')
      try {
        const plan: Array<{ track: number; edge: ShapeHandle; distance: number; angleDeg: number }> = []
        for (const t of remaining) {
          const ei = findEdgeThrough(k, allEdges, tracks[t].mid)
          if (ei < 0) throw new Error('picked edge was consumed by a neighbouring chamfer')
          const edge = allEdges[ei]
          const adj = facesOfEdge(k, faces, k.hashCode(edge, hm), hm)
          if (adj.length !== 2) throw new Error('chamfer edge does not join exactly two faces')
          const mid = tracks[t].mid
          const n0 = normalAt(k, faces[adj[0]], mid)
          const n1 = normalAt(k, faces[adj[1]], mid)
          // The kernel puts the distance on adj[0]; swap when that is the user's second face.
          const swap = dot(n1, tracks[t].firstNormal) > dot(n0, tracks[t].firstNormal)
          const includedDeg = 180 - Math.acos(Math.max(-1, Math.min(1, dot(n0, n1)))) / DEG
          const v = kernelValuesForEdge(spec, scale, includedDeg, swap)
          if (v === null) throw new Error('chamfer angle leaves no chamfer on this edge')
          plan.push({ track: t, edge, ...v })
        }
        const lead = plan[0]
        const same = (p: typeof lead) => Math.abs(p.distance - lead.distance) <= 1e-9 * Math.max(1, lead.distance) && Math.abs(p.angleDeg - lead.angleDeg) <= 1e-7
        const group = plan.filter(same)
        const next = k.chamferDistAngle(current, group.map((p) => p.edge), lead.distance, lead.angleDeg)
        release(current)
        current = next
        const done = new Set(group.map((p) => p.track))
        remaining = remaining.filter((t) => !done.has(t))
      } finally {
        for (const s of [...faces, ...allEdges]) { try { k.release(s) } catch { /* released */ } }
      }
    }
    return current
  } catch (e) {
    release(current)
    throw e
  }
}

interface SurfaceKey {
  kind: string
  n: V3
  p: V3
  box: { xmin: number; ymin: number; zmin: number; xmax: number; ymax: number; zmax: number }
  radius?: number
}

function surfaceKey(k: OcctKernel, f: ShapeHandle): SurfaceKey {
  const kind = String(k.surfaceType(f))
  const uv = k.uvBounds(f)
  const u = (uv.uMin + uv.uMax) / 2
  const v = (uv.vMin + uv.vMax) / 2
  const n = k.surfaceNormal(f, u, v)
  const p = k.pointOnSurface(f, u, v)
  const box = k.getBoundingBox(f, false)
  let radius: number | undefined
  if (kind === 'cylinder') {
    // circumradius of three points on one latitude circle: the cylinder radius
    const a = k.pointOnSurface(f, u, v)
    const b = k.pointOnSurface(f, u + (2 * Math.PI) / 3, v)
    const c = k.pointOnSurface(f, u + (4 * Math.PI) / 3, v)
    const ab = len(sub(a, b)), bc = len(sub(b, c)), ca = len(sub(c, a))
    const cr = { x: (b.y - a.y) * (c.z - a.z) - (b.z - a.z) * (c.y - a.y), y: (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z), z: (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) }
    const area2 = len(cr)
    if (area2 > 1e-12) radius = (ab * bc * ca) / (2 * area2)
  }
  return { kind, n, p, box, radius }
}

/** True when `r` (a result face) lies on the same surface as `i` (an input face). */
function sameSurface(i: SurfaceKey, r: SurfaceKey): boolean {
  if (i.kind !== r.kind) return false
  const tol = 1e-5
  const inside = r.box.xmin >= i.box.xmin - tol && r.box.ymin >= i.box.ymin - tol && r.box.zmin >= i.box.zmin - tol &&
    r.box.xmax <= i.box.xmax + tol && r.box.ymax <= i.box.ymax + tol && r.box.zmax <= i.box.zmax + tol
  if (!inside) return false
  if (i.kind === 'plane') {
    const nl = len(i.n) * len(r.n) || 1
    return dot(i.n, r.n) / nl > 1 - 1e-9 && Math.abs(dot(i.n, sub(r.p, i.p))) / (len(i.n) || 1) < tol
  }
  // Curved faces: the chamfer trims them, it does not move them; matching the
  // probe radius and requiring the box inside is enough to tell a touched
  // cylinder from a new chamfer face (a chamfer face is a plane or a cone).
  if (i.radius !== undefined && r.radius !== undefined) return Math.abs(i.radius - r.radius) < 1e-4
  return true
}

/**
 * Face history in occt-wasm's flat evolution packing ([inHash, n, ...outs]):
 * every input face whose hash is gone maps to the result faces that lie on
 * its surface. Faces the kernel kept untouched keep their hash and need no
 * record; result faces matching nothing are the new chamfer faces.
 */
export function matchFaceHistory(k: OcctKernel, input: ShapeHandle, result: ShapeHandle, hm: number): number[] {
  const inFaces = k.getSubShapes(input, 'face')
  const outFaces = k.getSubShapes(result, 'face')
  try {
    const inHashes = inFaces.map((f) => k.hashCode(f, hm))
    const outHashes = outFaces.map((f) => k.hashCode(f, hm))
    const outSet = new Set(outHashes)
    const inSet = new Set(inHashes)
    const goneIdx = inFaces.map((_, i) => i).filter((i) => !outSet.has(inHashes[i]))
    const newIdx = outFaces.map((_, i) => i).filter((i) => !inSet.has(outHashes[i]))
    const inKeys = new Map(goneIdx.map((i) => [i, surfaceKey(k, inFaces[i])] as const))
    const outs = new Map<number, number[]>()
    for (const j of newIdx) {
      const rk = surfaceKey(k, outFaces[j])
      const matches = goneIdx.filter((i) => sameSurface(inKeys.get(i)!, rk))
      if (matches.length === 0) continue
      // Two input faces on one surface: the smaller box that still holds it.
      const vol = (i: number) => { const b = inKeys.get(i)!.box; return (b.xmax - b.xmin) + (b.ymax - b.ymin) + (b.zmax - b.zmin) }
      const pick = matches.sort((a, b) => vol(a) - vol(b))[0]
      const list = outs.get(pick) ?? []
      list.push(outHashes[j])
      outs.set(pick, list)
    }
    const flat: number[] = []
    for (const i of goneIdx) {
      const list = outs.get(i) ?? []
      flat.push(inHashes[i], list.length, ...list)
    }
    return flat
  } finally {
    for (const f of [...inFaces, ...outFaces]) { try { k.release(f) } catch { /* released */ } }
  }
}
