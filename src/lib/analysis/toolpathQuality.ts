import { departureArrivalPhase } from '../../kernel/linking/linkPhase'
import { liftCensus } from '../../kernel/linking/liftTags'
import { overMachinedFloor } from '../../kernel/linking/machinedFloor'
import { standoffMm } from '../../kernel/linking/standoffs'
/** Shared quality contract for Generate, ports and refactors. No motion is changed.
 * Stock measurements use the production Z-dexel model, never move.engagement.
 * Quantized measurements are diagnostics, not a machine collision certificate.
 */
import type { Tool, ToolHolder, ToolpathMove } from '../../types'
import { finishedMaterialFilter } from '../cam/finishedMaterial'
import type { PartMesh } from '../../cam3d/kernel/types'
import { ZDexelField, type LinearMove } from '../../cam3d/stock'
import { hasStandingTopAtOrAbove, maxTraverseTopZ } from '../../cam3d/stock/traverseClearance'
import { sampleArcMovesForLinearConsumers } from '../cam/toolpathArcSampling'
import { plannedMoveDurationsMs, type CutTimeMotion } from '../cam/runtime'
import type { PartSafety } from './toolpathPartSafety'
import { expandReplayCutter, cutterForReplay, isReplayTravel, replayIntrusion, replayRemove, replayBallContactDepth } from './toolpathReplay'
import { ENGAGEMENT_RAYS, FlatEngagementReplay } from './toolpathEngagement'
import { DEFAULT_FLOOR_HOP_MM } from '../cam/moves'
import { RUBBING_CHIP_THICKNESS_MM, estimateProgrammedCut } from '../../kernel/estimators/cuttingLoad'
import { shapedChipMm } from '../cam/shapedChip'
import { attributeAir, type AirAttribution } from './toolpathAir'
/** P1-60: a turn this close to 90 deg is a right angle. A part outline a few ten-thousandths of a
 *  millimetre off square puts each ring's corners at 90.000x and 89.999x deg; at the old 1e-6 the
 *  sharp-turn count then followed only which corner a ring started on (NEMA17 Face Offset 66 -> 105
 *  when #1564 flipped ring direction, same corners). */
const RIGHT_ANGLE_NOISE_DEG = 0.01

export { shapedChipMm }
import { classifyHelixEntries, measureHelixEntries, type HelixEntryRules, type MeasuredHelixEntry } from './toolpathHelixEntry'
import { assemblyEnvelopeUpperFloorOffsetMm, assemblySweepColumnsUsable, buildSolidColumns, checkAssemblyEnvelopeSweep, type SolidColumns } from '../cam/holderClearance'
import { FINISH_OP_TYPES, measureFinishPasses, measureThroughStock } from './finishMeasures'
export { radialEngagement } from './toolpathEngagement'

export interface QualityInput {
  moves: ToolpathMove[]
  family?: string
  holder?: ToolHolder
  /** Undefined means the scene's fixtures were not captured. [] proves none. */
  workholding?: SolidColumns[]
  feedHeightMm?: number
  generateTimeMs?: number
  hasTabs?: boolean
  /** Whole-part leftovers are diagnostics unless the operation's removal region is authored. */
  removalScopeVerified?: boolean
  removalTarget?: ZDexelField
  removalMask?: Uint8Array
  normalCutFeedMmMin?: number
  normalCutWidthMm?: number
  /** Spec FD9/FD10 (CP1, CP2): spindle speed and flute count turn each engaged sample into a chip
   *  thickness, h = feed / (rpm x flutes) x the radial thinning factor. Without them the chip is unmeasured. */
  chip?: { rpm: number; flutes: number; minChipMm?: number
    /** Spec T2 (Owner 11-13, "it is called chipload"): the programmed feed per tooth, the operation's
     *  cutting feed / (rpm x flutes). Chipload = the real chip h_ex over this; above 1 is overload. */
    programmedFzMm?: number }
  sideGapMm?: number
  stock: ZDexelField
  model: ZDexelField
  /** Authored retained wall skin for side-gap queries only. Never a removal ledger. */
  gapModel?: ZDexelField
  tool: Tool
  radialLimitMm: number | null
  requestedStepoverMm: number | null
  requestedScallopMm: number | null
  radialLeaveMm: number
  axialLeaveMm: number
  motion: CutTimeMotion | null
  rapidRate: number
  fastTraverseRate: number
  finishRate: number
  context: unknown
  partSafety?: PartSafety
  /** WO-0: exact dip of the tool into the part (see toolpathExactGouge.ts).
   * When present it is the reported maxGougeMm; the height-grid reading stays
   * only as the labelled secondary gridGougeMm. */
  exactGouge?: { maxGougeMm: number; method: string; stepMm: number; toleranceMm: number | null }
  retainPerMove?: boolean
  finishedPart?: Pick<PartMesh, 'positions' | 'indices'>
  engagementLimitApplies?: boolean
  /** Floor hop defaults to 0.3 mm. Lifts within the larger of this and the
   * side gap (default 1 mm) are HOPs; taller lifts are retracts. */
  floorHopMm?: number
  /** Resolved operation Retract; absent means no fixed-plane exemption. */
  retractZ?: number
  helixEntryRules?: HelixEntryRules
  /** F18 (Architect 11-12): surfaces steeper than this are scored apart from
   * T4 and reported as left for a steep finish (Parallel's raster range). */
  scallopSlopeLimitDeg?: number
  /** F18: pass direction in plan (degrees). A ridge measured along it is chord
   * sag between pass samples, judged against target + chordToleranceMm. */
  passDirectionDeg?: number
  chordToleranceMm?: number
  /** Spec F6: the op's finish floor (lowest cutter-tip Z). With finishedPart it turns on the sideways wall-rest
   *  read; without it wall rest is unmeasured. */
  finishFloorZ?: number
}

export const METRICS = {
  partContactMoves: ['safety', 0, 0],
  assemblyCollisionMoves: ['safety', 0, 0],
  // Q11: relative dip resolution; over-tolerance and absolute proofs stay strict.
  maxGougeMm: ['safety', .01, 0],
  gougeOverToleranceMm: ['safety', 0, 0],
  allowanceViolationMm: ['safety', 0, 0],
  stockContactTravelMoves: ['safety', 0, 0],
  linkGapViolations: ['safety', 0, 0],
  rapidBelowClearedMoves: ['safety', 0, 0],
  maxRadialEngagementMm: ['engagement', .05, .02],
  p95RadialEngagementMm: ['engagement', .05, .02],
  maxLoadRatio: ['engagement', .05, .02],
  // Owner ruling 11-13: steady load ranks second; p95 load is never worse than main.
  p95LoadRatio: ['engagement', 0, 0],
  overLoadCutLengthShare: ['engagement', .005, 0],
  overLimitCutLengthShare: ['engagement', .005, 0],
  // Spec FD10 (Owner 11-13: underload is equal and opposite to overload): the cut-length share whose chip
  // is under the minimum, judged with the same band as the overload share.
  rubbingCutLengthShare: ['engagement', .005, 0],
  // Spec T2 (Owner 11-13 "it is called chipload"): the cut-length share whose real chip is above the
  // programmed feed per tooth. Judged with the same band as the rubbing share (the two sides of T2).
  overChiploadCutLengthShare: ['engagement', .005, 0],
  engagementSpikes: ['engagement', 0, .02],
  fullSlotLengthMm: ['engagement', .5, .02],
  maxScallopMm: ['finish', .02, .02],
  scallopExcessMm: ['finish', .02, 0],
  stepoverExcessMm: ['finish', .05, .02],
  restVolumeMm3: ['finish', 1, .01],
  maxRestThicknessMm: ['finish', .05, .01],
  missedAreaMm2: ['finish', .25, .01],
  missedRegions: ['finish', 0, 0],
  // Spec F6 (owner 11-18): what a column map cannot see. Rest standing against walls (read sideways), pass ends
  // hanging down a wall, lifts over 1 mm between cutting runs under 2 mm apart. Finishing operations only.
  wallRestAreaMm2: ['finish', .25, .01],
  hangingPassEnds: ['finish', 0, 0],
  nearRunLifts: ['efficiency', 0, 0],
  // Board #43: material removed below the part, through the stock (columns with no part, cut empty). Finishing only.
  throughStockAreaMm2: ['finish', 0, 0],
  // Spec Q2: cycle and air are "similar" under 1 % or 0.5 s, and only while
  // needless lifts do not rise (compareQuality).
  cycleTimeMs: ['efficiency', 500, .01],
  airTimeMs: ['efficiency', 500, .01],
  // Spec rank 3 (Owner 11-13 card 1, "Only needless or slower lifts count"):
  // a lift counts when the replayed stock proves a lower route clear that is
  // not slower. The raw retract count is reported, never judged (REPORT_ONLY).
  needlessLifts: ['efficiency', 0, 0],
  retractCount: ['efficiency', 0, 0],
  floorHops: ['efficiency', 0, .02],
  floorHopMm: ['efficiency', .1, .02],
  totalLiftMm: ['efficiency', .1, .01],
  feedChanges: ['efficiency', 0, .02],
  sharpTurnsWithoutSlowdown: ['efficiency', 0, .02],
  tinySegments: ['smoothness', 0, .02],
  directionReversals: ['smoothness', 0, .02],
} as const
export type MetricName = keyof typeof METRICS
/** Chord sag of the scorer's arc sampling (maxChordMm .25, maxAngleDeg 2): (c/2)·tan(θ/4) <= 0.0011 mm. */
const ARC_CHORD_SAG_MM = .125 * Math.tan(.5 * Math.PI / 180)
/** S1 margin: one grid cell plus the arc chord sag (Architect 11-18). */
const ASSEMBLY_MARGIN_MM = (cellMm: number) => cellMm + ARC_CHORD_SAG_MM
type EngagementMetric = 'maxLoadRatio' | 'p95LoadRatio' | 'overLoadCutLengthShare' | 'rubbingCutLengthShare' | 'overChiploadCutLengthShare' | 'maxScallopMm' | 'scallopExcessMm' | 'maxRadialEngagementMm' | 'p95RadialEngagementMm' | 'overLimitCutLengthShare' | 'engagementSpikes' | 'fullSlotLengthMm'
type NumericMetrics = Record<MetricName, number> & { cutTimeMs: number; intendedApproachTimeMs: number; arcMoves: number; liftCount: number; entryStandoffs: number; cutLengthMm: number; assemblyCollisionMoves: number; assemblyUnresolvedMoves: number; assemblyMarginMoves: number
  maxCuspScallopMm: number; maxChordRidgeMm: number; steepWallMaxScallopMm: number; steepWallScallopCells: number
  unreachableRestMm: number; unreachableRestAreaMm2: number
  p5ChipMm: number; p95ChipMm: number; maxChipMm: number; shapedRubbingCutLengthShare: number
  p5ChiploadRatio: number; p95ChiploadRatio: number; maxChiploadRatio: number; throughStockRemovedMm3: number }
type TimingMetric = 'cycleTimeMs' | 'airTimeMs' | 'cutTimeMs' | 'intendedApproachTimeMs' | 'needlessLifts' | FinishShapeMetric
/** Spec F6: unmeasured (null) outside finishing operations, and wall rest also without the part mesh and floor. */
type FinishShapeMetric = 'wallRestAreaMm2' | 'hangingPassEnds' | 'nearRunLifts' | 'throughStockAreaMm2'
export type QualityMetrics = Record<Exclude<MetricName, EngagementMetric | TimingMetric>, number> & Record<EngagementMetric | TimingMetric, number | null> & { arcMoves: number
  /** Lift accounting (owner 11-20, kernel/linking/liftTags.ts liftCensus), reported: every rise on a
   *  non-cutting connector is a lift, except an entry standoff (the 0.05 mm handoff into a ramp, helix or
   *  plunge), which is its own class and is not in retractCount, floorHops or liftCount. */
  liftCount?: number; entryStandoffs?: number; cutLengthMm: number; assemblyCollisionMoves: number; assemblyUnresolvedMoves: number; assemblyMarginMoves: number
  maxCuspScallopMm?: number | null; maxChordRidgeMm?: number | null; steepWallMaxScallopMm?: number | null; steepWallScallopCells?: number | null
  /** Spec T4 (Architect 11-13): material a ball cannot reach (inside corners tighter than its radius),
   *  reported as rest for a smaller tool or pencil pass, never scored as scallop. */
  unreachableRestMm?: number | null; unreachableRestAreaMm2?: number | null
  /** Spec FD9, reported: the chip-thickness spread over engaged cutting (length-weighted). */
  p5ChipMm?: number | null; p95ChipMm?: number | null; maxChipMm?: number | null
  /** Spec FD10, ball and cone: reported, not judged, until finishing is scored on its incoming stock. */
  shapedRubbingCutLengthShare?: number | null
  /** Spec T2, reported: the real chip over the programmed feed per tooth (length-weighted spread). */
  p5ChiploadRatio?: number | null; p95ChiploadRatio?: number | null; maxChiploadRatio?: number | null
  /** Board #43, reported beside throughStockAreaMm2: the stock the finish removed in the columns it cut through. */
  throughStockRemovedMm3?: number | null }
