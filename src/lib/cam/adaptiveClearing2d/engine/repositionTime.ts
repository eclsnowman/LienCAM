// SPDX-License-Identifier: Apache-2.0
import { landingStockWindow } from '../../../../kernel/linking/adaptive'
import { effectiveMoveRole, isStockCuttingRole } from '../../stockCuttingRoles'
import { ADAPTIVE_3D_ACTIVE } from '../../../../kernel/ops/adaptive/mode'
// WO-2787 fix round 4: what a reposition between two cut passes costs in machine time.
//
// Operator 2026-10-14: "What determines it from a machinist standpoint is cycletime (time in
// the cut versus air cutting) and surface finish ... If we can get there faster to lead into
// cleanup material by staying down and traveling through clear space ... do that ... When the
// best option is a lift retract, straight reposition, plunge, lead-in, and cleanup do that ...
// try to reuse those existing machining best practices."
//
// No new time model. Each candidate becomes the SAME passes processFeature pushes for it
// (ridePasses), those passes are written out by emit.ts's own emitConnectionPass at every
// level of emit's own schedule (emitLevelSchedule), and the moves are timed by the app's own
// job estimate (runtime.ts estimateRuntimeMs - the number the op card shows) at the resolved
// execution feeds. WO-2787 round 6: there is no second copy of the roles. Which role a
// segment carries, and so which feed prices it, is emit's answer, level by level:
//   - 'wallfollow' ride: 'wall_follow' at the cutting feed on a rough level, 'finish' at the
//                        finishing feed on the floor-finish replay;
//   - 'loopback' ride:  'fast_traverse' at the resolved fast-traverse rate;
//   - stop-short ride:  the loopback travel, then the fed tail as the 'lead' pass emits it;
//   - lift:             the passes processFeature will push for it (WO-2787 round 7): the link
//                       as the landing gate and micro-lift proof leave it (full clearance or a
//                       micro-lift hop, a moved landing, clear-air or helix descent), its lead,
//                       the entry ride and the cut from wherever the landing re-seams it, or a
//                       kept-down cleared approach - priced through estimatePassesMs, never a
//                       hand-built link.
// The op card times the job through the machine's accelerations when its profile has them
// (runtime.ts CutTimeMotion, WO-2024). The worker is handed no accelerations, so these prices
// are distance / feed: the op card's number only for a machine whose profile states none.
// Round 4 left accelerations out of the ranking; with them, short moves cost more than this.

import { ZDexelField, maxTraverseIntrusion, removeSweep } from '../../../../cam3d/stock'
import { isTraverseClear } from '../../../../cam3d/stock/traverseClearance'
import { returnEdgeIsCovered } from '../../../../cam3d/rough/returnLink'
import type { CutterSpec } from '../../../../cam3d/kernel/types'
import { replayMovesIntoStock, replaySagittaFor, toolpathMovesToLinearSweeps } from '../../../../cam3d/rough/replayStock'
import { enforceTraverseSafety, TRAVERSE_INTRUSION_TOLERANCE_MM } from '../../../../cam3d/rough/traverseSafety'
import { emitLevelPasses } from '../../../../cam3d/rough/emit'
import { entriesWithoutHelixRoom } from '../../../../cam3d/rough/entryRegions'
import { parseStraightPlungeRefusal, NonCuttingReturnRefusal } from '../../../../cam3d/rough/entryRefusal'
import { irToToolpathMoves } from '../../../../cam3d/ir/toToolpathMoves'
import type { ResolvedFeedrates } from '../../feedrates'
import type { ToolpathMove } from '../../../../types'
import { estimateRuntimeMs, type CutTimeMotion } from '../../runtime'
import type { Pt } from './clipperEngine'
import { emitConnectionPass, emitEntry, STOCK_GUARD_CELL_MM, carveClearedHoles, emitFeature, emitLevelSchedule, prepareEntryRamps, type EmitContext } from './emit'
import type { AdaptivePass, FeatureResult, RepositionChoiceTrace } from './processFeature'

export interface AdaptiveReturnTiming {
  floorHopMm?: number
  rapidRate: number
  feeds: ResolvedFeedrates
  motion?: CutTimeMotion | null
  maxVelocityMmMin?: { x?: number; y?: number; z?: number }
  /** The machine's feed ceiling, mm/min (machineFeedCeiling): a chip-feed raise never posts above it. */
  feedCeilingMmMin?: number
  /** The Z axis's feed ceiling, mm/min (machineZFeedCeiling). */
  zFeedCeilingMmMin?: number
}

