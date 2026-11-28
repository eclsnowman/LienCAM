// WO-3378: the smallest inside corner and the narrowest gap a cutter must pass, for the loops of a
// part, and which tools fit them. Pure geometry on the loops as stored (their line and arc segments
// when they carry them, else their points); nothing here changes a toolpath.
//
// The part's material lies inside its outline and outside its holes; a cutter works on the other
// side. A corner limits the cutter when the boundary turns toward the cutter's side there: a sharp
// turn is a corner of radius 0, an arc whose centre lies on the cutter's side has its own radius.
// A round end mill of radius r leaves material in every corner tighter than r. The narrowest gap is
// the shortest span across the cutter's side between two facing walls (a slot's width, a hole's
// diameter); a tool wider than it cannot pass.
import type { Loop2D, Vec2 } from '../../types'

/** Which side of a loop the cutter works on. */
export type CutterSide = 'outside' | 'inside'

export interface CornerFinding {
  /** The corner's radius in mm (0 = a sharp corner). */
  readonly radius: number
  /** Where it is (the corner point, or the arc's midpoint), part-local mm. */
  readonly at: Vec2
  readonly loopId: string
}

export interface GapFinding {
  /** The span across in mm. */
  readonly width: number
  /** The two wall points it spans, part-local mm. */
  readonly from: Vec2
  readonly to: Vec2
  readonly loopIds: readonly [string, string]
}

export interface CornerGapReport {
  /** The tightest inside corner, or undefined when no corner limits a cutter. */
  readonly corner?: CornerFinding
  /** The narrowest gap, or undefined when no two walls face each other across the cutter's side. */
  readonly gap?: GapFinding
}

/** Turns within this angle (degrees) are a smooth join, not a corner. */
const SMOOTH_DEG = 1
/** A join beside an arc fitted back from points is smooth within this angle (degrees): the points
 *  are rounded, so the fitted tangent is a little off the line's. */
const FITTED_SMOOTH_DEG = 8
/** A vertex of a points-only loop turning more than this (degrees) is a sharp corner, never part of
 *  an arc drawn as points. */
const ARC_TURN_MAX_DEG = 45
/** Points of a run fitted as an arc stray at most this far from the circle (mm, and as a share of
 *  its radius), or the run is left as sharp corners. */
const ARC_FIT_MM = 0.01
const ARC_FIT_SHARE = 0.02
/** Rays cast across the cutter's side start this far apart along an arc (degrees). */
const RAY_ARC_DEG = 2

const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y })
const cross = (a: Vec2, b: Vec2) => a.x * b.y - a.y * b.x
const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y
const len = (a: Vec2) => Math.hypot(a.x, a.y)
const unit = (a: Vec2): Vec2 => { const l = len(a); return l > 0 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 } }
const deg = (d: number) => (d * Math.PI) / 180

function signedArea(pts: readonly Vec2[]): number {
  let a = 0
  for (let i = 0; i < pts.length; i++) a += cross(pts[i], pts[(i + 1) % pts.length])
  return a / 2
}

/** The loop's points without a repeated closing point. */
function ring(points: readonly Vec2[]): Vec2[] {
  const out = [...points]
  if (out.length > 1 && len(sub(out[0], out[out.length - 1])) < 1e-9) out.pop()
  return out
}

/** The cutter side of a closed loop: outside an outline, inside a hole. */
export function cutterSideOf(loop: Pick<Loop2D, 'type'>): CutterSide {
  return loop.type === 'hole' ? 'inside' : 'outside'
}

interface Piece {
  /** 'line' from a to b, or 'arc' about c with radius r, turning ccw or not, from a to b (a = b: a
   *  whole circle). */
  readonly kind: 'line' | 'arc'
  readonly a: Vec2
  readonly b: Vec2
  readonly c?: Vec2
  readonly r?: number
  readonly ccw?: boolean
  /** An arc fitted back from points (its end tangents are approximate). */
  readonly fitted?: boolean
}

