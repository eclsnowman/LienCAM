// Shared proof for family-generated finish connection candidates. Cutting
// vertices stay in their original order and are replayed only after emission.
import type { IrMove } from './ir'
import { createCutReplay } from './cutReplay'
import type { PathBuildHeights } from './finishLinker3d'
import { planNonCuttingLink, type NonCuttingLinkInput, type RasterLinkContext } from './nonCuttingLink'
import { linkRuntime, type CutterSpec, type RasterStockState } from './runtime'
import { standoffMm } from './standoffs'
import { roughStockDescent } from './roughStockDescent'
import { plannerLiftReason, stampLiftProofCell, tagIrLifts } from './liftTags'
import {AUTOMATIC_ENTRY_PATHS,entryFallback,reportEntry,zigzagEntry,type RampPoint} from '../notices/entryReport'
import {landingIntrusion} from './landingProof'
import {retraceLink} from './retrace'
import {createDetachedLinks} from './detachedLink'
import {PASS_ENTRY_REPLAN} from './passEntry'
import {feedRapidsNearStock,finishHopQueries,finishHopSamples,type FinishHopInput,type FinishHopKind,type FinishHopRefusal} from './finishHop'
import {AREA_READ_SPREAD,cuttingTransitionSync,readLocalStock,ENGAGEMENT_STEP_MM,resample,sequentialEngagement,type CuttingTransitionRefusal,type TransitionEnd,type TransitionSurface,type TransitionSurfaceSync} from './cuttingTransition'

type Point = { x: number; y: number; z: number }
const rapid = (p: Point): IrMove => ({ x:p.x,y:p.y,z:p.z, t: 'rapid', role: 'rapid' })
const sweep = (a: Point, b: Point) => ({ x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z })
const travel = (m: IrMove) => m.t === 'rapid' || m.role === 'stepover' || m.role === 'link'
/** Largest dip of a level-change step's chord into the part (see the D1 step below). */
const SAGITTA_MM = 0.005
/** #1410 class B: a same-Z level step this short feeds on without the on-contour test (the finish tolerance scale). */
const STEP_ON_MM = 0.05

/**
 * The owner 11-18 (ring-to-ring leads, Architect YES): where the planner would lift between two
 * finishing passes, the step is first tried as the shared stay-down cutting transition
 * (cuttingTransitionSync): a tangent lead-out of the pass it leaves and lead-in to the closed
 * pass it joins, at cutting feed, descending within the ramp angle. The joined pass is cut whole,
 * started where the curve joins it (its own entry ramp is not needed: the curve is the descent).
 * Opt-in: the caller hands the drop sampler that proves the curve above the part (S1).
 */
export interface FinishBridgeOptions {
  /** Lowest allowed tip Z at each (x, y) pair (linkFinishProgramAsync: a sampler that may await,
   * asked once per step the planner would lift, for every curve that step tries). */
  surface: TransitionSurfaceSync
  /** Steepest descent along the curve, degrees from horizontal, in (0, 90). */
  rampAngleDeg: number
  /** Each step the planner would lift: bridged at cutting feed, or refused by name. */
  onStep?: (outcome: FinishBridgeOutcome) => void
  /** F1b (owner 11-18 knob finish quality): where the bridge is refused, the shared finish floor
   *  hop (finishHop.ts) onto the next pass, and every planner rapid closer than the floor hop to
   *  standing stock fed as a link. Pass spacing (Waterline: the stepdown) and the hop's ridge limit
   *  (default the spacing). Omitted: bridge only. */
  hop?: { stepover: number; maxStayDownDeviationZ?: number }
  /** Board #41: a step the planner would lift was made as a fed ride back along the pass just cut (retrace.ts). */
  onRetrace?: (outcome: { at: Point; lengthMm: number }) => void
  /** #1468: a climb over a wall replaced by a proved step-off; `slower` when spec L1's lower-but-slower branch won. */
  onStepOff?: (outcome: { at: Point; slower: boolean }) => void
}
export type FinishBridgeOutcome =
  | { bridged: true; at: Point; worstEngagementMm: number; limitMm: number; lengthMm: number }
  | { bridged: false; at: Point; refusal: CuttingTransitionRefusal | 'not-closed' | 'slower'
      /** The bridge was refused and the floor hop taken (riseMm above the higher end), or refused by name. */
      hop?: { ok: true; kind: FinishHopKind; riseMm: number } | { ok: false; refusal: FinishHopRefusal } }

/**
 * A join onto the next pass. `entry`: onto point `index` of its arrival and entry (0 = the arrival),
 * then the rest of its own entry and its cuts, unchanged. `vertex`: onto vertex `vertex` (1..n-1) of
 * a closed pass, which is then cut whole from that vertex round to it, its entry not needed.
 */
type BridgeTry = { to: TransitionEnd } & ({ entry: number; vertex?: undefined } | { vertex: number; entry?: undefined })
/** The closed pass a step joins: points[0] is where its cut starts, points[k] the end of cut k. */
type BridgeLoop = { firstCut: number; cutEnd: number; points: Point[]; walked: number[] }
/** One step a program offers: the travel group at `begin`, the pass after it and the joins tried. */
type FinishBridgeStep = {
  begin: number; entryStart: number; firstCut: number; loop?: BridgeLoop; tries: BridgeTry[]
  /** The arrival, the entry and the first cuts after it, with their cumulative XY length. */
  resume: Point[]; resumeWalked: number[]
}

/** Join distances along the next pass's own entry, in cutter radii. */
const ENTRY_OFFSETS = [0, 0.5]
/** Join distances along a closed pass, as multiples of the shortest curve that descends within the ramp. */
const JOIN_FACTORS = [1, 1.5, 2.25, 3.5]
/** Smoothstep's steepest slope is 1.5x its mean: the shortest curve for a descent, with a margin. */
const DESCENT_STRETCH = 1.6
/**
 * P1-41 (Feature Tour 3D Parallel Finish 924 s on main, 676 s before #1468): a zigzag row that ends
 * at the bottom of a wall turns round on the ledge the rough left there, and that turn takes up to
 * about 1.25x the row's own load per mm. Refused at full feed, 110 of its 119 turns lifted, flew
 * back over the wall and ramped 36 mm down it at cutting feed. An open-pass turn over the row's
 * load is kept at a feed slowed in proportion (cuttingTransition `areaFeedHeadroom`): it never
 * removes more per minute than the rows it joins, and never runs below 2/3 of the cutting feed.
 * Depth is held to the rows' own bite as before. Closed passes (Waterline rings) are unchanged.
 */
const OPEN_TURN_AREA_FEED_HEADROOM = 0.5