export interface QualityScore {
  schema: 3
  rules: SpecRuleResult[]
  metricRules: typeof METRIC_RULES
  applicability: Partial<Record<MetricName, string>>
  context: unknown
  resolution: { cellMm: number; sampleMm: number; angularRays: number; engagementMethod: 'continuous-flat-sweeps-v1'; airMethod?: AirAttribution['method']; contactEpsilonMm: number; contactRadialSlackMm: number; partContactMethod: 'kernel' | 'grid' | 'ball-profile-to-triangle'
    gougeMethod: string; gougeStepMm: number | null; gougeToleranceMm: number | null }
  metrics: QualityMetrics
  secondary: { gridGougeMm: number }
  airAttribution?: AirAttribution
  perCutMove?: { move: number; lengthMm: number; maxRadialMm: number; meanRadialMm: number }[]
  /** Every rising travel move. STANDOFF: an entry standoff's rise (liftCensus), not a lift. */
  lifts?: {move:number;kind:'HOP'|'RETRACT'|'STANDOFF';heightMm:number;reason:string|null}[]
  /** Spec rank 3: each link that rose above its floor hop, with the lower route the replay proved clear, if any. */
  liftRoutes?: {firstMove:number;lastMove:number;peakZ:number;lowZ:number;proved:boolean;liftMs:number|null;lowMs:number|null;needless:boolean;gridMarginMm?:number;needlessWithoutMargin?:boolean;allowedByGridMargin?:boolean}[]
  helixEntries?: MeasuredHelixEntry[]
  cuttingStream?: { lengthMm: number; maxRadialMm: number; overLimitLengthMm: number }
}

const EPS = .05
const distance = (a: ToolpathMove, b: ToolpathMove) => Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z)
const vector = (a: ToolpathMove, b: ToolpathMove) => [b.x-a.x,b.y-a.y,b.z-a.z]
function tangent(a: ToolpathMove, b: ToolpathMove, end: boolean) {
  if((b.type!=='arc_cw'&&b.type!=='arc_ccw')||b.cx===undefined||b.cy===undefined)return vector(a,b)
  const p=end?b:a,sign=b.type==='arc_ccw'?1:-1
  const r=Math.hypot(a.x-b.cx,a.y-b.cy)
  let sweep=sign*(Math.atan2(b.y-b.cy,b.x-b.cx)-Math.atan2(a.y-b.cy,a.x-b.cx))
  while(sweep<=0)sweep+=2*Math.PI
  return [-sign*(p.y-b.cy),sign*(p.x-b.cx),(b.z-a.z)/sweep*(r?1:0)]
}
const dot = (a: number[], b: number[]) => a.reduce((n,v,i)=>n+v*b[i],0)
const norm = (v: number[]) => Math.hypot(...v)
function speed(m: ToolpathMove, input: QualityInput) {
  if (m.type === 'rapid') return input.rapidRate
  if(m.feed!==undefined&&Number.isFinite(m.feed)&&m.feed>0)return m.feed
  const role = m.role === 'link' ? m.motionRole : m.role
  if (role === 'fast_traverse') return input.fastTraverseRate
  if (role === 'finish') return input.finishRate
  if (!(m.feed! > 0) || !Number.isFinite(m.feed)) throw new Error('Quality requires finite positive feeds')
  return m.feed!
}

export function weightedP95(samples: { value: number; length: number }[]): number {
  const total=samples.reduce((s,v)=>s+v.length,0)
  let sum=0
  for(const v of [...samples].sort((a,b)=>a.value-b.value)) {
    sum+=v.length
    if(sum>=total*.95)return v.value
  }
  return 0
}

/** Horizontal dilation of a ball: h(max(0, r-gap)), not the surface of a
 * larger sphere. The latter rises too early near the tip and misses side gaps.
 * Like the shared traverse oracle, varying Z uses the segment's lowest tip.
 */
function ballSideGapIntrusion(field: ZDexelField, seg: LinearMove, radius: number, gap: number,
  finished: (x:number,y:number,top:number,tip:number)=>boolean): number {
  const reach=radius+gap, tip=Math.min(seg.z0,seg.z1)
  const dx=seg.x1-seg.x0,dy=seg.y1-seg.y0,length2=dx*dx+dy*dy
  const ix=(x:number)=>Math.floor((x-field.originX)/field.cell)
  const jy=(y:number)=>Math.floor((y-field.originY)/field.cell)
  let worst=-Infinity
  for(let j=Math.max(0,jy(Math.min(seg.y0,seg.y1)-reach));j<=Math.min(field.ny-1,jy(Math.max(seg.y0,seg.y1)+reach));j++)
    for(let i=Math.max(0,ix(Math.min(seg.x0,seg.x1)-reach));i<=Math.min(field.nx-1,ix(Math.max(seg.x0,seg.x1)+reach));i++) {
      const c=j*field.nx+i,top=field.top[c]
      if(top<=field.bottom[c])continue
      const x=field.centerX(i),y=field.centerY(j)
      const t=length2?Math.max(0,Math.min(1,((x-seg.x0)*dx+(y-seg.y0)*dy)/length2)):0
      const r=Math.max(0,Math.hypot(x-seg.x0-t*dx,y-seg.y0-t*dy)-gap)
      if(r>radius)continue
      const intrusion=top-tip-radius+Math.sqrt(Math.max(0,radius*radius-r*r))
      if(intrusion>0&&finished(x,y,top,tip))continue
      worst=Math.max(worst,intrusion)
    }
  return worst
}

function validate(input: QualityInput) {
  const {stock,model}=input
  if(['nx','ny','cell','originX','originY'].some(k=>stock[k as keyof ZDexelField]!==model[k as keyof ZDexelField])) throw new Error('Stock and model grids must match')
  for(const v of [input.rapidRate,input.fastTraverseRate,input.finishRate])
    if(!Number.isFinite(v)||v<=0)throw new Error('Quality rates must be finite and positive')
  for(const v of [input.radialLeaveMm,input.axialLeaveMm])if(!Number.isFinite(v)||v<0)throw new Error('Stock allowance must be finite and nonnegative')
  if(input.requestedScallopMm!==null&&(!Number.isFinite(input.requestedScallopMm)||input.requestedScallopMm<0))throw new Error('Invalid scallop request')
  for(const m of input.moves) {
    if(![m.x,m.y,m.z].every(Number.isFinite))throw new Error('Nonfinite path')
    if(m.dwellMs!==undefined&&(!Number.isFinite(m.dwellMs)||m.dwellMs<0))throw new Error('Invalid dwell')
  }
  if(input.moves.length<2)throw new Error('Quality requires a generated, nonempty path')
}