/** The circle through a run of points (least squares), with how far the points stray from it. */
function fitCircle(pts: readonly Vec2[]): { c: Vec2; r: number; stray: number } | null {
  const n = pts.length
  const mx = pts.reduce((s, p) => s + p.x, 0) / n
  const my = pts.reduce((s, p) => s + p.y, 0) / n
  let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0
  for (const p of pts) {
    const u = p.x - mx, v = p.y - my
    suu += u * u; svv += v * v; suv += u * v
    suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u
  }
  const det = suu * svv - suv * suv
  if (Math.abs(det) < 1e-18) return null
  const bu = (suuu + suvv) / 2, bv = (svvv + svuu) / 2
  const uc = (bu * svv - bv * suv) / det
  const vc = (bv * suu - bu * suv) / det
  const c = { x: uc + mx, y: vc + my }
  const r = Math.sqrt(uc * uc + vc * vc + (suu + svv) / n)
  const stray = Math.max(...pts.map(p => Math.abs(len(sub(p, c)) - r)))
  return Number.isFinite(r) ? { c, r, stray } : null
}

/** A loop stored as points only (a mesh's or an import's outline): its straight runs as lines, and
 *  each run of small turns the same way (an arc drawn as points, often unevenly) fitted back to its
 *  circle when the points lie on one. Anything else stays a sharp corner. */
function piecesFromPoints(pts: readonly Vec2[]): Piece[] {
  const n = pts.length
  const turn = pts.map((p, i) => {
    const tIn = unit(sub(p, pts[(i - 1 + n) % n]))
    const tOut = unit(sub(pts[(i + 1) % n], p))
    return Math.atan2(cross(tIn, tOut), dot(tIn, tOut))
  })
  const bends = (i: number) => Math.abs(turn[i]) > deg(SMOOTH_DEG) && Math.abs(turn[i]) <= deg(ARC_TURN_MAX_DEG)
  const sameWay = (i: number, j: number) => Math.sign(turn[i]) === Math.sign(turn[j])
  const lines = (from: number, count: number): Piece[] =>
    Array.from({ length: count }, (_, k) => ({ kind: 'line' as const, a: pts[(from + k) % n], b: pts[(from + k + 1) % n] }))
  // a whole loop of even turns one way: a circle
  if (n >= 6 && turn.every((_, i) => bends(i) && sameWay(i, 0))) {
    const fit = fitCircle(pts)
    if (fit && fit.stray <= Math.max(ARC_FIT_MM, ARC_FIT_SHARE * fit.r)) {
      return [{ kind: 'arc', a: pts[0], b: pts[0], c: fit.c, r: fit.r, ccw: turn[0] > 0, fitted: true }]
    }
    return lines(0, n)
  }
  // start where the loop does not bend, so no run wraps past the start
  const s = turn.findIndex((_, i) => !bends(i))
  if (s < 0) return lines(0, n)
  const out: Piece[] = []
  let i = 0
  while (i < n) {
    const at = (s + i) % n
    let k = 1
    while (i + k < n && bends((s + i + k) % n) && bends(at) && sameWay(at, (s + i + k) % n)) k++
    if (bends(at) && k >= 3) {
      const run = Array.from({ length: k }, (_, j) => pts[(at + j) % n])
      const fit = fitCircle(run)
      if (fit && fit.stray <= Math.max(ARC_FIT_MM, ARC_FIT_SHARE * fit.r)) {
        out.push({ kind: 'arc', a: run[0], b: run[k - 1], c: fit.c, r: fit.r, ccw: turn[at] > 0, fitted: true })
        out.push(...lines((at + k - 1) % n, 1))
        i += k
        continue
      }
    }
    out.push(...lines(at, 1))
    i += 1
  }
  return out
}

