// P1 D10 (TOOLPATH-SPEC E2, Architect 11-12): Face level starts that land in
// material honour the Entry type. Owner: "helical entry or ramped entry is
// always preferred". In order:
//  1. A start in the overrun keeps its plunge (it is in air).
//  2. A start in material whose pass reaches open air behind it, through the
//     faced region only (centres on the fill, so Inside never overhangs its
//     boundary), enters from the side: plunge in air there, then feed in.
//  3. Otherwise the chosen Entry type: a ramp at the Ramp angle zigzagging along
//     the start of the pass (the line the pass cuts anyway).
//  4. A plunge only when neither fits (Entry type Plunge, or no straight pass start).
import type { ToolpathMove, ToolpathStockBlock } from '../types'
import type { StockState } from '../stockState'
import { pointInPolygon } from '../geometry'
import { distanceToLoop } from '../spiralPlan'
import { ENTRY_CLEARANCE_MM, usableStock } from '../moves'
import { entryFallback, entryChoiceName, reportEntry } from '../../../kernel/notices/entryReport'

type Pt = { x: number; y: number }
const EPS = 1e-6
const STEP_MM = 0.5
/** A ramp follows at most this much of the path ahead, in at most this many legs. */
const MAX_RAMP_PATH_MM = 200
const MAX_RAMP_LEGS = 8
/** A side drop toward the stock edge looks at most this far. */
const MAX_SIDE_REACH_MM = 60

export interface FaceEntryContext {
  notify?: (message: string) => void
  entryType: 'plunge' | 'ramp_linear'
  rampAngleDeg: number
  rampRate: number
  toolRadius: number
  /** The authored stock top: the material when no stock is known. */
  topZ: number
  /** The faced footprint the authored top covers when no stock is known. */
  boundary: Pt[]
  /** Tool-centre fill loops and their holes: every centre in them is faced on each level. */
  fillLoops: Pt[][]
  holes: Pt[][]
  /** Each level's depth, top down. */
  depths: number[]
  stockBlock?: ToolpathStockBlock
  remainingStock?: StockState
  /** Inside holds every centre to the fill; otherwise a side drop may stand in open air beyond the stock. */
  containment?: 'inside' | 'center' | 'outside'
}

/**
 * P1 D10 (Architect 11-13, general face rule): does a level start at `at`, cutting
 * toward `toward` at `depth`, need no ramp or plunge into material - either it
 * already stands in air, or a side entry reaches it from open air through faced
 * material only? Asked before the level is cut, so nothing of it is cleared yet.
 */
export function faceStartEntersFromSide(ctx: FaceEntryContext): (at: Pt, toward: Pt, depth: number) => boolean {
  const kit = entryKit(ctx)
  return (at, toward, depth) => {
    if (!(kit.levelTop(at, depth) > depth + EPS)) return true
    const straight: ToolpathMove = { type: 'feed', x: toward.x, y: toward.y, z: depth, role: 'cut' }
    return Math.hypot(toward.x - at.x, toward.y - at.y) > EPS && kit.sideEntry(at, depth, straight, []) !== undefined
  }
}

