// Board #15 (C3): A/B mirror harness for finishing passes.
//
// A: generate on the part. B: generate on the part mirrored across the plane
// x = mirrorX. Mirror A's cut geometry the same way and compare it with B.
//
// Two questions, read from geometry only (never from labels):
//   1. Shape: does every cut of mirror(A) lie on a cut of B, and every cut of
//      B on a cut of mirror(A), within the tolerance (0.01 mm)?
//   2. Direction: a mirror swaps left and right, so a climb cut in A becomes a
//      conventional cut in mirror(A). If the family honours climb on both
//      parts, B travels each matched cut the OPPOSITE way to mirror(A).
//      "Same way" means one of the two parts was cut against its rule.

import type { PartMesh } from '../../cam3d/kernel/types'
import type { ToolpathMove } from '../../types'

export interface Seg { ax: number; ay: number; az: number; bx: number; by: number; bz: number }

/** Mirror a part across x = mirrorX. Triangle winding is flipped so normals still face out. */
export function mirrorPartX(mesh: PartMesh, mirrorX: number): PartMesh {
  const positions = new Float32Array(mesh.positions.length)
  for (let i = 0; i < mesh.positions.length; i += 3) {
    positions[i] = 2 * mirrorX - mesh.positions[i]
    positions[i + 1] = mesh.positions[i + 1]
    positions[i + 2] = mesh.positions[i + 2]
  }
  const indices = new Uint32Array(mesh.indices.length)
  for (let t = 0; t < mesh.indices.length; t += 3) {
    indices[t] = mesh.indices[t]
    indices[t + 1] = mesh.indices[t + 2]
    indices[t + 2] = mesh.indices[t + 1]
  }
  const min: [number, number, number] = [2 * mirrorX - mesh.bounds.max[0], mesh.bounds.min[1], mesh.bounds.min[2]]
  const max: [number, number, number] = [2 * mirrorX - mesh.bounds.min[0], mesh.bounds.max[1], mesh.bounds.max[2]]
  return { ...mesh, positions, indices, bounds: { min, max }, ...(mesh.faceIds ? { faceIds: mesh.faceIds.slice() } : {}) }
}

/** Roles that remove finish material. Links, leads, ramps and rapids are not compared. */
const CUT_ROLES = new Set(['cut', 'finish', 'wall_follow'])

/** Cutting segments in program order; XY arcs are split into chords of at most `chordMm`. */
export function cutSegments(moves: readonly ToolpathMove[], chordMm = 0.1): Seg[] {
  const segs: Seg[] = []
  for (let i = 1; i < moves.length; i++) {
    const m = moves[i]
    if (!CUT_ROLES.has(m.role ?? 'cut') || m.type === 'rapid') continue
    const p = moves[i - 1]
    if ((m.type === 'arc_cw' || m.type === 'arc_ccw') && (m.arcPlane ?? 'xy') === 'xy' && m.cx !== undefined && m.cy !== undefined) {
      const r = Math.hypot(p.x - m.cx, p.y - m.cy)
      const a0 = Math.atan2(p.y - m.cy, p.x - m.cx)
      let a1 = Math.atan2(m.y - m.cy, m.x - m.cx)
      if (m.type === 'arc_ccw') { while (a1 <= a0) a1 += 2 * Math.PI }
      else { while (a1 >= a0) a1 -= 2 * Math.PI }
      const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) * r / chordMm))
      let px = p.x, py = p.y, pz = p.z
      for (let k = 1; k <= n; k++) {
        const t = k / n, a = a0 + (a1 - a0) * t
        const x = k === n ? m.x : m.cx + r * Math.cos(a)
        const y = k === n ? m.y : m.cy + r * Math.sin(a)
        const z = p.z + (m.z - p.z) * t
        segs.push({ ax: px, ay: py, az: pz, bx: x, by: y, bz: z })
        px = x; py = y; pz = z
      }
      continue
    }
    if (p.x === m.x && p.y === m.y && p.z === m.z) continue
    segs.push({ ax: p.x, ay: p.y, az: p.z, bx: m.x, by: m.y, bz: m.z })
  }
  return segs
}

