import type { IrMove } from './ir'
import { clampLinkFeeds } from './axisFeed'
import { smoothReturnPath } from './roundedRoute'
export { smoothReturnPath } from './roundedRoute'
import { linkRuntime, type CutterSpec, type StockField, type RasterStockState, type LinkMotionFacts, type FinishedPartMesh, type StockBox } from './runtime'
import { standoffMm } from './standoffs'
import { overMachinedFloor } from './machinedFloor'
import { departureArrivalPhase, wallTransitionLengthMm, transitionLength } from './linkPhase'
import { clearedAirDescent } from './clearedAirDescent'
import { landingIntrusion, proveRapidLandings } from './landingProof'
import { entryFallback } from '../notices/entryReport'
import { tangentTransition, transitionChords, TRANSITION_SAGITTA_MM, cutTangent, type LinkTangent } from './tangentTransition'
import { workholdingClear, type LinkWorkholdingProof } from './workholdingProof'
export type { LinkMotionFacts } from './runtime'

/** Value-only inputs cross the existing CAM worker boundary. No second stock model. */
export interface RasterLinkContext {
  operatorPlunge?: boolean
  remaining?: RasterStockState
  minimumTravelZ?: number
  /** No physical stock record: the faced footprint is only authored evidence, so the
   *  travel floor is a safety floor and no floor stay-down may pass under it. */
  authoredMaterialOnly?: boolean
  finishedPart?: FinishedPartMesh
  /** Immutable surface-ride obstacle; supplying it does not change standing-stock gap exemptions. */
  finishRidePart?: FinishedPartMesh
  proofResolutionMm?: number
  stockBounds?: { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }
  motion: LinkMotionFacts
}

type Point = { x: number; y: number; z: number }
type ProofCertificate = { diameter:number; ax:number; ay:number; az:number; bx:number; by:number; bz:number;
  value:boolean|undefined; next:ProofCertificate|undefined }
type ProofCache = Map<number,ProofCertificate>

/** The numeric bucket only narrows lookup. Every hit compares all seven exact
 * inputs; collisions (including overflow) never grant a proof. Store values,
 * rather than point references, because search vertices may be reused. */
function proofCertificate(cache:ProofCache,diameter:number,a:Point,b:Point):ProofCertificate {
  const key=diameter*13+a.x*17+a.y*31+a.z*43+b.x*59+b.y*71+b.z*89
  const head=cache.get(key)
  for(let entry=head;entry!==undefined;entry=entry.next) {
    if(entry.diameter===diameter&&entry.ax===a.x&&entry.ay===a.y&&entry.az===a.z&&
      entry.bx===b.x&&entry.by===b.y&&entry.bz===b.z)return entry
  }
  const entry:ProofCertificate={diameter,ax:a.x,ay:a.y,az:a.z,bx:b.x,by:b.y,bz:b.z,value:undefined,next:head}
  cache.set(key,entry)
  return entry
}
type EntryCandidate = { moves: readonly IrMove[]; resumeEntryAt: number }
export interface NonCuttingLinkInput {
  /** Only an explicitly selected Plunge (or an authored drilling cycle) may
   * accept a new vertical cut introduced by arrival qualification. */
  operatorPlunge?: boolean
  /** Finishing entries require whole-envelope landing clearance, including fine cells. */
  proveLandingEnvelope?: boolean
  /** Refine an already selected non-cutting prefix; retain its cutting suffix. */
  refineOnly?: boolean
  departureTangent?: LinkTangent
  arrivalTangent?: LinkTangent
  /** Existing family assembly gate; rejects proposals without editing entries. */
  acceptsCandidate?: (from: Point, route: readonly IrMove[]) => boolean
  /** Spec S1: modelled clamps, vises and fixtures. Every candidate and the published route are proved against it. */
  workholding?: LinkWorkholdingProof
  /** Controller-cycle travel is proved but its pecks and return planes are fixed. */
  preserveRetract?: boolean
  /** Final proof may raise intermediate travel vertices, retaining the arrival. */
  preserveRetractStops?: boolean
  /** Retain finished-solid gap certificates during final finishing proof. */
  preserveFinishedSurfaceGap?: boolean
  from: Point
  /** Entry-aware proposals retain their original cutting suffix. Complete
   * Face proposals remain value-only routes ending at the final arrival. */
  candidates?: readonly (EntryCandidate | readonly IrMove[])[]
  /** Exact previously swept pose; vertical subset arrivals only. */
  clearedArrival?: Point
  /** Complete physical envelope, including predecessor material. */
  materialBounds?: StockBox
  to: Point
  cutter: CutterSpec
  stock?: StockField
  /** Already emitted alternative, including its cutting entry for honest pricing. */
  retract: readonly IrMove[]
  /** Rapid prefix of retract; the rest is a cutting entry owned by the family. */
  retractTravelCount: number
  /** Already-authored non-cutting transfers; prove their original route and feed price. */
  authoredCandidates?: readonly (readonly IrMove[])[]
  /** G21b: authored candidates may hold real link arcs; safeRoute proves each arc's chords plus sagitta. */
  authoredArcs?: boolean
  /** G21b: prove only the authored candidates (a yes/no route proof); skip the planner's own search. */
  authoredOnly?: boolean
  /** Item (c), the owner 11-17: with authoredOnly, the authored route is the operator's own choice
   *  (Face Transition = Smooth). A proved route is published whatever the retract would cost. */
  operatorRoute?: boolean
  /** Family analytic full-profile proof at the exact original arrival (vertical subset only). */
  analyticArrival?: Point
  /** A declared infinite material plane may only be replayed inside this domain. */
  proofBounds?: RasterLinkContext['stockBounds']
  /** Optional stricter proof for migrated families; legacy callers retain their tolerance. */
  maximumIntrusionMm?: number
  /** Smart Heights plane for travel over surfaces with no machining proof. */
  retractZ?: number
  clearanceZ: number
  /** Proven complete stock envelope when a detailed field is unavailable. */
  materialTopZ?: number
  minimumTravelZ?: number
  /** False when minimumTravelZ is a safety floor (no physical stock), not unchecked Minimize Z. */
  floorStayDown?: boolean
  minimumArrivalZ?: number
  machine: LinkMotionFacts
  /** Remaining budget from an already priced complete alternative. Tightens
   * search only; a caller still prices its complete emitted continuation. */
  maximumTimeMs?: number
  /** Adaptive has full live stock: price a roof over local raw stock below
   * the operation retract plane. Other families retain their surface policy. */
  allowLocalRoof?: boolean
  /** Uncertainty of the stock columns and arc chord replay, separate from gap. */
  proofMarginMm?: number
  /** Headroom for lateral rapids; fed clear-air links retain their own height. */
  minimumStockGapMm?: number
  /** Optional finer routing samples; every edge still takes the same full stock proof. */
  searchPitchMm?: number
  /** Round horizontal travel before proving and pricing its emitted chords. */
  roundingToleranceMm?: number
  /** Opt-in (Architect 11-13 ruling 1, 11-18 routed stay-down): when no gapped stay-down is proved, also search a
   *  route at the departure floor that the bare cutter (plus the proof margin) proves through cleared stock. It keeps
   *  no side gap, so it may touch what the stock field hides: it is emitted as a cut (role 'stepover') at this feed,
   *  never as a non-cutting link, and competes as a stay-down within the same retract-time budget. */
  fedCorridorFeedMmMin?: number
}
export interface NonCuttingLinkResult {
  kind: 'stay-down' | 'floor-hop' | 'retract'
  moves: IrMove[]
  originalEmittedTimeMs?: number
  emittedTimeMs: number
  /** Complete emitted alternative, including the family's cutting re-entry. */
  alternativeTimeMs: number
  retractTimeMs: number
  /** Resume the original cutting entry here; travel is never credited as cutting. */
  resumeEntryAt: number
  /** Why the planner fell back to the retract: a lower route was proved but
   *  is slower than retract x1.1 (or the caller's budget), or none was proved. */
  fallbackReason?: 'retract-faster' | 'no-proved-stay-down'
}

const rapid = (p: Point): IrMove => ({ x:p.x,y:p.y,z:p.z, t: 'rapid', role: 'rapid' })
const segment = (a: Point, b: Point) => ({ x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z })
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y && a.z === b.z
/** The point `distance` along a->b, clamped to b. */
const leave = (a: Point, b: Point, distance: number): Point => {
  const length=Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z),t=length>0?Math.min(1,distance/length):1
  return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t}
}

/** Price the actual emitted vertices, including velocity-only machine profiles. */
export function emittedLinkTimeMs(from: Point, moves: readonly IrMove[], machine: LinkMotionFacts): number {
  return linkRuntime().price(from, clampLinkFeeds(from,moves,machine), machine)

}

/**
 * A link never borrows removal from its destination pass. Proof precedes choice,
 * and choice prices the vertices that will actually run. Short fed wall
 * transitions prove the physical cutter; their flight endpoints and the entire
 * lateral flight keep >= 1 mm from standing stock. A fresh arrival retains
 * its separate cutting entry, never stock removal credited to a link.
 */
/** Spec L3 for a ball: the ball grown by `gap` about the same centre meets no standing
 *  stock above the cutter tip. The floor at or below the tip is the surface the pass
 *  rides on, not a wall (knob zigzag, 11-13); finished material is exempt where known. */
export function ballGapClear(stock: StockField, move: {x0:number;y0:number;z0:number;x1:number;y1:number;z1:number}, diameter: number, gap: number, tolerance?: number): boolean {
  const runtime=linkRuntime(),lowered={...move,z0:move.z0-gap,z1:move.z1-gap},ball:CutterSpec={kind:'ball',diameter:diameter+2*gap}
  if(runtime.ballGapIntrusion)return runtime.ballGapIntrusion(stock,move,diameter,gap)<=(tolerance??runtime.intrusionToleranceMm)
  if(tolerance!==undefined)return runtime.intrusion(stock,lowered,ball).intrusionMm<=tolerance
  return runtime.clearGap ? runtime.clearGap(stock,lowered,ball) : runtime.clear(stock,lowered,ball)
}

export function planNonCuttingLink(input: NonCuttingLinkInput): NonCuttingLinkResult {
  // Spec S1: workholding joins the proof of every candidate the planner weighs, and the
  // route it publishes (the retract fallback included) is proved against it as well.
  const holding = input.workholding
  const guarded: NonCuttingLinkInput = holding ? {...input,
    acceptsCandidate:(start,route)=>holding.clear(start,route)&&(!input.acceptsCandidate||input.acceptsCandidate(start,route))} : input
  const runtime=linkRuntime()
  const planned = input.stock && runtime.withStockProofScope
    ? runtime.withStockProofScope(input.stock,()=>planLink(guarded)) : planLink(guarded)
  const result = holding && !workholdingClear(holding,input.from,planned.moves) ? overWorkholding(input,planned) : planned
  const moves = clampLinkFeeds(input.from,result.moves,input.machine)
  return { ...result, moves,
    emittedTimeMs: emittedLinkTimeMs(input.from,moves,input.machine),
    alternativeTimeMs: emittedLinkTimeMs(input.from,[...moves,...input.retract.slice(result.resumeEntryAt)],input.machine) }
}

/** Spec HT2 / S1: a fallback whose lateral travel crosses modelled workholding crosses at
 *  Clearance instead (owner 10-23: no higher "unless a reposition move would go over a clamp").
 *  Only a route that already ends in a vertical descent is raised; its arrival is kept. */