export function scoreToolpath(input: QualityInput): QualityScore {
  validate(input)
  const cutter=cutterForReplay(input.tool)
  // A thread tooth's contact is not a flat end mill's radial engagement.
  const flatProfile=cutter.kind==='flat'&&!cutter.undercut
  const engagement=flatProfile?new FlatEngagementReplay(input.stock,cutter):undefined
  const helixEntries=engagement&&input.helixEntryRules?classifyHelixEntries(input.moves,cutter.diameter,input.helixEntryRules):undefined
  const entryMoves=new Set<number>()
  for(const entry of helixEntries??[])if(entry.accepted)
    for(let i=entry.firstMove;i<=entry.lastMove;i++)entryMoves.add(i)
  const cuttingStream={lengthMm:0,maxRadialMm:0,overLimitLengthMm:0}
  const field=input.stock.clone(), model=input.model
  const protectedModel=model.clone()
  for(let c=0;c<model.top.length;c++)if(model.top[c]>model.bottom[c])protectedModel.top[c]+=input.axialLeaveMm
  const contactCutter=expandReplayCutter(cutter,-.02)
  const protectedCutter=expandReplayCutter(contactCutter,input.radialLeaveMm)
  const sideGap=input.sideGapMm??1
  const gapCutter=expandReplayCutter(cutter,sideGap)
  const m=Object.fromEntries([...Object.keys(METRICS),'cutTimeMs','intendedApproachTimeMs','arcMoves','liftCount','entryStandoffs','cutLengthMm','assemblyCollisionMoves','assemblyUnresolvedMoves','assemblyMarginMoves',
    'maxCuspScallopMm','maxChordRidgeMm','steepWallMaxScallopMm','steepWallScallopCells','unreachableRestMm','unreachableRestAreaMm2','p5ChipMm','p95ChipMm','maxChipMm','shapedRubbingCutLengthShare','p5ChiploadRatio','p95ChiploadRatio','maxChiploadRatio','throughStockRemovedMm3'].map(k=>[k,0])) as NumericMetrics
  // Reuse the production assembly geometry. Each stock span is updated as this
  // replay removes material; a later move never sees the original uncut stock.
  const partColumns=input.finishedPart?buildSolidColumns(input.finishedPart,field.cell):qualityStockColumns(model)
  const assemblyRadius=Math.max(input.tool.diameter,input.tool.shankDiameter||0,...(input.holder?.segments??[]).flatMap(s=>[s.lowerDiameter,s.upperDiameter]))/2
  const assemblyHits=new Set<number>(),assemblyUnknown=new Set<number>(),assemblyMargin=new Set<number>()
  // P0-104 fast path inputs, from the stock as it stands before this replay (replay only removes,
  // so its tops stay an upper bound) and the static part. No fixture: fixtures always run the check.
  const upperFloor=input.workholding?.length?undefined:assemblyEnvelopeUpperFloorOffsetMm(input.tool,input.holder)
  const upperTop=upperFloor===undefined?undefined
    :assemblyTopBound(field,partColumns?(assemblySweepColumnsUsable(partColumns)?partColumns:undefined):model)
  const floorHop=Math.max(input.floorHopMm??DEFAULT_FLOOR_HOP_MM,sideGap)
  const durations=input.motion?plannedMoveDurationsMs(input.moves,move=>speed(move,input),input.motion):null
  if(input.motion&&!durations)throw new Error('Machine acceleration must cover all moving axes')
  const origins:number[]=[]
  const sampled=sampleArcMovesForLinearConsumers(input.moves,{maxChordMm:.25,maxAngleDeg:2,maxSegmentsPerArc:65536},origins)
  const sampleMm=Math.min(.5,field.cell)
  // The side-gap policy exempts finished solid, never actual cutter contact.
  // Mesh intervals retain voids below bridges; analytic grid controls use the
  // intervals represented by their input model, with no invented solid.
  const gapModel=input.gapModel??model
  const finished = input.finishedPart ? finishedMaterialFilter(field,input.finishedPart) : (x:number,y:number,top:number,tip:number) => {
    const i=Math.floor((x-gapModel.originX)/gapModel.cell),j=Math.floor((y-gapModel.originY)/gapModel.cell),c=j*gapModel.nx+i
    return i>=0&&j>=0&&i<gapModel.nx&&j<gapModel.ny&&gapModel.top[c]>gapModel.bottom[c]&&top<=gapModel.top[c]+.001&&tip>=gapModel.bottom[c]-.001
  }
  const gapIntrusion=(seg:LinearMove)=>cutter.kind==='ball'?ballSideGapIntrusion(field,seg,cutter.diameter/2,sideGap,finished):gapCutter.kind==='vbit'?replayIntrusion(field,seg,gapCutter):replayIntrusion(field,seg,gapCutter,finished)
  const air = attributeAir(input.moves, input.stock, cutter, sampleMm)
  const records=new Map<number,{move:number;lengthMm:number;maxRadialMm:number;meanRadialMm:number}>()
  const samples:{value:number;length:number}[]=[],loadSamples:{value:number;length:number}[]=[]
  const hasLoad=!!engagement&&Number.isFinite(input.normalCutWidthMm)&&Number.isFinite(input.normalCutFeedMmMin)&&(input.normalCutWidthMm??0)>0&&(input.normalCutFeedMmMin??0)>0
  let loadLength=0
  // The shaped-chip estimator models balls and cones, not a bull's flat core
  // and torus. Replay the bull exactly; leave its chip metrics unverified.
  const hasChip=cutter.kind!=='bull'&&(!!engagement||cutter.kind!=='flat')&&!!input.chip&&input.chip.rpm>0&&input.chip.flutes>0&&Number.isFinite(input.chip.rpm)&&Number.isFinite(input.chip.flutes)
  const minChipMm=input.chip?.minChipMm??RUBBING_CHIP_THICKNESS_MM
  const chipSamples:{value:number;length:number}[]=[]
  let chipLength=0
  // Spec T2 chipload: h_ex over the programmed feed per tooth. A sample overloads when its chip is above
  // the programmed one beyond 1 % (feed rounding), measured at one cell less width (the width uncertainty).
  const fzProgrammed=hasChip&&input.chip!.programmedFzMm!>0&&Number.isFinite(input.chip!.programmedFzMm)?input.chip!.programmedFzMm!:0
  const hasChipload=fzProgrammed>0
  const CHIPLOAD_BAND=1.01
  const chiploadSamples:{value:number;length:number}[]=[]
  const chipload=(h:number,hLow:number,len:number)=>{
    if(!hasChipload)return
    const ratio=h/fzProgrammed
    chiploadSamples.push({value:ratio,length:len})
    m.maxChiploadRatio=Math.max(m.maxChiploadRatio,ratio)
    if(hLow>fzProgrammed*CHIPLOAD_BAND)m.overChiploadCutLengthShare+=len
  }
  const contacts=new Set<number>(), travels=new Set<number>(), gaps=new Set<number>(), rapids=new Set<number>()
  const lifts:NonNullable<QualityScore['lifts']>=[]
  // Spec rank 3 / L6: each link (a run of travel between two cuts) whose peak
  // rises above its floor hop is checked once against the low route: up the
  // floor hop over the higher end, across, and down. The planner's own label
  // cannot grade the planner, so the replayed stock decides.
  const liftRoutes:NonNullable<QualityScore['liftRoutes']>=[]
  const linkRuns=new Map<number,{first:number;last:number;peakZ:number;margin:number}>()
  // Spec S1/L6 (Architect 11-14, scorer correction): a link proved on a coarse stock grid
  // keeps that grid's cell uncertainty (the cell half-diagonal) over material it reads. The
  // floor hop it may fly is judged with that margin, derived here from the cell the move
  // records (never a fixed constant, never the linker's verdict); this check still proves
  // its own low route. A lift above floor hop plus margin is judged exactly as before.
  const gridMargin=(run:readonly ToolpathMove[])=>{
    let cell=0
    for(const m of run)if(m.liftProofCellMm!==undefined&&m.liftProofCellMm>cell)cell=m.liftProofCellMm
    return cell>0.05?cell*Math.SQRT1_2:0
  }
  for(let i=1;i<input.moves.length;i++) {
    if(!isReplayTravel(input.moves[i]))continue
    let j=i
    while(j+1<input.moves.length&&isReplayTravel(input.moves[j+1]))j++
    const run=input.moves.slice(i,j+1),start=input.moves[i-1],end=input.moves[j]
    const exempt=run.some(m=>['tool-change','end-of-op','operator-setting'].includes(String((m as ToolpathMove & {liftReason?:string}).liftReason)))
    const peakZ=Math.max(...run.map(m=>m.z)),margin=gridMargin(run),ends=Math.max(start.z,end.z)
    if(!exempt&&!isReplayTravel(start)&&j+1<input.moves.length&&peakZ>ends+floorHop+1e-6)linkRuns.set(j+1,{first:i,last:j,peakZ,margin})
    i=j
  }
  const judgeLowRoute=(run:{first:number;last:number},lowZ:number)=>{
    const start=input.moves[run.first-1],end=input.moves[run.last]
    const across:LinearMove={x0:start.x,y0:start.y,z0:lowZ,x1:end.x,y1:end.y,z1:lowZ}
    const down:LinearMove={x0:end.x,y0:end.y,z0:lowZ,x1:end.x,y1:end.y,z1:end.z}
    const window={minX:Math.min(start.x,end.x)-assemblyRadius-field.cell,maxX:Math.max(start.x,end.x)+assemblyRadius+field.cell,
      minY:Math.min(start.y,end.y)-assemblyRadius-field.cell,maxY:Math.max(start.y,end.y)+assemblyRadius+field.cell}
    const from={...start,z:lowZ},to={...end,z:lowZ}
    const assembly=checkAssemblyEnvelopeSweep({from,to,tool:input.tool,holder:input.holder,
      stock:qualityStockColumns(field,window),part:partColumns?cropQualityColumns(partColumns,window):qualityStockColumns(model,window),
      workholding:(input.workholding??[]).map(c=>cropQualityColumns(c,window)),cutsStock:false,allowanceMm:0,partAllowanceMm:0})
    // Proved: full side gap across, no contact on the way down, no shank, holder or fixture hit.
    // An unresolved assembly (no holder entered) is judged as the emitted moves are: reported by
    // assemblyUnresolvedMoves, not a reason to call the tall lift needed (Owner 11-13 Q7).
    // Spec L3 (Architect 11-13): the low route keeps the full gap from standing stock in every
    // direction, below included, not only beside it; only material this operation finished may
    // sit closer, by its floor hop. A gap cutter flat at the flight height touches a standing top
    // at that height for zero intrusion, so the gap below is proved with the route lowered by it.
    // A V-bit or drill keeps it too: its widened cone lowered by the gap (no finished exemption, as beside).
    const below=(by:number):LinearMove=>({...across,z0:lowZ-by,z1:lowZ-by})
    const hop=input.floorHopMm??DEFAULT_FLOOR_HOP_MM
    const verticalGap=cutter.kind==='ball'||(replayIntrusion(field,below(sideGap),gapCutter,finished)<=EPS&&replayIntrusion(field,below(Math.min(hop,sideGap)),cutter)<=EPS)
    // Share the flight policy, never the planner's verdict or stock. A ball's
    // grown-shape gap alone does not prove that the padded floor was machined.
    const margin=field.cell>0.05?field.cell*Math.SQRT1_2:0
    const paddedDiameter=cutter.diameter+2*(Math.max(sideGap,hop)+margin)
    const floorProved=overMachinedFloor(across,{
      cellMm:field.cell,cutterDiameter:cutter.diameter,paddedDiameter,retractZ:input.retractZ??Infinity,
      machinedSurface:diameter=>!hasStandingTopAtOrAbove(field,across,diameter,field.originalBoxTopZ??-Infinity),
      roofAtOrBelow:z=>z>=Math.min(input.retractZ??Infinity,maxTraverseTopZ(field,across,paddedDiameter)+standoffMm('link_hop')),
    })
    const proved=floorProved&&gapIntrusion(across)<=EPS&&verticalGap&&replayIntrusion(field,across,cutter)<=EPS&&replayIntrusion(field,down,cutter)<=EPS
      &&assembly.collisions.length===0
    let liftMs:number|null=null,lowMs:number|null=null
    if(durations&&input.motion) {
      liftMs=0;for(let k=run.first;k<=run.last;k++)liftMs+=durations[k]
      const last=input.moves[run.last]
      const low=plannedMoveDurationsMs([start,{type:'rapid',role:'rapid',x:start.x,y:start.y,z:lowZ},{type:'rapid',role:'rapid',x:end.x,y:end.y,z:lowZ},{...last,x:end.x,y:end.y,z:end.z}],
        move=>speed(move,input),input.motion)
      lowMs=low?low[1]+low[2]+low[3]:null
    }
    const needless=proved&&liftMs!==null&&lowMs!==null&&lowMs<=liftMs+1e-6
    return {lowZ,proved,liftMs,lowMs,needless}
  }
  const checkLowRoute=(run:{first:number;last:number;peakZ:number;margin:number})=>{
    const start=input.moves[run.first-1],end=input.moves[run.last],floorZ=Math.max(start.z,end.z)+floorHop
    if(run.margin<=0) {
      const judged=judgeLowRoute(run,floorZ)
      liftRoutes.push({firstMove:run.first,lastMove:run.last,peakZ:run.peakZ,...judged})
      if(judged.needless)m.needlessLifts++
      return
    }
    // The verdict without the margin is kept beside it, so every change it makes is listed.
    const without=judgeLowRoute(run,floorZ).needless
    const allowed=run.peakZ<=floorZ+run.margin+1e-6
    const judged=allowed ? {lowZ:floorZ+run.margin,proved:true,liftMs:null,lowMs:null,needless:false} : judgeLowRoute(run,floorZ+run.margin)
    liftRoutes.push({firstMove:run.first,lastMove:run.last,peakZ:run.peakZ,...judged,gridMarginMm:run.margin,needlessWithoutMargin:without,...(allowed?{allowedByGridMargin:true}:{})})
    if(judged.needless)m.needlessLifts++
  }
  // Lift accounting: one census (kernel/linking/liftTags.ts) over the scorer's own travel rule.
  const census=liftCensus(input.moves,isReplayTravel)
  m.liftCount=census.lifts;m.entryStandoffs=census.entryStandoffs
  const standoffMoves=new Set<number>()
  for(const r of census.rows)if(r.class==='entry-standoff')for(let k=r.climbFirst;k<=r.climbLast;k++)standoffMoves.add(k)
  let above=false, lastFeed:number|undefined, gridGougeMm=0
  for(let i=1;i<input.moves.length;i++) {
    const a=input.moves[i-1],b=input.moves[i],len=distance(a,b)
    m.arcMoves+=Number(b.type==='arc_cw'||b.type==='arc_ccw')
    if(b.type==='feed'&&len>1e-9&&len<.1)m.tinySegments++
    if(isReplayTravel(b)&&b.z>a.z+1e-9) {
      // Spec L2/L5, Owner 11-11: keep floor-hop / side-gap lifts separate
      // from taller retracts; retain their height and reason for review.
      const lift=b.z-a.z
      const standoff=standoffMoves.has(i)
      if(standoff){/* its own class: not a retract or a floor hop */}
      else if(lift>floorHop+1e-6)m.retractCount++
      else {m.floorHops++;m.floorHopMm+=lift}
      const reason=(b as ToolpathMove & {liftReason?:string}).liftReason
      lifts.push({move:i,kind:standoff?'STANDOFF':lift>floorHop+1e-6?'RETRACT':'HOP',heightMm:lift,reason:reason?.trim()||null})
      m.totalLiftMm+=lift
    }
    if(b.type!=='rapid') {
      const feed=speed(b,input)
      if(lastFeed!==undefined&&Math.abs(feed-lastFeed)>.01)m.feedChanges++
      lastFeed=feed
    }
    if(i<2||a.type==='rapid'||b.type==='rapid')continue
    const u=tangent(input.moves[i-2],a,true),v=tangent(a,b,false),magnitude=norm(u)*norm(v)
    if(norm(u)<=1e-9||norm(v)<=1e-9)continue
    const angle=Math.acos(Math.max(-1,Math.min(1,dot(u,v)/magnitude)))*180/Math.PI
    if(angle>90+RIGHT_ANGLE_NOISE_DEG&&speed(b,input)>=speed(a,input)*.95)m.sharpTurnsWithoutSlowdown++
    if(angle>=170)m.directionReversals++
  }
  for(let i=1;i<sampled.length;i++) {
    const a=sampled[i-1],b=sampled[i],index=origins[i],length=distance(a,b)
    const linkRun=linkRuns.get(index)
    if(linkRun){linkRuns.delete(index);checkLowRoute(linkRun)}
    const n=Math.max(1,Math.ceil(length/sampleMm)),travel=isReplayTravel(b)
    const reach=assemblyRadius+field.cell+ASSEMBLY_MARGIN_MM(field.cell)
    const window={minX:Math.min(a.x,b.x)-reach,maxX:Math.max(a.x,b.x)+reach,minY:Math.min(a.y,b.y)-reach,maxY:Math.max(a.y,b.y)+reach}
    // P0-104: when every stock and part span top in the window stays below the lowest neck, shank
    // or holder band at the margin allowance, both assembly checks below can only answer "no neck,
    // shank, holder or fixture contact, resolved": skip them. Anything else runs them unchanged.
    const upperClear=upperTop!==undefined&&upperFloor!==undefined&&Number.isFinite(a.x+a.y+a.z+b.x+b.y+b.z)&&
      upperTop(window)<Math.min(a.z,b.z)+upperFloor-ASSEMBLY_MARGIN_MM(field.cell)-UPPER_FLOOR_SLACK_MM
    if(!upperClear) {
      const scene={from:a,to:b,tool:input.tool,holder:input.holder,
        stock:qualityStockColumns(field,window),part:partColumns?cropQualityColumns(partColumns,window):qualityStockColumns(model,window),
        workholding:(input.workholding??[]).map(c=>cropQualityColumns(c,window)),cutsStock:!travel,partAllowanceMm:0}
      const assembly=checkAssemblyEnvelopeSweep({...scene,allowanceMm:0})
      // Cutter/part contact is measured by the dedicated gouge oracle above;
      // the assembly oracle supplies neck/shank/holder and fixture contacts.
      const assemblyHit=(r:typeof assembly)=>r.collisions.some(c=>c.component!=='cutter'||c.obstacle==='workholding')
      if(assemblyHit(assembly))assemblyHits.add(index)
      if(assembly.status==='unresolved')assemblyUnknown.add(index)
      // S1 PASS (Architect 11-18): a clear move must stay clear with every clearance widened by one
      // grid cell plus the arc chord sag, so a contact smaller than the grid cannot hide.
      else if(!assemblyHit(assembly)&&assemblyHit(checkAssemblyEnvelopeSweep({...scene,allowanceMm:ASSEMBLY_MARGIN_MM(field.cell)})))assemblyMargin.add(index)
    }
    let record=records.get(index)
    if(!travel&&!record) {record={move:index,lengthMm:0,maxRadialMm:0,meanRadialMm:0};records.set(index,record)}
    for(let k=0;k<n;k++) {
      const at=(t:number):ToolpathMove=>({...b,x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t})
      const p=at(k/n),q=at((k+1)/n),len=length/n
      const seg:LinearMove={x0:p.x,y0:p.y,z0:p.z,x1:q.x,y1:q.y,z1:q.z}
      const gridGouge=Math.max(0,replayIntrusion(model,seg,contactCutter))
      gridGougeMm=Math.max(gridGougeMm,gridGouge>EPS?gridGouge:0)
      const gouge=input.partSafety?0:gridGouge
      if(gouge>EPS)contacts.add(index)
      m.maxGougeMm=Math.max(m.maxGougeMm,gouge>EPS?gouge:0)
      const allowance=input.partSafety?0:input.axialLeaveMm===0&&input.radialLeaveMm===0?gouge:Math.max(0,replayIntrusion(protectedModel,seg,protectedCutter))
      m.allowanceViolationMm=Math.max(m.allowanceViolationMm,allowance>EPS?allowance:0)
      const intrusion=replayIntrusion(field,seg,cutter)
      if(travel) {
        const contactDepth=intrusion>EPS&&cutter.kind==='ball'?replayBallContactDepth(field,seg,cutter.diameter/2):intrusion
        // Withdrawal through one's own cut is not an unsafe cross-stock link.
        const lateral=Math.hypot(q.x-p.x,q.y-p.y)>1e-9
        const withdrawing=!lateral&&q.z>=p.z
        if(!withdrawing&&contactDepth>EPS)travels.add(index)
        if(lateral) {
          // Architect 2026-11-11 P1-B (owner: lifts are defects): only a short non-cutting wall departure or
          // its mirrored arrival is outside the flight. Verify the phase's
          // position, length and full-gap flight endpoint independently of its
          // label. Physical stock contact above is still checked on ALL moves.
          const boundary=departureArrivalPhase(input.moves,index,field.cell)
          const end=boundary?.flightEndpoint
          if(!end ? gapIntrusion(seg)>EPS : gapIntrusion({x0:end.x,y0:end.y,z0:end.z,x1:end.x,y1:end.y,z1:end.z})>EPS)gaps.add(index)
        }
        if(b.type==='rapid'&&!withdrawing&&contactDepth>EPS)rapids.add(index)
        above=false
      } else {
        const ae=engagement?.measure(p.x,p.y,p.z,q.x-p.x,q.y-p.y)??0
        // A descending bore's tip-plane angle is not the radial chip load of
        // the subsequent cutting stream. Only geometrically verified entries
        // use entry rules; raw peaks, slot length and all safety checks remain.
        const isEntry=entryMoves.has(index)
        const isAbove=!isEntry&&input.radialLimitMm!=null&&Number.isFinite(input.radialLimitMm)&&input.radialLimitMm>0&&ae>input.radialLimitMm+Math.max(field.cell,.05)
        if(isAbove&&!above)m.engagementSpikes++
        above=isAbove
        m.cutLengthMm+=len
        if(!isEntry) {
          cuttingStream.lengthMm+=len
          cuttingStream.maxRadialMm=Math.max(cuttingStream.maxRadialMm,ae)
          if(isAbove)cuttingStream.overLimitLengthMm+=len
        }
        if(isAbove)m.overLimitCutLengthShare+=len
        if(ae>=cutter.diameter-field.cell*2)m.fullSlotLengthMm+=len
        m.maxRadialEngagementMm=Math.max(m.maxRadialEngagementMm,ae)
        // T2 measures chip load while engaged. Relabelling an already empty
        // return as Link must not raise the cutting percentile by removing
        // zero-load air samples from its denominator (Architect 2026-11-11 P1-B (owner: lifts are defects)).
        if(ae>EPS) {
          samples.push({value:ae,length:len})
          if(hasChip&&!isEntry) {
            // The kernel's programmed-cut model: h = feed / (rpm x flutes) x the radial thinning factor.
            const est=estimateProgrammedCut({toolType:'flat_end_mill',diameterMm:cutter.diameter,flutes:input.chip!.flutes,rpm:input.chip!.rpm,
              feedMmMin:speed(input.moves[index],input),axialDepthMm:0,radialDepthMm:Math.min(ae,cutter.diameter)}).maxChipMm
            const h=est.status==='available'?est.value:0
            chipSamples.push({value:h,length:len});chipLength+=len
            if(hasChipload) {
              const low=estimateProgrammedCut({toolType:'flat_end_mill',diameterMm:cutter.diameter,flutes:input.chip!.flutes,rpm:input.chip!.rpm,
                feedMmMin:speed(input.moves[index],input),axialDepthMm:0,radialDepthMm:Math.max(EPS,Math.min(ae,cutter.diameter)-field.cell)}).maxChipMm
              chipload(h,low.status==='available'?low.value:h,len)
            }
            m.maxChipMm=Math.max(m.maxChipMm,h)
            if(h<minChipMm)m.rubbingCutLengthShare+=len
          }
          if(hasLoad&&!isEntry) {
            const ratio=ae*speed(input.moves[index],input)/(input.normalCutWidthMm!*input.normalCutFeedMmMin!)
            loadSamples.push({value:ratio,length:len});loadLength+=len
            m.maxLoadRatio=Math.max(m.maxLoadRatio,ratio)
            // One cell of width uncertainty, expressed in the same load units.
            if(ratio>1+Math.max(field.cell,.05)/input.normalCutWidthMm!)m.overLoadCutLengthShare+=len
          }
        }
        if(hasChip&&!isEntry&&cutter.kind!=='flat') {
          // Spec FD9/FD10 for ball and cone: the chip at the highest edge point in contact. The
          // effective diameter there sets the lead angle: h = fz x D_eff / D on a ball, fz x cos(angle) on a cone.
          const h=shapedChipMm(field,seg,cutter,speed(input.moves[index],input)/(input.chip!.rpm*input.chip!.flutes))
          if(h!==null) {
            chipSamples.push({value:h,length:len});chipLength+=len
            chipload(h,h,len)
            m.maxChipMm=Math.max(m.maxChipMm,h)
            if(h<minChipMm)m.rubbingCutLengthShare+=len
          }
        }
        record!.lengthMm+=len;record!.maxRadialMm=Math.max(record!.maxRadialMm,ae);record!.meanRadialMm+=ae*len
        replayRemove(field,seg,cutter)
        engagement?.remove(seg)
      }
    }
  }
  m.cycleTimeMs+=input.moves[0].dwellMs??0
  m.airTimeMs+=input.moves[0].dwellMs??0
  for(let i=1;i<input.moves.length;i++) {
    if(!durations)break
    const dwell=input.moves[i].dwellMs??0
    const time=durations[i]
    if(!Number.isFinite(time)||time<0)throw new Error('Invalid planned duration/dwell')
    m.cycleTimeMs+=time+dwell
    m.airTimeMs+=dwell
    const fraction=air.fractions[i]
    const a=input.moves[i-1],b=input.moves[i]
    // H2: the vertical feed approach below the resolved feed plane is intended.
    // It remains separate from both engaged cutting and needless air time.
    const approach=b.type!=='rapid'&&b.z<a.z&&Math.hypot(b.x-a.x,b.y-a.y)<1e-9
      &&input.feedHeightMm!==undefined&&a.z<=input.feedHeightMm+1e-6
      &&['plunge','lead_in'].includes(String(b.role==='link'?b.motionRole:b.role))
    m.cutTimeMs+=time*fraction
    if(approach)m.intendedApproachTimeMs+=time*(1-fraction)
    else m.airTimeMs+=time*(1-fraction)
  }
  m.partContactMoves=contacts.size;m.stockContactTravelMoves=travels.size;m.linkGapViolations=gaps.size;m.rapidBelowClearedMoves=rapids.size
  if(input.partSafety)Object.assign(m,input.partSafety)
  if(input.exactGouge)m.maxGougeMm=input.exactGouge.maxGougeMm
  const gougeToleranceMm=input.exactGouge?.toleranceMm??null
  m.gougeOverToleranceMm=gougeToleranceMm===null?0:Math.max(0,m.maxGougeMm-gougeToleranceMm)
  m.p95RadialEngagementMm=weightedP95(samples)
  m.p95LoadRatio=weightedP95(loadSamples)
  m.overLoadCutLengthShare/=loadLength||1
  m.rubbingCutLengthShare/=chipLength||1
  if(cutter.kind!=='flat') {m.shapedRubbingCutLengthShare=m.rubbingCutLengthShare;m.rubbingCutLengthShare=0}
  m.p95ChipMm=weightedP95(chipSamples)
  m.p5ChipMm=weightedP95(chipSamples.map(c=>({value:-c.value,length:c.length})))*-1
  m.p95ChiploadRatio=weightedP95(chiploadSamples)
  m.p5ChiploadRatio=weightedP95(chiploadSamples.map(c=>({value:-c.value,length:c.length})))*-1
  m.overChiploadCutLengthShare/=chipLength||1
  m.overLimitCutLengthShare/=cuttingStream.lengthMm||1
  finishMetrics(field,input.stock,input.removalTarget??model,input,m,cutter.kind==='ball'?cutter.diameter/2:undefined)
  // Spec F6: pass ends, near lifts and (with the part mesh and floor) wall rest, for finishing operations.
  const finishShape=FINISH_OP_TYPES.test(input.family??'')
  let wallMeasured=false
  if(finishShape) {
    const partTop=new Float64Array(model.top.length)
    for(let c=0;c<partTop.length;c++)partTop[c]=model.top[c]>model.bottom[c]?model.top[c]:-Infinity
    const wall=input.finishedPart&&input.finishFloorZ!==undefined
    const f=measureFinishPasses(field,partTop,wall?input.finishedPart!:{positions:[],indices:[]},input.moves,{floorZ:input.finishFloorZ??-Infinity,
      stockTopZ:input.stock.originalBoxTopZ??Infinity,radius:cutter.diameter/2,cornerRadius:cutter.kind==='ball'?cutter.diameter/2:Math.max(0,Number((input.tool as {cornerRadius?:number}).cornerRadius??0))})
    m.hangingPassEnds=f.raggedEnds;m.nearRunLifts=f.nearLifts;m.wallRestAreaMm2=f.wallRest.missedAreaMm2;wallMeasured=!!wall
    // Board #43: the incoming stock is input.stock (earlier ops already replayed); a column with no part cut empty.
    const through=measureThroughStock(field,input.stock.top,partTop,-Infinity)
    m.throughStockAreaMm2=through.areaMm2;m.throughStockRemovedMm3=through.removedMm3
  }
  const perCutMove=[...records.values()].map(r=>({...r,meanRadialMm:r.meanRadialMm/(r.lengthMm||1)}))
  m.assemblyCollisionMoves=assemblyHits.size;m.assemblyUnresolvedMoves=assemblyUnknown.size;m.assemblyMarginMoves=assemblyMargin.size
  const applicability:QualityScore['applicability']={}
  const metrics:QualityMetrics={...m}
  if(!finishShape){for(const name of ['wallRestAreaMm2','hangingPassEnds','nearRunLifts','throughStockAreaMm2'] as const){metrics[name]=null;applicability[name]='Spec F6 measures finishing operations only.'}
    metrics.throughStockRemovedMm3=null}
  else if(!wallMeasured){metrics.wallRestAreaMm2=null;applicability.wallRestAreaMm2='Wall rest needs the part mesh (finishedPart) and the op floor (finishFloorZ).'}
  if(!input.motion)for(const name of ['cycleTimeMs','airTimeMs','cutTimeMs','intendedApproachTimeMs'] as const)metrics[name]=null
  if(!input.motion){metrics.needlessLifts=null;applicability.needlessLifts='No machine motion: a lift and its low route cannot be timed against each other.'}
  if(!hasLoad)for(const name of ['maxLoadRatio','p95LoadRatio','overLoadCutLengthShare'] as const) {
    metrics[name]=null;applicability[name]='No flat-cutter normal-cut width and feed reference.'
  }
  if(!hasChip) {
    metrics.rubbingCutLengthShare=null;metrics.p5ChipMm=metrics.p95ChipMm=metrics.maxChipMm=metrics.shapedRubbingCutLengthShare=null
    applicability.rubbingCutLengthShare=cutter.kind==='bull'?'Bull-nose chip thickness requires a torus edge estimator.':'No spindle speed and flute count: chip thickness cannot be computed.'
  }
  if(!hasChipload) {
    metrics.overChiploadCutLengthShare=null;metrics.p5ChiploadRatio=metrics.p95ChiploadRatio=metrics.maxChiploadRatio=null
    applicability.overChiploadCutLengthShare=cutter.kind==='bull'?'Bull-nose chipload requires a torus edge estimator.':'No spindle speed, flute count and programmed feed: chipload cannot be computed.'
  }
  if(hasChip&&cutter.kind!=='flat') {
    // Spec FD10: judged for flat tools; ball and cone are reported until finishing is scored on its incoming stock.
    metrics.rubbingCutLengthShare=null
    applicability.rubbingCutLengthShare='Ball and cone rubbing is reported (shapedRubbingCutLengthShare) until finishing is scored on its incoming stock.'
  }
  if(!flatProfile)for(const name of ['maxRadialEngagementMm','p95RadialEngagementMm','overLimitCutLengthShare','engagementSpikes','fullSlotLengthMm'] as const) {
    metrics[name]=null;applicability[name]=cutter.undercut?'A thread tooth cuts a groove, not a flat radial width; its load is not measured.':'The radial metric requires a flat profile; ball/cone contact varies with axial depth.'
  }
  else if(input.engagementLimitApplies===false||!(input.radialLimitMm!>0))for(const name of ['overLimitCutLengthShare','engagementSpikes'] as const) {
    metrics[name]=null;applicability[name]='This operation has no authored radial-immersion ceiling; a library default is not a limit.'
  }
  if(input.requestedScallopMm===null) {
    for(const name of ['maxScallopMm','scallopExcessMm'] as const) {
      metrics[name]=null;applicability[name]='No scallop target applies to this operation.'
    }
    for(const name of ['maxCuspScallopMm','maxChordRidgeMm','steepWallMaxScallopMm','steepWallScallopCells','unreachableRestMm','unreachableRestAreaMm2'] as const)metrics[name]=null
  }
  return {schema:3,lifts,liftRoutes,rules:specRuleResults(input,metrics,lifts,chiploadSamples.reduce((sum,c)=>sum+c.length,0)),metricRules:METRIC_RULES,applicability,context:input.context,resolution:{cellMm:field.cell,sampleMm,angularRays:ENGAGEMENT_RAYS,engagementMethod:'continuous-flat-sweeps-v1',airMethod:air.attribution.method,contactEpsilonMm:EPS,contactRadialSlackMm:input.exactGouge?0:.02,partContactMethod:input.exactGouge?'ball-profile-to-triangle':input.partSafety?'kernel':'grid',
      gougeMethod:input.exactGouge?.method??(input.partSafety?'kernel-drop-over-0.05':'grid'),gougeStepMm:input.exactGouge?.stepMm??null,gougeToleranceMm},metrics,
    // Secondary, labelled: the height-grid reading of the same path. A grid
    // cannot represent walls or hole edges, so it is not the gouge.
    secondary:{gridGougeMm},airAttribution:air.attribution,
    ...(helixEntries?{helixEntries:measureHelixEntries(helixEntries,perCutMove,cutter.diameter),cuttingStream}:{}),
    ...(input.retainPerMove&&cutter.kind==='flat'?{perCutMove}:{})}
}