function entryKit(ctx: FaceEntryContext) {
  const remaining = usableStock(ctx.remainingStock)
  const r = ctx.toolRadius
  const faced = (p: Pt) => ctx.fillLoops.some(l => pointInPolygon(p, l)) && !ctx.holes.some(h => pointInPolygon(p, h))
  // The material top at a point, before this operation (-Infinity where there is none).
  const topAt = (p: Pt): number => {
    if (remaining) {
      const b = remaining.bounds, res = remaining.resolutionMm
      const ix = Math.floor((p.x - b.minX) / res), iy = Math.floor((p.y - b.minY) / res)
      if (ix < 0 || iy < 0 || ix >= remaining.nx || iy >= remaining.ny) return -Infinity
      const z = remaining.topZ[iy * remaining.nx + ix]
      return z > remaining.bottomZ ? z : -Infinity
    }
    if (ctx.stockBlock) {
      const b = ctx.stockBlock
      return p.x > b.min.x && p.x < b.max.x && p.y > b.min.y && p.y < b.max.y ? b.max.z : -Infinity
    }
    return pointInPolygon(p, ctx.boundary) ? ctx.topZ : -Infinity
  }
  // The highest material under the cutter disk at `c` (a ring of samples and the centre).
  const disk = (c: Pt, radius = r - EPS): Pt[] => {
    const out: Pt[] = [c]
    for (const f of [0.5, 1]) for (let k = 0; k < 24; k++) {
      const a = k * Math.PI / 12
      out.push({ x: c.x + Math.cos(a) * radius * f, y: c.y + Math.sin(a) * radius * f })
    }
    return out
  }
  const blockTop = (c: Pt): number | undefined => {
    if (remaining || !ctx.stockBlock) return undefined
    const b = ctx.stockBlock
    const dx = Math.max(b.min.x - c.x, 0, c.x - b.max.x), dy = Math.max(b.min.y - c.y, 0, c.y - b.max.y)
    return Math.hypot(dx, dy) < r - EPS ? b.max.z : -Infinity
  }
  const materialUnder = (c: Pt): number => {
    const block = blockTop(c)
    if (block !== undefined) return block
    if (!remaining && !ctx.stockBlock && (pointInPolygon(c, ctx.boundary) || distanceToLoop(c, ctx.boundary) < r - EPS)) return ctx.topZ
    return Math.max(...disk(c).map(topAt))
  }
  // The material a level meets: what the level above left wherever it faced.
  const levelTop = (c: Pt, depth: number): number => {
    const level = ctx.depths.indexOf(depth)
    const top = materialUnder(c)
    return level > 0 && faced(c) ? Math.min(top, ctx.depths[level - 1]) : top
  }

  // A cutter at `c` touches only material this level faces anyway: every point
  // of its disk standing above `depth` lies within the cutter's reach of the fill.
  // (or inside the faced boundary itself: a corner the fill rounds off is still the operator's face).
  const reachable = (q: Pt) => (pointInPolygon(q, ctx.boundary) || ctx.fillLoops.some(l => pointInPolygon(q, l) || distanceToLoop(q, l) <= r + EPS)) &&
    !ctx.holes.some(h => pointInPolygon(q, h) && distanceToLoop(q, h) > EPS)
  const onFill = (c: Pt) => ctx.fillLoops.some(l => pointInPolygon(c, l) || distanceToLoop(c, l) <= EPS) &&
    !ctx.holes.some(h => pointInPolygon(c, h) && distanceToLoop(c, h) > EPS)

  // This level's own cuts so far: a centre within the cutter radius of one stands in cleared stock.
  const levelCuts = (done: readonly ToolpathMove[], depth: number) => {
    const segs: [Pt, Pt][] = []
    for (let k = 1; k < done.length; k++) {
      const a = done[k - 1], b = done[k]
      if (b.type === 'feed' && Math.abs(a.z - depth) <= EPS && Math.abs(b.z - depth) <= EPS) segs.push([a, b])
    }
    return segs
  }
  const swept = (q: Pt, segs: readonly [Pt, Pt][]) => segs.some(([a, b]) => {
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / l2)) : 0
    return Math.hypot(a.x + t * dx - q.x, a.y + t * dy - q.y) <= r - EPS
  })
  // Material standing above `depth` at one point of the level.
  const pointTop = (q: Pt, depth: number, segs: readonly [Pt, Pt][]) => {
    if (swept(q, segs)) return -Infinity
    const level = ctx.depths.indexOf(depth), top = topAt(q)
    return level > 0 && faced(q) ? Math.min(top, ctx.depths[level - 1]) : top
  }
  const clearAt = (c: Pt, depth: number, done: readonly ToolpathMove[]) => {
    const segs = levelCuts(done, depth)
    return segs.length > 0 && disk(c).every(q => !(pointTop(q, depth, segs) > depth + EPS))
  }
  const inStock = (c: Pt) => remaining || ctx.stockBlock ? Number.isFinite(topAt(c)) : pointInPolygon(c, ctx.boundary)
  const sideEntry = (at: Pt, depth: number, straight: ToolpathMove | undefined, done: readonly ToolpathMove[]): Pt | undefined => {
    const segs = levelCuts(done, depth)
    const dirs: { x: number; y: number; reach: number }[] = []
    const base = 4 * r + 2
    if (straight) {
      const len = Math.hypot(straight.x - at.x, straight.y - at.y), ux = (straight.x - at.x) / len, uy = (straight.y - at.y) / len
      dirs.push({ x: -ux, y: -uy, reach: base }, { x: -uy, y: ux, reach: base }, { x: uy, y: -ux, reach: base })
    }
    const b = ctx.stockBlock
    if (b && !remaining) {
      const edges = [{ x: -1, y: 0, d: at.x - b.min.x }, { x: 1, y: 0, d: b.max.x - at.x }, { x: 0, y: -1, d: at.y - b.min.y }, { x: 0, y: 1, d: b.max.y - at.y }]
      const near = edges.reduce((p, q) => (q.d < p.d ? q : p))
      if (near.d >= 0) dirs.push({ x: near.x, y: near.y, reach: Math.min(near.d + r + 1, MAX_SIDE_REACH_MM) })
    }
    const step = Math.min(0.5, r / 2)
    let best: { c: Pt; t: number } | undefined
    for (const d of dirs) {
      for (let t = step; t <= d.reach + EPS && (!best || t < best.t); t += step) {
        const c = { x: at.x + d.x * t, y: at.y + d.y * t }
        const air = disk(c).every(q => !(pointTop(q, depth, segs) > depth + EPS))
        // On the fill; or, unless Inside, a centre beyond the stock (its cutter may still
        // graze the stock edge on the way out, which the check below keeps to faced material).
        if (!onFill(c) && (ctx.containment === 'inside' || inStock(c))) break
        if (!disk(c).every(q => !(pointTop(q, depth, segs) > depth + EPS) || reachable(q))) break
        if (air) { best = { c, t }; break }
      }
    }
    return best?.c
  }
  return { levelTop, clearAt, sideEntry }
}