export interface RepositionTimeModel {
  /** Qualify 2D shaft/return arrivals against the accepted physical prefix. */
  planarStockProof?: true
  /** The context the feature is emitted with: heights, stepdown, floor replay and the feeds
   *  resolveFeedrates resolved for execution. */
  ctx: EmitContext
  /** mm/min a G0 runs at: the machine rapid the op card's estimate uses. */
  rapidRate: number
  /** Target-machine acceleration and per-axis velocity limits. */
  motion?: CutTimeMotion | null
  maxVelocityMmMin?: { x?: number; y?: number; z?: number }
  /** Model-derived levels use the 3D emitter and its actual stepover feed. */
  rough3d?: { z: number; toolRadius: number; cutter: CutterSpec; stockProven: boolean; materialTopZ: number; stock: ReturnStockSnapshot; returnProofBounds?: {minX:number;minY:number;maxX:number;maxY:number;materialTopZ:number} }
  /** WO-2787 round 7, set by processFeature while the WO-447 gap-fill will ride every stretch
   *  of wall left uncovered: the mm of that wall `rides` newly cover, beyond the stream so far
   *  and `extra`. Absent: no gap-fill follows, and coverage costs nothing later. */
  wallGapMm?: (rides: Pt[][], extra: Pt[][]) => number
  /** WO-2787 round 7, the whole-program check (engine/index.ts): every decision the timed
   *  ladder makes, and the rung a connection must take (null: decide as usual). */
  onChoice?: (decided: RepositionChoiceTrace) => void
  force?: (connStart: Pt, connEnd: Pt) => string | null
  /** A whole-program check's trial run: it records no production request. */
  trial?: true
}

export type RepositionRide = {
  kind: 'wallfollow' | 'loopback'; points: Pt[]; feedFrom?: number
  /** Mixed inter-wall transfer: retain its non-cutting return proof and pricing. */
  connectionReturn?: true
  wallCleanupFallback?: Pt[]
}

/** The passes a kept-down ride is pushed as. WO-466: a STOP-SHORT ride (feedFrom set) is the
 *  at-depth travel (a loopback, when it has length) and the engaged tail (a lead). */
export function ridePasses(ride: RepositionRide): AdaptivePass[] {
  if (ride.feedFrom === undefined) return [{ type: ride.kind, points: ride.points,
    ...(ride.kind === 'wallfollow' && ride.connectionReturn ? { connectionReturn: true } : {}),
    ...(ride.kind === 'loopback' && ride.wallCleanupFallback ? { wallCleanupFallback: ride.wallCleanupFallback } : {}) }]
  const travel = ride.points.slice(0, ride.feedFrom + 1)
  const out: AdaptivePass[] = travel.length >= 2 ? [{ type: 'loopback', points: travel }] : []
  out.push({ type: 'lead', points: ride.points.slice(ride.feedFrom) })
  return out
}

/** How many levels emit writes a candidate at (the routed and stop-short search budgets). */
export function repositionLevelCount(m: RepositionTimeModel): number {
  return m.rough3d ? 1 : emitLevelSchedule(m.ctx).length
}

/** Estimated milliseconds for a kept-down ride summed over every level emit writes it at. */
/** The 2D engine chooses the hop between two pieces of wall by this price (stay down at the
 *  cutting feed, or hop at the fast-traverse feed), so there it keeps the machine's acceleration
 *  even when that is the shared assumed default (Architect 11-14). Priced as distance / feed, every
 *  short hop looks cheaper at the fast feed and the posted F flips on alternate wall pieces
 *  (wo2694(d): 95 feed changes against 11). The 3D rough (rough3d) stays distance / feed: priced
 *  with the assumed default, its rides lose to lifts and Full Suite 3D Rough 1 went from 8 lifts
 *  to 19, air 5.8 -> 17.6 s, cycle 276 -> 294 s. */
export function estimateRepositionMs(ride: RepositionRide, m: RepositionTimeModel): number {
  return estimatePassesMs(ridePasses(ride), ride.points[0], m, !m.rough3d)
}