/**
 * Spec T4 (Architect 11-13): the surface a ball of radius R can reach on the model, per column:
 * the model closed by the ball (lowest ball tip over every column, then the lowest ball surface
 * over each column). Equal to the model wherever the ball fits; above it in inside corners and
 * concave creases tighter than R. Empty columns do not hold the ball up.
 */
export function ballReachableTop(model: ZDexelField, radius: number): Float64Array {
  const {nx,ny,cell,top,bottom}=model,n=nx*ny,r=Math.ceil(radius/cell)
  // Keep the same sampled ball, but group its offsets into contiguous rows so
  // clipping and grid bounds are checked once per row rather than per sample.
  const rows:{dy:number;first:number;heights:Float64Array}[]=[]
  for(let dj=-r;dj<=r;dj++) {
    let first=0
    const heights:number[]=[]
    for(let di=-r;di<=r;di++) {
      const d=Math.hypot(di,dj)*cell
      if(d<=radius) {
        if(!heights.length)first=di
        heights.push(radius-Math.sqrt(radius*radius-d*d))
      }
    }
    if(heights.length)rows.push({dy:dj,first,heights:Float64Array.from(heights)})
  }
  let highest=-Infinity
  for(let c=0;c<n;c++)if(top[c]>bottom[c])highest=Math.max(highest,top[c])
  // Ball tips over a grid padded by the radius: a ball just past the stock edge still rests on it.
  const px=nx+2*r,py=ny+2*r,tip=new Float64Array(px*py).fill(-Infinity)
  for(let j=0;j<py;j++)for(let i=0;i<px;i++) {
    const x=i-r,y=j-r,nearestX=Math.max(0,Math.min(nx-1,x)),nearestY=Math.max(0,Math.min(ny-1,y))
    const nearest=nearestY*nx+nearestX,d=Math.hypot(nearestX-x,nearestY-y)*cell
    // No sample can exceed the highest solid top minus the nearest ball height.
    // If that nearest cell attains the bound, the maximum is already exact.
    if(top[nearest]>bottom[nearest]&&top[nearest]===highest&&d<=radius) {
      tip[j*px+i]=highest-(radius-Math.sqrt(radius*radius-d*d))
      continue
    }
    let z=-Infinity
    for(const {dy,first,heights} of rows) {
      const yy=y+dy
      if(yy<0||yy>=ny)continue
      const begin=Math.max(0,-x-first),end=Math.min(heights.length,nx-x-first),base=yy*nx+x+first
      for(let k=begin;k<end;k++) {
        const q=base+k
        if(top[q]>bottom[q])z=Math.max(z,top[q]-heights[k])
      }
    }
    tip[j*px+i]=z
  }
  const reach=new Float64Array(n)
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++) {
    const c=j*nx+i
    if(!(top[c]>bottom[c])){reach[c]=top[c];continue}
    let z=tip[(j+r)*px+i+r]
    if(z<=top[c]){reach[c]=top[c];continue}
    footprint: for(const {dy,first,heights} of rows) {
      const base=(j+r+dy)*px+i+r+first
      for(let k=0;k<heights.length;k++) {
        z=Math.min(z,tip[base+k]+heights[k])
        // The result is clamped to the model top. A lower candidate cannot
        // change it, including an unconstrained ball tip at -Infinity.
        if(z<=top[c])break footprint
      }
    }
    reach[c]=Math.max(top[c],z)
  }
  return reach
}