/** The XY direction a run of moves arrives with at its last point. */
function arrivalHeading(run: readonly Point[]): { x: number; y: number } {
  const end = run[run.length - 1]
  for (let k = run.length - 2; k >= 0; k--) {
    const dx = end.x - run[k].x, dy = end.y - run[k].y
    if (Math.hypot(dx, dy) > 1e-9) return { x: dx, y: dy }
  }
  return { x: 0, y: 0 }
}
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y && a.z === b.z
/** The XY direction into points[k] (searching back, round the closed pass: points[n] is points[0]). */
function headingInto(points: readonly Point[], k: number): { x: number; y: number } {
  const n = points.length - 1, end = points[k]
  for (let j = 1; j < n; j++) {
    const p = points[(k - j + n) % n]
    if (Math.hypot(end.x - p.x, end.y - p.y) > 1e-9) return { x: end.x - p.x, y: end.y - p.y }
  }
  return { x: 0, y: 0 }
}
/** The XY direction out of points[k], round the closed pass. */
function headingOut(points: readonly Point[], k: number): { x: number; y: number } {
  const n = points.length - 1, start = points[k]
  for (let j = 1; j < n; j++) {
    const p = points[(k + j) % n]
    if (Math.hypot(p.x - start.x, p.y - start.y) > 1e-9) return { x: p.x - start.x, y: p.y - start.y }
  }
  return { x: 0, y: 0 }
}

/** Every step a program offers, in order; deterministic in the program, the cutter and the ramp. */
function finishBridgeSteps(program: readonly IrMove[], cutter: CutterSpec, rampAngleDeg: number): FinishBridgeStep[] {
  const steps: FinishBridgeStep[] = [], rampTan = Math.tan(rampAngleDeg * Math.PI / 180)
  let run: IrMove[] = []
  for (let i = 0; i < program.length;) {
    if (!travel(program[i])) { run.push(program[i++]); continue }
    const begin = i
    while (i < program.length && travel(program[i])) i++
    if (i === program.length) break
    const entryStart = i
    while (i < program.length && !travel(program[i]) && program[i].role !== 'cut') i++
    const firstCut = i, ended = run
    run = []
    if (ended.at(-1)?.role !== 'cut' || firstCut >= program.length) continue
    const end = ended[ended.length - 1], radius = cutter.diameter / 2
    const tries: BridgeTry[] = []
    // Joins onto the pass's own arrival and entry ramp: nothing after the join changes.
    const entry: Point[] = [program[entryStart - 1], ...program.slice(entryStart, firstCut + 1)], last = entry.length - 2
    for (let k = firstCut + 1; k < program.length && program[k].role === 'cut' && k < firstCut + 256; k++) entry.push(program[k])
    const along = [0]
    for (let k = 1; k < entry.length; k++) along.push(along[k - 1] + Math.hypot(entry[k].x - entry[k - 1].x, entry[k].y - entry[k - 1].y))
    for (const offset of ENTRY_OFFSETS.map(o => o * radius)) {
      const k = along.findIndex(w => w >= offset - 1e-9)
      if (k < 0 || k > last || tries.some(t => t.entry === k)) continue
      // Never climb over the pass to join its ramp higher up (a retract's ramp starts in the air).
      if (k < last && entry[k].z > Math.max(end.z, entry[last].z) + 1e-6) continue
      const heading = arrivalHeading([entry[k + 1], entry[k]])
      if (Math.hypot(heading.x, heading.y) > 1e-9) tries.push({ entry: k, to: { x: entry[k].x, y: entry[k].y, z: entry[k].z, heading: { x: -heading.x, y: -heading.y } } })
    }
    // #1468: and onto the pass's own start (its entry not needed), along the pass: a raster row's
    // entry is a reverse ramp whose top stands in the air, so no join on it reaches the row start.
    if (last > 0 && !tries.some(t => t.entry === last)) {
      const heading = arrivalHeading([entry[last + 1], entry[last]])
      if (Math.hypot(heading.x, heading.y) > 1e-9) tries.push({ entry: last, to: { x: entry[last].x, y: entry[last].y, z: entry[last].z, heading: { x: -heading.x, y: -heading.y } } })
    }
    let cutEnd = firstCut
    while (cutEnd < program.length && program[cutEnd].role === 'cut' && !travel(program[cutEnd])) cutEnd++
    const points: Point[] = [program[firstCut - 1], ...program.slice(firstCut, cutEnd)]
    // Only a closed pass followed by travel can be started elsewhere and still be cut whole.
    if (cutEnd - firstCut < 3 || !same(points[0], points[points.length - 1]) || (cutEnd < program.length && !travel(program[cutEnd]))) {
      steps.push({ begin, entryStart, firstCut, tries, resume: entry, resumeWalked: along })
      continue
    }
    const walked = [0]
    for (let k = 1; k < points.length; k++) walked.push(walked[k - 1] + Math.hypot(points[k].x - points[k - 1].x, points[k].y - points[k - 1].y))
    const descent = Math.max(0, end.z - points[0].z), shortest = Math.max(radius, DESCENT_STRETCH * descent / rampTan)
    for (const factor of JOIN_FACTORS) {
      const vertex = walked.findIndex(w => w >= factor * shortest - 1e-9)
      if (vertex < 1 || vertex >= points.length - 1 || tries.some(t => t.vertex === vertex)) continue
      // The loop's own tangent at the vertex: between the chord into it and the chord out of it.
      const into = headingInto(points, vertex), out = headingOut(points, vertex), a = Math.hypot(into.x, into.y), b = Math.hypot(out.x, out.y)
      const heading = a > 0 && b > 0 ? { x: into.x / a + out.x / b, y: into.y / a + out.y / b } : out
      tries.push({ vertex, to: { ...points[vertex], heading: Math.hypot(heading.x, heading.y) > 1e-9 ? heading : out } })
    }
    steps.push({ begin, entryStart, firstCut, loop: { firstCut, cutEnd, points, walked }, tries, resume: entry, resumeWalked: along })
  }
  return steps
}

const RECORDED = Symbol('recorded')
/** The XY points the shared transition reads its surface at for this curve (the one question it asks
 * before any stock is read), or undefined when it asks none. */
function transitionQuestion(from: TransitionEnd, to: TransitionEnd, cutter: CutterSpec, rampAngleDeg: number): Float64Array | undefined {
  let asked: Float64Array | undefined
  try {
    cuttingTransitionSync({ from, to, cutter, stock: undefined as never, cutFeed: 1, rampAngleDeg, engagementLimitMm: 0,
      surface: xy => { asked = xy.slice(); throw RECORDED } })
  } catch (error) { if (error !== RECORDED) throw error }
  return asked
}