/** Selector 11-14: a lift's price is RELATIVE - the lift and the cut it lands into, less what a
 *  kept-down ride is followed by (the entry ride and the whole cut). It is below zero when the
 *  lift's landing skips work staying down must do (gt_fix8 at a 100 mm/min finish: the lift
 *  lands past a 3 mm entry ride, -554 ms); that is an honest saving, never a negative flight.
 *  An unenterable option loses and never ties: a lift that cannot enter is Infinity; when only
 *  the kept-down continuation cannot enter, every ride loses (-Infinity); when the cut both share
 *  cannot enter, it is common to both, so the flight is priced alone (`flightOnly`). Never NaN. */
export function relativeLiftMs(landedMs: number, stayedMs: number, flightOnly: () => number): number {
  if (Number.isFinite(landedMs) && Number.isFinite(stayedMs)) return landedMs - stayedMs
  if (Number.isFinite(landedMs)) return -Infinity
  if (Number.isFinite(stayedMs)) return Infinity
  const flight = flightOnly()
  return Number.isNaN(flight) ? Infinity : flight
}

/** The "about the same as the lift" bound a ride must meet to stay down (spec L1, WO-3471: within
 *  10% of the lift). The lift price is relative and may be negative, so the 10% is of its size. */
export function liftWindowMs(liftMs: number): number {
  if (!Number.isFinite(liftMs)) return liftMs
  return liftMs >= 0 ? liftMs * 1.1 : liftMs * 0.9
}

/** Estimated milliseconds of the gap-fill ride that `mm` of wall would take, over every level:
 *  a wall ride of that length at the role emit writes it at (WO-2787 round 7). */
export function estimateWallGapMs(mm: number, m: RepositionTimeModel): number {
  if (!(mm > 0)) return 0
  const o = { x: 0, y: 0 }
  return estimatePassesMs([{ type: 'wallfollow', points: [o, { x: mm, y: 0 }] }], o, m)
}

/** Estimated milliseconds for `passes`, written by emit from `start`, summed over every level. */
export function estimatePassesMs(passes: AdaptivePass[], start: Pt, m: RepositionTimeModel, assumedAcceleration = !!m.planarStockProof): number {
  const { feeds, heights } = m.ctx
  if (m.rough3d) {
    const { z, toolRadius } = m.rough3d
    const anchor: ToolpathMove = {type:'feed',x:start.x,y:start.y,z,feed:feeds.feedRate,role:'cut'}
    const state = timingStocks.get(m.rough3d)
    const stock = state?.candidate ?? restoreReturnStock(m.rough3d.stock)
    let skipped=false
    let ir: ReturnType<typeof emitLevelPasses>
    try { ir = emitLevelPasses(passes, z, heights, {
      linkMotion: { ...m, floorHopMm:m.ctx.floorHopMm, feeds, feedRate:feeds.feedRate, plungeRate:feeds.plungeRate },
      entriesWithoutHelixRoom: state?.cutRegion ? new Set(entriesWithoutHelixRoom({ passes, cutRegion:state.cutRegion })) : undefined,
      pricing:true,floorHopMm:m.ctx.floorHopMm,cursor:{...start,z}, toolRadius, helixAngleDeg:m.ctx.helixAngleDeg,
      onUnenterableEntry:()=>{skipped=true},
      millingDirection:m.ctx.millingDirection,
      stock,cutter:m.rough3d.cutter,stockProven:m.rough3d.stockProven,returnProofBounds:m.rough3d.returnProofBounds,plungeUncutAllowance:0,
    }) } catch (error) {
      // A proposed continuation requiring a forbidden plunge is not a feasible
      // alternative. Refuse its price; final emission still owns its strict
      // descent proof and the existing whole-region helix-room qualification.
      if (error instanceof NonCuttingReturnRefusal || (error instanceof Error && parseStraightPlungeRefusal(error.message))) return Infinity
      throw error
    }
    if(skipped)return Infinity
    const safe = enforceTraverseSafety(ir, {
      proofPurpose:'pricing',
      stock:stock.clone(),cutter:m.rough3d.cutter,stockProven:m.rough3d.stockProven,
      clearanceZ:heights.clearanceZ,materialTopZ:m.rough3d.materialTopZ,initialTip:anchor,
    })
    const moves = irToToolpathMoves({moves:safe.moves,meta:{strategyId:'adaptive',cutterId:'timing'}},feeds)
    return timeMoves([anchor,...moves], m, assumedAcceleration)
  }
  let ms = 0
  const prepared=prepareEntryRamps(passes,m.ctx,undefined,false)
  if(prepared.unenterable)return Infinity
  for (const level of emitLevelSchedule(m.ctx)) {
    // The tool stands at `start` on this level; the anchor move itself is not timed.
    const moves: ToolpathMove[] = [{ type: 'feed', x: start.x, y: start.y, z: level.z, feed: feeds.feedRate, role: 'cut' }]
    for (let i = 0; i < passes.length; i++) emitConnectionPass(moves, passes, i, level, prepared.ctx)
    ms += timeMoves(moves, m, assumedAcceleration)
  }
  return ms
}