function finishMetrics(field: ZDexelField, initial: ZDexelField, model: ZDexelField, input: QualityInput, m: NumericMetrics, ballRadius?: number) {
  const missed=new Uint8Array(field.top.length),residual=new Float64Array(field.top.length),touched=new Uint8Array(field.top.length)
  const threshold=Math.max(field.cell,input.requestedScallopMm??0,EPS)
  // Spec T4: a column the ball cannot reach (an inside corner or crease tighter than its radius,
  // where the ball-closed surface stands above the model) is rest for a smaller tool or a pencil
  // pass: reported (unreachableRest*), never judged as scallop or as a missed region.
  const reachable=ballRadius!==undefined&&ballRadius>0?ballReachableTop(model,ballRadius):undefined
  const liftLimit=Math.max(input.requestedScallopMm??0,.01)
  for(let c=0;c<field.top.length;c++) {
    if(input.removalMask&&!input.removalMask[c])continue
    const rest=Math.max(0,field.top[c]-Math.max(model.top[c],field.bottom[c]))
    m.restVolumeMm3+=rest*field.cell**2;m.maxRestThicknessMm=Math.max(m.maxRestThicknessMm,rest)
    residual[c]=Math.max(0,rest-input.axialLeaveMm)
    if(reachable&&model.top[c]>model.bottom[c]&&reachable[c]-model.top[c]>liftLimit) {
      const left=Math.min(field.top[c],reachable[c])-model.top[c]
      m.unreachableRestMm=Math.max(m.unreachableRestMm,left)
      if(left>threshold)m.unreachableRestAreaMm2+=field.cell**2
      continue
    }
    touched[c]=Number(initial.top[c]-field.top[c]>EPS&&model.top[c]>model.bottom[c])
    // Missed is judged above what the ball can reach (equal to the model wherever it fits).
    const owed=reachable?Math.max(0,field.top[c]-Math.max(reachable[c],field.bottom[c])-input.axialLeaveMm):residual[c]
    if((input.removalMask?.[c]||model.top[c]>model.bottom[c])&&owed>threshold){missed[c]=1;m.missedAreaMm2+=field.cell**2}
  }
  // Measured ridge height above adjacent machined valleys after subtracting
  // the model. Require valleys on BOTH sides: uncut edges are rest, not scallop.
  // F18 (Architect 11-12): scallop is the material left NORMAL to the surface.
  // A thin layer on a surface sloped at a reads a/cos(a) tall in a column, so
  // the column residual is scaled by the model's local cos(slope), and ridge
  // spacing is the distance along the surface between the two valleys.
  const surfaceZ=(i:number)=>model.top[i]>model.bottom[i]?model.top[i]:undefined
  const cosSlope=(x:number,y:number)=>{
    const c=y*field.nx+x,z=surfaceZ(c)
    if(z===undefined)return 1
    const grade=(back:number|undefined,ahead:number|undefined,span:number)=>back!==undefined&&ahead!==undefined?(ahead-back)/span
      :back!==undefined?(z-back)/(span/2):ahead!==undefined?(ahead-z)/(span/2):0
    const gx=grade(x>0?surfaceZ(c-1):undefined,x+1<field.nx?surfaceZ(c+1):undefined,2*field.cell)
    const gy=grade(y>0?surfaceZ(c-field.nx):undefined,y+1<field.ny?surfaceZ(c+field.nx):undefined,2*field.cell)
    return 1/Math.sqrt(1+gx*gx+gy*gy)
  }
  const normal=new Float64Array(residual.length)
  if(input.requestedScallopMm!==null)for(let y=0;y<field.ny;y++)for(let x=0;x<field.nx;x++){const c=y*field.nx+x;if(touched[c])normal[c]=residual[c]*cosSlope(x,y)}
  const reach=Math.max(1,Math.ceil((input.requestedStepoverMm??field.cell)/field.cell))
  const steepLimitCos=input.scallopSlopeLimitDeg===undefined?undefined:Math.cos(input.scallopSlopeLimitDeg*Math.PI/180)
  const passAxis=input.passDirectionDeg===undefined?undefined:[Math.cos(input.passDirectionDeg*Math.PI/180),Math.sin(input.passDirectionDeg*Math.PI/180)] as const
  let cuspExcess=0,chordExcess=0
  if(input.requestedScallopMm!==null)for(let y=0;y<field.ny;y++)for(let x=0;x<field.nx;x++) {
    const c=y*field.nx+x
    if(!touched[c])continue
    for(const [dx,dy] of [[1,0],[0,1]]) {
      if(x-dx<0||x+dx>=field.nx||y-dy<0||y+dy>=field.ny)continue
      const minus=c-dx-dy*field.nx,plus=c+dx+dy*field.nx
      if(!touched[minus]||!touched[plus]||normal[c]<normal[minus]-1e-6||normal[c]<normal[plus]-1e-6)continue
      let left=normal[c],right=normal[c],li=0,ri=0
      for(let k=1;k<=reach;k++) {
        for(const sign of [-1,1]) {
          const xx=x+sign*k*dx,yy=y+sign*k*dy
          if(xx<0||yy<0||xx>=field.nx||yy>=field.ny)continue
          const j=yy*field.nx+xx
          if(!touched[j])continue
          if(sign<0&&normal[j]<left){left=normal[j];li=k}
          if(sign>0&&normal[j]<right){right=normal[j];ri=k}
        }
      }
      if(li&&ri&&Math.max(left,right)<=Math.max(EPS,input.requestedScallopMm??0)) {
        const height=normal[c]-Math.max(left,right)
        const target=input.requestedScallopMm??0
        if(steepLimitCos!==undefined&&cosSlope(x,y)<steepLimitCos) {
          // Left for a steep finish: reported apart, never scored as PASS.
          m.steepWallMaxScallopMm=Math.max(m.steepWallMaxScallopMm,height)
          if(height>target+1e-9)m.steepWallScallopCells++
          continue
        }
        const chord=passAxis!==undefined&&Math.abs(dx*passAxis[0]+dy*passAxis[1])>Math.SQRT1_2
        m.maxScallopMm=Math.max(m.maxScallopMm,height)
        if(chord) {
          m.maxChordRidgeMm=Math.max(m.maxChordRidgeMm,height)
          chordExcess=Math.max(chordExcess,height-target-(input.chordToleranceMm??0))
          continue
        }
        m.maxCuspScallopMm=Math.max(m.maxCuspScallopMm,height)
        cuspExcess=Math.max(cuspExcess,height-target)
        const a=c-li*(dx+dy*field.nx),b=c+ri*(dx+dy*field.nx)
        const rise=(surfaceZ(b)??0)-(surfaceZ(a)??0)
        if(height>EPS)m.stepoverExcessMm=Math.max(m.stepoverExcessMm,Math.hypot((li+ri)*field.cell,rise)-(input.requestedStepoverMm??Infinity))
      }
    }
  }
  // Cusps are judged against the cusp target; along-pass chord ridges against
  // target + the operation's own chord tolerance (no path can beat that).
  m.scallopExcessMm=input.requestedScallopMm===null?0:Math.max(0,cuspExcess,chordExcess)
  for(let c=0;c<missed.length;c++)if(missed[c]) {
    m.missedRegions++
    const todo=[c];missed[c]=0
    while(todo.length) {
      const v=todo.pop()!,x=v%field.nx,y=Math.floor(v/field.nx)
      for(const [xx,yy] of [[x-1,y],[x+1,y],[x,y-1],[x,y+1]]) {
        if(xx<0||yy<0||xx>=field.nx||yy>=field.ny)continue
        const next=yy*field.nx+xx
        if(missed[next]){missed[next]=0;todo.push(next)}
      }
    }
  }
}