export function honourFaceEntries(moves: ToolpathMove[], ctx: FaceEntryContext): ToolpathMove[] {
  const { levelTop, clearAt, sideEntry } = entryKit(ctx)
  const out: ToolpathMove[] = []
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i], next = moves[i + 1]
    const prev = out.at(-1)
    if (m.type !== 'feed' || m.role !== 'plunge' || !prev || prev.type !== 'rapid' || prev.x !== m.x || prev.y !== m.y || !(prev.z > m.z)) { out.push(m); continue }
    const at = { x: m.x, y: m.y }, depth = m.z
    if (!(levelTop(at, depth) > depth + EPS) || clearAt(at, depth, out)) { out.push(m); continue }   // 1. in air
    const straight = next && next.type === 'feed' && next.z === depth && Math.hypot(next.x - m.x, next.y - m.y) > EPS ? next : undefined
    // 2. Side entry (Owner 11-12: "drop to the height along the side and then enter with
    // the side of the tool"): the nearest centre whose cutter stands in open air or in what
    // this level already cut, reached by a straight feed that crosses only material the
    // level faces anyway. Looked for back along the pass, to both sides of it, and toward
    // the nearest stock edge; the centre stays on the fill, or (not Inside) in open air.
    const side = sideEntry(at, depth, straight, out)
    if (side) {
      // Move the descent (every rapid stop above the start) to the side point.
      let k = out.length
      while (k > 0 && out[k - 1].type === 'rapid' && out[k - 1].x === m.x && out[k - 1].y === m.y) k--
      for (let j = k; j < out.length; j++) out[j] = { ...out[j], x: side.x, y: side.y }
      // The side point stands in open air down to the level (the cutter disk there
      // meets no material above it), so the descent goes on at rapid to the entry
      // clearance over the level and only that last step is fed.
      const hover = depth + ENTRY_CLEARANCE_MM
      if (out.at(-1)!.z > hover + EPS) out.push({ type: 'rapid', x: side.x, y: side.y, z: hover, role: 'rapid' })
      out.push({ ...m, x: side.x, y: side.y })
      out.push({ type: 'feed', x: m.x, y: m.y, z: depth, feed: straight?.feed ?? m.feed, role: 'cut' })
      continue
    }
    // 3. Ramp at the Ramp angle, zigzagging along the path the level cuts next.
    const angle = ctx.rampAngleDeg
    if (ctx.entryType === 'ramp_linear' && angle > 0 && angle < 90) {
      const ahead: Pt[] = [at]
      let avail = 0
      for (let j = i + 1; j < moves.length && avail < MAX_RAMP_PATH_MM; j++) {
        const q = moves[j]
        if (q.type !== 'feed' || q.z !== depth) break
        avail += Math.hypot(q.x - ahead.at(-1)!.x, q.y - ahead.at(-1)!.y)
        ahead.push({ x: q.x, y: q.y })
      }
      const along = (d: number): Pt => {
        for (let k = 1; k < ahead.length; k++) {
          const a = ahead[k - 1], b = ahead[k], l = Math.hypot(b.x - a.x, b.y - a.y)
          if (d <= l + EPS) { const f = l > EPS ? Math.min(1, d / l) : 0; return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f } }
          d -= l
        }
        return ahead.at(-1)!
      }
      const tan = Math.tan(angle * Math.PI / 180)
      const sampled = (to: number) => { let top = levelTop(at, depth); for (let d = STEP_MM; d < to + STEP_MM; d += STEP_MM) top = Math.max(top, levelTop(along(Math.min(d, to)), depth)); return top }
      // The standoff clears the material under the whole ramp; the leg never
      // runs past the path ahead, and legs come in pairs so the ramp ends on the start.
      let hover = Math.min(prev.z, sampled(avail) + ENTRY_CLEARANCE_MM)
      let legs = Math.max(2, Math.ceil((hover - depth) / tan / Math.max(avail, EPS))); if (legs % 2) legs++
      if (avail > EPS && legs <= MAX_RAMP_LEGS && hover > depth + EPS) {
        const leg = (hover - depth) / tan / legs
        hover = Math.min(hover, Math.max(depth, sampled(leg) + ENTRY_CLEARANCE_MM))
        const legLen = (hover - depth) / tan / legs
        if (hover < prev.z - EPS) out.push({ type: 'rapid', x: m.x, y: m.y, z: hover, role: 'rapid' })
        // Each leg follows the path's own vertices, so a turn is never cut short.
        const marks: number[] = []
        for (let v = 1, d = 0; v < ahead.length; v++) {
          d += Math.hypot(ahead[v].x - ahead[v - 1].x, ahead[v].y - ahead[v - 1].y)
          if (d < legLen - EPS) marks.push(d); else break
        }
        for (let k = 1; k <= legs; k++) {
          const outward = k % 2 === 1, z0 = hover - (hover - depth) * (k - 1) / legs, z1 = k === legs ? depth : hover - (hover - depth) * k / legs
          const stops = outward ? [...marks, legLen] : [...[...marks].reverse(), 0]
          for (const dist of stops) {
            const p = along(dist), f = outward ? dist / legLen : 1 - dist / legLen
            out.push({ type: 'feed', x: p.x, y: p.y, z: dist === stops.at(-1) ? z1 : z0 + (z1 - z0) * f, feed: ctx.rampRate, role: 'ramp' })
          }
        }
        continue
      }
    }
    if(ctx.entryType==='plunge') {out.push(m);continue}
    // No straight path and no proved side shaft: leave this run, keeping the
    // next independent pass and every other region available to the operation.
    const choice=entryFallback({void:()=>clearAt(at,depth,out)?m:null})
    reportEntry(ctx.notify,{chosen:entryChoiceName(ctx.entryType),used:choice?choice.kind:'skip',at:{x:at.x,y:at.y},reason:'no straight path or proved side shaft at this pass'})
    if(choice) {out.push(choice.value);continue}
    while(i+1<moves.length && moves[i+1].type==='feed')i++
  }
  return out
}