/** WO-3452: price a complete continuation with the same emitter and distance/feed
 * model used for individual reposition candidates. Common roughing cancels between
 * orders; finish seams, real Z flights, floor replay and leads remain in the price. */
export function estimateFeatureMs(result: FeatureResult, m: RepositionTimeModel): number {
  let ordinal=0
  const approaches=result.passes.map(p=>p.type==='finish'?result.finishApproaches?.[ordinal++]:undefined)
  if(prepareEntryRamps(result.passes,m.ctx,i=>approaches[i],false).unenterable)return Infinity
  return timeMoves(emitFeature(result, m.ctx), m)
}

/** Velocity-only profiles still constrain Z. Unknown acceleration stays unknown.
 *  Since #1053 a machine that states no acceleration carries the shared assumed default
 *  (assumedAccelerationAxes). That default prices links; it must not reorder the engine's
 *  levels and returns. Priced through it, Full Suite 3D Rough 1 took 14 lifts instead of 7,
 *  air 15.8 -> 29.4 s, cycle 308 -> 321 s (spec Q1 ranks 3-5). Assumed, it is still unknown for
 *  that order. The one exception is the 2D engine's hop choice (estimateRepositionMs, Architect
 *  11-14): it passes `assumedAcceleration` and keeps the default. */
function timeMoves(moves: ToolpathMove[], m: RepositionTimeModel, assumedAcceleration = !!m.planarStockProof): number {
  const feeds = m.ctx.feeds
  const motion = m.motion?.assumedAccelerationAxes?.length && !assumedAcceleration ? null : m.motion
  if (motion || !m.maxVelocityMmMin) return estimateRuntimeMs(moves, m.rapidRate, feeds.fastTraverseRate, feeds.finishRate, motion)
  const bounded = moves.map((move, i) => {
    if (!i) return move
    const prev = moves[i-1], length = Math.hypot(move.x-prev.x,move.y-prev.y,move.z-prev.z)
    let feed = move.type==='rapid' ? m.rapidRate : move.role==='fast_traverse' ? feeds.fastTraverseRate : move.role==='finish' ? feeds.finishRate : move.feed!
    for (const axis of ['x','y','z'] as const) {
      const delta = Math.abs(move[axis]-prev[axis]), cap = m.maxVelocityMmMin![axis]
      if(delta>1e-9 && cap && cap>0) feed = Math.min(feed,cap*length/delta)
    }
    return {...move,type:move.type==='rapid' ? 'feed' as const : move.type,role:'cut' as const,feed}
  })
  return estimateRuntimeMs(bounded, m.rapidRate, feeds.fastTraverseRate, feeds.finishRate)
}

export const estimateReturnMovesMs = (moves: ToolpathMove[], m: RepositionTimeModel): number => timeMoves(moves, m)

/** A value-only snapshot of the SAME production stock field, not a second stock model.
 * Plain arrays survive structured clone, exact cache keys, and deepFreeze. */
export interface ReturnStockSnapshot {
  nx: number; ny: number; originX: number; originY: number; cell: number
  /** A Float32Array stays outside the script heap: a tray-sized snapshot as a plain array, once per queued request,
   *  exhausted the browser tab (pack v4). The values are the field's own 32-bit tops either way. */
  tops: number[] | Float32Array; bottom: number
  originalBoxTopZ?: number
}

export function snapshotReturnStock(field: ZDexelField): ReturnStockSnapshot {
  const bottom = field.bottom[0]
  if (field.bottom.some(value => value !== bottom)) throw new Error('adaptive return timing requires the production uniform-bottom field')
  return {nx:field.nx,ny:field.ny,originX:field.originX,originY:field.originY,cell:field.cell,tops:field.top.slice(),bottom,
    ...(field.originalBoxTopZ===undefined?{}:{originalBoxTopZ:field.originalBoxTopZ})}
}

