import type { IrMove } from './ir'
import type { LinkTangent } from './tangentTransition'
type Point = { x: number; y: number; z: number }

// G21b (Architect 11-14): a level link that leaves the cut it ends on and joins the cut it
// starts along their own tangents. Arc, straight, arc (the shortest curve of bounded radius
// between two headed points). Each piece is a real arc or line, so the published link is
// G2/G3 + G1 and its corners are tangent by construction. It is only a candidate: the
// non-cutting link proof decides.
type Piece = { arc: true; cx: number; cy: number; r: number; ccw: boolean; start: number; sweep: number } |
  { arc: false; x0: number; y0: number; x1: number; y1: number }
export interface TangentLinkPath { pieces: Piece[]; length: number; turnRad: number; excessRad: number; z: number }

const TAU = 2 * Math.PI
const mod = (a: number) => ((a % TAU) + TAU) % TAU
const pieceLength = (p: Piece) => p.arc ? p.r * p.sweep : Math.hypot(p.x1 - p.x0, p.y1 - p.y0)

/** Every arc-line-arc path of radius r from (a, heading u) to (b, heading v). */
export function tangentLinkPaths(a: Point, u: LinkTangent, b: Point, v: LinkTangent, r: number): TangentLinkPath[] {
  const n = Math.hypot(u.x, u.y), m = Math.hypot(v.x, v.y)
  if (!n || !m || a.z !== b.z || !(r > 0)) return []
  const h0 = Math.atan2(u.y, u.x), h1 = Math.atan2(v.y, v.x)
  const out: TangentLinkPath[] = []
  for (const ccw0 of [true, false]) for (const ccw1 of [true, false]) {
    const s0 = ccw0 ? 1 : -1, s1 = ccw1 ? 1 : -1
    // The centre lies on the turning side: left of the heading for a counter-clockwise turn.
    const c0 = { x: a.x - s0 * r * Math.sin(h0), y: a.y + s0 * r * Math.cos(h0) }
    const c1 = { x: b.x - s1 * r * Math.sin(h1), y: b.y + s1 * r * Math.cos(h1) }
    const dx = c1.x - c0.x, dy = c1.y - c0.y, d = Math.hypot(dx, dy)
    let w: number, s: number
    if (ccw0 === ccw1) { if (d < 1e-9) continue; w = Math.atan2(dy, dx); s = d }
    else {
      if (d < 2 * r) continue
      s = Math.sqrt(d * d - 4 * r * r)
      w = Math.atan2(dy, dx) + s0 * Math.atan2(2 * r, s)
    }
    const sweep0 = ccw0 ? mod(w - h0) : mod(h0 - w), sweep1 = ccw1 ? mod(h1 - w) : mod(w - h1)
    // A point on the circle sits at the heading rotated a quarter turn away from the centre.
    const at = (c: { x: number; y: number }, heading: number, sign: number) => ({ x: c.x + sign * r * Math.sin(heading), y: c.y - sign * r * Math.cos(heading) })
    const t0 = at(c0, w, s0), t1 = at(c1, w, s1)
    const pieces: Piece[] = []
    if (sweep0 * r > 1e-9) pieces.push({ arc: true, cx: c0.x, cy: c0.y, r, ccw: ccw0, start: Math.atan2(a.y - c0.y, a.x - c0.x), sweep: sweep0 })
    if (s > 1e-9) pieces.push({ arc: false, x0: t0.x, y0: t0.y, x1: t1.x, y1: t1.y })
    if (sweep1 * r > 1e-9) pieces.push({ arc: true, cx: c1.x, cy: c1.y, r, ccw: ccw1, start: Math.atan2(t1.y - c1.y, t1.x - c1.x), sweep: sweep1 })
    if (!pieces.length) continue
    const turnRad = sweep0 + sweep1, net = Math.abs(s0 * sweep0 + s1 * sweep1)
    out.push({ pieces, length: pieces.reduce((t, p) => t + pieceLength(p), 0), turnRad, excessRad: turnRad - net, z: a.z })
  }
  return out.sort((p, q) => p.length - q.length)
}

/** The point at path length s. */
export function pathPoint(path: TangentLinkPath, s: number): Point {
  for (const p of path.pieces) {
    const l = pieceLength(p)
    if (s <= l + 1e-12) {
      if (!p.arc) { const t = l ? Math.max(0, s) / l : 0; return { x: p.x0 + (p.x1 - p.x0) * t, y: p.y0 + (p.y1 - p.y0) * t, z: path.z } }
      const angle = p.start + (p.ccw ? 1 : -1) * Math.max(0, s) / p.r
      return { x: p.cx + p.r * Math.cos(angle), y: p.cy + p.r * Math.sin(angle), z: path.z }
    }
    s -= l
  }
  const last = path.pieces.at(-1)!
  return last.arc ? pathPoint({ ...path, pieces: [last] }, pieceLength(last)) : { x: last.x1, y: last.y1, z: path.z }
}

/** The moves covering [s0, s1] of the path; arcs stay arcs (centre relative to each start). */
export function pathMoves(path: TangentLinkPath, s0: number, s1: number, base: Partial<IrMove>): IrMove[] {
  const out: IrMove[] = []
  let at = 0
  for (const p of path.pieces) {
    const l = pieceLength(p), lo = Math.max(s0, at), hi = Math.min(s1, at + l)
    if (hi - lo > 1e-9) {
      const start = pathPoint(path, lo), end = pathPoint(path, hi)
      out.push(p.arc
        ? { ...base, x: end.x, y: end.y, z: path.z, t: 'arc', i: p.cx - start.x, j: p.cy - start.y, cw: !p.ccw } as IrMove
        : { ...base, x: end.x, y: end.y, z: path.z, t: 'feed' } as IrMove)
    }
    at += l
  }
  return out
}

/** Join paths and straight legs end to end; turn and excess count the joints too. */
export function joinTangentPaths(parts: TangentLinkPath[]): TangentLinkPath | undefined {
  if (!parts.length) return
  const pieces = parts.flatMap(p => p.pieces)
  let turn = 0, net = 0, heading: number | undefined
  const turnTo = (h: number) => { if (heading !== undefined) { let d = mod(h - heading + Math.PI) - Math.PI; turn += Math.abs(d); net += d } heading = h }
  for (const p of pieces) {
    if (p.arc) {
      const sign = p.ccw ? 1 : -1, h0 = p.start + sign * Math.PI / 2
      turnTo(h0); turn += p.sweep; net += sign * p.sweep; heading = h0 + sign * p.sweep
    } else turnTo(Math.atan2(p.y1 - p.y0, p.x1 - p.x0))
  }
  return { pieces, length: pieces.reduce((t, p) => t + pieceLength(p), 0), turnRad: turn, excessRad: turn - Math.abs(net), z: parts[0].z }
}

/** A straight leg as a path. */
export function straightPath(a: Point, b: Point): TangentLinkPath {
  return { pieces: [{ arc: false, x0: a.x, y0: a.y, x1: b.x, y1: b.y }], length: Math.hypot(b.x - a.x, b.y - a.y), turnRad: 0, excessRad: 0, z: a.z }
}

/** Each piece's span along the path, and whether it is an arc. */
export function pathSpans(path: TangentLinkPath): Array<{ s0: number; s1: number; arc: boolean }> {
  let at = 0
  return path.pieces.map(p => { const s0 = at; at += pieceLength(p); return { s0, s1: at, arc: p.arc } })
}