/** The loop as line and arc pieces, start to end and closed. */
function piecesOf(loop: Pick<Loop2D, 'points' | 'segments'>): Piece[] {
  const pts = ring(loop.points)
  if (loop.segments && loop.segments.length > 0 && pts.length > 0) {
    const out: Piece[] = []
    let at = loop.points[0]
    for (const s of loop.segments) {
      if (len(sub(s.to, at)) > 1e-12) {
        out.push(s.type === 'arc' ? { kind: 'arc', a: at, b: s.to, c: s.center, r: s.radius, ccw: !s.clockwise } : { kind: 'line', a: at, b: s.to })
      }
      at = s.to
    }
    if (len(sub(loop.points[0], at)) > 1e-9) out.push({ kind: 'line', a: at, b: loop.points[0] })
    return out
  }
  return piecesFromPoints(pts)
}

function arcStart(p: Piece): number { return Math.atan2(p.a.y - p.c!.y, p.a.x - p.c!.x) }

function arcSweep(p: Piece): number {
  const a1 = Math.atan2(p.b.y - p.c!.y, p.b.x - p.c!.x)
  let d = p.ccw ? a1 - arcStart(p) : arcStart(p) - a1
  while (d <= 1e-12) d += 2 * Math.PI
  return d
}

function arcPoint(p: Piece, f: number): Vec2 {
  const ang = arcStart(p) + (p.ccw ? 1 : -1) * arcSweep(p) * f
  return { x: p.c!.x + p.r! * Math.cos(ang), y: p.c!.y + p.r! * Math.sin(ang) }
}

/** Unit tangent of a piece at a point on it, in travel direction. */
function tangentAt(p: Piece, q: Vec2): Vec2 {
  if (p.kind === 'line') return unit(sub(p.b, p.a))
  const radial = unit(sub(q, p.c!))
  return p.ccw ? { x: -radial.y, y: radial.x } : { x: radial.y, y: -radial.x }
}

interface Oriented {
  readonly loop: Pick<Loop2D, 'id' | 'points' | 'segments' | 'type' | 'layerId' | 'z'>
  readonly pieces: Piece[]
  /** +1 when the cutter's side is on the left of travel, -1 on the right. */
  readonly side: 1 | -1
}

function orient(loop: Oriented['loop'], cutter: CutterSide): Oriented {
  const pieces = piecesOf(loop)
  const pts = pieces.flatMap(p => (p.kind === 'line' ? [p.a] : [p.a, arcPoint(p, 1 / 3), arcPoint(p, 2 / 3)]))
  const ccw = signedArea(pts) > 0
  // inside a ccw loop is on the left
  const side: 1 | -1 = (cutter === 'inside') === ccw ? 1 : -1
  return { loop, pieces, side }
}

/** The normal toward the cutter's side, at a point of a piece. */
function cutterNormal(o: Oriented, p: Piece, q: Vec2): Vec2 {
  const t = tangentAt(p, q)
  return o.side === 1 ? { x: -t.y, y: t.x } : { x: t.y, y: -t.x }
}

/** Every corner of one loop that turns toward the cutter's side. */
function loopCorners(o: Oriented): CornerFinding[] {
  const out: CornerFinding[] = []
  const { pieces, side } = o
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i]
    const next = pieces[(i + 1) % pieces.length]
    // an arc bending toward the cutter: its centre is on the cutter's side
    if (p.kind === 'arc' && (p.ccw ? 1 : -1) === side) out.push({ radius: p.r!, at: arcPoint(p, 0.5), loopId: o.loop.id })
    if (pieces.length === 1 && p.kind === 'arc') continue
    // a sharp turn toward the cutter at the join
    const tIn = tangentAt(p, p.b)
    const tOut = tangentAt(next, next.a)
    const smooth = Math.sin(deg(p.fitted || next.fitted ? FITTED_SMOOTH_DEG : SMOOTH_DEG))
    const turn = cross(tIn, tOut) * side
    if (turn > smooth || (dot(tIn, tOut) < 0 && turn >= 0)) out.push({ radius: 0, at: p.b, loopId: o.loop.id })
  }
  return out
}

interface Wall { readonly o: Oriented; readonly p: Piece }