function restoreReturnStock(snapshot: ReturnStockSnapshot): ZDexelField {
  return ZDexelField.fromColumnTops(snapshot,snapshot.tops,snapshot.bottom,snapshot.originalBoxTopZ)
}

type RoughTiming = NonNullable<RepositionTimeModel['rough3d']>
/** Geometry proof is required even when a headless caller has no machine rates. */
export interface ReturnStockProofModel {
  rough3d: RoughTiming
  ctx: Pick<RepositionTimeModel['ctx'], 'heights' | 'floorHopMm' | 'helixAngleDeg' | 'millingDirection'>
}
interface TimingStock {
  field: ZDexelField
  keys: string[]
  cursor: {x:number;y:number;z:number}
  candidate: ZDexelField
  cutRegion?: Pt[][]
}
const timingStocks = new WeakMap<RoughTiming, TimingStock>()
const planarTimingStocks = new WeakMap<EmitContext, {
  field: ZDexelField; keys: string[]; cursor?: ToolpathMove; region: Pt[][];
  radius: number; z: number; topZ: number; holes?: Pt[][]; clearedFloorZ?: number;
}>()

/** A polygon's small uncovered-area allowance cannot prove a vertical shaft.
 * Replay the accepted first-level prefix at physical cutter width, then let
 * the existing landing ladder choose its clear shaft and bounded tangent lead.
 * Lower levels repeat this XY prefix; final emission still proves every level. */
function preparePlanarLandingProof(m: RepositionTimeModel, passes: AdaptivePass[], cutRegion: Pt[][], exit?: AdaptivePass, cellEnvelope = true): ((point: Pt) => boolean) | undefined {
  const proof=preparePlanarTravelProof(m,passes,cutRegion,exit,cellEnvelope)
  return proof ? point => proof(point,point) : undefined
}