export function mirrorSegsX(segs: readonly Seg[], mirrorX: number): Seg[] {
  return segs.map(s => ({ ax: 2 * mirrorX - s.ax, ay: s.ay, az: s.az, bx: 2 * mirrorX - s.bx, by: s.by, bz: s.bz }))
}

class SegGrid {
  private readonly cells = new Map<string, number[]>()
  readonly segs: readonly Seg[]
  readonly cell: number
  constructor(segs: readonly Seg[], cell: number) {
    this.segs = segs
    this.cell = cell
    segs.forEach((s, i) => {
      const x0 = Math.floor(Math.min(s.ax, s.bx) / cell), x1 = Math.floor(Math.max(s.ax, s.bx) / cell)
      const y0 = Math.floor(Math.min(s.ay, s.by) / cell), y1 = Math.floor(Math.max(s.ay, s.by) / cell)
      for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
        const k = `${gx},${gy}`
        const list = this.cells.get(k)
        if (list) list.push(i); else this.cells.set(k, [i])
      }
    })
  }
  /** Nearest segment within `reach` (XY ring search), 3D distance. */
  nearest(x: number, y: number, z: number, reach: number): { d: number; i: number } {
    const gx = Math.floor(x / this.cell), gy = Math.floor(y / this.cell)
    const ring = Math.ceil(reach / this.cell)
    let best = { d: Infinity, i: -1 }
    const seen = new Set<number>()
    for (let dx = -ring; dx <= ring; dx++) for (let dy = -ring; dy <= ring; dy++) {
      for (const i of this.cells.get(`${gx + dx},${gy + dy}`) ?? []) {
        if (seen.has(i)) continue
        seen.add(i)
        const d = pointSegDist(x, y, z, this.segs[i])
        if (d < best.d) best = { d, i }
      }
    }
    return best
  }
}

function pointSegDist(x: number, y: number, z: number, s: Seg): number {
  const ux = s.bx - s.ax, uy = s.by - s.ay, uz = s.bz - s.az
  const L2 = ux * ux + uy * uy + uz * uz
  let t = L2 > 0 ? ((x - s.ax) * ux + (y - s.ay) * uy + (z - s.az) * uz) / L2 : 0
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(s.ax + ux * t - x, s.ay + uy * t - y, s.az + uz * t - z)
}

export interface OneWay {
  /** Sampled cut length checked, mm. */
  lengthMm: number
  /** Cut length farther than the tolerance from any cut of the other path, mm. */
  offMm: number
  /** Cut length farther than the looser operation tolerance (chord/sampling), mm. */
  offOpTolMm: number
  /** Part of offMm whose XY lies over the part's footprint box (the rest is edge overrun). */
  offOverPartMm: number
  /** Largest distance found over the part's footprint box (0 without a box). */
  maxOverPartMm: number
  maxOverPartAt: { x: number; y: number; z: number }
  /** Over-part sample length excused as in the air on both paths (see AirRule), mm. */
  airExcusedMm: number
  /** Largest over-part distance excused that way (left out of maxOverPartMm). */
  maxAirExcusedMm: number
  maxAirExcusedAt: { x: number; y: number; z: number }
  /** Largest distance found (capped at the search reach). */
  maxMm: number
  /** Where the largest distance was found (on this side's path). */
  worstAt: { x: number; y: number; z: number }
  /** First few places this side leaves the other by more than the tolerance, 1 mm apart or more. */
  divergences: Array<{ x: number; y: number; z: number; d: number }>
  /** The same, over the part's footprint box only. */
  divergencesOverPart: Array<{ x: number; y: number; z: number; d: number }>
}

