// P5-2: variable-radius (linear law) fillet on the P5-1 kernel.
//
// The kernel binds `filletLinearWithHistory(solid, edge, r0, r1, start, ...)`:
// ONE edge, its radius linear in arc length from `start` (an exact end of the
// edge) to the other end. It refuses an edge whose tangent contour is more than
// that edge, or closed. So:
//  - which end is Start is decided here, from the edge's own two end points,
//    the same way on every route (Model preview, saved replay, headless CAM);
//  - several edges run as one pass each, every later pass re-finding its edge
//    in the new shape by the point at its middle (what P2-17 does for uneven
//    chamfers);
//  - picked edges that share an end are refused up front: a later pass would
//    meet an edge an earlier one already trimmed, and the law would no longer
//    run end to end;
//  - picked edges joined by a neighbour shorter than the radius can still be
//    trimmed by an earlier pass at one end (LATER-62). The law is in arc
//    length along the picked edge, so the trimmed edge gets the radius the
//    law has at its new end (lawOnTrimmed). Trimmed at both ends is refused.
// One edge keeps the kernel's own face history. Several edges get it matched
// from surfaces (matchFaceHistory), as the uneven chamfer does.

import type { EvolutionData, OcctKernel, ShapeHandle } from 'occt-wasm'
import { findEdgeThrough, matchFaceHistory } from './unevenChamfer'
import { filletStartEnd } from '../filletShape'

export { filletStartEnd, findEdgeThrough }

type V3 = { x: number; y: number; z: number }

/** Why a variable fillet cannot be tried at all (checked before the kernel). */
export class VariableFilletRefusal extends Error {
  readonly cause: 'law-shared-corner' | 'law-closed-edge' | 'law-not-one-solid' | 'law-edge-trimmed'
  constructor(cause: VariableFilletRefusal['cause'], message: string) {
    super(message)
    this.cause = cause
  }
}

const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const len = (a: V3): number => Math.hypot(a.x, a.y, a.z)
const near = (a: V3, b: V3): boolean => len(sub(a, b)) <= 1e-5

interface EdgeEnds { a: V3; b: V3; mid: V3 }

function endsOf(k: OcctKernel, e: ShapeHandle): EdgeEnds {
  const cp = k.curveParameters(e)
  return {
    a: k.curvePointAtParam(e, cp.first),
    b: k.curvePointAtParam(e, cp.last),
    mid: k.curvePointAtParam(e, (cp.first + cp.last) / 2),
  }
}

interface PassLaw { start: V3; startRadius: number; endRadius: number }

/**
 * LATER-62: the law for one later pass on the picked edge as it is now.
 * `start`/`end` are the picked edge's Start and End points, `length` its arc
 * length; `now` and `nowLength` are the same edge in the current shape. An
 * untouched edge keeps the asked radii and Start exactly. An edge an earlier
 * round trimmed at one end keeps the asked law along what is left: the new
 * end's radius is the law's value at that arc length. Null when both ends
 * moved (where the new Start sits along the old edge is not known).
 */
export function lawOnTrimmed(
  start: V3, end: V3, length: number, now: EdgeEnds, nowLength: number, startRadius: number, endRadius: number,
): PassLaw | null {
  const startKept = near(now.a, start) || near(now.b, start)
  const endKept = near(now.a, end) || near(now.b, end)
  if (startKept && endKept) return { start, startRadius, endRadius }
  if (!startKept && !endKept) return null
  const at = (s: number) => startRadius + (endRadius - startRadius) * Math.min(1, Math.max(0, s / length))
  if (startKept) return { start, startRadius, endRadius: at(nowLength) }
  // Start was trimmed: the edge's new Start is its end that is not the old End.
  return { start: near(now.a, end) ? now.b : now.a, startRadius: at(length - nowLength), endRadius }
}

/**
 * Build the variable fillet. `scale` multiplies both radii (1 = as asked).
 * Returns evolution data in the kernel's layout; the result is caller-owned.
 * Throws VariableFilletRefusal for a pick it will not try, and the kernel's own
 * error when the kernel cannot build it.
 */
export function buildVariableFillet(
  k: OcctKernel,
  shape: ShapeHandle,
  edges: ShapeHandle[],
  startRadius: number,
  endRadius: number,
  flip: boolean,
  inputHashes: number[],
  hm: number,
): EvolutionData {
  const tracks = edges.map((e) => endsOf(k, e))
  for (const t of tracks) {
    if (near(t.a, t.b)) throw new VariableFilletRefusal('law-closed-edge', 'a variable radius needs an edge with two ends; this edge closes on itself')
  }
  for (let i = 0; i < tracks.length; i++) {
    for (let j = i + 1; j < tracks.length; j++) {
      const [p, q] = [tracks[i], tracks[j]]
      if (near(p.a, q.a) || near(p.a, q.b) || near(p.b, q.a) || near(p.b, q.b)) {
        throw new VariableFilletRefusal('law-shared-corner', 'a variable radius needs picked edges that do not meet at a corner')
      }
    }
  }
  const ends = tracks.map((t) => filletStartEnd(t.a, t.b, flip))
  const starts = ends.map((e) => e.start)
  // The binding casts its input to a solid, so a boolean's compound is handed
  // over as its one solid.
  const solids = k.getSubShapes(shape, 'solid')
  if (solids.length !== 1) {
    for (const x of solids) { try { k.release(x) } catch { /* released */ } }
    throw new VariableFilletRefusal('law-not-one-solid', `a variable radius needs one solid body, found ${solids.length}`)
  }
  if (edges.length === 1) {
    try {
      return k.filletLinearWithHistory(solids[0], edges[0], startRadius, endRadius, starts[0], inputHashes, hm)
    } finally {
      if (solids[0] !== shape) { try { k.release(solids[0]) } catch { /* released */ } }
    }
  }
  let current = solids[0]
  const release = (s: ShapeHandle) => { if (s !== shape) { try { k.release(s) } catch { /* released */ } } }
  try {
    tracks.forEach((t, n) => {
      const faces = k.getSubShapes(current, 'face')
      const all = k.getSubShapes(current, 'edge')
      try {
        const i = findEdgeThrough(k, all, t.mid)
        if (i < 0) throw new Error('picked edge was consumed by an earlier pass')
        const law = lawOnTrimmed(ends[n].start, ends[n].end, k.curveLength(edges[n]), endsOf(k, all[i]), k.curveLength(all[i]), startRadius, endRadius)
        if (!law) throw new VariableFilletRefusal('law-edge-trimmed', 'a variable radius cannot run along an edge that another picked edge\'s round trims at both ends; fillet those edges one at a time')
        const hashes = faces.map((f) => k.hashCode(f, hm))
        const evo = k.filletLinearWithHistory(current, all[i], law.startRadius, law.endRadius, law.start, hashes, hm)
        release(current)
        current = evo.result
      } finally {
        for (const s of [...faces, ...all]) { try { k.release(s) } catch { /* released */ } }
      }
    })
    const result = current
    current = shape
    return { result, modified: matchFaceHistory(k, shape, result, hm), generated: [], deleted: [] }
  } catch (e) {
    release(current)
    throw e
  }
}