export function preparePlanarTravelProof(m: RepositionTimeModel, passes: AdaptivePass[], cutRegion: Pt[][], exit?: AdaptivePass, cellEnvelope = false): ((from: Pt, to: Pt) => boolean) | undefined {
  const radius = m.ctx.floorHopToolRadius
  const level = emitLevelSchedule(m.ctx)[0]
  if (!m.planarStockProof || !radius || !level || cutRegion.length === 0) return undefined
  const keys = passes.map((pass, i) => JSON.stringify([pass, pass.type === 'link' ? passes[i + 1]?.type : undefined]))
  let state = planarTimingStocks.get(m.ctx)
  if (!state || state.region !== cutRegion || state.radius !== radius || state.z !== level.z || state.topZ !== m.ctx.heights.topZ
    || state.holes !== m.ctx.clearedHoles || state.clearedFloorZ !== m.ctx.clearedFloorZ
    || state.keys.length > keys.length || state.keys.some((key, i) => key !== keys[i])) {
    const pad = radius + 4 * STOCK_GUARD_CELL_MM
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    for (const loop of cutRegion) for (const point of loop) {
      minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x)
      minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y)
    }
    const field = ZDexelField.fromBox({
      minX: minX - pad, maxX: maxX + pad, minY: minY - pad, maxY: maxY + pad,
      minZ: level.z - 1, maxZ: m.ctx.heights.topZ,
    }, STOCK_GUARD_CELL_MM)
    carveClearedHoles(field, m.ctx.clearedHoles, m.ctx.clearedFloorZ)
    state = { field, keys: [], region: cutRegion, radius, z: level.z, topZ: m.ctx.heights.topZ,
      holes: m.ctx.clearedHoles, clearedFloorZ: m.ctx.clearedFloorZ }
    planarTimingStocks.set(m.ctx, state)
  }
  const cutter = { kind: 'flat' as const, diameter: 2 * radius }
  const prepared = prepareEntryRamps(passes, m.ctx, undefined, false)
  if (prepared.unenterable) return () => false
  const replay = (field: ZDexelField, cursor: ToolpathMove | undefined, list: AdaptivePass[], start: number): ToolpathMove | undefined => {
    const sagitta = replaySagittaFor(field)
    for (let i = start; i < list.length; i++) {
      const pass = list[i], moves: ToolpathMove[] = cursor ? [cursor] : []
      if (pass.type === 'entry') emitEntry(moves, pass, level.startZ, level.z, prepared.ctx)
      // A dedicated finish owns separate approach/fit data, unavailable in
      // this prefix. Withhold its clearance and any implied bridge after it.
      else if (pass.type === 'finish') { cursor = undefined; continue }
      else emitConnectionPass(moves, list, i, level, prepared.ctx)
      // Return emission can hop part of its fillet. Do not credit any nominal
      // at-depth return: only explicit cutting passes earn shaft clearance.
      for (let j = 1; j < moves.length; j++) if (isStockCuttingRole(effectiveMoveRole(moves[j]))) {
        for (const sweep of toolpathMovesToLinearSweeps([moves[j - 1], moves[j]], sagitta)) removeSweep(field, sweep, cutter)
      }
      cursor = moves[moves.length - 1] ?? cursor
    }
    return cursor
  }
  if (state.keys.length < passes.length) state.cursor = replay(state.field, state.cursor, passes, state.keys.length)
  state.keys = keys
  const stock = state.field
  // Cover the whole sampled cell envelope, as the existing 3D shaft proof
  // does. Prefix and final-emission grids have different origins; a bare
  // centre-only query could certify a boundary skin the other grid sees.
  const probe = { ...cutter, diameter: cutter.diameter + (cellEnvelope ? 2 * stock.cell * Math.SQRT1_2 : 0) }
  const answers=new Map<string,boolean>()
  return (point,end) => {
    const key=`${point.x},${point.y}:${end.x},${end.y}`
    const prior=answers.get(key)
    if(prior !== undefined)return prior
    if (!(Math.min(point.x,end.x) - probe.diameter / 2 >= stock.originX && Math.min(point.y,end.y) - probe.diameter / 2 >= stock.originY
      && Math.max(point.x,end.x) + probe.diameter / 2 <= stock.originX + stock.nx * stock.cell
      && Math.max(point.y,end.y) + probe.diameter / 2 <= stock.originY + stock.ny * stock.cell)) return false
    let query = stock
    if (exit) {
      const window = landingStockWindow(stock, {x:(point.x+end.x)/2,y:(point.y+end.y)/2},
        Math.abs(end.x-point.x)/2+probe.diameter/2,Math.abs(end.y-point.y)/2+probe.diameter/2)
      query = ZDexelField.fromColumnTops(window, window.tops, stock.bottom[0], stock.originalBoxTopZ)
      replay(query, state!.cursor, [exit], 0)
    }
    // This caller needs a Boolean proof, not the worst rejecting column.
    const clear=isTraverseClear(query, { x0: point.x, y0: point.y, z0: level.z,
      x1: end.x, y1: end.y, z1: level.z }, probe, TRAVERSE_INTRUSION_TOLERANCE_MM)
    answers.set(key,clear)
    return clear
  }
}


// Pack v4: this key was rebuilt for every pass of the prefix on every return (tray: 3,500 passes, thousands of returns,
// a tenth of the planning time). A pass keeps its text while it is the same object with the same shape (type, link kind,
// point count, first and last point); anything else is written out again, so the key itself is unchanged.
const passTexts = new WeakMap<AdaptivePass, { shape: string; text: string }>()
function passText(pass: AdaptivePass): string {
  const p = pass as { type: string; jumpType?: number; points?: Pt[]; point?: Pt }
  const first = p.points?.[0] ?? p.point, last = p.points?.[p.points.length - 1]
  const shape = `${p.type}|${p.jumpType}|${p.points?.length}|${first?.x},${first?.y}|${last?.x},${last?.y}`
  const known = passTexts.get(pass)
  if (known !== undefined && known.shape === shape) return known.text
  const text = JSON.stringify(pass)
  passTexts.set(pass, { shape, text })
  return text
}
function passKey(pass: AdaptivePass, next: AdaptivePass | string | undefined): string {
  // JSON.stringify([pass, next]) spelled from its parts: undefined in an array is written as null.
  return `[${passText(pass)},${next === undefined ? 'null' : typeof next === 'string' ? JSON.stringify(next) : passText(next)}]`
}

/** Incrementally replay the accepted prefix through production emission/removal. If a
 * finish trial replaces or trims that prefix, rebuild rather than credit discarded motion.
 * The optional exit ride is real motion before this return, but is not yet in `passes`. */