/** Where a ray first meets a wall piece (t > 0), with the wall's normal toward its cutter side. */
function rayHit(from: Vec2, dir: Vec2, w: Wall | BoxedWall): { t: number; at: Vec2; n: Vec2 } | null {
  const { p } = w
  const EPS = 1e-7
  if (p.kind === 'line') {
    const e = sub(p.b, p.a)
    const den = cross(dir, e)
    if (Math.abs(den) < 1e-15) return null
    const ap = sub(p.a, from)
    const t = cross(ap, e) / den
    const u = cross(ap, dir) / den
    if (t <= EPS || u < -1e-9 || u > 1 + 1e-9) return null
    const at = { x: from.x + dir.x * t, y: from.y + dir.y * t }
    return { t, at, n: cutterNormal(w.o, p, at) }
  }
  const f = sub(from, p.c!)
  const b = dot(f, dir)
  const disc = b * b - (dot(f, f) - p.r! * p.r!)
  if (disc < 0) return null
  const sq = Math.sqrt(disc)
  let best: { t: number; at: Vec2; n: Vec2 } | null = null
  const arc = 'full' in w && w.full !== undefined
    ? { full: w.full, start: w.start!, sweep: w.sweep! }
    : { full: len(sub(p.a, p.b)) < 1e-12, start: arcStart(p), sweep: arcSweep(p) }
  const full = arc.full
  const sweep = arc.sweep
  for (const t of [-b - sq, -b + sq]) {
    if (t <= EPS || (best && t >= best.t)) continue
    const at = { x: from.x + dir.x * t, y: from.y + dir.y * t }
    if (!full) {
      let d = (p.ccw ? 1 : -1) * (Math.atan2(at.y - p.c!.y, at.x - p.c!.x) - arc.start)
      while (d < 0) d += 2 * Math.PI
      while (d >= 2 * Math.PI) d -= 2 * Math.PI
      if (d > sweep + 1e-9) continue
    }
    best = { t, at, n: cutterNormal(w.o, p, at) }
  }
  return best
}

/** Points along a piece to cast rays from (the ends are left to the pieces beside them). */
function rayStarts(p: Piece): Vec2[] {
  if (p.kind === 'line') return [0.02, 0.25, 0.5, 0.75, 0.98].map(f => ({ x: p.a.x + (p.b.x - p.a.x) * f, y: p.a.y + (p.b.y - p.a.y) * f }))
  const n = Math.max(3, Math.ceil(arcSweep(p) / deg(RAY_ARC_DEG)))
  return Array.from({ length: n }, (_, i) => arcPoint(p, (i + 0.5) / n))
}

/** A wall with its bounding box, padded past rayHit's own tolerances. */
interface BoxedWall extends Wall {
  readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number
  /** An arc's own measures, worked out once per wall instead of once per ray. */
  readonly full?: boolean; readonly start?: number; readonly sweep?: number
}
const BOX_PAD = 1e-6

function boxed(w: Wall): BoxedWall {
  const { p } = w
  if (p.kind === 'line') {
    return { ...w, minX: Math.min(p.a.x, p.b.x) - BOX_PAD, maxX: Math.max(p.a.x, p.b.x) + BOX_PAD,
      minY: Math.min(p.a.y, p.b.y) - BOX_PAD, maxY: Math.max(p.a.y, p.b.y) + BOX_PAD }
  }
  const r = p.r! + BOX_PAD
  return { ...w, minX: p.c!.x - r, maxX: p.c!.x + r, minY: p.c!.y - r, maxY: p.c!.y + r,
    full: len(sub(p.a, p.b)) < 1e-12, start: arcStart(p), sweep: arcSweep(p) }
}

