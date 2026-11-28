// P1-WO6 (route B): hand the waterline slicer the same surface with fewer
// triangles. OCL's cost per fibre grows with the triangles in its strip, so a
// flat face split into many coplanar facets (exported tessellation, midpoint
// subdivision) costs many times one face. Here each edge-connected set of
// coplanar facets is replaced by a triangulation of its own boundary polygon:
//   - facets join a face only when their normal is within NORMAL_TOL of the
//     face's seed normal AND every vertex lies within PLANE_TOL_MM of its plane;
//   - a face's boundary drops only vertices where exactly two feature edges
//     meet in a straight line (within PLANE_TOL_MM), so every neighbouring face
//     drops the same vertices and no crack or T-junction appears;
//   - the new triangles use original vertex coordinates only, lie in the face,
//     and must reproduce the face's area; anything unexpected (pinched or
//     non-manifold boundaries, area mismatch, no gain) keeps the original
//     facets. Feature edges are never crossed: a face stops at any non-coplanar
//     neighbour.
// Max deviation of the merged surface from the input is therefore bounded by
// PLANE_TOL_MM (coplanarity) and PLANE_TOL_MM (dropped collinear vertices).
import { ShapeUtils, Vector2 } from 'three';

export type MergeTriangles = number[][][];

/** 1 - cos(angle) between a facet normal and its face's seed normal. */
const NORMAL_TOL = 1e-6;
/** Largest distance of any merged vertex from its face plane / dropped vertex from its edge. */
export const PLANE_TOL_MM = 1e-5;

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);

export interface MergeStats { input: number; output: number; faces: number; maxDeviationMm: number }

/**
 * The same surface as `triangles`, with coplanar facets merged. Output order:
 * every merged face in order of its first input facet, original facets kept
 * in input order among them. Pure and deterministic.
 */
export function mergeCoplanarFacets(triangles: MergeTriangles, stats?: MergeStats): MergeTriangles {
  const n = triangles.length;
  // Weld vertices by exact coordinates (STL facets carry their own copies).
  const ids = new Map<string, number>();
  const pts: V3[] = [];
  const tri = new Int32Array(n * 3);
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) {
    const p = triangles[t][k];
    const key = `${p[0]},${p[1]},${p[2]}`;
    let id = ids.get(key);
    if (id === undefined) { id = pts.length; ids.set(key, id); pts.push([p[0], p[1], p[2]]); }
    tri[3 * t + k] = id;
  }
  const normal: V3[] = new Array(n), area = new Float64Array(n);
  for (let t = 0; t < n; t++) {
    const c = cross(sub(pts[tri[3 * t + 1]], pts[tri[3 * t]]), sub(pts[tri[3 * t + 2]], pts[tri[3 * t]]));
    const l = len(c);
    area[t] = l / 2;
    normal[t] = l > 0 ? [c[0] / l, c[1] / l, c[2] / l] : [0, 0, 0];
  }
  // Directed edge -> facet; an undirected edge with exactly two opposite
  // facets is manifold. Anything else is a feature/boundary edge.
  const edgeKey = (a: number, b: number) => a * 0x100000000 + b;
  const half = new Map<number, number>();
  let manifold = true;
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) {
    const key = edgeKey(tri[3 * t + k], tri[3 * t + (k + 1) % 3]);
    if (half.has(key)) manifold = false;
    half.set(key, t);
  }
  const face = new Int32Array(n).fill(-1);
  const seeds = Array.from({ length: n }, (_, t) => t).sort((a, b) => area[b] - area[a] || a - b);
  const faces: { seed: number; members: number[]; normal: V3; offset: number }[] = [];
  if (manifold) for (const seed of seeds) {
    if (face[seed] >= 0 || !(area[seed] > 0)) continue;
    const nrm = normal[seed], offset = dot(nrm, pts[tri[3 * seed]]);
    const f = faces.length, members = [seed];
    face[seed] = f;
    for (let i = 0; i < members.length; i++) {
      const t = members[i];
      for (let k = 0; k < 3; k++) {
        const u = half.get(edgeKey(tri[3 * t + (k + 1) % 3], tri[3 * t + k]));
        if (u === undefined || face[u] >= 0 || !(area[u] > 0)) continue;
        if (1 - dot(normal[u], nrm) > NORMAL_TOL) continue;
        let flat = true;
        for (let j = 0; j < 3 && flat; j++) flat = Math.abs(dot(nrm, pts[tri[3 * u + j]]) - offset) <= PLANE_TOL_MM;
        if (!flat) continue;
        face[u] = f; members.push(u);
      }
    }
    faces.push({ seed, members, normal: nrm, offset });
  }
  // Feature graph: undirected edges between different faces (or unmerged facets).
  const faceOf = (t: number) => face[t] >= 0 && faces[face[t]].members.length > 1 ? face[t] : -1 - t;
  const featureNbrs = new Map<number, Set<number>>();
  const addNbr = (a: number, b: number) => { let s = featureNbrs.get(a); if (!s) featureNbrs.set(a, s = new Set()); s.add(b); };
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) {
    const a = tri[3 * t + k], b = tri[3 * t + (k + 1) % 3];
    const u = half.get(edgeKey(b, a));
    if (u === undefined || faceOf(u) !== faceOf(t)) { addNbr(a, b); addNbr(b, a); }
  }
  const removable = (v: number): boolean => {
    const s = featureNbrs.get(v);
    if (!s || s.size !== 2) return false;
    const [a, b] = [...s];
    const ab = sub(pts[b], pts[a]), av = sub(pts[v], pts[a]);
    const l = len(ab);
    if (!(l > 0)) return false;
    const along = dot(av, ab) / l;
    return along > 0 && along < l && len(cross(ab, av)) / l <= PLANE_TOL_MM;
  };

  const replaced = new Map<number, number[][][]>(); // face -> new triangles
  let maxDeviation = 0;
  for (let f = 0; f < faces.length; f++) {
    const { members, normal: nrm, offset } = faces[f];
    if (members.length < 2) continue;
    const out = triangulateFace(members, tri, pts, half, edgeKey, face, f, nrm, removable, area);
    if (out === null || out.length >= members.length) continue;
    replaced.set(f, out);
    for (const t of members) for (let j = 0; j < 3; j++)
      maxDeviation = Math.max(maxDeviation, Math.abs(dot(nrm, pts[tri[3 * t + j]]) - offset));
  }
  const result: MergeTriangles = [];
  const emitted = new Set<number>();
  for (let t = 0; t < n; t++) {
    const f = face[t];
    if (f >= 0 && replaced.has(f)) {
      if (!emitted.has(f)) { emitted.add(f); result.push(...replaced.get(f)!); }
    } else result.push(triangles[t]);
  }
  if (stats) Object.assign(stats, { input: n, output: result.length, faces: replaced.size, maxDeviationMm: maxDeviation });
  return result;
}