function prepareReturnStock(m: RepositionTimeModel | ReturnStockProofModel, passes: AdaptivePass[], exit?: AdaptivePass, cutRegion?: Pt[][]): void {
  const rough = m.rough3d
  if (!rough) return
  const keys = passes.map((pass,i)=>{
    const next=pass.type==='link' ? (pass.jumpType===2 && passes[i+1]?.type==='lead'?passes[i+1]:passes[i+1]?.type) : undefined
    return ADAPTIVE_3D_ACTIVE?passKey(pass,next):JSON.stringify([pass,next])
  })
  let state = timingStocks.get(rough)
  // An entry the production emitter declines skips its ENTIRE visit, up to
  // the next entry. A suffix replay loses that state and would execute later
  // links/cuts in a region the cutter never entered. Replay these uncommon
  // narrow-region prefixes whole, preserving the existing qualification.
  const narrow = cutRegion && entriesWithoutHelixRoom({ passes, cutRegion }).length>0
  if (narrow || !state || state.keys.length>keys.length || state.keys.some((key,i)=>key!==keys[i])) {
    const field=restoreReturnStock(rough.stock)
    state={field,keys:[],cursor:{x:NaN,y:NaN,z:m.ctx.heights.clearanceZ},candidate:field}
    timingStocks.set(rough,state)
  }
  const replay = (field: ZDexelField, cursor: {x:number;y:number;z:number}, tail: AdaptivePass[]): void => {
    const initial={...cursor}
    const moves=emitLevelPasses(tail,rough.z,m.ctx.heights,{
      linkMotion: 'rapidRate' in m ? { ...m, floorHopMm:m.ctx.floorHopMm, feeds:m.ctx.feeds, feedRate:m.ctx.feeds.feedRate, plungeRate:m.ctx.feeds.plungeRate } : undefined,
      entriesWithoutHelixRoom: cutRegion ? new Set(entriesWithoutHelixRoom({ passes:tail, cutRegion })) : undefined,
      pricing:true,floorHopMm:m.ctx.floorHopMm,cursor,stock:field,cutter:rough.cutter,stockProven:rough.stockProven,returnProofBounds:rough.returnProofBounds,
      toolRadius:rough.toolRadius,helixAngleDeg:m.ctx.helixAngleDeg,millingDirection:m.ctx.millingDirection,
      plungeUncutAllowance:0,
    })
    replayMovesIntoStock(field,rough.cutter,moves,Number.isFinite(initial.x)?initial:null)
  }
  state.cutRegion=cutRegion
  if (state.keys.length<passes.length) replay(state.field,state.cursor,passes.slice(state.keys.length))
  state.keys=keys
  state.candidate=state.field
  if (exit) {
    state.candidate=state.field.clone()
    replay(state.candidate,{...state.cursor},[exit])
  }
}

export function prepareRepositionStock(m: RepositionTimeModel, passes: AdaptivePass[], exit?: AdaptivePass, cutRegion?: Pt[][]): void {
  prepareReturnStock(m,passes,exit,cutRegion)
}

/** Read the same prepared production prefix when choosing a non-cutting arrival.
 * A polygon-clear shaft is only a candidate; its complete cell envelope and
 * known-stock coverage must agree before a bounded entry is attached to it. */
export function prepareReturnLandingProof(m: RepositionTimeModel | ReturnStockProofModel, passes: AdaptivePass[], cutRegion: Pt[][], exit?: AdaptivePass, cellEnvelope = true): ((point: Pt) => boolean) | undefined {
  const rough=m.rough3d
  if (!rough && 'rapidRate' in m) return preparePlanarLandingProof(m,passes,cutRegion,exit,cellEnvelope)
  if(!rough?.stockProven)return undefined
  prepareReturnStock(m,passes,exit,cutRegion)
  const stock=timingStocks.get(rough)!.candidate.clone()
  const cutter={...rough.cutter,diameter:rough.cutter.diameter+2*stock.cell*Math.SQRT1_2}
  return point=>{
    const pose={...point,z:rough.z}
    return returnEdgeIsCovered(pose,pose,cutter.diameter/2,rough.returnProofBounds)
      && maxTraverseIntrusion(stock,{x0:point.x,y0:point.y,z0:rough.z,x1:point.x,y1:point.y,z1:rough.z},cutter).intrusionMm<=TRAVERSE_INTRUSION_TOLERANCE_MM
  }
}