/** The ray parameter where it enters the box, or Infinity when it misses it. */
function boxEntry(fx: number, fy: number, dx: number, dy: number, b: BoxedWall): number {
  let lo = -Infinity, hi = Infinity
  if (Math.abs(dx) < 1e-300) { if (fx < b.minX || fx > b.maxX) return Infinity } else {
    const t1 = (b.minX - fx) / dx, t2 = (b.maxX - fx) / dx
    lo = t1 < t2 ? t1 : t2; hi = t1 < t2 ? t2 : t1
  }
  if (Math.abs(dy) < 1e-300) { if (fy < b.minY || fy > b.maxY) return Infinity } else {
    const t1 = (b.minY - fy) / dy, t2 = (b.maxY - fy) / dy
    lo = Math.max(lo, t1 < t2 ? t1 : t2); hi = Math.min(hi, t1 < t2 ? t2 : t1)
  }
  return hi < lo || hi < 0 ? Infinity : lo
}

/** Walls bucketed on a uniform grid by their boxes, so a ray visits only the cells it crosses. */
interface WallGrid {
  readonly x0: number; readonly y0: number; readonly cell: number; readonly nx: number; readonly ny: number
  readonly cells: readonly (readonly number[])[]
}

function wallGrid(walls: readonly BoxedWall[]): WallGrid {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const w of walls) { x0 = Math.min(x0, w.minX); y0 = Math.min(y0, w.minY); x1 = Math.max(x1, w.maxX); y1 = Math.max(y1, w.maxY) }
  const span = Math.max(x1 - x0, y1 - y0, 1e-9)
  const per = Math.max(1, Math.min(256, Math.ceil(Math.sqrt(walls.length))))
  const cell = span / per
  const nx = Math.max(1, Math.ceil((x1 - x0) / cell)), ny = Math.max(1, Math.ceil((y1 - y0) / cell))
  const cells: number[][] = Array.from({ length: nx * ny }, () => [])
  const clampX = (v: number) => Math.min(nx - 1, Math.max(0, Math.floor((v - x0) / cell)))
  const clampY = (v: number) => Math.min(ny - 1, Math.max(0, Math.floor((v - y0) / cell)))
  walls.forEach((w, i) => {
    for (let cy = clampY(w.minY); cy <= clampY(w.maxY); cy++) for (let cx = clampX(w.minX); cx <= clampX(w.maxX); cx++) cells[cy * nx + cx].push(i)
  })
  return { x0, y0, cell, nx, ny, cells }
}

/** The narrowest span across the cutter's side: from each wall, straight out into the cutter's side
 *  to the first wall it meets, which must face back (a slot's other side, a hole's far side).
 *  Exact on lines and arcs, so a hole's span is its diameter and a slot's its width.
 *  A ray only counts when its first hit is nearer than the best gap so far. Each ray walks the wall
 *  grid cell by cell and stops once the next cell starts beyond that bound or beyond a nearer hit
 *  already found, testing only walls whose box it can enter in time: the same walls decide the same
 *  answer, with far fewer exact intersections on many-piece outlines such as gears. */