function triangulateFace(
  members: number[], tri: Int32Array, pts: V3[], half: Map<number, number>,
  edgeKey: (a: number, b: number) => number, face: Int32Array, f: number, nrm: V3,
  removable: (v: number) => boolean, area: Float64Array,
): number[][][] | null {
  // Boundary half-edges of the face, as next[a] = b (CCW about the normal).
  const next = new Map<number, number>();
  for (const t of members) for (let k = 0; k < 3; k++) {
    const a = tri[3 * t + k], b = tri[3 * t + (k + 1) % 3];
    const u = half.get(edgeKey(b, a));
    if (u !== undefined && face[u] === f) continue;
    if (next.has(a)) return null; // pinched boundary: keep the facets
    next.set(a, b);
  }
  const loops: number[][] = [];
  const seen = new Set<number>();
  let perimeter = 0;
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const loop: number[] = [];
    for (let v = start; !seen.has(v); v = next.get(v)!) {
      if (!next.has(v)) return null;
      seen.add(v); loop.push(v);
    }
    if (loop[0] !== start || next.get(loop[loop.length - 1]) !== start) return null;
    for (let k = 0; k < loop.length; k++) perimeter += len(sub(pts[loop[(k + 1) % loop.length]], pts[loop[k]]));
    const kept = loop.filter(v => !removable(v));
    if (kept.length < 3) return null;
    loops.push(kept);
  }
  // Project onto the dominant axis plane, preserving handedness about nrm.
  const ax = Math.abs(nrm[0]) >= Math.abs(nrm[1]) && Math.abs(nrm[0]) >= Math.abs(nrm[2]) ? 0
    : Math.abs(nrm[1]) >= Math.abs(nrm[2]) ? 1 : 2;
  const [i, j] = ax === 0 ? [1, 2] : ax === 1 ? [2, 0] : [0, 1];
  const flat = (loop: number[]) => loop.map(v => new Vector2(pts[v][i], pts[v][j]));
  const signed = loops.map(l => ShapeUtils.area(flat(l)));
  let outer = 0;
  for (let k = 1; k < loops.length; k++) if (Math.abs(signed[k]) > Math.abs(signed[outer])) outer = k;
  const order = [outer, ...loops.map((_, k) => k).filter(k => k !== outer)];
  const verts = order.flatMap(k => loops[k]);
  // Polygon area must equal the facets' area (projected): holes inside the outer
  // loop only. Dropping a collinear vertex moves the boundary <= PLANE_TOL_MM.
  const areaTol = (facetArea: number) => 1e-9 * facetArea + PLANE_TOL_MM * perimeter;
  const facetArea = members.reduce((s, t) => s + area[t], 0) * Math.abs(nrm[ax]);
  const polyArea = Math.abs(signed[outer]) - order.slice(1).reduce((s, k) => s + Math.abs(signed[k]), 0);
  if (!(Math.abs(polyArea - facetArea) <= areaTol(facetArea))) return null;
  const triangles = ShapeUtils.triangulateShape(flat(loops[outer]), order.slice(1).map(k => flat(loops[k])));
  let outArea = 0;
  const out: number[][][] = [];
  for (const [a, b, c] of triangles) {
    let p = [pts[verts[a]], pts[verts[b]], pts[verts[c]]];
    const cr = cross(sub(p[1], p[0]), sub(p[2], p[0]));
    if (dot(cr, nrm) < 0) p = [p[0], p[2], p[1]];
    outArea += len(cr) / 2;
    out.push(p.map(q => [q[0], q[1], q[2]]));
  }
  if (!(Math.abs(outArea * Math.abs(nrm[ax]) - facetArea) <= areaTol(facetArea))) return null;
  return out;
}

/** Fewer facets than this fraction of the input are needed before the merged
 *  mesh replaces it. Merging changes OCL's fibre sampling slightly, so it is
 *  only worth it where a flat face was split into many facets (measured on the
 *  plate 4x/16x; curved reliefs and STL waves gain <= 3% and are left as-is). */
export const MERGE_MIN_REDUCTION = 0.5;

/** `triangles`, or its coplanar merge when that removes at least half of them. */
export function mergeOverTessellatedFacets(triangles: MergeTriangles): MergeTriangles {
  const merged = mergeCoplanarFacets(triangles);
  return merged.length <= triangles.length * MERGE_MIN_REDUCTION ? merged : triangles;
}