export interface MirrorReport extends Record<string, unknown> {
  cutsA: number
  cutsB: number
  /** mirror(A) checked against B. */
  aToB: OneWay
  /** B checked against mirror(A). */
  bToA: OneWay
  /** Of matched cut length (within tolerance), the share B travels opposite to mirror(A) (climb kept). */
  reversedShare: number
  /** Matched cut length B travels the same way as mirror(A), mm (climb lost on one side). */
  sameWayMm: number
  sameWayAt: Array<{ x: number; y: number; z: number }>
}

/**
 * Over the part, a sample farther than `clearMm` from the other path is left out of
 * maxOverPartMm only when, at the sample AND at the nearest point of the other path, the cutter
 * hangs in the air (it can drop `clearMm` straight down without reaching the part), and the two
 * sit at the same distance from the part within `clearMm`. That is two points of a near-vertical
 * step, both tangent to the same wall or both clear of everything. A pass that rides a floor or
 * slope never hangs, so a high or low cut there still counts, and a pass held off a wall by more
 * than `clearMm` on one side only fails the same-distance test. `depthAt` is how far the cutter
 * with its tip at a point reaches into the part (negative = clear), in the compared frame (B's).
 */
/** Contact slack for "hangs": a ball tangent to a wall may touch it by the finish protection's own lift. */
const HANG_SLACK_MM = 0.005

export interface AirRule { depthAt(x: number, y: number, z: number): number; clearMm: number }

function closestOnSeg(x: number, y: number, z: number, s: Seg): [number, number, number] {
  const ux = s.bx - s.ax, uy = s.by - s.ay, uz = s.bz - s.az
  const L2 = ux * ux + uy * uy + uz * uz
  const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - s.ax) * ux + (y - s.ay) * uy + (z - s.az) * uz) / L2)) : 0
  return [s.ax + ux * t, s.ay + uy * t, s.az + uz * t]
}