/** A synchronous sampler answering exactly the pre-sampled questions; anything else reads as unknown (refused). */
function presampledSurface(points: readonly Float64Array[], answers: readonly Float64Array[]): TransitionSurfaceSync {
  const key = (xy: Float64Array) => `${xy.length}:${xy[0]},${xy[1]},${xy[xy.length - 2]},${xy[xy.length - 1]}`
  const table = new Map<string, Array<{ xy: Float64Array; z: Float64Array }>>()
  points.forEach((xy, k) => { const list = table.get(key(xy)) ?? []; list.push({ xy, z: answers[k] }); table.set(key(xy), list) })
  return xy => {
    const hit = table.get(key(xy))?.find(e => e.xy.length === xy.length && e.xy.every((v, k) => v === xy[k]))
    return hit ? hit.z : new Float64Array(xy.length / 2).fill(NaN)
  }
}

/** The pass from entry point `k` (0 = its arrival) on through its entry and first cuts, `run` mm. */
function entryStretch(step: FinishBridgeStep, k: number, run: number): Point[] {
  const { resume, resumeWalked } = step, out = [resume[k]]
  for (let j = k + 1; j < resume.length && resumeWalked[j - 1] - resumeWalked[k] < run; j++) out.push(resume[j])
  return out
}

/** The closed pass round from `run` mm before vertex c to `ahead` mm past it (wrapping). */
function loopStretch(loop: BridgeLoop, c: number, behind: number, ahead: number): { path: Point[]; warmup: number } {
  const { points, walked } = loop, n = points.length - 1, perimeter = walked[n]
  const at = (s: number) => {
    const w = ((s % perimeter) + perimeter) % perimeter
    let k = walked.findIndex(v => v > w)
    if (k < 1) k = n
    const t = (w - walked[k - 1]) / Math.max(1e-12, walked[k] - walked[k - 1])
    return { x: points[k - 1].x + (points[k].x - points[k - 1].x) * t, y: points[k - 1].y + (points[k].y - points[k - 1].y) * t, z: points[k - 1].z + (points[k].z - points[k - 1].z) * t }
  }
  const back = Math.min(behind, perimeter / 2), run = Math.min(ahead, perimeter), path: Point[] = []
  for (let s = -back; s < run; s += ENGAGEMENT_STEP_MM) path.push(at(walked[c] + s))
  path.push(at(walked[c] + run))
  return { path, warmup: Math.round(back / ENGAGEMENT_STEP_MM) }
}

/** A request from the linker for the surface under these curves (one Z per XY pair of each). */
type SurfaceRequest = Float64Array[]

export function linkFinishProgram(
  program: readonly IrMove[], heights: PathBuildHeights, cutter: CutterSpec, context?: RasterLinkContext,
  onRemaining?: (stock: RasterStockState) => void,
  onEntryNotice?: (message:string)=>void,
  bridge?: FinishBridgeOptions,
): IrMove[] {
  const core = linkFinishCore(program, heights, cutter, context, onRemaining, onEntryNotice, bridge)
  for (let step = core.next(); ; ) {
    if (step.done) return step.value
    step = core.next(step.value.map(xy => bridge!.surface(xy)))
  }
}

/** linkFinishProgram with a surface sampler that may await (GeometryKernel.dropPoints): asked only
 * at the steps the planner would lift, once per step for every curve it tries. */
export async function linkFinishProgramAsync(
  program: readonly IrMove[], heights: PathBuildHeights, cutter: CutterSpec, context: RasterLinkContext | undefined,
  onRemaining: ((stock: RasterStockState) => void) | undefined,
  onEntryNotice: ((message:string)=>void) | undefined,
  bridge: Omit<FinishBridgeOptions, 'surface'> & { surface: TransitionSurface },
): Promise<IrMove[]> {
  const core = linkFinishCore(program, heights, cutter, context, onRemaining, onEntryNotice, { ...bridge, surface: () => { throw new Error('linkFinishProgramAsync: synchronous surface') } })
  for (let step = core.next(); ; ) {
    if (step.done) return step.value
    const curves = step.value, all = new Float64Array(curves.reduce((n, xy) => n + xy.length, 0))
    let at = 0
    for (const xy of curves) { all.set(xy, at); at += xy.length }
    const z = all.length ? await bridge.surface(all) : new Float64Array(0)
    at = 0
    step = core.next(curves.map(xy => { const out = z.slice(at / 2, (at + xy.length) / 2); at += xy.length; return out }))
  }
}