function narrowestGap(oriented: readonly Oriented[]): GapFinding | undefined {
  const walls: BoxedWall[] = oriented.flatMap(o => o.pieces.map(p => boxed({ o, p })))
  if (walls.length === 0) return undefined
  const grid = wallGrid(walls)
  const seen = new Int32Array(walls.length).fill(-1)
  let ray = 0
  let best: GapFinding | undefined
  for (const w of walls) {
    for (const from of rayStarts(w.p)) {
      const dir = cutterNormal(w.o, w.p, from)
      ray++
      let hit: { t: number; at: Vec2; n: Vec2; w: Wall } | null = null
      const bound = () => Math.min(hit ? hit.t : Infinity, best ? best.width : Infinity)
      const test = (index: number) => {
        if (seen[index] === ray) return
        seen[index] = ray
        const w2 = walls[index]
        if (boxEntry(from.x, from.y, dir.x, dir.y, w2) > bound()) return
        const h = rayHit(from, dir, w2)
        if (h && (!hit || h.t < hit.t)) hit = { ...h, w: w2 }
      }
      // Walk the cells the ray crosses (Amanatides-Woo), from where it enters the grid.
      const { x0, y0, cell, nx, ny, cells } = grid
      const gridBox = { minX: x0, minY: y0, maxX: x0 + nx * cell, maxY: y0 + ny * cell } as BoxedWall
      const enter = boxEntry(from.x, from.y, dir.x, dir.y, gridBox)
      if (enter !== Infinity) {
        const t0 = Math.max(0, enter)
        let cx = Math.min(nx - 1, Math.max(0, Math.floor((from.x + dir.x * t0 - x0) / cell)))
        let cy = Math.min(ny - 1, Math.max(0, Math.floor((from.y + dir.y * t0 - y0) / cell)))
        const stepX = dir.x > 0 ? 1 : dir.x < 0 ? -1 : 0, stepY = dir.y > 0 ? 1 : dir.y < 0 ? -1 : 0
        const nextBoundary = (c: number, step: number, o: number, d: number, origin: number) =>
          step === 0 ? Infinity : ((origin + (step > 0 ? c + 1 : c) * cell) - o) / d
        let tX = nextBoundary(cx, stepX, from.x, dir.x, x0), tY = nextBoundary(cy, stepY, from.y, dir.y, y0)
        const dX = stepX === 0 ? Infinity : cell / Math.abs(dir.x), dY = stepY === 0 ? Infinity : cell / Math.abs(dir.y)
        let cellStart = t0
        for (;;) {
          // A cell the ray reaches only past the bound cannot hold a nearer wall; one cell of slack
          // covers boxes padded across a boundary.
          if (cellStart - cell > bound()) break
          for (const index of cells[cy * nx + cx]) test(index)
          if (tX < tY) { cellStart = tX; tX += dX; cx += stepX } else { cellStart = tY; tY += dY; cy += stepY }
          if (cx < 0 || cy < 0 || cx >= nx || cy >= ny) break
        }
      }
      // the first wall met must face back across the gap; anything else is not a gap
      const found = hit as { t: number; at: Vec2; n: Vec2; w: Wall } | null
      if (!found || dot(found.n, dir) > -1e-6) continue
      if (!best || found.t < best.width) best = { width: found.t, from, to: found.at, loopIds: [w.o.loop.id, found.w.o.loop.id] }
    }
  }
  return best
}

/** The tightest inside corner and the narrowest gap of these closed loops, each on its own cutter
 *  side (outside an outline, inside a hole). Open loops are left out. Loops on different layers or
 *  heights are cut apart, so a gap is measured only between loops of one layer. */
export function cornerGapReport(loops: readonly Pick<Loop2D, 'id' | 'points' | 'segments' | 'type' | 'closed' | 'layerId' | 'z'>[]): CornerGapReport {
  const oriented = loops.filter(l => l.closed && l.type !== 'open' && l.points.length >= 3).map(l => orient(l, cutterSideOf(l)))
  const corners = oriented.flatMap(loopCorners)
  const corner = corners.reduce<CornerFinding | undefined>((m, c) => (m === undefined || c.radius < m.radius ? c : m), undefined)
  const layers = new Map<string, Oriented[]>()
  for (const o of oriented) {
    const key = `${o.loop.layerId ?? ''}|${o.loop.z ?? ''}`
    layers.set(key, [...(layers.get(key) ?? []), o])
  }
  const gap = [...layers.values()].map(narrowestGap).reduce<GapFinding | undefined>((m, g) => (g && (!m || g.width < m.width) ? g : m), undefined)
  return { ...(corner ? { corner } : {}), ...(gap ? { gap } : {}) }
}

/** What a round tool of this diameter does here: whether it reaches into every corner, and
 *  whether it fits through the narrowest gap. */
export interface ToolFit {
  readonly clearsCorners: boolean
  readonly fitsGap: boolean
}

/** The measure's own precision (mm): a 6 mm tool fits a slot measured 5.999 mm wide. */
export const FIT_TOLERANCE = 0.01

export function toolFit(report: CornerGapReport, diameter: number): ToolFit {
  const clearsCorners = report.corner === undefined || diameter / 2 <= report.corner.radius + FIT_TOLERANCE
  const fitsGap = report.gap === undefined || diameter <= report.gap.width + FIT_TOLERANCE
  return { clearsCorners, fitsGap }
}