function sweep(from: readonly Seg[], to: SegGrid, tolMm: number, opTolMm: number, stepMm: number, reach: number, box?: XYBox, air?: AirRule) {
  const out: OneWay = { lengthMm: 0, offMm: 0, offOpTolMm: 0, offOverPartMm: 0, maxOverPartMm: 0, maxOverPartAt: { x: 0, y: 0, z: 0 }, airExcusedMm: 0, maxAirExcusedMm: 0, maxAirExcusedAt: { x: 0, y: 0, z: 0 }, maxMm: 0, worstAt: { x: 0, y: 0, z: 0 }, divergences: [], divergencesOverPart: [] }
  let matched = 0, reversed = 0, sameWay = 0
  const sameWayAt: Array<{ x: number; y: number; z: number }> = []
  for (const s of from) {
    const len = Math.hypot(s.bx - s.ax, s.by - s.ay, s.bz - s.az)
    if (len === 0) continue
    const n = Math.max(1, Math.ceil(len / stepMm))
    const w = len / n
    const tx = (s.bx - s.ax) / len, ty = (s.by - s.ay) / len, tz = (s.bz - s.az) / len
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n
      const x = s.ax + (s.bx - s.ax) * t, y = s.ay + (s.by - s.ay) * t, z = s.az + (s.bz - s.az) * t
      const hit = to.nearest(x, y, z, reach)
      const d = Math.min(hit.d, reach)
      out.lengthMm += w
      if (d > out.maxMm) { out.maxMm = d; out.worstAt = { x, y, z } }
      if (d > opTolMm) out.offOpTolMm += w
      const overPart = !!box && x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY
      let inAir = false
      if (overPart && air && hit.i >= 0 && d > air.clearMm) {
        const [ox, oy, oz] = closestOnSeg(x, y, z, to.segs[hit.i])
        const hangs = (px: number, py: number, pz: number) => air.depthAt(px, py, pz - air.clearMm) <= HANG_SLACK_MM
        inAir = hangs(x, y, z) && hangs(ox, oy, oz) && Math.abs(air.depthAt(x, y, z) - air.depthAt(ox, oy, oz)) <= air.clearMm
        if (inAir) {
          out.airExcusedMm += w
          if (d > out.maxAirExcusedMm) { out.maxAirExcusedMm = d; out.maxAirExcusedAt = { x: round(x), y: round(y), z: round(z) } }
        }
      }
      if (overPart && !inAir && d > out.maxOverPartMm) { out.maxOverPartMm = d; out.maxOverPartAt = { x: round(x), y: round(y), z: round(z) } }
      if (d > tolMm) {
        out.offMm += w
        if (overPart) {
          out.offOverPartMm += w
          if (out.divergencesOverPart.length < 8 && out.divergencesOverPart.every(p => Math.hypot(p.x - x, p.y - y) >= 1)) {
            out.divergencesOverPart.push({ x: round(x), y: round(y), z: round(z), d: round(d) })
          }
        }
        if (out.divergences.length < 8 && out.divergences.every(p => Math.hypot(p.x - x, p.y - y) >= 1)) {
          out.divergences.push({ x: round(x), y: round(y), z: round(z), d: round(d) })
        }
        continue
      }
      const o = to.segs[hit.i]
      const ol = Math.hypot(o.bx - o.ax, o.by - o.ay, o.bz - o.az)
      const dot = (tx * (o.bx - o.ax) + ty * (o.by - o.ay) + tz * (o.bz - o.az)) / ol
      // Only cuts with a clear heading count toward direction (a near-vertical or
      // perpendicular crossing says nothing about climb).
      if (Math.abs(dot) < 0.5) continue
      matched += w
      if (dot < 0) reversed += w
      else {
        sameWay += w
        if (sameWayAt.length < 8 && sameWayAt.every(p => Math.hypot(p.x - x, p.y - y) >= 2)) sameWayAt.push({ x: round(x), y: round(y), z: round(z) })
      }
    }
  }
  out.lengthMm = round(out.lengthMm); out.offMm = round(out.offMm); out.offOpTolMm = round(out.offOpTolMm); out.offOverPartMm = round(out.offOverPartMm); out.maxOverPartMm = round(out.maxOverPartMm); out.maxMm = round(out.maxMm)
  out.airExcusedMm = round(out.airExcusedMm); out.maxAirExcusedMm = round(out.maxAirExcusedMm)
  out.worstAt = { x: round(out.worstAt.x), y: round(out.worstAt.y), z: round(out.worstAt.z) }
  return { out, matched, reversed, sameWay, sameWayAt }
}

export interface XYBox { minX: number; maxX: number; minY: number; maxY: number }

function round(v: number): number { return Math.round(v * 1000) / 1000 }

/**
 * Compare mirror(A) with B. `tolMm` is the shape tolerance; `stepMm` the
 * sampling step along each cut; `reachMm` caps the search (a distance at the cap
 * means "nothing within reach").
 */
export function compareMirrored(
  movesA: readonly ToolpathMove[], movesB: readonly ToolpathMove[], mirrorX: number,
  opts: { tolMm?: number; opTolMm?: number; stepMm?: number; reachMm?: number; partBox?: XYBox; air?: AirRule } = {},
): MirrorReport {
  const tolMm = opts.tolMm ?? 0.01, opTolMm = opts.opTolMm ?? 0.05, stepMm = opts.stepMm ?? 0.2, reachMm = opts.reachMm ?? 2
  const a = mirrorSegsX(cutSegments(movesA), mirrorX)
  const b = cutSegments(movesB)
  const ga = new SegGrid(a, 1), gb = new SegGrid(b, 1)
  const ab = sweep(a, gb, tolMm, opTolMm, stepMm, reachMm, opts.partBox, opts.air)
  const ba = sweep(b, ga, tolMm, opTolMm, stepMm, reachMm, opts.partBox, opts.air)
  return {
    cutsA: a.length,
    cutsB: b.length,
    aToB: ab.out,
    bToA: ba.out,
    reversedShare: ab.matched > 0 ? round(ab.reversed / ab.matched) : 0,
    sameWayMm: round(ab.sameWay),
    sameWayAt: ab.sameWayAt,
  }
}