function overWorkholding(input: NonCuttingLinkInput, result: NonCuttingLinkResult): NonCuttingLinkResult {
  const moves=result.moves,last=moves.at(-1),before=moves.at(-2)??input.from
  if(!last||moves.some(m=>m.t==='arc')||before.x!==last.x||before.y!==last.y||last.z>input.clearanceZ)return result
  const z=input.clearanceZ,raised:IrMove[]=[]
  if(input.from.z<z)raised.push(rapid({...input.from,z}))
  let previous:Point=input.from
  for(const m of moves.slice(0,-1)){
    if(m.x!==previous.x||m.y!==previous.y)raised.push(rapid({...m,z}))
    previous=m
  }
  if(last.z<z||raised.length===0)raised.push(last)
  return {...result,kind:'retract',moves:raised}
}

/** Architect 11-18: a routed stay-down may run up to this multiple of the straight hop it replaces. */
const ROUTED_LENGTH_RATIO=1.5
function planLink(input: NonCuttingLinkInput): NonCuttingLinkResult {
  const { from, to, cutter, stock, machine } = input
  const qualify = (start: Point, moves: readonly IrMove[], rate = machine.feeds?.plungeRate ?? machine.plungeRate,
    feed = machine.feeds?.feedRate ?? machine.feedRate): IrMove[] => {
    if (!stock || !input.proveLandingEnvelope || (cutter.kind !== 'flat' && cutter.kind !== 'ball' && cutter.kind !== 'bull')) return [...moves]
    const qualified = proveRapidLandings(start, moves, stock, cutter, rate, feed)
    // Landing headroom is larger than the physical stock proof. Its fed tail
    // can occupy air beside a finished wall without being a material plunge.
    // Prove that whole sweep with the SAME conservative cutter used below;
    // material-contacting tails keep their plunge classification and gate.
    const margin = input.proofMarginMm ?? (stock.cell > 0.05 ? stock.cell * Math.SQRT1_2 : 0)
    const envelope = {...cutter, diameter: cutter.diameter + 2 * margin}
    let a = start
    return qualified.map(b => {
      const air = b.t === 'feed' && b.role === 'plunge' && b.entersMaterial
        && linkRuntime().clear(stock, segment(a, b), envelope)
      a = b
      return air ? {...b, role: 'link' as const, entersMaterial: undefined, f: feed} : b
    })
  }
  // Compare the motion that will run: a short fed landing can beat raising the
  // entire link. Qualifying only the fallback would discard those faster hops.
  const price = (start: Point, moves: readonly IrMove[], facts: LinkMotionFacts): number =>
    emittedLinkTimeMs(start,qualify(start,moves,facts.feeds?.plungeRate ?? facts.plungeRate,facts.feeds?.feedRate ?? facts.feedRate),facts)
  const tolerance=input.maximumIntrusionMm??linkRuntime().intrusionToleranceMm
  if(input.minimumStockGapMm!==undefined&&(!Number.isFinite(input.minimumStockGapMm)||input.minimumStockGapMm<0))throw new Error('link contract: invalid stock headroom')
  if(input.proofMarginMm!==undefined&&(!Number.isFinite(input.proofMarginMm)||input.proofMarginMm<0))throw new Error('link contract: invalid proof margin')
  if(!Number.isFinite(tolerance)||tolerance<0)throw new Error('link contract: invalid intrusion tolerance')
  const entryCandidates:EntryCandidate[]=[],authoredRoutes:Array<readonly IrMove[]>=[]
  for(const candidate of input.candidates ?? []) {
    if('moves' in candidate)entryCandidates.push(candidate)
    else authoredRoutes.push(candidate)
  }
  for(const point of [from,to,...input.retract,...authoredRoutes.flat(),...(input.authoredCandidates?.flat()??[]),...(input.analyticArrival?[input.analyticArrival]:[]),...(input.clearedArrival?[input.clearedArrival]:[])]) for(const axis of ['x','y','z'] as const) {
    if(!Number.isFinite(point[axis])) throw new Error('link contract: finite endpoints are required')
  }
  if(!Number.isFinite(input.clearanceZ)||!(cutter.diameter>0)||!Number.isFinite(cutter.diameter)) throw new Error('link contract: invalid tool or safe plane')
  if([input.materialTopZ,input.minimumTravelZ,input.minimumArrivalZ,input.retractZ].some(z=>z!==undefined&&!Number.isFinite(z))) throw new Error('link contract: invalid height constraint')
  if(!Number.isInteger(input.retractTravelCount)||input.retractTravelCount<0||input.retractTravelCount>input.retract.length) throw new Error('link contract: invalid travel prefix')
  if(input.maximumTimeMs!==undefined&&(!(input.maximumTimeMs>=0)||!Number.isFinite(input.maximumTimeMs))) throw new Error('link contract: invalid time budget')
  if(input.retract.some(m=>m.t==='arc'&&m.role!=='link')||input.retract.slice(0,input.retractTravelCount).some(m=>m.t!=='rapid'&&m.role!=='rapid'&&m.role!=='link')) throw new Error('link contract: linear non-cutting travel prefix required')
  if(input.searchPitchMm!==undefined&&(!(input.searchPitchMm>0)||!Number.isFinite(input.searchPitchMm))) throw new Error('link contract: invalid search pitch')
  if(input.roundingToleranceMm!==undefined&&(!(input.roundingToleranceMm>0)||!Number.isFinite(input.roundingToleranceMm))) throw new Error('link contract: invalid rounding tolerance')
  if(input.analyticArrival&&(input.analyticArrival.x!==to.x||input.analyticArrival.y!==to.y))throw new Error('link contract: arrival proof has a different XY')
  const retractZ=input.retractZ??input.clearanceZ
  // P1-LINK-LADDER (D13): over stock still at its loaded top, the fallback is
  // not a plane. It hops link_hop above the highest replayed stock (part
  // included) under the cutter along the link line, never above retract. The
  // op's declared top is only the fallback when no column lies under the line.
  const unmachinedRoofZ = (a: Point,b: Point,diameter: number): number => {
    if(!stock)return retractZ
    const runtime=linkRuntime(),move=segment({...a,z:retractZ},{...b,z:retractZ})
    const top=runtime.roofTopZ ? runtime.roofTopZ(stock,move,diameter) : runtime.intrusion(stock,move,{kind:'flat',diameter}).materialTopZ
    const highest=Number.isFinite(top)?top:input.materialTopZ??-Infinity
    return Number.isFinite(highest)?Math.min(retractZ,highest+standoffMm('link_hop')):retractZ
  }
  // `z >= unmachinedRoofZ(a,b,diameter)`, answered by the first deciding column.
  const roofAtOrBelow = (a: Point,b: Point,diameter: number,z: number): boolean => {
    const runtime=linkRuntime()
    if(!stock||!runtime.roofExceeds)return z>=unmachinedRoofZ(a,b,diameter)
    if(z>=retractZ)return true
    const exceeds=runtime.roofExceeds(stock,segment({...a,z:retractZ},{...b,z:retractZ}),diameter,standoffMm('link_hop'),z)
    if(exceeds!==undefined)return !exceeds
    const highest=input.materialTopZ??-Infinity
    return z>=(Number.isFinite(highest)?Math.min(retractZ,highest+standoffMm('link_hop')):retractZ)
  }
  // A V-bit's envelope below the material top reaches only its cone radius there:
  // raw surface beyond that radius at the material top cannot meet it (spec L6).
  const coneSpan = (envelope: CutterSpec, z: number) => envelope.kind!=='vbit' || input.materialTopZ===undefined || z>=input.materialTopZ
    ? envelope.diameter
    : Math.min(envelope.diameter,(envelope.tipDiameter??0)+2*(input.materialTopZ-z)*Math.tan((envelope.angleFromAxisDeg??45)*Math.PI/180))
  // The preflight and candidate proofs share the same preceding cuts. Keep
  // raw-surface certificates local too, including across cutter/gap checks.
  const surfaceCertificates:ProofCache=new Map()
  const machinedSurface = (a: Point,b: Point,diameter: number): boolean => {
    if(!stock)return false
    const certificate=proofCertificate(surfaceCertificates,diameter,a,b)
    const known=certificate.value
    if(known!==undefined)return known
    const result=linkRuntime().machinedSurface(stock,segment(a,b),diameter,input.preserveFinishedSurfaceGap===true)
    certificate.value=result
    return result
  }
  const overMachinedSurface = (a: Point,b: Point,diameter: number) => overMachinedFloor(segment(a,b),{
    cellMm:stock?.cell??Infinity,cutterDiameter:cutter.diameter,paddedDiameter:diameter,retractZ,
    allowLocalRoof:input.allowLocalRoof,
    machinedSurface:d=>machinedSurface(a,b,d),
    roofAtOrBelow:z=>stock!==undefined&&roofAtOrBelow(a,b,diameter,z),
  })
  // Repair even an authored low fallback. Keep every original arrival/entry
  // vertex; only insert vertical lifts around lateral travel over raw surfaces.
  const retractTravel:IrMove[]=[]
  const prefix=input.retract.slice(0,input.retractTravelCount)
  const diameter=cutter.diameter+2*(Math.max(standoffMm('standing_stock'),linkRuntime().floorHop(machine))+(stock?.cell??0)*Math.SQRT1_2)
  type RoutePoint=Point & Partial<IrMove>
  const proofChords=(a:Point,b:RoutePoint):Point[]=>b.t==='arc'?transitionChords(a,b as IrMove):[b]
  const overFlightSurface=(a:Point,b:RoutePoint)=>{
    const points=proofChords(a,b)
    return points.length>0&&points.every((p,i)=>overMachinedSurface(i?points[i-1]:a,p,diameter))
  }
  const requiredFloor=(a:Point,b:RoutePoint)=>b.t!=='arc'&&a.x===b.x&&a.y===b.y?-Infinity:Math.max(
    Math.min(a.z,b.z)<(input.minimumTravelZ??-Infinity)?input.minimumTravelZ!:-Infinity,
    (b.linkPhase||overFlightSurface(a,b))?-Infinity:unmachinedRoofZ(a,b,diameter))
  if(input.preserveRetractStops===false) {
    // Keep the chosen XY polyline. Adjacent unsafe legs share raised vertices,
    // so a sampled air entry climbs once instead of bouncing at every sample.
    const points:RoutePoint[]=[from,...prefix],heights=points.map(p=>p.z)
    for(let i=1;i<points.length;i++) {
      const a=points[i-1],b=points[i]
      let floor=requiredFloor(a,b)
      if(floor===-Infinity&&stock&&(b.t==='arc'||a.x!==b.x||a.y!==b.y)) {
        const margin=Math.max(standoffMm('standing_stock'),linkRuntime().floorHop(machine))+stock.cell*Math.SQRT1_2
        const sagitta=b.t==='arc'?TRANSITION_SAGITTA_MM:0
        const physical:CutterSpec=cutter.kind==='vbit'?{...cutter,diameter:cutter.diameter+2*sagitta,tipDiameter:(cutter.tipDiameter??0)+2*sagitta}:{...cutter,diameter:cutter.diameter+2*sagitta}
        const envelope:CutterSpec=b.linkPhase?physical:cutter.kind==='vbit'?{...cutter,diameter:diameter+2*sagitta,tipDiameter:(cutter.tipDiameter??0)+2*(margin+sagitta)}:{kind:'flat',diameter:diameter+2*sagitta}
        const chords=proofChords(a,b)
        // P1-LINK-LADDER (D13): an unsafe kept leg rises link_hop above the
        // highest stock under it (part included), not to a fixed plane.
        // Spec S2/L6: final proof uses the same finished-solid side-gap
        // exclusion as candidate proof. The physical cutter is still proved below.
        const intrusion = !b.linkPhase && input.preserveFinishedSurfaceGap ? linkRuntime().gapIntrusion ?? linkRuntime().intrusion : linkRuntime().intrusion
        if(!chords.length||chords.some((p,k)=>intrusion(stock,segment(k?chords[k-1]:a,p),envelope).intrusionMm>tolerance))floor=Math.max(...(chords.length?chords:[b]).map((p,k)=>unmachinedRoofZ(k?chords[k-1]:a,p,envelope.diameter)))
      }
      heights[i-1]=Math.max(heights[i-1],floor);heights[i]=Math.max(heights[i],floor)
    }
    if(heights[0]>from.z)retractTravel.push(rapid({...from,z:heights[0]}))
    for(let i=0;i<prefix.length;i++) {
      const move=prefix[i]
      if(move.linkPhase) {
        // A raised neighboring flight must meet the ORIGINAL wall transition
        // through a vertical leg at its full-gap endpoint. Tilting the arrival
        // down from the roof would lose both its phase and the flight gap.
        const at=points[i],previous=retractTravel.at(-1)??from
        if(!same(previous,at))retractTravel.push(rapid(at))
        retractTravel.push({...move,role:'link'})
        if(move.linkPhase==='departure'&&heights[i+1]>move.z)retractTravel.push(rapid({...move,z:heights[i+1]}))
      } else retractTravel.push({...move,z:heights[i+1],role:move.t==='rapid'?'rapid':'link'})
    }
    const last=prefix.at(-1)
    if(last&&!last.linkPhase&&heights[heights.length-1]>last.z)retractTravel.push(last.t==='arc'?rapid(last):{...last,role:last.t==='rapid'?'rapid':'link'})
  } else {
    let previous=from
    for(const move of prefix) {
      const floor=requiredFloor(previous,move)
      if(floor>-Infinity) {
        const z=Math.max(floor,previous.z,move.z)
        retractTravel.push(rapid({...previous,z}))
        retractTravel.push(move.t==='arc'?{...move,z,role:'link',linkPhase:undefined}:rapid({...move,z}))
      }
      // A vertical subset descent has no arc center. Reusing i/j here would
      // silently command a full circle (and change its center at the new start).
      retractTravel.push(floor>-Infinity&&move.t==='arc'?rapid(move):{...move,linkPhase:floor===-Infinity?move.linkPhase:undefined,role:move.t==='rapid'?'rapid':'link'})
      previous=move
    }
  }
  if(stock && input.proveLandingEnvelope && (cutter.kind==='flat'||cutter.kind==='ball'||cutter.kind==='bull')) {
    const proved = proveRapidLandings(from, retractTravel, stock, cutter, machine.feeds?.plungeRate ?? machine.plungeRate, machine.feeds?.feedRate ?? machine.feedRate)
    retractTravel.splice(0, retractTravel.length, ...proved)
  }
  const pricedRetract=[...retractTravel,...input.retract.slice(input.retractTravelCount)]
  const retractTimeMs = price(from, pricedRetract, machine)
  const fallback: NonCuttingLinkResult = {
    kind: 'retract', moves: retractTravel,
    emittedTimeMs: price(from, retractTravel, machine),
    alternativeTimeMs: retractTimeMs, retractTimeMs, resumeEntryAt: input.retractTravelCount,
  }
  const priorPose = (p: Point) => input.clearedArrival !== undefined &&
    p.x === input.clearedArrival.x && p.y === input.clearedArrival.y && p.z >= input.clearedArrival.z
  const analyticPose = (p: Point) => input.analyticArrival !== undefined &&
    p.x === input.analyticArrival.x && p.y === input.analyticArrival.y && p.z >= input.analyticArrival.z
  // An authored safe plane remains the entry contract when stock is unknown.
  // Unknown stock is NEVER permission for a low connector.
  if (!stock || (cutter.kind !== 'flat' && cutter.kind !== 'ball' && cutter.kind !== 'bull' && cutter.kind !== 'vbit')) {
    let a=from
    const floor=input.materialTopZ===undefined ? input.clearanceZ : input.materialTopZ+standoffMm('material_top')
    for(const b of fallback.moves) {
      const lift=b.t!=='arc'&&a.x===b.x&&a.y===b.y&&(b.z>=a.z||priorPose(b)||analyticPose(b))
      if(!lift) {
        if(input.minimumTravelZ!==undefined&&(a.x!==b.x||a.y!==b.y)&&Math.min(a.z,b.z)<input.minimumTravelZ) throw new Error('link contract: retract violates the travel floor')
        const chords=proofChords(a,b)
        // The swept cutter, grown sideways by the column uncertainty (and an arc's
        // sagitta). A bull-nose is proved with its own profile (the stock sweep has
        // carried it since #1531): a flat cylinder of the same diameter also fills the
        // corner the bull does not have, and refused clear travel over a dome.
        const grow=(stock&&stock.cell>0.05 ? 2*stock.cell*Math.SQRT1_2 : 0)+(b.t==='arc'?2*TRANSITION_SAGITTA_MM:0)
        const swept:CutterSpec=cutter.kind==='bull' ? {...cutter,diameter:cutter.diameter+grow} : {kind:'flat',diameter:cutter.diameter+grow}
        const safe=stock ? chords.length>0&&chords.every((p,k)=>linkRuntime().intrusion(stock,segment(k?chords[k-1]:a,p),swept).intrusionMm<=tolerance)
          : Math.min(a.z,b.z)>=floor
        if(!safe) throw new Error('link contract: no stock proof for the retract travel')
      }
      a=b
    }
    if(input.minimumArrivalZ!==undefined&&a.z<input.minimumArrivalZ) throw new Error('link contract: retract violates the entry height')
    return fallback
  }
  // Protect a cutter-contact proof against stock between column centers.
  // This uncertainty is separate from the one millimetre standing-stock gap.
  const margin=input.proofMarginMm ?? (stock.cell>0.05 ? stock.cell*Math.SQRT1_2 : 0)
  const inflate=(amount:number):CutterSpec=>cutter.kind==='vbit'
    ? {...cutter,diameter:cutter.diameter+2*amount,tipDiameter:(cutter.tipDiameter??0)+2*amount}
    : {...cutter,diameter:cutter.diameter+2*amount}
  const actual: CutterSpec = inflate(margin)
  const sideGap = stock.cell<=0.05 ? standoffMm('standing_stock') : Math.max(standoffMm('standing_stock'),linkRuntime().floorHop(machine))
  const lateral: CutterSpec = cutter.kind==='vbit' ? inflate(sideGap+margin) : { kind: 'flat', diameter: cutter.diameter + 2 * (sideGap+margin) }
  // No cuts are emitted during a decision. Deferred replay may materialize
  // columns, but every query sees the same preceding cuts. Reuse identical
  // certificates only within this call; never across an emitted cut.
  const certificates=Array.from({length:4},():ProofCache=>new Map())
  const clear = (a: Point, b: Point, envelope: CutterSpec, wallTransition=false): boolean => {
    // Cache the complete predicate, including raw-surface and domain checks.
    // Wall transitions alone may omit the raw-surface gate.
    const cache=certificates[(wallTransition?2:0)+(envelope===lateral?1:0)]!
    const certificate=proofCertificate(cache,envelope.diameter,a,b)
    const known=certificate.value
    if(known!==undefined)return known
    if(!wallTransition&&(a.x!==b.x||a.y!==b.y) && !overMachinedSurface(a,b,coneSpan(envelope,Math.min(a.z,b.z)))) {certificate.value=false;return false}
    const box=input.proofBounds,r=envelope.diameter/2
    if(box&&Math.min(a.z,b.z)<box.maxZ&&
      (Math.min(a.x,b.x)-r<box.minX||Math.max(a.x,b.x)+r>box.maxX||Math.min(a.y,b.y)-r<box.minY||Math.max(a.y,b.y)+r>box.maxY)) {certificate.value=false;return false}
    if(input.materialTopZ!==undefined && Math.min(a.z,b.z)>=input.materialTopZ+linkRuntime().intrusionToleranceMm) {certificate.value=true;return true}
    const runtime=linkRuntime(),move=segment(a,b)
    if(envelope!==lateral) {
      const result=input.maximumIntrusionMm===undefined ? runtime.clear(stock,move,envelope) : runtime.intrusion(stock,move,envelope).intrusionMm<=tolerance;certificate.value=result;return result
    }
    // Exempting finished material from the gap never exempts it from the
    // actual swept cutter. All routing edges need both certificates.
    const gap=input.maximumIntrusionMm!==undefined ? runtime.intrusion(stock,move,envelope).intrusionMm<=tolerance
      : runtime.clearGap ? runtime.clearGap(stock,move,envelope) : runtime.clear(stock,move,envelope)
    // Spec L3 (Architect 11-13, option A under Q5: the real cutter shape): a ball keeps
    // the gap below and diagonally too, as the ball grown by the gap about its own
    // centre. Finished material stays exempt, as for the side gap.
    const result=gap && (cutter.kind!=='ball'||ballGapClear(stock,move,cutter.diameter,sideGap+margin,input.maximumIntrusionMm===undefined?undefined:tolerance)) && clear(a,b,actual)
    certificate.value=result;return result
  }
  const bounds=input.materialBounds
  if(bounds && (Object.values(bounds).some(v=>!Number.isFinite(v)) || bounds.minX>bounds.maxX || bounds.minY>bounds.maxY || bounds.minZ>bounds.maxZ)) throw new Error('link contract: invalid material envelope')
  const priorStockPose = (p: Point) => input.clearedArrival !== undefined &&
    Math.abs(p.x-input.clearedArrival.x)<1e-9 && Math.abs(p.y-input.clearedArrival.y)<1e-9 && p.z>=input.clearedArrival.z
  const exteriorPose = (p: Point) => bounds !== undefined && (p.z>=bounds.maxZ ||
    p.x+cutter.diameter/2<=bounds.minX || p.x-cutter.diameter/2>=bounds.maxX ||
    p.y+cutter.diameter/2<=bounds.minY || p.y-cutter.diameter/2>=bounds.maxY)
  const clearPose = (p: Point) => priorStockPose(p) || analyticPose(p) || exteriorPose(p)
  const safeRoute = (route: readonly IrMove[]): boolean => {
    route = qualify(from,route)
    let a = from
    const complete = [{ ...from, t:'feed' as const, role:'cut' as const,linkPhase:undefined }, ...route, { ...to, t:'feed' as const, role:'cut' as const,linkPhase:undefined }]
    for (let i=0;i<route.length;i++) {
      const b=route[i]
      const vertical = b.t!=='arc' && a.x === b.x && a.y === b.y
      // The fallback's unproved tail is explicitly a cutting descent, priced
      // at plunge feed. Fresh rapid landings never borrow a prior-pose shortcut.
      if(input.proveLandingEnvelope && b.z<a.z) {
        if(b.t==='rapid' && landingIntrusion(stock,segment(a,b),cutter)>0)return false
        if(b.t==='feed' && b.role==='plunge' && b.entersMaterial){
          const allowed=input.operatorPlunge || entryFallback({
            void:()=>landingIntrusion(stock,segment(a,b),cutter)<=0?true:null,
          })
          if(!allowed)return false
          a=b;continue
        }
      }
      // A floor stay-down (unchecked Minimize Z, Architect 11-13) is proved with the full gap below.
      if(!vertical&&input.minimumTravelZ!==undefined&&!b.floorStayDown&&Math.min(a.z,b.z)<input.minimumTravelZ) return false
      // Lifting occupies a subset of the departure cutter pose. Descending
      // needs the full-tool proof. Lateral travel uses a flat enlarged envelope
      // so a ball's growing radius cannot silently eat the side-gap allowance.
      // Architect 2026-11-11 P1-B (owner: lifts are defects): the short fed wall transitions never cut.
      // Only the first/last phase can be a transition, and its flight end
      // must already have the full side gap. No interior edge inherits it.
      if(b.linkPhase) {
        const phase=departureArrivalPhase(complete,i+1,Math.max(stock.cell,margin/Math.SQRT1_2))
        const end=phase?.flightEndpoint
        if(!end || !clear(end,end,lateral))return false
        const points=transitionChords(a,b),envelope=b.t==='arc'?inflate(TRANSITION_SAGITTA_MM):cutter
        if(!points.length || points.some((p,k)=>!clear(k?points[k-1]:a,p,envelope,true)))return false
      } else if(b.t==='arc') {
        const points=transitionChords(a,b),envelope:CutterSpec={kind:'flat',diameter:cutter.diameter+2*(sideGap+margin+TRANSITION_SAGITTA_MM)}
        if(!points.length||points.some((p,k)=>!clear(k?points[k-1]:a,p,envelope)))return false
      } else if (!(vertical && (b.z >= a.z || clearPose(b))) && !clear(a, b, vertical ? actual : lateral)) return false
      if(!vertical&&b.t==='rapid'&&Math.min(a.z,b.z)<input.clearanceZ&&input.minimumStockGapMm!==undefined) {
        const runtime = linkRuntime(), move = segment(a,b), required = tolerance-input.minimumStockGapMm
        // The headroom test needs only a Boolean, including a negative
        // tolerance. Legacy runtimes retain the identical maximum oracle.
        if (runtime.clearWithin && Number.isFinite(required)
          ? !runtime.clearWithin(stock,move,actual,required)
          : runtime.intrusion(stock,move,actual).intrusionMm>required) return false
      }
      a = b
    }
    return true
  }
  // D12 / H1/E1: AFTER the route is chosen, a fed axial plunge that starts in
  // air the replayed stock proves cleared rapids down to that proof plus the
  // material standoff. The family's cutting entry below stays as authored.
  // Applied post-selection only: the descent never changes which route L1
  // picks (stay-down, hop or retract), so it cannot raise a lift.
  const descend = (result:NonCuttingLinkResult):NonCuttingLinkResult => {
    if(input.proveLandingEnvelope) {
      const moves=qualify(from,result.moves)
      result={...result,moves,emittedTimeMs:emittedLinkTimeMs(from,moves,machine),
        alternativeTimeMs:emittedLinkTimeMs(from,[...moves,...input.retract.slice(result.resumeEntryAt)],machine)}
    }
    const entry=input.retract[result.resumeEntryAt]
    const last=result.moves.at(-1)??from
    if (input.preserveRetract || entry?.t!=='feed' || entry.role!=='plunge') return result
    const approach=clearedAirDescent(last,entry,stock,cutter,{
      minimumZ:input.minimumArrivalZ,proofMarginMm:input.proofMarginMm,clearedArrival:input.clearedArrival})
    // H2 keeps uncut rough stock: only a column machined below the loaded
    // material top is proved air. Over the blank as loaded the fed approach
    // (rapid to Feed, then feed) stays as it is.
    if(!approach || input.materialTopZ===undefined || approach.z>=input.materialTopZ+standoffMm('material_top')-1e-6) return result
    const moves=qualify(from,[...result.moves,{...rapid(approach),preserveLinkGeometry:true as const}])
    // Respect the caller's proof domain, assembly and uncertainty as well as
    // the stock surface. A rejected refinement leaves the chosen route intact.
    if(!safeRoute(moves) || (input.acceptsCandidate&&!input.acceptsCandidate(from,moves))) return result
    return {...result,moves,emittedTimeMs:price(from,moves,machine),
      alternativeTimeMs:price(from,[...moves,...input.retract.slice(result.resumeEntryAt)],machine)}
  }
  const refine = (result:NonCuttingLinkResult):NonCuttingLinkResult => {
    const best={moves:result.moves,time:result.alternativeTimeMs,travelTime:result.emittedTimeMs,resumeEntryAt:result.resumeEntryAt}
    const originalEmittedTimeMs=best.travelTime
    if(input.departureTangent || input.arrivalTangent) {
      const original=best.moves
      // With no controller definition, distance/feed alone can reward tight
      // curls. Compare acceleration burden at unit XYZ acceleration and a
      // non-limiting feed as well. This is a normalized geometry comparison,
      // not an invented acceleration assigned to the operator's machine.
      const geometryTime=(moves:readonly IrMove[])=>price(from,moves.map(m=>({...m,f:60_000})),{
        rapidRate:60_000,feedRate:60_000,plungeRate:60_000,motion:{axisAccelerations:{x:1,y:1,z:1},stopAtAngleDeg:90}})
      const suffix=input.retract.slice(best.resumeEntryAt)
      const geometryBudget=machine.motion?Infinity:geometryTime([...original,...suffix])
      const geometryFits=(moves:readonly IrMove[])=>geometryBudget===Infinity||geometryTime([...moves,...suffix])<=geometryBudget+1e-6
      // Fixed doglegs can double back in completely cleared space. Prove a
      // shortcut first; otherwise trim a tangent fillet inside the same flight.
      // This applies locally at any constant-Z flight, including a raised roof.
      for(let i=0;i<original.length-1;i++) {
        const a=original[i-1]??from,b=original[i],c=original[i+1]
        if(b.linkPhase||c.linkPhase||b.t!=='feed'||c.t!=='feed'||a.z!==b.z||b.z!==c.z)continue
        const before=Math.hypot(b.x-a.x,b.y-a.y),after=Math.hypot(c.x-b.x,c.y-b.y)
        if(Math.min(before,after)<1e-6)continue
        const u={x:(b.x-a.x)/before,y:(b.y-a.y)/before},v={x:(c.x-b.x)/after,y:(c.y-b.y)/after}
        if(u.x*v.x+u.y*v.y>=0)continue
        const admit=(moves:IrMove[])=>{
          const time=price(from,[...moves,...suffix],machine)
          if(time>best.time||!geometryFits(moves)||!safeRoute(moves)||input.acceptsCandidate&&!input.acceptsCandidate(from,moves))return false
          best.moves=moves;best.time=time;best.travelTime=price(from,moves,machine);return true
        }
        if(admit([...original.slice(0,i),...original.slice(i+1)]))break
        const trim=Math.min(before,after)/2
        const p={x:b.x-u.x*trim,y:b.y-u.y*trim,z:b.z},q={x:b.x+v.x*trim,y:b.y+v.y*trim,z:b.z}
        const arc=tangentTransition(p,q,u,v)
        if(arc.length&&admit([...original.slice(0,i),{...b,...p},
          ...arc.map(m=>({...m,f:b.f,preserveLinkGeometry:true as const})),...original.slice(i+1)]))break
      }
      // Prefer one broad tangent connector over tight bends back to the old
      // withdrawal points. Split its actual arcs at the full-gap boundary; only
      // the short end phases may approach standing stock.
      const splitPhases=(arcs:IrMove[]):IrMove[]|undefined=>{
        type Edge={a:Point;b:Point;move:IrMove;gap:boolean;length:number;arc:number}
        const edges:Edge[]=[]
        let at:Point=from
        for(const [arc,move] of arcs.entries()) {
          const points=transitionChords(at,move),cx=at.x+(move.i??0),cy=at.y+(move.j??0)
          if(!points.length)return
          for(const p of points) {
            const m:IrMove={...move,...p,...(move.t==='arc'?{i:cx-at.x,j:cy-at.y}:{})}
            if(!clear(at,p,move.t==='arc'?inflate(TRANSITION_SAGITTA_MM):cutter,true))return
            const gap=clear(at,p,{kind:'flat',diameter:lateral.diameter+2*TRANSITION_SAGITTA_MM})
            edges.push({a:at,b:p,move:m,gap,length:transitionLength(at,m),arc});at=p
          }
        }
        const first=edges.findIndex(e=>e.gap),last=edges.findLastIndex(e=>e.gap)
        if(first<0||edges.slice(first,last+1).some(e=>!e.gap))return
        const length=(es:Edge[])=>es.reduce((n,e)=>n+e.length,0)
        if(length(edges.slice(0,first))>wallTransitionLengthMm(stock.cell)||length(edges.slice(last+1))>wallTransitionLengthMm(stock.cell))return
        const moves:IrMove[]=[]
        for(let i=0;i<edges.length;) {
          const phase=(k:number)=>k<first?'departure' as const:k>last?'arrival' as const:undefined
          let j=i+1
          while(j<edges.length&&edges[j].arc===edges[i].arc&&phase(j)===phase(i))j++
          const a=edges[i].a,b=edges[j-1].b,m=edges[i].move
          moves.push({...m,...b,...(m.t==='arc'?{i:edges[i].a.x+m.i!-a.x,j:edges[i].a.y+m.j!-a.y}:{}),
            role:'link',linkPhase:phase(i),f:(phase(i)==='departure'?arcs[0].f:phase(i)==='arrival'?arcs.at(-1)!.f:m.f)??machine.feeds?.fastTraverseRate??machine.rapidRate,preserveLinkGeometry:true})
          i=j
        }
        return moves
      }
      const continuous=():IrMove[]|undefined=>{
        if(!input.departureTangent||!input.arrivalTangent||from.z!==to.z)return
        return splitPhases(tangentTransition(from,to,input.departureTangent,input.arrivalTangent))
      }
      const tangentRay=(at:Point,tangent:LinkTangent|undefined,sign:number):Point|undefined=>{
        if(clear(at,at,lateral))return at
        const n=tangent&&Math.hypot(tangent.x,tangent.y)
        if(!tangent||!n)return
        const limit=wallTransitionLengthMm(stock.cell)
        for(let d=.25;d<=limit;d+=.25) {
          const p={x:at.x+sign*tangent.x/n*d,y:at.y+sign*tangent.y/n*d,z:at.z}
          if(!clear(at,p,cutter,true))return
          if(clear(p,p,lateral))return p
        }
      }
      const off=tangentRay(from,input.departureTangent,1),on=tangentRay(to,input.arrivalTangent,-1)
      if(off&&on&&from.z===to.z) {
        const feed=machine.feeds?.fastTraverseRate??machine.rapidRate
        const straight:IrMove[]=[]
        if(!same(off,from))straight.push({...off,t:'feed',role:'link',linkPhase:'departure',f:feed,preserveLinkGeometry:true})
        if(!same(off,on))straight.push({...on,t:'feed',role:'link',f:feed,preserveLinkGeometry:true})
        if(!same(on,to))straight.push({...to,t:'feed',role:'link',linkPhase:'arrival',f:feed,preserveLinkGeometry:true})
        const time=price(from,[...straight,...suffix],machine)
        if(time<=best.time&&geometryFits(straight)&&safeRoute(straight)&&(!input.acceptsCandidate||input.acceptsCandidate(from,straight))) {
          best.moves=straight;best.time=time;best.travelTime=price(from,straight,machine)
        }
      }
      const broad=continuous()
      if(broad) {
        const time=price(from,[...broad,...input.retract.slice(best.resumeEntryAt)],machine)
        if(time<=best.time&&geometryFits(broad)&&safeRoute(broad)&&(!input.acceptsCandidate||input.acceptsCandidate(from,broad))) {
          best.moves=broad;best.time=time;best.travelTime=price(from,broad,machine)
        }
      }
      const shifted=(distance:number):IrMove[]=>{
        const route=original.map(m=>({...m}))
        if(route.length<3||!route.every(m=>m.z===from.z))return route
        const shift=(i:number,t:LinkTangent|undefined,sign:number)=>{
          if(!t)return
          const n=Math.hypot(t.x,t.y)
          if(n){route[i].x+=t.x/n*distance*sign;route[i].y+=t.y/n*distance*sign}
        }
        // Leave the wall in the continuing cut direction, rather than curling
        // back to the shortest withdrawal behind the cutter. Mirror at arrival.
        if(route[0].linkPhase==='departure')shift(0,input.departureTangent,1)
        if(route.at(-1)!.linkPhase==='arrival'&&!route.at(-2)!.linkPhase)shift(route.length-2,input.arrivalTangent,-1)
        const first=route[0].linkPhase==='departure'?1:0,last=route.at(-1)!.linkPhase==='arrival'?route.length-1:route.length
        const start=route[first-1]??from,flight=route.slice(first,last)
        if(flight.length>1) {
          const rounded=smoothReturnPath([start,...flight],.01,chords=>chords.every((p,k)=>!k||clear({...chords[k-1],z:from.z},{...p,z:from.z},lateral)))
          return [...route.slice(0,first),...rounded.slice(1).map(p=>({...flight[0],...p,z:from.z})),...route.slice(last)]
        }
        return route
      }
      for(const offset of best.moves===original?[sideGap+margin,2*(sideGap+margin),0]:[]) {
        const proposal=shifted(offset)
        const moves:IrMove[]=proposal.flatMap((b,i)=>{
          const a=proposal[i-1]??from,next=proposal[i+1]
          const tangent=b.linkPhase==='departure'?input.departureTangent:b.linkPhase==='arrival'?input.arrivalTangent:undefined
          if(!tangent || (b.linkPhase==='departure'?!next:!i))return [b]
          const flight=b.linkPhase==='departure'?{x:next!.x-b.x,y:next!.y-b.y}:{x:a.x-(proposal[i-2]??from).x,y:a.y-(proposal[i-2]??from).y}
          const points=tangentTransition(a,b,b.linkPhase==='departure'?tangent:flight,b.linkPhase==='departure'?flight:tangent)
          let at:Point=a,total=0
          for(const p of points){total+=transitionLength(at,p);at=p}
          if(!points.length || total>wallTransitionLengthMm(stock.cell))return [b]
          at=a
          for(const p of points) {
            const chords=transitionChords(at,p),envelope=p.t==='arc'?inflate(TRANSITION_SAGITTA_MM):cutter
            if(!chords.length||chords.some((q,k)=>!clear(k?chords[k-1]:at,q,envelope,true)))return [b]
            at=p
          }
          return points.map(p=>({...b,...p,f:machine.feeds?.fastTraverseRate??machine.rapidRate}))
        })
        if(!moves.some(m=>m.t==='arc'))continue
        const time=price(from,[...moves,...input.retract.slice(best.resumeEntryAt)],machine)
        if(time<=best.time && geometryFits(moves) && safeRoute(moves) && (!input.acceptsCandidate||input.acceptsCandidate(from,moves))) {
          best.moves=moves;best.time=time;best.travelTime=price(from,moves,machine);break
        }
      }
      // L2/E3: a wall phase is not a reason to retain a V at its flight
      // junction. Refine the selected route, including those junctions, after
      // the end-tangent proposals. Every changed phase is bounded and proved
      // again by safeRoute; no flight edge inherits a wall exemption.
      const admitCorner=(moves:IrMove[],outwardFillet=false)=>{
        const time=price(from,[...moves,...input.retract.slice(best.resumeEntryAt)],machine)
        const length=(route:readonly IrMove[])=>route.reduce((sum,m,k)=>sum+transitionLength(route[k-1]??from,m),0)
        // A shortcut/inscribed fillet cannot curl if it shortens the route.
        // Price it with the actual machine; unit-acceleration geometry pricing
        // can penalize a small real fillet more than the sharp corner it fixes.
        const budget=outwardFillet&&input.refineOnly?Math.max(best.time,input.maximumTimeMs??best.time):best.time
        if(time>budget||!outwardFillet&&length(moves)>length(best.moves)+1e-9||!safeRoute(moves)||input.acceptsCandidate&&!input.acceptsCandidate(from,moves))return false
        best.moves=moves;best.time=time;best.travelTime=price(from,moves,machine);return true
      }
      // L2(a) precedes a routed flight, including an authored gentle bow.
      // Retain the wall phases and prove the chord over the same live stock.
      const firstFlight=best.moves.findIndex(m=>!m.linkPhase&&m.t!=='rapid'&&m.z===from.z)
      if(firstFlight>=0) {
        let end=firstFlight+1
        while(end<best.moves.length&&!best.moves[end].linkPhase&&best.moves[end].t!=='rapid'&&best.moves[end].z===from.z)end++
        if(end-firstFlight>1||best.moves[firstFlight].t==='arc') {
          const last=best.moves[end-1]
          admitCorner([...best.moves.slice(0,firstFlight),{...last,t:'feed',i:undefined,j:undefined,cw:undefined},...best.moves.slice(end)])
        }
      }
      for(let i=0;i<best.moves.length-1;i++) {
        const route=best.moves,a=route[i-1]??from,b=route[i],c=route[i+1]
        if(b.t!=='feed'||c.t!=='feed'||a.z!==b.z||b.z!==c.z)continue
        const before=Math.hypot(b.x-a.x,b.y-a.y),after=Math.hypot(c.x-b.x,c.y-b.y)
        if(Math.min(before,after)<1e-9)continue
        const u={x:(b.x-a.x)/before,y:(b.y-a.y)/before},v={x:(c.x-b.x)/after,y:(c.y-b.y)/after}
        if(u.x*v.x+u.y*v.y>=0)continue
        // Removing a flight vertex may extend a neighboring end phase. Its
        // new full-gap endpoint, physical sweep and total length must pass.
        const phases=[...new Set([c.linkPhase,b.linkPhase])]
        if(phases.some(linkPhase=>admitCorner([...route.slice(0,i),{...c,linkPhase},...route.slice(i+2)]))) {
          i=Math.max(-1,i-2);continue
        }
        const phase:IrMove['linkPhase']=b.linkPhase==='departure'?'departure':c.linkPhase==='arrival'?'arrival':undefined
        for(const fraction of [.5,.25,.125,.0625,.03125]) {
          const trim=Math.min(before,after)*fraction
          const p={x:b.x-u.x*trim,y:b.y-u.y*trim,z:b.z},q={x:b.x+v.x*trim,y:b.y+v.y*trim,z:b.z}
          const arcs=tangentTransition(p,q,u,v)
          if(!arcs.length)continue
          const moves=[...route.slice(0,i),{...b,...p},...arcs.map(m=>({...m,linkPhase:phase,
            f:Math.max(b.f??machine.feedRate,c.f??machine.feedRate),preserveLinkGeometry:true as const})),c,...route.slice(i+2)]
          if(admitCorner(moves)){i+=arcs.length;break}
        }
        if(best.moves!==route||b.linkPhase!=='departure'||c.linkPhase!=='arrival'||route.some(m=>m.z!==from.z))continue
        // When two wall phases meet at the minimum full-gap pose, trimming
        // inward loses the gap. Move the apex outward, round it, then split
        // the real arcs at their proved full-gap interval. This is still a
        // local circular fillet, not a curl or a raised fallback.
        const nx=u.x-v.x,ny=u.y-v.y,n=Math.hypot(nx,ny)
        const offsets=[stock.cell,2*stock.cell,sideGap/4,sideGap/2,sideGap]
        const trials=offsets.flatMap(offset=>[0,Math.PI/4,-Math.PI/4,Math.PI/2,-Math.PI/2].map(angle=>({
          x:b.x+(nx*Math.cos(angle)-ny*Math.sin(angle))/n*offset,
          y:b.y+(nx*Math.sin(angle)+ny*Math.cos(angle))/n*offset,z:b.z})))
        for(const apex of trials) {
          const before=Math.hypot(apex.x-a.x,apex.y-a.y),after=Math.hypot(c.x-apex.x,c.y-apex.y)
          const u={x:(apex.x-a.x)/before,y:(apex.y-a.y)/before},v={x:(c.x-apex.x)/after,y:(c.y-apex.y)/after}
          for(const fraction of [.5,.25,.125,.0625,.03125]) {
            const trim=Math.min(before,after)*fraction,p={x:apex.x-u.x*trim,y:apex.y-u.y*trim,z:b.z},q={x:apex.x+v.x*trim,y:apex.y+v.y*trim,z:b.z}
            const arcs=tangentTransition(p,q,u,v)
            if(!arcs.length)continue
            const curved=splitPhases([...route.slice(0,i),{...b,...p},...arcs.map(m=>({...m,f:machine.feeds?.fastTraverseRate??machine.rapidRate})),c,...route.slice(i+2)])
            if(curved&&admitCorner(curved,true))break
          }
          if(best.moves!==route)break
        }
      }
    }
    // These phases have a swept physical-tool air proof. Retain fast travel
    // through an end phase when joining it needs no turn over 90 degrees;
    // the following cut keeps its own cutting feed. Backward fallbacks retain
    // their original slower feed. Geometry and the cutter proof do not change.
    if(input.departureTangent || input.arrivalTangent) {
      const fast=best.moves.map(m=>({...m})),rate=machine.feeds?.fastTraverseRate??machine.rapidRate
      for(let i=0;i<fast.length;) {
        const phase=fast[i].linkPhase
        if(!phase){i++;continue}
        let end=i+1
        while(end<fast.length&&fast[end].linkPhase===phase)end++
        const a=fast[i-1]??from,heading=phase==='departure'?input.departureTangent:
          i?cutTangent(fast[i-2]??from,fast[i-1],true):undefined
        const next=cutTangent(a,fast[i],false)
        if(heading&&heading.x*next.x+heading.y*next.y>=-1e-12) {
          for(let j=i;j<end;j++)fast[j].f=Math.max(fast[j].f??machine.feedRate,rate)
        }
        i=end
      }
      const time=price(from,[...fast,...input.retract.slice(best.resumeEntryAt)],machine)
      if(time<=best.time) {best.moves=fast;best.time=time;best.travelTime=price(from,fast,machine)}
    }
    // P1-B3 (Architect 2026-11-11): the end phases above are proved with the
    // bare cutter. One that touches stock within the proof margin is not a
    // link at link feed: it runs as a cut at the cutting feed. An arrival cuts
    // from its first touching move on; a departure up to its last one. A fine
    // field (<= .05 mm, the same split as the side gap) proves the bare cutter.
    // Only Adaptive (allowLocalRoof: full live stock) replays a cut role as
    // removal; other families keep their proved phases unchanged here.
    const honest=best.moves.map(m=>({...m}))
    for(let i=0;input.allowLocalRoof===true&&stock.cell>0.05&&i<honest.length;) {
      const phase=honest[i].linkPhase
      if(!phase){i++;continue}
      let end=i+1
      while(end<honest.length&&honest[end].linkPhase===phase)end++
      const touches:number[]=[]
      for(let k=i;k<end;k++) {
        const a=honest[k-1]??from,b=honest[k]
        const points=transitionChords(a,b),envelope=b.t==='arc'?inflate(margin+TRANSITION_SAGITTA_MM):actual
        // A departure already occupies its first pose; within the margin of it
        // the field cannot tell the wall it leaves from stock it would cut.
        const start=phase==='departure'&&k===i&&points.length?leave(a,points[0],margin):a
        if(!points.length||points.some((p,n)=>!clear(n?points[n-1]:start,p,envelope,true)))touches.push(k)
      }
      if(touches.length) {
        const [first,last]=phase==='arrival'?[touches[0],end-1]:[i,touches.at(-1)!]
        for(let k=first;k<=last;k++)honest[k]={...honest[k],role:'cut',linkPhase:undefined,f:machine.feedRate}
      }
      i=end
    }
    if(honest.some((m,k)=>m.role!==best.moves[k].role)) {
      best.moves=honest;best.travelTime=price(from,honest,machine)
      best.time=price(from,[...honest,...input.retract.slice(best.resumeEntryAt)],machine)
    }
    // P1-L5 (Architect 2026-11-12, spec S2/L4): a straight stay-down flight is
    // travel, not a feed. Each run of straight constant-Z fed link moves (no
    // phase, no arc) goes out as rapids lifted by the floor hop. Tangent arcs
    // and the fed wall phases stay feed. The whole route is proved again.
    // Owner 11-07: a proved fed floor return that is strictly faster than the
    // raised rapid stays. Controller-cycle travel (preserveRetract) is fixed.
    const hop=linkRuntime().floorHop(machine),rapidFlight:IrMove[]=[]
    for(let i=0;!input.preserveRetract&&i<best.moves.length;) {
      const flight=(m:IrMove)=>m.t==='feed'&&m.role==='link'&&!m.linkPhase
      const start=rapidFlight.at(-1)??from
      let end=i
      while(end<best.moves.length&&flight(best.moves[end])&&best.moves[end].z===start.z)end++
      if(end===i){rapidFlight.push(best.moves[i++]);continue}
      const z=start.z+hop
      if(hop>0)rapidFlight.push({...rapid({...start,z}),preserveLinkGeometry:true})
      for(let k=i;k<end;k++)rapidFlight.push({...rapid({...best.moves[k],z}),preserveLinkGeometry:true})
      if(hop>0)rapidFlight.push({...rapid(best.moves[end-1]),preserveLinkGeometry:true})
      i=end
    }
    if(rapidFlight.length&&(rapidFlight.length!==best.moves.length||rapidFlight.some((m,k)=>m.t!==best.moves[k].t))) {
      const time=price(from,[...rapidFlight,...input.retract.slice(best.resumeEntryAt)],machine)
      // L1: a similar-time floor feed stays down. Removing a fictitious
      // reversal penalty must not buy tiny time gains with extra floor hops.
      if(time*(hop>0?1.1:1)<best.time&&!rapidFlight.some(m=>m.z>input.clearanceZ)&&safeRoute(rapidFlight)&&
        (!input.acceptsCandidate||input.acceptsCandidate(from,rapidFlight))) {
        best.moves=rapidFlight;best.travelTime=price(from,rapidFlight,machine);best.time=time
      }
    }
    return {...result,moves:best.moves,originalEmittedTimeMs,emittedTimeMs:best.travelTime,alternativeTimeMs:best.time}
  }
  if((retractTravel.length!==prefix.length||retractTravel.some((m,i)=>!prefix[i]||!same(m,prefix[i]))) && input.acceptsCandidate && !input.acceptsCandidate(from,retractTravel))throw new Error('link contract: raised retract crosses the protected assembly')
  if (!safeRoute(fallback.moves)) throw new Error('link contract: the retract entry crosses remaining stock')
  if (input.preserveRetract || input.refineOnly) return descend(refine(fallback))
  const arrivals: Array<{point: Point; resumeEntryAt: number}> = []
  if(to.z>=(input.minimumArrivalZ??-Infinity)&&(clearPose(to)||clear(to,to,actual))) arrivals.push({point:to,resumeEntryAt:input.retract.length})
  // Preserve the authored ramp/plunge geometry. Find its deepest vertex already
  // in air, travel to that vertex, then execute the remaining original cutting
  // entry. Fresh material at the pass start never forces a flight to stock top.
  for(let i=input.retract.length-1;i>=input.retractTravelCount-1;i--) {
    const point=input.retract[i],above=input.retract[i-1]
    // P1-H2: an authored fed descent onto the blank as loaded (its top is not
    // known) is the H2 approach. Arrive at its top, never by rapid inside it.
    if(point&&above&&point.t==='feed'&&above.x===point.x&&above.y===point.y&&above.z>point.z&&
      !linkRuntime().machinedSurface(stock,segment(point,point),cutter.diameter)) continue
    // A pose the tool already held (the previous level's plunge) is proved air
    // by that cut, as `to` is above: rapid down to it, feed only into new material.
    if(point&&point.z>=(input.minimumArrivalZ??-Infinity)&&(priorStockPose(point)||clear(point,point,actual))) {
      // Hole adapters finish the raised alternative at `to`; do not prove and
      // price that identical arrival's entire candidate search a second time.
      if(!arrivals.some(a=>a.resumeEntryAt===i+1&&same(a.point,point))) arrivals.push({point,resumeEntryAt:i+1})
      break
    }
  }
  for(const candidate of entryCandidates) {
    const point=input.retract[candidate.resumeEntryAt-1]
    if(point && point.z >= (input.minimumArrivalZ ?? -Infinity) && clear(point,point,actual)) {
      arrivals.push({point,resumeEntryAt:candidate.resumeEntryAt})
    }
  }
  // A vertical cutting entry may start far above the local standing stock.
  // Land just above that stock, then retain the original plunge endpoint.
  // Generic entries and entry-aware finish proposals may split a plunge;
  // Pocket and the other complete-route adapters retain their original entry.
  if(!authoredRoutes.length || entryCandidates.length) for(let i=input.retractTravelCount;i<input.retract.length;i++) {
    const a=input.retract[i-1], b=input.retract[i]
    if(!a || a.x!==b.x || a.y!==b.y || b.z>=a.z) continue
    // A machined surface earns the low landing at top + floor hop. Over stock
    // still at its loaded top, P1-LINK-LADDER (D13, superseding the H2 "rapid
    // to Feed" landing) lands link_hop above the replayed top under the cutter;
    // the authored fed descent below that point is kept unchanged.
    const machined=linkRuntime().machinedSurface(stock,segment(b,b),cutter.diameter)
    // The loaded-stock landing only shortens the shared rough-stock descent's
    // fed air leg (lead_in); other families keep their authored entry.
    if(!machined&&b.role!=='lead_in') continue
    const hit=linkRuntime().intrusion(stock,segment(b,b),actual)
    const z=Math.max(b.z,hit.materialTopZ+(machined?linkRuntime().floorHop(machine)+linkRuntime().intrusionToleranceMm:standoffMm('link_hop')),
      input.minimumArrivalZ??-Infinity)
    const point={x:b.x,y:b.y,z}
    if(Number.isFinite(z) && z<a.z && clear(point,point,actual)) arrivals.push({point,resumeEntryAt:i})
  }
  const candidates: Array<{ kind: 'stay-down' | 'floor-hop'; moves: IrMove[]; time: number; travelTime: number; resumeEntryAt: number; routed?: true }> = []
  // A lower route was priced over the retract budget (x1.1 or the caller's).
  // Such a route can never run, so it is not proved; it still explains the lift.
  const budget=Math.min(retractTimeMs*1.1,input.maximumTimeMs??Infinity)
  let overBudget=false
  for(const candidate of entryCandidates) {
    if(candidate.moves.some(m=>m.t==='arc'||![m.x,m.y,m.z].every(Number.isFinite))) continue
    const moves=candidate.moves.map(m=>({...m,t:'rapid' as const,role:'rapid' as const}))
    const last=moves.at(-1) ?? from
    const next=input.retract[candidate.resumeEntryAt-1]
    if(!Number.isInteger(candidate.resumeEntryAt)||candidate.resumeEntryAt<input.retractTravelCount||candidate.resumeEntryAt>input.retract.length||!next||!same(last,next)) continue
    if(last.z<(input.minimumArrivalZ??-Infinity)||moves.some(m=>m.z>input.clearanceZ)||!safeRoute(moves)) continue
    // Floor-hop=0 is the operator's explicit permission to stay on the floor.
    // Otherwise the family chord is lifted by the generic floor-hop candidates.
    if(linkRuntime().floorHop(machine)>0 && moves.some(m=>m.z<=from.z && (m.x!==from.x||m.y!==from.y))) continue
    candidates.push({kind:'stay-down',moves,resumeEntryAt:candidate.resumeEntryAt,
      travelTime:price(from,moves,machine),
      time:price(from,[...moves,...input.retract.slice(candidate.resumeEntryAt)],machine)})
  }
  // Find the shortest proved straight withdrawal among bounded ray samples.
  // Bisection stops on the clear side. Search samples only find candidates;
  // swept-cutter and full-gap certificates decide every emitted segment.
  const stepOff = (at:Point,toward:Point):Point|null => {
    if(clear(at,at,lateral))return at
    const base=Math.atan2(toward.y-at.y,toward.x-at.x),limit=2*(sideGap+margin)+stock.cell
    let best:Point|null=null,bestLength=Infinity
    for(let k=0;k<32;k++) {
      const angle=base+k*Math.PI/16,dx=Math.cos(angle),dy=Math.sin(angle)
      const point=(d:number):Point=>({x:at.x+dx*d,y:at.y+dy*d,z:at.z})
      let lo=0
      for(let d=Math.min(.25,limit);d<=limit+1e-9;d=Math.min(limit,d+.25)) {
        if(d>bestLength+.25)break
        const p=point(d)
        if(!clear(at,p,cutter,true))break
        if(clear(p,p,lateral)) {
          let hi=d
          for(let n=0;n<10;n++) {const mid=(lo+hi)/2;if(clear(point(mid),point(mid),lateral))hi=mid;else lo=mid}
          // A column holds its centre top only, and a replay's grid need not align
          // with this one: a flight endpoint on the bisected gap boundary can sit a
          // few microns inside the true gap on a slope (knob steep after zigzag).
          // Keep half a cell beyond the boundary when that pose is still proved.
          const pad=cutter.kind==='ball'?stock.cell:stock.cell/2 // L3 option A: the wall a ball's gap keeps clear can stand a whole cell past a high centre
          const padded=pad&&hi+pad<=limit&&clear(point(hi+pad),point(hi+pad),lateral)?hi+pad:hi
          const q=point(padded)
          if(padded<bestLength&&clear(at,q,cutter,true)) {best=q;bestLength=padded}
          break
        }
        lo=d
        if(d===limit)break
      }
    }
    return best
  }
  const seenArrivals=new Set<string>()
  for(const route of input.authoredCandidates ?? []) {
    const last=route[route.length-1]
    if(last && same(last,to) && last.z>=(input.minimumArrivalZ??-Infinity) && route.every(m=>Number.isFinite(m.x)&&Number.isFinite(m.y)&&Number.isFinite(m.z)&&(m.t!=='arc'||input.authoredArcs===true)&&m.z<=input.clearanceZ) && safeRoute(route) && (!input.acceptsCandidate || input.acceptsCandidate(from,route))) {
      candidates.push({kind:'stay-down',moves:route.map(m=>({...m,role:m.t==='rapid'?'rapid':'link'})),
        resumeEntryAt:input.retract.length,travelTime:price(from,route,machine),time:price(from,route,machine)})
    }
  }
  if(input.authoredOnly) {
    const best=candidates.sort((a,b)=>a.time-b.time)[0]
    return best&&(input.operatorRoute||best.time<=Math.min(retractTimeMs*1.1,input.maximumTimeMs??Infinity))
      ? {kind:best.kind,moves:best.moves,emittedTimeMs:best.travelTime,alternativeTimeMs:best.time,retractTimeMs,resumeEntryAt:best.resumeEntryAt}
      : {...fallback,fallbackReason:'no-proved-stay-down'}
  }
  // Unchecked Minimize Z travel (Architect 11-13): any rise goes to Retract, so a
  // family route on the floor whose every leg is proved clear with the full side
  // gap (and the physical cutter) stays down at 0 lift. Retract never raises it.
  if(input.minimumTravelZ!==undefined&&input.floorStayDown!==false) for(const route of authoredRoutes) {
    if(!route.length||from.z!==to.z||!same(route[route.length-1],to)||route.some(m=>m.z!==from.z||m.t==='arc'))continue
    let a=from
    if(!route.every(b=>{const ok=clear(a,b,lateral,true);a=b;return ok}))continue
    const moves:IrMove[]=route.map(m=>({x:m.x,y:m.y,z:m.z,t:'feed',role:'link',f:machine.feeds?.fastTraverseRate??machine.rapidRate,
      preserveLinkGeometry:true,floorStayDown:true}))
    if(!safeRoute(moves)||input.acceptsCandidate&&!input.acceptsCandidate(from,moves))continue
    const time=price(from,moves,machine)
    candidates.push({kind:'stay-down',moves,resumeEntryAt:input.retract.length,travelTime:time,time})
  }
  // The routed stay-down (opt-in, fedCorridorFeedMmMin): a grid search at the departure floor, every edge certified by the
  // bare cutter plus the proof margin (Architect 11-18; the bare cutter alone over the first and last cutter radius, where
  // the cuts it joins stand), against the stock as cut so far; emitted as a fed cut.
  const fedCorridor=(start:Point,end:Point,resumeEntryAt:number):boolean=>{
    const feed=input.fedCorridorFeedMmMin!
    // Every edge is also held to the caller's own route rule (a part wall, a jaw), so the search walks around what the
    // caller forbids instead of finding one route the caller then refuses.
    // Proved by the bare cutter plus the proof margin (Architect 11-18). The route's own ends are where cuts stand,
    // against the wall they cut, so the first and last cutter radius of the route are proved by the bare cutter alone.
    const near=(p:Point,e:Point)=>Math.hypot(p.x-e.x,p.y-e.y)<=1e-9
    const along=(p:Point,q:Point,d:number):Point=>{const l=Math.hypot(q.x-p.x,q.y-p.y);const t=l>d?d/l:1;return {x:p.x+(q.x-p.x)*t,y:p.y+(q.y-p.y)*t,z:p.z+(q.z-p.z)*t}}
    // Over that radius the margin cutter may overlap standing stock no more than it already does where the cut stands
    // (Architect 11-18): leaving a wall is allowed, plowing along it is not.
    const tol=linkRuntime().intrusionToleranceMm
    const standing=(e:Point)=>Math.max(tol,linkRuntime().intrusion(stock,segment(e,e),actual).intrusionMm)
    const endStretch=(e:Point,m:Point)=>clear(e,m,cutter)&&linkRuntime().intrusion(stock,segment(e,m),actual).intrusionMm<=standing(e)+1e-6
    const proved=(p:Point,q:Point):boolean=>{
      const r=cutter.diameter/2
      if(near(p,a)||near(p,start)){const m=along(p,q,r);if(!endStretch(p,m))return false;if(near(m,q))return true;return proved(m,q)}
      if(near(q,b)||near(q,end)){const m=along(q,p,r);if(!endStretch(q,m))return false;if(near(m,p))return true;return clear(p,m,actual)}
      return clear(p,q,actual)
    }
    const pass=(p:Point,q:Point)=>proved(p,q)&&(!input.acceptsCandidate||input.acceptsCandidate(p,[{x:q.x,y:q.y,z:q.z,t:'feed',role:'stepover',f:feed}]))
    // An arrival standoff above a destination on this same floor: run to the destination itself, so the route never
    // rises above its ends (a cut needs no standoff) and the family's descent is not replayed.
    if(end.z>start.z+1e-9&&Math.abs(to.z-start.z)<=1e-9){end=to;resumeEntryAt=input.retract.length}
    // The arrival may sit up to one floor hop above the departure floor (its standoff), or on a lower level (a level
    // change): the route runs at the departure floor and the last fed move rises or descends to it, proved too.
    if(!(feed>0)||end.z-start.z>linkRuntime().floorHop(machine)+1e-9||(start.x===end.x&&start.y===end.y))return false
    if(input.minimumTravelZ!==undefined&&start.z<input.minimumTravelZ)return false
    const z=start.z,a={...start,z},b={...end,z}
    if(end.z<z-1e-9&&!clear(b,end,cutter))return false
    const pitch=Math.max(stock.cell,cutter.diameter/8,0.05)
    // Architect 11-18: the route is no longer than ~1.5x the hop it replaces (and never slower than the retract budget).
    const maxLength=Math.min(Math.min(retractTimeMs*1.1,input.maximumTimeMs??Infinity)*feed/60_000,ROUTED_LENGTH_RATIO*Math.hypot(end.x-start.x,end.y-start.y))
    if(Math.hypot(b.x-a.x,b.y-a.y)>maxLength)return false
    let route:Point[]|undefined=pass(a,b)?[a,b]:undefined
    if(!route) {
      type Node={x:number;y:number;cost:number;h:number;parent?:Node;closed:boolean}
      const nodes=new Map<number,Node>(),key=(x:number,y:number)=>(x+32768)*65536+(y+32768)
      const point=(n:{x:number;y:number}):Point=>({x:a.x+n.x*pitch,y:a.y+n.y*pitch,z})
      const first:Node={x:0,y:0,cost:0,h:Math.hypot(b.x-a.x,b.y-a.y),closed:false}
      const open=[first];nodes.set(key(0,0),first)
      for(let expanded=0;open.length&&expanded<8192;expanded++) {
        let bi=0
        for(let i=1,bf=open[0].cost+open[0].h;i<open.length;i++){const f=open[i].cost+open[i].h;if(f<bf){bi=i;bf=f}}
        const node=open.splice(bi,1)[0],p=point(node)
        node.closed=true
        if(node.cost+node.h>maxLength)break
        if(node.h<=pitch*1.5&&pass(p,b)) {
          const raw:Point[]=[b];for(let c:Node|undefined=node;c;c=c.parent)raw.push(point(c));raw.reverse()
          const simplified:Point[]=[raw[0]]
          for(let i=0;i<raw.length-1;){let next=raw.length-1;while(next>i+1&&!pass(raw[i],raw[next]))next--;simplified.push(raw[next]);i=next}
          route=simplified;break
        }
        for(const dx of [-1,0,1])for(const dy of [-1,0,1]) {
          if(!dx&&!dy)continue
          const x=node.x+dx,y=node.y+dy,k=key(x,y)
          let next=nodes.get(k)
          const q=point(next??{x,y})
          next??={x,y,cost:Infinity,h:Math.hypot(b.x-q.x,b.y-q.y),closed:false}
          const cost=node.cost+Math.hypot(q.x-p.x,q.y-p.y)
          if(next.closed||cost>=next.cost||cost+next.h>maxLength||!pass(p,q))continue
          next.cost=cost;next.parent=node
          if(!nodes.has(k)){nodes.set(k,next);open.push(next)}
        }
      }
    }
    if(!route)return false
    // A route never emits a Z no cut has (Fable 11-18): above the floor (an arrival standoff) it ends at the floor
    // and the family's own arrival descent follows; a lower level (a level change) is a cut level, proved above.
    const moves:IrMove[]=[...route.slice(1).filter((p,i)=>!same(p,route![i])).map(p=>({x:p.x,y:p.y,z,t:'feed' as const,role:'stepover' as const,f:feed})),
      ...(same(b,end)||end.z>z?[]:[{...end,t:'feed' as const,role:'stepover' as const,f:feed}])]
    if(!moves.length)return false
    const time=price(input.from,[...moves,...input.retract.slice(resumeEntryAt)],machine)
    if(time>budget){overBudget=true;return false}
    if(input.acceptsCandidate&&!input.acceptsCandidate(input.from,moves))return false
    // Never slower than the hop it replaces: checked once every candidate is in (before the tiers below).
    candidates.push({kind:'stay-down',moves,resumeEntryAt,travelTime:price(input.from,moves,machine),time,routed:true})
    return true
  }
  for(const arrival of arrivals) {
    const key=`${arrival.point.x},${arrival.point.y},${arrival.point.z}:${arrival.resumeEntryAt}`
    if(seenArrivals.has(key))continue
    seenArrivals.add(key)
    const destination=arrival.point
    const off=stepOff(from,destination),on=stepOff(destination,off??from)
    const endpoints=[{start:from,end:destination,departure:[] as IrMove[],approach:[] as IrMove[]}]
    if(off&&on&&(!same(off,from)||!same(on,destination))) {
      const feed=machine.feedRate
      endpoints.push({start:off,end:on,
        departure:same(off,from)?[]:[{...off,t:'feed',role:'link',linkPhase:'departure',f:feed,preserveLinkGeometry:true}],
        approach:same(on,destination)?[]:[{...destination,t:'feed',role:'link',linkPhase:'arrival',
          f:feed,preserveLinkGeometry:true}]})
    }
    for(const endpoint of endpoints) {
    const from=endpoint.start,to=endpoint.end
    const boundary=endpoint.departure.length>0||endpoint.approach.length>0
    const hop=boundary?0:linkRuntime().floorHop(machine)
    const lowZ=Math.max(from.z+hop,to.z+(authoredRoutes.length?hop:0),input.minimumTravelZ??-Infinity)
    const add = (points: Point[], kind: 'stay-down' | 'floor-hop'): boolean => {
      let a = from
      let moves = points.filter(p => { const keep = !same(a, p); a = p; return keep }).map(rapid)
      if(input.roundingToleranceMm!==undefined) {
        const rounded: IrMove[]=[]
        let previous: Point=from
        for(let i=0;i<moves.length;) {
          const first=moves[i]
          if(first.z!==previous.z){rounded.push(first);previous=first;i++;continue}
          let end=i+1
          while(end<moves.length&&moves[end].z===first.z)end++
          const horizontal=[previous,...moves.slice(i,end)]
          const route=smoothReturnPath(horizontal,input.roundingToleranceMm,chords=>chords.every((p,k)=>k===0||clear(
            {...chords[k-1],z:first.z},{...p,z:first.z},lateral)))
          rounded.push(...route.slice(1).map(p=>rapid({...p,z:first.z})))
          previous=moves[end-1];i=end
        }
        moves=rounded
      }
      if(boundary)moves=moves.map(m=>({...m,t:'feed',role:'link',
        f:machine.feeds?.fastTraverseRate??machine.rapidRate,preserveLinkGeometry:true}))
      moves=[...endpoint.departure,...moves,...endpoint.approach]
      if (moves.some(m => m.z > input.clearanceZ)) return false
      const time=price(input.from,[...moves,...input.retract.slice(arrival.resumeEntryAt)],machine)
      // An over-budget candidate can never run. Reject it before the expensive
      // swept-stock queries; every candidate still admitted is fully proved.
      if(time>budget){overBudget=true;return false}
      if(!safeRoute(moves)||input.acceptsCandidate&&!input.acceptsCandidate(input.from,moves)) return false
      candidates.push({ kind:boundary&&moves.every(m=>m.z<=Math.max(input.from.z,arrival.point.z))?'stay-down':kind, moves, resumeEntryAt:arrival.resumeEntryAt,
        travelTime:price(input.from,moves,machine),time })
      return true
    }
    for(const route of authoredRoutes) {
      if(route.length && route.every(m=>m.t==='rapid'||m.role==='link') && same(route[route.length-1],to)) {
        const floor=Math.min(input.materialTopZ??Infinity,Math.max(from.z,to.z))+hop
        let a=from
        const raised=route.every(b=>{const ok=a.x===b.x&&a.y===b.y||Math.min(a.z,b.z)>=floor;a=b;return ok})
        if(raised)add(route.map(m=>({x:m.x,y:m.y,z:m.z})),'floor-hop')
      }
    }
    if(!machine.motion) {
      // Fixed-speed pricing is a sum of segment times. Straight XY plus the
      // necessary vertical legs is a lower bound on every dogleg/higher roof
      // for this arrival; the same original cutting suffix follows all of them.
      // Axis velocity caps preserve this bound (the max of axis/length times).
      // With zero hop, the diagonal chord is the more optimistic lower bound.
      // Accelerated/unified controller profiles keep the full original search.
      const optimistic=(hop===0 ? [to] : [{...from,z:lowZ},{...to,z:lowZ},to]).map(rapid)
      const lower=price(from,[...optimistic,...input.retract.slice(arrival.resumeEntryAt)],machine)
      const best=Math.min(retractTimeMs*1.1,...candidates.map(c=>c.time))
      // Leave floating near-ties to the original proof and stable ordering.
      if(Number.isFinite(lower) && lower>best+1e-6*Math.max(1,lower,best)){if(lower>budget)overBudget=true;continue}
    }
  if(endpoint.departure.length||endpoint.approach.length) {
    // A fed flight need not pay a Z hop. It still keeps the full stock gap.
    const flight:IrMove[]=[...endpoint.departure,{...to,t:'feed',role:'link',
      f:machine.feeds?.fastTraverseRate??machine.rapidRate,preserveLinkGeometry:true},...endpoint.approach]
    const time=price(input.from,[...flight,...input.retract.slice(arrival.resumeEntryAt)],machine)
    if(time>budget)overBudget=true
    if(time<=budget&&safeRoute(flight)&&
      (!input.acceptsCandidate||input.acceptsCandidate(input.from,flight)))candidates.push({kind:'stay-down',moves:flight,
        resumeEntryAt:arrival.resumeEntryAt,travelTime:price(input.from,flight,machine),time})
  }
  if (linkRuntime().floorHop(machine) === 0) add([to], 'stay-down')
  const across = (z: number) => [{ ...from, z }, { ...to, z }, to]
  // A routed stay-down is a fed cut, not a hop: it never stands in for the hop search below (the guard needs the hop).
  const hops=()=>candidates.reduce((n,c)=>c.routed?n:n+1,0)
  const beforeDirect = hops()
  add(across(lowZ), 'floor-hop')
  // Only a FLAT stay-down makes it moot: a candidate labelled stay-down that still rises (a hop over a level's
  // standing stock before its descent) is the lift this replaces.
  if(input.fedCorridorFeedMmMin!==undefined&&hop>0&&!candidates.some(c=>c.kind==='stay-down'&&c.moves.every(m=>m.z<=Math.max(from.z,to.z)+1e-9)))fedCorridor(from,to,arrival.resumeEntryAt)
  // An axial return cannot benefit from going sideways and back at the same
  // height. Its fixed-plane and family alternatives are already priced above.
  if (from.x === to.x && from.y === to.y) continue
  // Each dogleg below adds two horizontal legs to the SAME translated direct
  // segment at this height. A proved direct flight already dominates those
  // detours and every higher roof. Search only when that flight was rejected.
  // Spec L3 option A (Architect 11-13): over standing stock a floor hop no longer
  // keeps the gap below it. When no low route is proved, search again one full gap
  // above the higher end (a raised flight, not a retract), for every cutter: a
  // V-bit's retract over a cleared floor was needless (spec L6, text-engrave vcarve).
  const gapZ=Math.max(from.z,to.z)+sideGap+margin
  for(const searchZ of gapZ>lowZ+1e-9&&gapZ<input.clearanceZ?[lowZ,gapZ]:[lowZ]) {
  // The raised flight competes with any roof or dogleg already proved; time picks.
  if(searchZ!==lowZ) {const proved=hops()>beforeDirect;add(across(searchZ), 'floor-hop');if(proved)break}
  // Keep main's candidate enumeration; an opt-in fed route does not suppress the hop search.
  if (hops() === beforeDirect) {
  // Find a clear low path before considering the retract flight. Dogleg
  // candidates run around standing stock on either side; every emitted edge
  // is queried, so the search resolution affects opportunity, never safety.
  const coarsePitch = Math.max(cutter.diameter / 2, stock.cell * 2, sideGap)
  const pitch=input.searchPitchMm??coarsePitch
  const offsets=[...new Set([1,2,4,8].flatMap(scale=>input.searchPitchMm===undefined
    ? [coarsePitch*scale] : [coarsePitch*scale,pitch*scale]))].sort((a,b)=>a-b)
  const a = { ...from, z: searchZ }, b = { ...to, z: searchZ }
  // Every low XY route contains both endpoint footprints. If either lacks
  // the side gap, no dogleg/search edge can succeed; try the roof instead.
  const lowEndpointsClear = clear(a,a,lateral) && clear(b,b,lateral)
  if(lowEndpointsClear) {
  for (const sign of [-1, 1]) for (const offset of offsets) {
    const distance = offset * sign
    for (const axis of ['x', 'y'] as const) {
      const a = { ...from, z: searchZ }, b = { ...to, z: searchZ }
      add([a, { ...a, [axis]: a[axis] + distance }, { ...b, [axis]: b[axis] + distance }, b, to], 'floor-hop')
    }
  }
  // A winding cleared corridor needs a search, not just a straight-line veto.
  // Nodes are routing samples only; production swept-tool queries certify all
  // graph edges and the simplified final emission. The bounded search can miss
  // an opportunity, but cannot turn a grid sample into a clearance proof.
  if (!clear(a, b, lateral)) {
    // h: straight-line remainder to b, fixed per node (WO-7: computed once,
    // the same double the search previously recomputed at every selection).
    type Node = { x: number; y: number; cost: number; h: number; parent?: Node; closed: boolean }
    const nodes = new Map<string, Node>()
    const point = (node: {x:number;y:number}) => ({ x: a.x + node.x * pitch, y: a.y + node.y * pitch, z: searchZ })
    const distance = (p: Point, q: Point) => Math.hypot(p.x-q.x,p.y-q.y)
    const first: Node = { x: 0, y: 0, cost: 0, h: distance(point({x:0,y:0}),b), closed: false }
    const open = [first]
    nodes.set('0,0', first)
    // Raw graph length is not a bound on a corner-shortened emission. Optional
    // rounding keeps the node-count bound and checks the final emitted price.
    const maxLength = Math.min(retractTimeMs*1.1,input.maximumTimeMs??Infinity) * machine.rapidRate / 60_000
    for (let expanded = 0; open.length && expanded < 4096; expanded++) {
      let best = 0
      for(let i=1,bestF=open[0].cost+open[0].h;i<open.length;i++) {const f=open[i].cost+open[i].h;if(f<bestF){best=i;bestF=f}}
      const node = open.splice(best,1)[0], p = point(node)
      node.closed = true
      if(input.roundingToleranceMm===undefined&&node.cost+node.h>maxLength) break
      if(clear(p,b,lateral)) {
        const route: Point[] = [b]
        for(let cursor: Node | undefined=node;cursor;cursor=cursor.parent) route.push(point(cursor))
        route.reverse()
        const simplified: Point[] = [route[0]]
        for(let i=0;i<route.length-1;) {
          let next=route.length-1
          while(next>i+1&&!clear(route[i],route[next],lateral)) next--
          simplified.push(route[next]); i=next
        }
        const accepted=add([...simplified,to],'floor-hop')
        if(accepted||input.roundingToleranceMm===undefined)break
      }
      for(const dx of [-1,0,1]) for(const dy of [-1,0,1]) {
        if(!dx&&!dy) continue
        const x=node.x+dx,y=node.y+dy,key=`${x},${y}`
        let next=nodes.get(key)
        const q=point(next ?? {x,y})
        next ??= {x,y,cost:Infinity,h:distance(q,b),closed:false}
        const cost=node.cost+distance(p,q)
        if(next.closed||cost>=next.cost||(input.roundingToleranceMm===undefined&&cost+next.h>maxLength)||!clear(p,q,lateral)) continue
        next.cost=cost; next.parent=node
        if(!nodes.has(key)) {nodes.set(key,next);open.push(next)}
      }
    }
  }
  }
  }
  // An intermediate roof over just this corridor can be much lower than the
  // authored retract. Query its actual standing stock, never the finished part.
  const hit = (linkRuntime().gapIntrusion ?? linkRuntime().intrusion)(stock, segment({ ...from, z: lowZ }, { ...to, z: lowZ }), lateral)
  // Spec L3: the roof keeps the floor hop over the highest standing column; the
  // route proof decides whether a ball keeps its gap there. Only when it does
  // not is the full-gap roof tried (a lift no higher than the gap needs).
  const floorHop=linkRuntime().floorHop(machine)
  const body = linkRuntime().intrusion(stock,segment({ ...from, z: lowZ },{ ...to, z: lowZ }),actual)
  const roofs=hopsOverRawStock(cutter.kind==='ball'&&sideGap+margin>floorHop?[floorHop,sideGap+margin]:[floorHop],input.materialTopZ,hit.materialTopZ)
  for(const roofHop of roofs) {
    let roofZ = Math.max(lowZ, overMachinedSurface({...from,z:lowZ},{...to,z:lowZ},lateral.diameter)?-Infinity:unmachinedRoofZ(from,to,lateral.diameter), Number.isFinite(hit.materialTopZ)
      ? hit.materialTopZ + roofHop + linkRuntime().intrusionToleranceMm : -Infinity)
    if(body.intrusionMm>hit.intrusionMm) roofZ=Math.max(roofZ,lowZ+body.intrusionMm+floorHop+linkRuntime().intrusionToleranceMm)
    if (roofZ >= input.clearanceZ) break
    const before=candidates.length
    add(across(roofZ), 'floor-hop')
    if(candidates.length>before) break
  }
  }
  }
  }
  // L1/L5: family candidates can contain a full clearance retract. A label
  // must not give a rising route priority over a lower, faster proved hop.
  // A route that climbs above its ends is tagged as a hop and loses its
  // stay-down priority, unless it stays within one link hop of them: that is
  // the ladder's own skim over standing stock (parallel after roughing). A
  // flat stay-down still beats the skim (zigzag row-end stepover). The
  // arrival counts as an end only up to one link hop above the departure, so a
  // planned arrival standoff is not a climb (knob) but a raised entry is.
  const peak=(c:{moves:{z:number}[]})=>Math.max(-Infinity,...c.moves.map(m=>m.z))
  const hopMm=standoffMm('link_hop')+linkRuntime().intrusionToleranceMm
  const ends=Math.max(from.z,Math.min(to.z,from.z+hopMm))
  // Architect 11-18 (#1363's guard): a routed stay-down is never slower than the lift it replaces, that is any
  // other candidate that rises, or the retract. The hops over standing stock are found after the route, so the
  // guard runs here, once every candidate is in, and not when the route is found.
  const lift=Math.min(retractTimeMs,...candidates.filter(c=>!c.routed&&(c.kind!=='stay-down'||peak(c)>ends+1e-9)).map(c=>c.time))
  for(let i=candidates.length-1;i>=0;i--) if(candidates[i].routed&&candidates[i].time>lift) candidates.splice(i,1)
  // Tiers: a flat stay-down first, then the skim, then everything by time.
  const tier=new Map(candidates.map(c=>[c,c.kind!=='stay-down'?2:peak(c)<=ends+1e-9?0:peak(c)<=ends+hopMm?1:2]))
  for(const candidate of candidates) if(candidate.kind==='stay-down'&&peak(candidate)>ends+1e-9) candidate.kind='floor-hop'
  // L1/L2: a proved stay-down within the existing complete-retract time
  // allowance wins before a hop. Price its fed transitions and cutting suffix;
  // an over-budget corridor still lifts.
  candidates.sort((a,b)=>(tier.get(a)??2)-(tier.get(b)??2)||a.time-b.time)
  const best = candidates[0]

  if (!(best && best.time <= Math.min(retractTimeMs*1.1,input.maximumTimeMs??Infinity)))
    return descend({...fallback,fallbackReason:best||overBudget?'retract-faster':'no-proved-stay-down'})
  const result:NonCuttingLinkResult = { kind: best.kind, moves: best.moves, emittedTimeMs: best.travelTime,
    alternativeTimeMs: best.time, retractTimeMs, resumeEntryAt:best.resumeEntryAt }
  // Routed cuts retain their proved geometry; ordinary links keep main's refinement.
  return descend(best.routed ? result : refine(result))
}

/** Spec L3 / LK1: the floor hop is only for a floor this operation has cut. When the highest column under the
 *  corridor still stands at the operation's material top it is raw stock, and each roof hop keeps link_hop over it. */
function hopsOverRawStock(roofHops: number[], materialTopZ: number | undefined, highestColumnZ: number): number[] {
  if(materialTopZ===undefined||!Number.isFinite(highestColumnZ)||highestColumnZ<materialTopZ-linkRuntime().intrusionToleranceMm) return roofHops
  return roofHops.map(hop=>Math.max(hop,standoffMm('link_hop')))
}