function canonical(value: unknown): string {
  return JSON.stringify(value,(_key,v)=>v&&typeof v==='object'&&!Array.isArray(v)
    ?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v)
}
const SIMILAR_ONLY_WITHOUT_MORE_NEEDLESS_LIFTS=new Set<MetricName>(['cycleTimeMs','airTimeMs','totalLiftMm'])
/** Reported on every comparison, never judged. The raw retract count double-counts operation exits and
 *  counts lifts that must happen (spec rank 3; Owner 11-13 card 1); `needlessLifts` is the judged line.
 *  Hop counts trade against retracts (a hop turned into a retract "improves" them), so rank 4 is
 *  judged on total lift distance and air time, which carry both. */
const REPORT_ONLY=new Set<MetricName>(['retractCount','floorHops','floorHopMm',
  // Spec T2 is chipload (Owner 11-13). Width x feed is a removal rate, not the chip: a thin cut fed
  // faster to reach the programmed chip raises it. Reported under engagement (T7), never judged.
  'maxLoadRatio','p95LoadRatio','overLoadCutLengthShare'])
/** Spec Q1 rank of each judged metric: 1 safety and right part, 2 steady load, 3 needless lifts,
 *  4 lift and air, 5 cycle time, 6 finer points. */
export const METRIC_RANK: Record<MetricName, 1|2|3|4|5|6> = {
  partContactMoves:1,assemblyCollisionMoves:1,maxGougeMm:1,gougeOverToleranceMm:1,allowanceViolationMm:1,stockContactTravelMoves:1,
  linkGapViolations:1,rapidBelowClearedMoves:1,missedRegions:1,
  // Spec F6 (owner 11-18): rest on walls and pass ends hanging down a wall leave the part wrong (rank 1);
  // a lift between runs that start next to each other is a needless lift (rank 3).
  wallRestAreaMm2:1,hangingPassEnds:1,nearRunLifts:3,
  // Board #43: a finish that cuts the stock through where no part stands leaves loose stock (rank 1).
  throughStockAreaMm2:1,
  maxRadialEngagementMm:2,p95RadialEngagementMm:2,maxLoadRatio:2,p95LoadRatio:2,overLoadCutLengthShare:2,overLimitCutLengthShare:2,
  engagementSpikes:2,fullSlotLengthMm:2,rubbingCutLengthShare:2,overChiploadCutLengthShare:2,
  needlessLifts:3,retractCount:3,
  totalLiftMm:4,floorHops:4,floorHopMm:4,airTimeMs:4,
  cycleTimeMs:5,
  maxScallopMm:6,scallopExcessMm:6,stepoverExcessMm:6,restVolumeMm3:6,maxRestThicknessMm:6,missedAreaMm2:6,
  feedChanges:6,sharpTurnsWithoutSlowdown:6,tinySegments:6,directionReversals:6,
}
/**
 * Spec Q1 verdict on the whole path (Owner 11-13: one rise while everything else got better is not a
 * failure; look into why). WORSE: a rank-1 or rank-2 rise, or rises with nothing in ranks 1-5 better.
 * MIXED: rises in ranks 3-6 while something in ranks 1-5 got better; it passes and lists the rises to
 * look into. EQUAL-OR-BETTER: no judged rise.
 */
export function compareQuality(before: QualityScore, after: QualityScore) {
  if(before.schema!==after.schema||![2,3].includes(before.schema)||canonical(before.context)!==canonical(after.context)||canonical(before.resolution)!==canonical(after.resolution)||canonical(before.applicability)!==canonical(after.applicability))throw new Error('Compare requires the same operation, fixture, tool, machine and resolution')
  const needlessRose=(after.metrics.needlessLifts??0)>(before.metrics.needlessLifts??0)
  const rows=Object.entries(METRICS).map(([key,[group,absolute,relative]])=>{
    const name=key as MetricName,a=before.metrics[name],b=after.metrics[name],rank=METRIC_RANK[name],reportOnly=REPORT_ONLY.has(name)
    if(before.applicability[name]) {
      if(a!==null||b!==null)throw new Error(`Inapplicable metric must be null: ${name}`)
      return {metric:name,group,rank,before:a,after:b,tolerance:0,result:'not-applicable',reason:before.applicability[name]}
    }
    // A capture scored before a metric existed is unmeasured for it, never a pass or a fail.
    if(a===undefined||b===undefined)return {metric:name,group,rank,before:a??null,after:b??null,tolerance:0,result:'unmeasured',reason:'Not in one of the two captures; re-score both.'}
    if(a===null||b===null||!Number.isFinite(a)||!Number.isFinite(b))throw new Error(`Missing/nonfinite metric: ${name}`)
    // Spec Q2: a needless-lift rise is never excused by a "similar" clock.
    const tolerance=needlessRose&&SIMILAR_ONLY_WITHOUT_MORE_NEEDLESS_LIFTS.has(name)?0:Math.max(absolute,Math.abs(a)*relative),delta=b-a
    const result=delta>tolerance+1e-9?'worse':delta < -tolerance-1e-9?'better':'same'
    return {metric:name,group,rank,before:a,after:b,tolerance,result,...(reportOnly?{reportOnly:true}:{})}
  })
  const judged=rows.filter(r=>!('reportOnly' in r))
  const worse=judged.filter(r=>r.result==='worse')
  const better=judged.filter(r=>r.result==='better'&&r.rank<=5)
  const verdict=worse.length===0?'EQUAL-OR-BETTER' as const
    :worse.some(r=>r.rank<=2)||better.length===0?'WORSE' as const:'MIXED' as const
  return {verdict,rows,lookInto:worse.map(r=>r.metric)}
}