function* linkFinishCore(
  program: readonly IrMove[], heights: PathBuildHeights, cutter: CutterSpec, context?: RasterLinkContext,
  onRemaining?: (stock: RasterStockState) => void,
  onEntryNotice?: (message:string)=>void,
  bridge?: FinishBridgeOptions,
): Generator<SurfaceRequest, IrMove[], Float64Array[]> {
  const runtime = linkRuntime()
  const stock = context ? runtime.stock(context,cutter) : undefined
  const replayStock = stock && (cutter.kind==='flat'||cutter.kind==='ball'||cutter.kind==='bull') ? stock : undefined
  const knownTops = [heights.materialTopZ,context?.stockBounds?.maxZ,context?.remaining?.bounds.maxZ]
    .filter((z): z is number => z !== undefined)
  const top = knownTops.length ? Math.max(...knownTops) : undefined
  const safeZ = Math.max(heights.clearanceZ, top === undefined ? -Infinity : top + standoffMm('material_top'), context?.minimumTravelZ ?? -Infinity)
  const replay=replayStock ? createCutReplay(move=>runtime.remove(replayStock,move,cutter),context?.proofResolutionMm===0.05) : undefined
  const output: IrMove[] = []
  const emit = (m: IrMove) => {
    const a = output.at(-1)
    if (a && a.x===m.x && a.y===m.y && a.z===m.z) return
    if (a && replayStock && m.role && runtime.isCutting(m.role)) replay!.cut(sweep(a,m))
    output.push(m)
  }
  const bridgeable=!!bridge && !!replayStock && !!context?.motion && context.minimumTravelZ===undefined
  // #1468 (the raster linker's WO-2 step-off, now shared): proved step-offs from a wall the pass ends against.
  const detached=bridgeable && bridge!.hop ? createDetachedLinks({stock:replayStock!,cutter,machine:context!.motion!,
    margin:replayStock!.cell>0.05 ? replayStock!.cell*Math.SQRT1_2 : 0,materialTopZ:top,allowLocalRoof:false}) : undefined
  const bridgeSteps=new Map(bridgeable ? finishBridgeSteps(program,cutter,bridge!.rampAngleDeg).map(step=>[step.begin,step]) : [])
  // The pass the last step joined at one of its vertices (it now ends there), and its own bite.
  let joined: {cutEnd:number;bite:number;area:number} | undefined
  // #1468 (the raster linker's leavingBite/closingBite): a pass entered without a join has no bite
  // read where it ends, so the step out of it was held to the next pass's alone. Each such pass's
  // last stretch (two diameters; a closed pass's ends a diameter before it closes onto its start)
  // is read as it is about to be cut, keyed by the index its cuts end at.
  const passEnds=new Map<number,number>()
  if(bridgeable) for(let k=1;k<program.length;k++) if(program[k].role==='cut' && !travel(program[k]) && program[k-1].role!=='cut') {
    let e=k; while(e<program.length && program[e].role==='cut' && !travel(program[e])) e++
    if(e<program.length) passEnds.set(k,e)
  }
  // Generate time: the stock under that stretch is copied as the pass starts, and its bite is walked
  // only when a step out of the pass is actually tried (most passes leave by a planner stay-down).
  const leavingRead=new Map<number,()=>{bite:number;area:number}|undefined>()
  const leavingAt={get:(cutEnd:number)=>leavingRead.get(cutEnd)?.(),has:(cutEnd:number)=>leavingAt.get(cutEnd)!==undefined}
  const readLeaving=(firstCut:number):void=>{
    const cutEnd=passEnds.get(firstCut)
    if(cutEnd===undefined || leavingRead.has(cutEnd)) return
    const pts:Point[]=[program[firstCut-1],...program.slice(firstCut,cutEnd)]
    const closed=pts.length>3 && same(pts[0],pts[pts.length-1])
    let end=pts.length-1
    if(closed) for(let run=0;end>1 && run<cutter.diameter;end--) run+=Math.hypot(pts[end].x-pts[end-1].x,pts[end].y-pts[end-1].y)
    const last:Point[]=[pts[end]]
    for(let j=end-1,run=0;j>=0 && run<2*cutter.diameter;j--) { run+=Math.hypot(pts[j].x-last[0].x,pts[j].y-last[0].y); last.unshift(pts[j]) }
    if(last.length<2) return
    replay?.flush()
    const path=resample(last), local=readLocalStock(replayStock!,cutter,path)
    if(!local) return
    let read:{bite:number;area:number}|undefined|null=null
    leavingRead.set(cutEnd,()=>{
      if(read!==null) return read
      const bite=sequentialEngagement(replayStock!,cutter,path,Math.min(path.length-2,Math.round(cutter.diameter/2/ENGAGEMENT_STEP_MM)),local)
      return read=bite ? {bite:bite.worstMm,area:bite.worstAreaMm2} : undefined
    })
  }
  /**
   * The shared stay-down cutting transition onto the next closed pass, tried where the planner
   * would lift. Joins are tried nearest first; each is held to the larger of the bite the joined
   * pass itself takes from the join on and the bite the pass it leaves took (plus the intrusion
   * tolerance). On success the curve and the whole pass, started at the join, are emitted and the
   * index after the pass is returned; on refusal nothing is emitted and the planner's route stands.
   */
  function* tryBridge(begin:number,arrivedBy:typeof joined,alternative:readonly IrMove[]|null):Generator<SurfaceRequest,number|undefined,Float64Array[]> {
    const step=bridgeSteps.get(begin), last=output.at(-1)
    if(!step || !last || last.role!=='cut') return undefined
    const at={x:last.x,y:last.y,z:last.z}
    const heading=arrivalHeading(output.slice(-8))
    const from:TransitionEnd={...at,heading}
    // The finish ride or microhop (finishHop.ts), when the bridge is refused: onto the pass's first cut (its entry not needed) or,
    // on a closed pass, onto its vertex nearest the tool, the pass then cut whole from there.
    const {loop}=step
    let hopVertex=0
    if(loop) for(let v=1,best=Infinity;v<loop.points.length-1;v++) {
      const d=Math.hypot(loop.points[v].x-at.x,loop.points[v].y-at.y)
      if(d<best) { best=d; if(d<Math.hypot(loop.points[0].x-at.x,loop.points[0].y-at.y)) hopVertex=v }
    }
    const nextStretch=():Point[]=>{
      if(loop) return loopStretch(loop,hopVertex,0,2*cutter.diameter).path
      const out:Point[]=[program[step.firstCut-1]]
      for(let k=step.firstCut,run=0;k<program.length && program[k].role==='cut' && run<2*cutter.diameter;k++) {
        run+=Math.hypot(program[k].x-out.at(-1)!.x,program[k].y-out.at(-1)!.y); out.push(program[k])
      }
      return out
    }
    const target=loop ? loop.points[hopVertex] : program[step.firstCut-1]
    const second=loop ? loop.points[hopVertex+1] : program[step.firstCut]
    // The bite and load the pass it leaves took at its end: walked only when a try or the hop needs it.
    let leavingRead_:{bite:number;area:number}|undefined
    const leavingOf=()=>leavingRead_ ??= (arrivedBy && arrivedBy.cutEnd===begin ? arrivedBy : leavingAt.get(begin) ?? {bite:0,area:0})
    const hopInput:FinishHopInput|undefined=bridge!.hop ? {from:at,to:{x:target.x,y:target.y,z:target.z},
      ...(second ? {next:{x:second.x,y:second.y,z:second.z}} : {}),cutter,stock:replayStock!,part:context!.finishRidePart ?? context!.finishedPart,motion:context!.motion!,
      stepover:bridge!.hop.stepover,maxDeviationZ:bridge!.hop.maxStayDownDeviationZ ?? bridge!.hop.stepover,
      ...(alternative ? {planned:alternative} : {}),
      // F1b load guard: the ride is held to the load per mm of the pass it joins (its first two
      // diameters from the landing) and of the pass it leaves.
      nextStretch:nextStretch(),
      // P1-50: read only when the ride's load is judged (most steps never get there). Nothing is cut
      // between here and the hop, so the deferred read is the same read.
      get leavingAreaMm2() { return arrivedBy && arrivedBy.cutEnd===begin ? arrivedBy.area : leavingAt.get(begin)?.area }} : undefined
    const hopXy=hopInput && finishHopSamples(hopInput)
    // Every curve this step tries (and the hop's line), sampled in one request.
    const tries=Math.hypot(heading.x,heading.y) ? step.tries : []
    const questions=tries.map(t=>transitionQuestion(from,t.to,cutter,bridge!.rampAngleDeg))
    const asked=[...questions.filter((q):q is Float64Array=>!!q),...(hopXy ? [hopXy] : [])]
    if(!asked.length && !tries.length) return undefined
    const surface=presampledSurface(asked,asked.length ? yield asked : [])
    const radius=cutter.diameter/2
    let refusal:CuttingTransitionRefusal|'not-closed'|'slower'='not-closed'
    // Architect 11-18 (a removed lift is a win only if nothing else gets worse): never slower than the
    // route it replaces, up to the joined pass's first cut. With no route (the pass would be skipped) any bridge wins.
    const budget=alternative ? runtime.price(at,alternative,context!.motion!) : Infinity
    for(const t of tries) {
      // The curve's own proofs first (part, ramp; its bite read with no limit): most tries fail
      // there, before any bite of the pass is read. The first height that passes is the one the
      // held call below would return whenever its bite is within the limit.
      // The held call reads the same curve with nothing cut since the free one: it reuses that call's local stock copy.
      let local:RasterStockState|undefined
      const transition=(limit:number,areaLimit?:number)=>cuttingTransitionSync({from,to:t.to,cutter,stock:replayStock!,surface,
        ...(local ? {localStock:local} : {}),keepLocalStock:read=>{local=read},
        cutFeed:context!.motion!.feedRate,rampAngleDeg:bridge!.rampAngleDeg,engagementLimitMm:limit,
        ...(areaLimit===undefined ? {} : {areaLimitMm2:areaLimit,...(loop ? {} : {areaFeedHeadroom:OPEN_TURN_AREA_FEED_HEADROOM})})})
      const free=transition(Infinity)
      if(!free.ok) { refusal=free.refusal; continue }
      // The joined pass's own bite, read as it takes it from the join on (a closed pass from a
      // cutter radius before the join, removed and not counted).
      // Generate time: a join onto the entry that the leaving pass's own bite already covers needs no
      // read of the joined pass's bite (the limit is the larger of the two); a vertex join keeps it.
      const leaving=leavingOf()
      const covered=t.vertex===undefined && leaving.area>0 && free.worstEngagementMm<=leaving.bite+runtime.intrusionToleranceMm
        && free.worstAreaMm2<=leaving.area*(1+AREA_READ_SPREAD)
      const stretch=t.vertex!==undefined ? loopStretch(loop!,t.vertex,radius,Math.max(2*radius,loop!.walked[t.vertex]))
        : {path:resample(entryStretch(step,t.entry,4*radius)),warmup:0}
      const bite=covered ? {worstMm:leaving.bite,worstIndex:-1,worstAreaMm2:leaving.area} : sequentialEngagement(replayStock!,cutter,stretch.path,stretch.warmup)
      if(!bite) { refusal='too-long'; continue }
      const limit=Math.max(bite.worstMm,leaving.bite)+runtime.intrusionToleranceMm
      // And to its load per mm (removed cross-section per length, the ring step's rule).
      const areaLimit=Math.max(bite.worstAreaMm2,leaving.area)*(1+AREA_READ_SPREAD)
      const result=free.worstEngagementMm<=limit && free.worstAreaMm2<=areaLimit ? free : transition(limit,areaLimit)
      if(!result.ok) { refusal=result.refusal; continue }
      if(runtime.price(at,result.moves,context!.motion!)>budget) { refusal='slower'; continue }
      for(const m of result.moves) emit(m)
      bridge!.onStep?.({bridged:true,at,worstEngagementMm:result.worstEngagementMm,limitMm:limit,lengthMm:result.lengthMm})
      if(t.vertex===undefined) {
        // The rest of the pass's own entry; its cuts follow in the main loop.
        for(let k=step.entryStart+t.entry;k<step.firstCut;k++) emit(program[k])
        return step.firstCut
      }
      // The pass from the join round to the join: its cuts after the vertex, then up to it.
      for(let k=loop!.firstCut+t.vertex;k<loop!.cutEnd;k++) emit(program[k])
      for(let k=loop!.firstCut;k<loop!.firstCut+t.vertex;k++) emit(program[k])
      joined={cutEnd:loop!.cutEnd,bite:bite.worstMm,area:bite.worstAreaMm2}
      return loop!.cutEnd
    }
    if(hopInput) {
      const queries=finishHopQueries(hopInput,hopXy ? {xy:hopXy,cl:surface(hopXy)} : undefined)
      let answer=queries.next()
      while(!answer.done) answer=queries.next((yield [answer.value])[0])
      const hop=answer.value
      bridge!.onStep?.({bridged:false,at,refusal,hop:hop.ok ? {ok:true,kind:hop.kind,riseMm:hop.riseMm} : {ok:false,refusal:hop.refusal}})
      if(!hop.ok) return undefined
      for(const m of hop.moves) emit(m)
      if(!loop || !hopVertex) return step.firstCut
      for(let k=loop.firstCut+hopVertex;k<loop.cutEnd;k++) emit(program[k])
      for(let k=loop.firstCut;k<loop.firstCut+hopVertex;k++) emit(program[k])
      // The pass now ends at that vertex; the next step is held to its own bite there.
      const stretch=loopStretch(loop,hopVertex,radius,Math.max(2*radius,loop.walked[hopVertex]))
      const bite=sequentialEngagement(replayStock!,cutter,stretch.path,stretch.warmup)
      joined={cutEnd:loop.cutEnd,bite:bite?.worstMm ?? 0,area:bite?.worstAreaMm2 ?? 0}
      return loop.cutEnd
    }
    bridge!.onStep?.({bridged:false,at,refusal})
    return undefined
  }
  // F1b: a planner rapid closer than the floor hop to standing stock is fed as a link (finishHop.ts).
  const nearStock=(moves:readonly IrMove[]):readonly IrMove[]=>{
    const a=output.at(-1)
    return bridge?.hop && replayStock && context?.motion && a ? feedRapidsNearStock(a,moves,cutter,replayStock,context.motion) : moves
  }
  for (let i=0;i<program.length;) {
    if (!travel(program[i])) { if(passEnds.has(i)) readLeaving(i); emit(program[i++]); continue }
    replay?.flush()
    const begin=i, arrivedBy=joined
    joined=undefined
    while (i<program.length && travel(program[i])) i++
    let arrival=program[i-1]
    // A final vertical lift is a subset of the occupied departure pose.
    if(i===program.length) {
      const a=output.at(-1)
      // A pass started at a bridge's join ends there: it lifts where it ends.
      let end=arrivedBy && arrivedBy.cutEnd===begin && a ? a : arrival
      // P1-115 / L6: omitted trailing passes leave the tool at the last
      // retained cut. An originally vertical departure lifts there; it must
      // not fly sideways to the omitted pass's endpoint. A successful old
      // path never enters this recovery, and lateral terminal travel refuses.
      const departure=program[begin-1]
      if(a && (a.x!==end.x || a.y!==end.y) && departure
        && program.slice(begin).every(m=>m.x===departure.x && m.y===departure.y)) end=a
      if(a && (a.x!==end.x || a.y!==end.y)) throw new Error('finish link: final travel must lift vertically')
      const liftAt=output.length
      emit(rapid({...end,z:Math.max(safeZ,arrival.z)})); tagIrLifts(output,liftAt,'end-of-op','final lift'); continue
    }
    const entryStart=i
    while(i<program.length && !travel(program[i]) && program[i].role!=='cut') i++
    let entry=program.slice(entryStart,i), ownTravel=program.slice(begin,entryStart)
    // #1468: a sampled pass's entry (passEntry.ts) re-planned against the stock as cut so far.
    const replan=stock && output.length ? PASS_ENTRY_REPLAN.get(arrival) : undefined
    if(replan) {
      replay?.flush()
      const moves=replan(output.at(-1)!,stock!), cutAt=moves?.findIndex(m=>m.role==='cut') ?? -1, travelEnd=moves?.findIndex(m=>!travel(m)) ?? -1
      if(moves && cutAt>0 && travelEnd>0 && travelEnd<=cutAt) { ownTravel=moves.slice(0,travelEnd); arrival=moves[travelEnd-1]; entry=moves.slice(travelEnd,cutAt) }
    }
    // E2 / F2: the first pose has no incoming XY constraint. A reverse ramp's top is only
    // an entry candidate, not a reason to start overhead there and travel back through air.
    // Prefer descending over the pass start when the whole landing envelope is clear.
    // Unknown/occupied stock and authored travel floors retain their existing entry.
    if(!output.length && replayStock && context?.motion && context.minimumTravelZ===undefined
      && entry.length && entry.every(m=>m.role==='lead_in' && m.t==='feed')) {
      const start=entry[entry.length-1], above={x:start.x,y:start.y,z:safeZ}
      if(start.z<=safeZ && landingIntrusion(replayStock,sweep(above,start),cutter)<=0) {
        const margin=replayStock.cell>0.05 ? replayStock.cell*Math.SQRT1_2 : 0
        if(runtime.clear(replayStock,sweep(above,start),{...cutter,diameter:cutter.diameter+2*margin})) {
          const descent=feedRapidsNearStock(above,[rapid(start)],cutter,replayStock,context.motion)
          const original={...program[begin],z:safeZ}
          if(runtime.price(above,descent,context.motion)<=runtime.price(original,[...ownTravel,...entry],context.motion)) {
            emit(rapid(above))
            for(const m of descent) emit(m)
            continue
          }
        }
      }
    }
    const from=output.at(-1) ?? {...program[begin],z:safeZ}
    if(!output.length) emit(rapid(from))
    const entryPlan=AUTOMATIC_ENTRY_PATHS.get(arrival),entryPath=entryPlan?.points
    if(stock && entryPath && !context?.operatorPlunge && runtime.intrusion(stock,sweep({...arrival,z:safeZ},arrival),cutter).intrusionMm>1e-3) {
      let material=-Infinity
      // The highest standing top under the entry path. P1-50: once a top is known, a point is read in
      // full only when its own roof passes that top (roofExceeds is that exact comparison, early); a
      // Waterline entry path is the whole loop, thousands of points.
      const envelope={kind:'flat' as const,diameter:cutter.diameter+2*(stock.cell+.01)}
      for(const p of entryPath) {
        const point=sweep(p,p)
        if(Number.isFinite(material) && runtime.roofExceeds?.(stock,point,envelope.diameter,0,material)===false) continue
        material=Math.max(material,runtime.intrusion(stock,point,envelope).materialTopZ)
      }
      const entryZ=Number.isFinite(material)?Math.min(safeZ,Math.max(arrival.z,material+standoffMm('material_top'))):safeZ
      const selected=entryFallback<{start:RampPoint;moves:IrMove[]}>({
        ramp:()=>{
          const ramp=zigzagEntry(entryPath,entryZ,entryPlan!.tanAngle)
          return ramp?{start:entryPath[0],moves:ramp.map(p=>({t:'feed',role:'lead_in',...p}))}:null
        },
        side:()=>{
          const index=entryPath.findIndex(p=>landingIntrusion(stock,sweep({...p,z:safeZ},p),cutter)<=0)
          return index>0?{start:entryPath[index],moves:entryPath.slice(0,index).reverse().map(p=>({t:'feed',role:'lead_in',...p}))}:null
        },
      })
      const feed=context?.motion.feeds?.rampRate??context?.motion.feedRate
      const start=selected?.value.start
      // #1410 (Architect 11-19, classes A/D): the new entry is reached at the lowest height proved clear
      // of the remaining stock along the travel line (one link hop over it, never under the entry
      // height), not at the safe plane. The physical cutter is proved, widened by the field's cell.
      const travelZ=(()=>{
        if(!start)return safeZ
        const envelope={kind:'flat' as const,diameter:cutter.diameter+2*(stock.cell+.01)}
        const line=runtime.intrusion(stock,sweep({...from,z:safeZ},{...start,z:safeZ}),envelope).materialTopZ
        const z=Math.max(from.z,entryZ,Number.isFinite(line)?line+standoffMm('link_hop'):entryZ)
        return z<safeZ&&runtime.intrusion(stock,sweep(from,{...from,z}),cutter).intrusionMm<=runtime.intrusionToleranceMm
          &&runtime.intrusion(stock,sweep({...from,z},{...start,z}),envelope).intrusionMm<=0?z:safeZ
      })()
      const reentry:IrMove[]=selected && start ? [rapid({...from,z:travelZ}),rapid({...start,z:travelZ}),
        selected.kind==='ramp' ? rapid({...start,z:entryZ}) : rapid(start),
        ...selected.value.moves.map(m=>({...m,...(feed?{f:feed}:{})})),...entry] : []
      const bridged=bridgeable ? yield* tryBridge(begin,arrivedBy,selected ? reentry : null) : undefined
      if(bridged!==undefined) { i=bridged; continue }
      reportEntry(onEntryNotice,{chosen:'Straight descent',used:selected?selected.kind:'skip',at:{x:arrival.x,y:arrival.y},reason:'remaining stock blocks the planned descent'})
      if(!selected) {
        while(i<program.length&&!travel(program[i]))i++
        continue
      }
      const at=output.length
      for(const m of nearStock(reentry))emit(m)
      tagIrLifts(output,at,'no-proved-stay-down','remaining stock requires a new path entry')
      continue
    }
    const retract: IrMove[] = [rapid({...from,z:Math.max(from.z,safeZ)}),rapid({...arrival,z:Math.max(from.z,safeZ)})]
    // The old rapid/short chord endpoint is not evidence of cleared stock.
    // Descend as cutting entry; preserve all original ramp and cut vertices.
    // P1-H2 (TOOLPATH-SPEC H2): rapid down to the stock-aware height, then
    // feed. Onto uncut rough stock that height is Feed; over machined material
    // or open air it is the material-top standoff above the live material.
    // P1-L5: when the family's entry continues with a vertical plunge below the
    // arrival, a proved-clear descent goes on at rapid instead of feeding air.
    // The shared contract judges the deeper rapid; when it refuses, the
    // descent stops at the family's arrival exactly as before.
    const plunge=entry[0]
    const deeper=!!stock && plunge?.role==='plunge' && plunge.x===arrival.x && plunge.y===arrival.y && plunge.z<arrival.z
    const plan=(descentFloor:number) => {
      let entryZ=heights.feedZ,raw=true
      if(stock) {
        const drop=sweep({...arrival,z:retract[1].z},{...arrival,z:descentFloor})
        // Material under the whole diameter (a flat envelope: every cutter kind reads it).
        // Spec S1: read the same coarse-cell uncertainty envelope that the
        // shared link proof checks, so the approach clears adjacent columns.
        const margin = stock.cell > 0.05 ? stock.cell * Math.SQRT1_2 : 0
        const material=runtime.intrusion(stock,drop,{kind:'flat',diameter:cutter.diameter + 2 * margin}).materialTopZ
        const known=runtime.machinedSurface(stock,drop,cutter.diameter)
        raw=!known
        if(!Number.isFinite(material)) entryZ=known ? descentFloor : heights.feedZ
        else if(known || heights.feedZ<=material) entryZ=heights.feedZ>material && heights.feedZ<material+standoffMm('material_top') ? heights.feedZ : material+standoffMm('material_top')
      }
      entryZ=Math.max(entryZ,descentFloor)
      const path=[...retract]
      if(entryZ<path[1].z) path.push(rapid({...arrival,z:entryZ}))
      // With no stock field the descent to Feed is the H2 approach onto unknown
      // stock, not a connector: only the travel at the safe plane is proved.
      const travelCount=stock ? path.length : 2
      // P1-H2: onto the blank as loaded, the shared descent shape (cutting feed
      // to the declared top + standoff, then the plunge rate into material).
      if(raw && entryZ===heights.feedZ && arrival.z<entryZ) path.push(...roughStockDescent(arrival.x,arrival.y,entryZ,arrival.z,top,stock?{stock,diameter:cutter.diameter}:undefined).slice(1))
      else if(arrival.z<path.at(-1)!.z) path.push({...arrival,t:'feed',role:'plunge'})
      const arrivalEnd=path.length
      path.push(...entry)
      const to=entry.at(-1) ?? arrival
      // H2 also binds the family's own descent: onto uncut rough stock its
      // vertical rapid stops at Feed and the rest is fed.
      const own=ownTravel.map(rapid), last=own.at(-1), before=own.at(-2)
      if(stock && last && before && before.x===last.x && before.y===last.y && before.z>=heights.feedZ && last.z<heights.feedZ
        && !runtime.machinedSurface(stock,sweep({...last,z:heights.feedZ},last),cutter.diameter))
        own.splice(own.length-1,1,...roughStockDescent(last.x,last.y,heights.feedZ,last.z,top,{stock,diameter:cutter.diameter}))
      const request:NonCuttingLinkInput={from,to,cutter,stock,retract:path,retractTravelCount:travelCount,
        operatorPlunge:context?.operatorPlunge,
        proveLandingEnvelope:cutter.kind==='flat'||cutter.kind==='ball'||cutter.kind==='bull',
        candidates:[{moves:own,resumeEntryAt:arrivalEnd}],
        clearanceZ:Math.max(from.z,safeZ),retractZ:heights.retractZ,materialTopZ:top,minimumTravelZ:context?.minimumTravelZ,
        minimumArrivalZ:context?.minimumTravelZ===undefined ? undefined : heights.feedZ,
        machine:context?.motion ?? {rapidRate:1,feedRate:1,plungeRate:1}}
      return {route:planNonCuttingLink(request),path,request}
    }
    // P1 D1 (spec L1/L3): a waterline level change whose next ramp starts where the
    // tool already stands, at the same Z, feeds straight on as a cut instead of
    // hopping over the wall it is cutting. The step is short enough that its chord
    // cannot dip into the part by more than SAGITTA_MM (offset radius >= cutter
    // radius), it lands within SAGITTA_MM of the contour already cut at this Z,
    // it may engage no deeper than its own ends, and it must be faster.
    const last=output.at(-1)
    const startsAt=plunge?.role==='plunge' && plunge.x===arrival.x && plunge.y===arrival.y ? plunge : arrival
    const rest=startsAt===plunge ? entry.slice(1) : entry
    if(replayStock && last && last.role==='cut' && context?.motion && Math.abs(startsAt.z-last.z)<=1e-6) {
      const step=Math.hypot(startsAt.x-last.x,startsAt.y-last.y)
      const reach=Math.sqrt(8*(cutter.diameter/2)*SAGITTA_MM)
      const to={x:startsAt.x,y:startsAt.y,z:last.z}
      const deepest=Math.max(runtime.intrusion(replayStock,sweep(last,last),cutter).intrusionMm,runtime.intrusion(replayStock,sweep(to,to),cutter).intrusionMm)
      const on:IrMove={t:'feed',role:'cut',x:to.x,y:to.y,z:to.z,...(last.f!==undefined?{f:last.f}:{})}
      // The landing must also lie on the contour this level just cut: a ramp that
      // starts on the NEXT level's (offset) contour would put the step off the wall.
      // #1410 (Architect 11-19, class B): a step no longer than STEP_ON_MM cannot leave the wall it
      // stands on by more than that, so it needs no on-contour proof (knob: a 0.013 mm step hopped 5.85 mm).
      if(step<=reach && (step<=STEP_ON_MM || onLevelCut(output,to,SAGITTA_MM))
        && runtime.intrusion(replayStock,sweep(last,to),cutter).intrusionMm<=deepest+1e-3) {
        const {route,path}=plan(arrival.z)
        const hop=[...route.moves,...path.slice(route.resumeEntryAt)]
        if(runtime.price(last,[on,...rest],context.motion)<=runtime.price(last,hop,context.motion)) {
          emit(on)
          for(const m of rest) emit(m)
          continue
        }
      }
    }
    let planned: ReturnType<typeof plan> | undefined
    if(deeper) try { planned=plan(plunge.z) } catch { planned=undefined }
    const {route,path,request}=planned ?? plan(arrival.z)
    const bridged=route.kind!=='stay-down' && bridgeable ? yield* tryBridge(begin,arrivedBy,[...route.moves,...path.slice(route.resumeEntryAt)]) : undefined
    if(bridged!==undefined) { i=bridged; continue }
    // Board #41: the bridge and the floor hop are refused and the next start lies on the pass just
    // cut. Ride back along it, fed, instead of lifting, when that is no slower than the lift
    // (TOOLPATH-REVIEW-2026-11-19: capped by priced time, so cycle cannot rise).
    if(route.kind!=='stay-down' && bridge?.hop && replayStock && context?.motion && last) {
      replay?.flush()
      const hop=[...route.moves,...path.slice(route.resumeEntryAt)]
      // #1468: onto the entry's start, or onto the pass's own start (its entry not needed): a
      // sampled pass's entry is a reverse ramp whose top stands in the air, off the pass just cut.
      const passStart=entry.at(-1)
      const targets:Array<{to:Point;after:readonly IrMove[]}>=[{to:startsAt,after:rest},
        ...(passStart && !same(passStart,startsAt) ? [{to:passStart,after:[] as IrMove[]}] : [])]
      let rode=false
      for(const {to,after} of targets) {
        const retrace=retraceLink({output,to,cutter,stock:replayStock,part:context.finishRidePart ?? context.finishedPart,motion:context.motion})
        if(!retrace || runtime.price(last,[...retrace.moves,...after],context.motion)>runtime.price(last,hop,context.motion)) continue
        bridge.onRetrace?.({at:{x:last.x,y:last.y,z:last.z},lengthMm:retrace.lengthMm})
        for(const m of retrace.moves) emit(m)
        for(const m of after) emit(m)
        rode=true
        break
      }
      if(rode) continue
    }
    // #1468 (buildLinkedPath WO-2, now shared): the link climbs over a wall the pass ends against
    // (Pencil dome: a 22 mm fed skim to a 40 mm reverse ramp in the air, 12.6 -> 18.0 s). Price the
    // proved step-offs that feed onto the pass's own start, and keep the fastest, by the same rule:
    // faster, and against a fed skim never higher; or lower and no more than 10 % slower (spec L1).
    const passStart=entry.at(-1)
    if(detached && route.kind!=='stay-down' && last && passStart && context?.motion) {
      const hop=[...route.moves,...path.slice(route.resumeEntryAt)]
      const peak=(r:readonly IrMove[])=>Math.max(-Infinity,...r.map(m=>m.z)), lo=Math.max(last.z,passStart.z)
      if(peak(hop)>lo+1e-6) {
        const rapidClimb=hop.some(m=>m.t==='rapid'&&m.z>lo+runtime.floorHop(context.motion)+1e-6)
        const ceiling=rapidClimb?Infinity:peak(hop)+1e-6
        const climb=runtime.price(last,hop,context.motion)
        let best=climb, chosen:IrMove[]|undefined
        for(const option of detached.detachedLinks(last,passStart,safeZ,false)) {
          // Only non-cutting arrivals: a side step fed in as a lead-in cut bites beside the pass
          // start (Scallop dome: peak load 1.29 -> 1.60 mm2) and the lead library rebuilds it longer than priced.
          if(peak(option)>ceiling || option.some(m=>m.role==='lead_in')) continue
          const time=runtime.price(last,option,context.motion), ref=chosen ?? hop
          const higher=peak(option)>peak(ref)+1e-6, lower=peak(option)<peak(ref)-1e-6
          if((time<best&&(!higher||time*1.1<best))||(lower&&time<=best*1.1)) { best=time; chosen=option }
        }
        if(chosen) {
          const linkAt=output.length
          for(const m of nearStock(chosen)) emit(m)
          // Spec L1's lower-but-up-to-10 %-slower branch is named, so a cycle rise from it shows in the census.
          const slower=best>climb
          bridge?.onStepOff?.({at:{x:last.x,y:last.y,z:last.z},slower})
          tagIrLifts(output,linkAt,'no-proved-stay-down',slower
            ? 'the pass ends against a wall; a lower proved step-off, within 10 % of climbing over it'
            : 'the pass ends against a wall; a proved step-off beat climbing over it')
          continue
        }
      }
    }
    const linkAt=output.length
    // #1468 (Architect 11-21, the owner: stay down only if faster or similar): the planner ranks its low
    // route as rapids, but every rapid near standing stock posts fed (Pencil knob: a 0.9 mm lift then
    // 7.9 mm at F450, 1.1 s, where the lift over posts 0.3 s). Price both as they will post.
    const low=nearStock([...route.moves,...path.slice(route.resumeEntryAt)])
    let over=route.resumeEntryAt>0 && last && context?.motion ? nearStock(path) : undefined
    if(over && runtime.price(last!,over,context!.motion!)<runtime.price(last!,low,context!.motion!)) {
      // The original proposal is only a price prefilter. The contract may have
      // raised its travel or qualified its landing; publish and price that
      // proved alternative, including its retained cutting entry (S1/L3/E1).
      let raised:ReturnType<typeof planNonCuttingLink>|undefined
      try { raised=planNonCuttingLink({...request,preserveRetract:true}) }
      catch { /* The optional raised proof cannot invalidate the proved lower route. */ }
      if(raised) {
        over=nearStock([...raised.moves,...path.slice(raised.resumeEntryAt)])
        // L1: a proved lower route within 10 % of the complete retract stays down.
        if(runtime.price(last!,over,context!.motion!)*1.1<runtime.price(last!,low,context!.motion!)) {
          for(const m of over) emit(m)
          tagIrLifts(output,linkAt,'retract-faster','a lower route was proved, but it posts fed beside stock and the lift over it is faster')
          continue
        }
      }
    }
    for(const m of low) emit(m)
    tagIrLifts(output,linkAt,...plannerLiftReason(route))
  }
  replay?.flush()
  if(stock && onRemaining) onRemaining(runtime.snapshot(stock))
  return stampLiftProofCell(output,stock?.cell)
}