/** Stable IDs for section 7, whose bullets have no IDs in spec v2. */
export const SPEC_RULE_IDS = [
  'T1','T2','T3','T4','T5','T6','T7','L1','L2','L3','L4','L5','L6','L7',
  'E1','E2','E3','E4','H1','H2','H3','S1','S2','S3','S4','F1','F2','F3','F4','F5','F6',
  'OP-BORE','OP-THREAD','OP-DRILL','OP-TABS','OP-FINISH','A1','A2',
] as const
export type SpecRuleId = typeof SPEC_RULE_IDS[number]
export interface SpecRuleResult {
  id: SpecRuleId
  status: 'PASS' | 'FAIL' | 'NOT APPLICABLE' | 'UNVERIFIED'
  /** Native units in the names; null means unmeasured, never zero. */
  numbers: Record<string, number | null>
  reason: string
}
export const METRIC_RULES: Record<keyof QualityMetrics, readonly SpecRuleId[]> = {
  partContactMoves:['T1','S1'],maxGougeMm:['T1'],gougeOverToleranceMm:['T1'],allowanceViolationMm:['T3'],
  stockContactTravelMoves:['L3','S1'],linkGapViolations:['L3'],rapidBelowClearedMoves:['E1','S1'],
  maxRadialEngagementMm:['T7'],p95RadialEngagementMm:['T7'],overLimitCutLengthShare:['T7'],engagementSpikes:['T7'],fullSlotLengthMm:['T7'],
  maxLoadRatio:['T7'],p95LoadRatio:['T7'],overLoadCutLengthShare:['T7'],rubbingCutLengthShare:['T2'],p5ChipMm:['T2'],p95ChipMm:['T2'],maxChipMm:['T2'],shapedRubbingCutLengthShare:['T2'],
  overChiploadCutLengthShare:['T2'],p5ChiploadRatio:['T2'],p95ChiploadRatio:['T2'],maxChiploadRatio:['T2'],
  maxScallopMm:['T4'],scallopExcessMm:['T4'],maxCuspScallopMm:['T4'],maxChordRidgeMm:['T4'],steepWallMaxScallopMm:['T4'],steepWallScallopCells:['T4'],unreachableRestMm:['T4'],unreachableRestAreaMm2:['T4'],stepoverExcessMm:['T3'],restVolumeMm3:['T4'],maxRestThicknessMm:['T4'],missedAreaMm2:['T4'],missedRegions:['T4'],
  cycleTimeMs:['F1','L1','L2'],airTimeMs:['F2'],needlessLifts:['L6'],retractCount:['L6'],floorHops:['L4','L6'],floorHopMm:['L4'],totalLiftMm:['L6'],
  feedChanges:['T2'],sharpTurnsWithoutSlowdown:['E3'],tinySegments:['F4'],directionReversals:['T5'],
  cutTimeMs:['F1'],intendedApproachTimeMs:['H2'],arcMoves:['F4'],liftCount:['L6'],entryStandoffs:['L6'],cutLengthMm:['T2'],assemblyCollisionMoves:['S1'],assemblyUnresolvedMoves:['S1'],assemblyMarginMoves:['S1'],
  wallRestAreaMm2:['F6'],hangingPassEnds:['F6'],nearRunLifts:['F6'],throughStockAreaMm2:['F6'],throughStockRemovedMm3:['F6'],
}

function specRuleResults(input: QualityInput, m: QualityMetrics, lifts:NonNullable<QualityScore['lifts']>, chiploadSampledMm?: number): SpecRuleResult[] {
  const rows=new Map<SpecRuleId,SpecRuleResult>()
  const set=(id:SpecRuleId,status:SpecRuleResult['status'],reason:string,numbers:SpecRuleResult['numbers']={})=>rows.set(id,{id,status,reason,numbers})
  for(const id of SPEC_RULE_IDS)set(id,'UNVERIFIED','No measurement implements this complete rule yet.')
  const gougeTolerance=input.exactGouge?.toleranceMm
  set('T1',gougeTolerance==null?'UNVERIFIED':m.maxGougeMm>gougeTolerance?'FAIL':'PASS',
    gougeTolerance==null?'Protected-part tolerance / intended spoilboard overcut is not represented.':'Exact protected-part dip compared with authored tolerance.',
    {maxGougeMm:m.maxGougeMm,toleranceMm:gougeTolerance??null,partContactMoves:m.partContactMoves})
  rows.set('T2',scoreChiploadRule(m,input.chip?.programmedFzMm,chiploadSampledMm))
  rows.set('T7',scoreCutterLoadRule(m,input.radialLimitMm,input.normalCutWidthMm,input.normalCutFeedMmMin))
  set('T3',m.allowanceViolationMm>EPS||m.stepoverExcessMm>EPS?'FAIL':'UNVERIFIED',
    m.allowanceViolationMm>EPS||m.stepoverExcessMm>EPS?'Measured allowance or stepover violation.':'Maximum axial stepdown and wall/floor allowance are not fully measured.',
    {allowanceViolationMm:m.allowanceViolationMm,stepoverExcessMm:m.stepoverExcessMm})
  set('T4',(m.scallopExcessMm??0)>EPS||input.removalScopeVerified&&m.missedRegions>0?'FAIL':input.removalScopeVerified&&!['parallel_3d','scallop_3d','pencil_3d','waterline_3d','steep_shallow_3d'].includes(input.family??'')?'PASS':'UNVERIFIED',
    ((m.scallopExcessMm??0)>EPS?'Local scallop exceeds its target.':input.removalScopeVerified?'Residuals measured only in the authored removal region to its floor, at reported grid resolution.':'Operation coverage / rough-finish surface comparison is not fully proved.')
      +((m.steepWallScallopCells??0)>0?` ${m.steepWallScallopCells} cells on surfaces steeper than ${input.scallopSlopeLimitDeg} degrees are left for a steep finish (max ${(m.steepWallMaxScallopMm??0).toFixed(3)} mm), not scored here.`:'')
      +((m.unreachableRestAreaMm2??0)>0?` ${(m.unreachableRestAreaMm2??0).toFixed(2)} mm2 the ball cannot reach (up to ${(m.unreachableRestMm??0).toFixed(3)} mm) is rest for a smaller tool or pencil pass, not scallop.`:''),
    {maxScallopMm:m.maxScallopMm,scallopExcessMm:m.scallopExcessMm,maxCuspScallopMm:m.maxCuspScallopMm??null,maxChordRidgeMm:m.maxChordRidgeMm??null,
      steepWallMaxScallopMm:m.steepWallMaxScallopMm??null,steepWallScallopCells:m.steepWallScallopCells??null,unreachableRestMm:m.unreachableRestMm??null,unreachableRestAreaMm2:m.unreachableRestAreaMm2??null,restVolumeMm3:m.restVolumeMm3,maxRestThicknessMm:m.maxRestThicknessMm,missedAreaMm2:m.missedAreaMm2,missedRegions:m.missedRegions})
  set('T5','UNVERIFIED','Reversals are diagnostic; engaged cut direction relative to the chosen side is not measured.',{directionReversals:m.directionReversals})
  set('T6','UNVERIFIED','No authored material / rigidity / chip-load envelope for realistic hobby settings.')
  set('L1','UNVERIFIED','Alternative safe links and retracts are not timed against each other.',{cycleTimeMs:m.cycleTimeMs})
  set('L2','UNVERIFIED','Candidate choice order and machine-time alternatives are not captured.',{cycleTimeMs:m.cycleTimeMs})
  const linkFailed=m.stockContactTravelMoves>0||m.linkGapViolations>0
  set('L3',linkFailed?'FAIL':'PASS','Whole linear/chord sweeps against replayed stock; 1 mm side gap, at the reported grid resolution.',
    {stockContactTravelMoves:m.stockContactTravelMoves,linkGapViolations:m.linkGapViolations,sideGapMm:input.sideGapMm??1})
  set('L4','UNVERIFIED','Floor hops are measured; local cleared-floor height is not attributed to each link.',{floorHops:m.floorHops,floorHopMm:m.floorHopMm,configuredFloorHopMm:input.floorHopMm??DEFAULT_FLOOR_HOP_MM})
  set('L5','UNVERIFIED','Link phase and local feed-plane provenance are not recorded.')
  const counted=lifts.filter(l=>l.kind!=='STANDOFF'),reasoned=counted.filter(l=>l.reason).length
  const needless=m.needlessLifts,checked=input.motion?'Each link above its floor hop is checked against one low route (floor hop over the higher end, straight across, full gap from standing stock beside and below, assembly clear, timed). A route around standing stock is not searched, so zero is not a PASS.':'No machine motion: lifts cannot be timed against a low route.'
  set('L6',needless!=null&&needless>0?'FAIL':'UNVERIFIED',checked,{needlessLifts:needless,retractCount:m.retractCount,floorHops:m.floorHops,totalLiftMm:m.totalLiftMm,liftCount:m.liftCount??null,entryStandoffs:m.entryStandoffs??null,reasonedLifts:reasoned,unattributedLifts:counted.length-reasoned})
  set('L7','UNVERIFIED','A motion stream cannot prove all operations use one shared linker.')
  set('E1',m.rapidBelowClearedMoves>0?'FAIL':input.moves.some(v=>v.type==='rapid')?'PASS':'NOT APPLICABLE',
    'Rapids are swept through represented in-process stock, including their interiors.',{rapidBelowClearedMoves:m.rapidBelowClearedMoves})
  const entryChoices=input.moves.filter(move=>(move as ToolpathMove & {entryChoice?:unknown}).entryChoice!==undefined).length
  set('E2','UNVERIFIED',entryChoices?'Entry choices captured; alternatives, cleared-hole fit and corner ownership still need proof.':'P1-T4a entryChoice move fields are absent on this main; alternatives, hole fit and corner ownership are not proved.',{attributedEntryMoves:entryChoices})
  set('E3','UNVERIFIED','Tangency, double lead-in and complete scene obstacles are not jointly verified.',{sharpTurnsWithoutSlowdown:m.sharpTurnsWithoutSlowdown})
  set('E4','UNVERIFIED','A motion stream cannot prove shared entry/exit implementation.')
  set('H1','UNVERIFIED','Local height choices lack a per-move stock-height proof.')
  set('H2','UNVERIFIED','Intended vertical approach time is separated; rapid-to-feed switch placement is not fully verified.',{intendedApproachTimeMs:m.intendedApproachTimeMs,feedHeightMm:input.feedHeightMm??null})
  set('H3','UNVERIFIED','No setting-by-setting Generate perturbation evidence.')
  // S1 (Architect 11-18): PASS when no contact, every move decided (a holder supplied), and every move
  // still clear with each clearance widened by one grid cell plus chord sag. Rows with no fixture list
  // say so next to the PASS, so nobody reads them as checked against workholding.
  const s1Contact=m.assemblyCollisionMoves>0||m.partContactMoves>0||m.stockContactTravelMoves>0
  const s1Pass=!s1Contact&&m.assemblyUnresolvedMoves===0&&m.assemblyMarginMoves===0&&!!input.holder
  set('S1',s1Contact?'FAIL':s1Pass?'PASS':'UNVERIFIED',
    m.assemblyCollisionMoves>0?'Assembly sweep detects neck/shank/holder or fixture contact.'
      :m.partContactMoves>0||m.stockContactTravelMoves>0?'Cutter contacts protected part or stock during travel.'
      :s1Pass?`No contact with cutter, neck, shank or holder "${input.holder!.name}", every clearance widened by ${ASSEMBLY_MARGIN_MM(input.stock.cell).toFixed(3)} mm (one grid cell plus chord sag)${input.workholding?'':'; no workholding stated'}.`
      :m.assemblyUnresolvedMoves>0||!input.holder?'Moves the assembly sweep could not decide (no holder or stickout supplied).'
      :'Clear at the grid, but a neck, shank, holder or fixture comes within one grid cell plus chord sag.',
    {partContactMoves:m.partContactMoves,stockContactTravelMoves:m.stockContactTravelMoves,assemblyCollisionMoves:m.assemblyCollisionMoves,assemblyUnresolvedMoves:m.assemblyUnresolvedMoves,assemblyMarginMoves:m.assemblyMarginMoves,
      assemblyMarginMm:ASSEMBLY_MARGIN_MM(input.stock.cell),workholdingCount:input.workholding?.length??null})
  set('S2','UNVERIFIED','Replay proves straight rapid segments; posted G0 / G28 provenance is absent.')
  set('S3','UNVERIFIED','Named holding method and retained-part attachment are not simulated.')
  set('S4','UNVERIFIED','A generated path cannot establish refusal policy across application flows.')
  const velocities=input.motion?.maxVelocityMmMin
  set('F1',velocities&&[velocities.x,velocities.y,velocities.z].every(v=>v!==undefined&&v>0)?'PASS':'UNVERIFIED',
    velocities&&[velocities.x,velocities.y,velocities.z].every(v=>v!==undefined&&v>0)?'Machine axis speed and acceleration planner estimate; no physical-cycle validation claim.':'Axis velocity limits are incomplete; acceleration-based estimate only.',
    {cycleTimeMs:m.cycleTimeMs,cutTimeMs:m.cutTimeMs,airTimeMs:m.airTimeMs,intendedApproachTimeMs:m.intendedApproachTimeMs})
  set('F2','UNVERIFIED','Air time is measured; no lower-bound region/pass order or finish-start comparison.',{airTimeMs:m.airTimeMs})
  set('F3','UNVERIFIED','Open-edge / finished-wall ownership and operation surface coverage are not represented.',{missedAreaMm2:m.missedAreaMm2,missedRegions:m.missedRegions})
  set('F4','UNVERIFIED','Internal arcs are counted; posted G2/G3 preservation is not captured.',{arcMoves:m.arcMoves,tinySegments:m.tinySegments})
  {
    const w=m.wallRestAreaMm2,h=m.hangingPassEnds,l=m.nearRunLifts,t=m.throughStockAreaMm2
    const bad=(w!=null&&w>1)||(h!=null&&h>0)||(l!=null&&l>0)||(t!=null&&t>0)
    set('F6',h==null?'UNVERIFIED':bad?'FAIL':w==null?'UNVERIFIED':'PASS',
      h==null?'Finishing operations only.':'Wall rest read sideways along each wall (over 1 mm2 fails), pass ends falling over 1 mm in their last 0.1 mm, lifts over 1 mm between runs under 2 mm apart, stock cut through where no part stands (any fails).'+(w==null?' Wall rest unmeasured: needs the part mesh and the op floor.':''),
      {wallRestAreaMm2:w,hangingPassEnds:h,nearRunLifts:l,throughStockAreaMm2:t,throughStockRemovedMm3:m.throughStockRemovedMm3??null})
  }
  set('F5','UNVERIFIED','Generate duration is measured when supplied; applicable v3 timing target is not bound.',{generateTimeMs:input.generateTimeMs??null})
  for(const [id,applicable,reason] of [
    ['OP-BORE',input.family==='bore','Round-only targets and justified inter-level lifts need feature provenance.'],
    ['OP-THREAD',input.family==='thread_mill','Thread-end angle extension is not measured.'],
    ['OP-DRILL',input.family==='drill','Tip floor target and chip-clearing pecks are not measured.'],
    ['OP-TABS',input.family==='contour_2d'&&input.hasTabs!==false,'Authored tab presence and ramp profile are not measured.'],
    ['OP-FINISH',input.moves.some(v=>v.role==='finish')||['parallel_3d','scallop_3d','pencil_3d','waterline_3d','steep_shallow_3d'].includes(input.family??''),'Final-depth intent is not bound to every finish move.'],
  ] as const)set(id,input.family===undefined?'UNVERIFIED':applicable?'UNVERIFIED':'NOT APPLICABLE',input.family===undefined?'Operation family is missing.':applicable?reason:'This operation has no applicable motion.')
  set('A1','UNVERIFIED','Owner-approved motion baseline and approval record are not captured.')
  set('A2','PASS','Every spec rule is explicit; missing evidence never becomes PASS.',{ruleCount:SPEC_RULE_IDS.length})
  return SPEC_RULE_IDS.map(id=>rows.get(id)!)
}

/** P0-104: covers the f32 alignment of the swept band bottom (|z| < 10 m) with room to spare. */
const UPPER_FLOOR_SLACK_MM = 1e-3
const UPPER_BLOCK = 32
/** Upper bound of every solid span top inside an XY window, over the stock field and the part
 * (columns or a field), from per-block maxima: never below the true maximum. undefined when a
 * grid holds a value the assembly check would refuse (then the check always runs). */
function assemblyTopBound(stock: ZDexelField, part: SolidColumns | ZDexelField | undefined) {
  if(!part)return undefined
  const grids:{g:Pick<SolidColumns,'originX'|'originY'|'nx'|'ny'|'cell'>;bx:number;max:Float64Array}[]=[]
  const add=(g:Pick<SolidColumns,'originX'|'originY'|'nx'|'ny'|'cell'>,topAt:(c:number)=>number|undefined)=>{
    const bx=Math.ceil(g.nx/UPPER_BLOCK),by=Math.ceil(g.ny/UPPER_BLOCK),max=new Float64Array(bx*by).fill(-Infinity)
    for(let y=0;y<g.ny;y++)for(let x=0;x<g.nx;x++){
      const t=topAt(y*g.nx+x)
      if(t===undefined)continue
      if(!Number.isFinite(t))return false
      const b=Math.floor(y/UPPER_BLOCK)*bx+Math.floor(x/UPPER_BLOCK)
      if(t>max[b])max[b]=t
    }
    grids.push({g,bx,max});return true
  }
  const fieldTop=(f:ZDexelField)=>(c:number)=>f.top[c]>f.bottom[c]?(Number.isFinite(f.bottom[c])?f.top[c]:NaN):undefined
  if(!add(stock,fieldTop(stock)))return undefined
  if('spanStart' in part) {
    if(!add(part,c=>{let t:number|undefined;for(let k=part.spanStart[c];k<part.spanStart[c+1];k+=2)t=Math.max(t??-Infinity,part.spanZ[k+1]);return t}))return undefined
  } else if(!add(part,fieldTop(part)))return undefined
  return (window:QualityWindow)=>{
    let top=-Infinity
    for(const {g,bx,max} of grids) {
      const w=columnWindow(g,window)
      for(let y=Math.floor(w.y0/UPPER_BLOCK);y<=Math.floor((w.y0+w.ny-1)/UPPER_BLOCK);y++)
        for(let x=Math.floor(w.x0/UPPER_BLOCK);x<=Math.floor((w.x0+w.nx-1)/UPPER_BLOCK);x++)if(max[y*bx+x]>top)top=max[y*bx+x]
    }
    return top
  }
}

/** Crop the independent assembly query to the swept assembly's XY window.
 * The production oracle validates every supplied column, so passing an entire
 * plate for each tiny segment would make measurement scale as moves x grid.
 * Empty stock columns have NO solid span (not a phantom plane at stock bottom).
 */
interface QualityWindow {minX:number;maxX:number;minY:number;maxY:number}
function columnWindow(grid: Pick<SolidColumns,'originX'|'originY'|'nx'|'ny'|'cell'>, window?:QualityWindow) {
  const x0=window?Math.max(0,Math.min(grid.nx-1,Math.floor((window.minX-grid.originX)/grid.cell))):0
  const y0=window?Math.max(0,Math.min(grid.ny-1,Math.floor((window.minY-grid.originY)/grid.cell))):0
  const x1=window?Math.max(x0,Math.min(grid.nx-1,Math.floor((window.maxX-grid.originX)/grid.cell))):grid.nx-1
  const y1=window?Math.max(y0,Math.min(grid.ny-1,Math.floor((window.maxY-grid.originY)/grid.cell))):grid.ny-1
  return {x0,y0,nx:x1-x0+1,ny:y1-y0+1,cell:grid.cell,originX:grid.originX+x0*grid.cell,originY:grid.originY+y0*grid.cell}
}
function qualityStockColumns(field: ZDexelField, window?:QualityWindow): SolidColumns {
  const g=columnWindow(field,window),spanStart=new Uint32Array(g.nx*g.ny+1),spans:number[]=[]
  for(let y=0;y<g.ny;y++)for(let x=0;x<g.nx;x++){
    const c=(g.y0+y)*field.nx+g.x0+x
    spanStart[y*g.nx+x]=spans.length
    if(field.top[c]>field.bottom[c])spans.push(field.bottom[c],field.top[c])
  }
  spanStart[g.nx*g.ny]=spans.length
  return {...g,spanStart,spanZ:Float64Array.from(spans)}
}
function cropQualityColumns(columns:SolidColumns,window:QualityWindow):SolidColumns {
  const g=columnWindow(columns,window),spanStart=new Uint32Array(g.nx*g.ny+1),spans:number[]=[]
  for(let y=0;y<g.ny;y++)for(let x=0;x<g.nx;x++){
    const c=(g.y0+y)*columns.nx+g.x0+x
    spanStart[y*g.nx+x]=spans.length
    for(let k=columns.spanStart[c];k<columns.spanStart[c+1];k++)spans.push(columns.spanZ[k])
  }
  spanStart[g.nx*g.ny]=spans.length
  return {...g,spanStart,spanZ:Float64Array.from(spans)}
}

/** A failed Generate or unsupported replay profile must still have every rule. */
export function unverifiedSpecRules(reason: string): SpecRuleResult[] {
  return SPEC_RULE_IDS.map(id=>({id,status:'UNVERIFIED',numbers:{},reason:reason.replace(/\s+/g,' ')}))
}

/** Spec T2 (Owner 11-13, "it is called chipload"): the real chip h_ex (feed per tooth x the radial
 *  thinning factor; x the lead factor on a ball or cone) over the programmed feed per tooth. FAIL where a
 *  chip is above the programmed one (overload). The low side is FD10 rubbing, judged against the
 *  reference in compare. */
export function scoreChiploadRule(m: Partial<Pick<QualityMetrics,'overChiploadCutLengthShare'|'maxChiploadRatio'|'p95ChiploadRatio'|'p5ChiploadRatio'|'rubbingCutLengthShare'|'shapedRubbingCutLengthShare'|'maxChipMm'|'p5ChipMm'>>, programmedFzMm?: number, sampledMm?: number): SpecRuleResult {
  const measured=m.overChiploadCutLengthShare!=null&&m.maxChiploadRatio!=null&&sampledMm!==0
  return {id:'T2',status:measured?(m.overChiploadCutLengthShare!>0?'FAIL':'PASS'):'UNVERIFIED',
    reason:sampledMm===0?'No engaged cutting sample carries a chip (a drill, a tip-only plunge or a pass in cleared stock): chipload is not measured.':measured?'Chipload: the real chip (feed per tooth x radial thinning, x the lead factor on a ball or cone) over the programmed feed per tooth; above it beyond 1 % at one cell less width is overload. Accepted helix entries excluded. Rubbing (FD10) is the low side, judged against the reference.':'No spindle speed, flute count and programmed feed: chipload cannot be computed.',
    numbers:{programmedFzMm:programmedFzMm??null,chiploadSampledMm:sampledMm??null,maxChiploadRatio:m.maxChiploadRatio??null,p95ChiploadRatio:m.p95ChiploadRatio??null,p5ChiploadRatio:m.p5ChiploadRatio??null,
      overChiploadCutLengthShare:m.overChiploadCutLengthShare??null,maxChipMm:m.maxChipMm??null,p5ChipMm:m.p5ChipMm??null,
      rubbingCutLengthShare:m.rubbingCutLengthShare??null,shapedRubbingCutLengthShare:m.shapedRubbingCutLengthShare??null}}
}

/** Spec T7 (engagement, separate from T2 chipload since Owner 11-13): the engaged width and width x feed
 *  against the normal cut, reported. Steady engagement is the path's job (FD11 order); a FAIL here is the
 *  pre-11-13 T2 reading, kept so the engagement defects stay visible. */
export function scoreCutterLoadRule(m: Pick<QualityMetrics,'maxRadialEngagementMm'|'p95RadialEngagementMm'|'overLimitCutLengthShare'|'engagementSpikes'|'fullSlotLengthMm'> & Partial<Pick<QualityMetrics,'maxLoadRatio'|'p95LoadRatio'|'overLoadCutLengthShare'>>, radialLimitMm: number | null, normalWidth?: number, normalFeed?: number): SpecRuleResult {
  const measured=m.maxLoadRatio!=null&&m.overLoadCutLengthShare!=null
  return {id:'T7',status:measured?(m.overLoadCutLengthShare!>0?'FAIL':'PASS'):'UNVERIFIED',
    reason:measured?'Engaged cutting-stream width x emitted feed / normal-cut width x feed; accepted helix entries excluded. One grid cell of width uncertainty; axial force and minimum chip load remain unverified.':'No flat-cutter normal-cut width/feed reference; radial diagnostics alone cannot establish load.',
    numbers:{normalCutWidthMm:normalWidth??null,normalCutFeedMmMin:normalFeed??null,maxLoadRatio:m.maxLoadRatio??null,p95LoadRatio:m.p95LoadRatio??null,overLoadCutLengthShare:m.overLoadCutLengthShare??null,
      radialReferenceMm:radialLimitMm,maxRadialEngagementMm:m.maxRadialEngagementMm,p95RadialEngagementMm:m.p95RadialEngagementMm,
      overReferenceCutLengthShare:m.overLimitCutLengthShare,engagementSpikes:m.engagementSpikes,fullSlotLengthMm:m.fullSlotLengthMm}}
}