/** Advance the same production stock representation across composite halves. */
export function remainingAfterProgram(context: RasterLinkContext | undefined, moves: readonly IrMove[], cutter: CutterSpec): RasterLinkContext | undefined {
  if(!context) return undefined
  // The production dexel replay supports flat, ball and bull (#1531). Other profiles keep
  // the untouched envelope and common conservative raised-travel proof.
  if(cutter.kind!=='flat'&&cutter.kind!=='ball'&&cutter.kind!=='bull') return context
  const runtime=linkRuntime(), stock=runtime.stock(context,cutter)
  if(!stock) return context
  const replay=createCutReplay(move=>runtime.remove(stock,move,cutter),context.proofResolutionMm===0.05)
  for(let i=1;i<moves.length;i++) if(moves[i].role && runtime.isCutting(moves[i].role!)) replay.cut(sweep(moves[i-1],moves[i]))
  replay.flush()
  return {...context,remaining:runtime.snapshot(stock)}
}


/** Is `p` within `tol` (XY) of a cut segment of the level `output` ends on (same Z)? */
function onLevelCut(output: readonly IrMove[], p: Point, tol: number): boolean {
  for(let i=output.length-1;i>0;i--) {
    const b=output[i],a=output[i-1]
    if(Math.abs(b.z-p.z)>1e-6) break
    if(b.role!=='cut' || Math.abs(a.z-p.z)>1e-6) continue
    const dx=b.x-a.x,dy=b.y-a.y,l2=dx*dx+dy*dy
    const t=l2>0?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/l2)):0
    if(Math.hypot(a.x+t*dx-p.x,a.y+t*dy-p.y)<=tol) return true
  }
  return false
}
