import { standoffMm } from './standoffs'
import { landingIntrusion } from './landingProof'
// WO-2: a link that climbs over a wall only because its ends sit against it.
// Alternatives step off the wall along a short feed the bare cutter proves
// sweeps nothing, take a low link with the full side gap, and feed back on.
// Every travel edge still goes through planNonCuttingLink. Shared by the
// Adaptive linker and the raster finish linker.
import type { IrMove } from './ir'
import { ballGapClear, planNonCuttingLink } from './nonCuttingLink'
import { wallTransitionLengthMm } from './linkPhase'
import { linkRuntime, type CutterSpec, type LinkMotionFacts, type StockBox, type StockField } from './runtime'

type Point = { x: number; y: number; z: number }
/** Largest radial engagement, as a share of the tool diameter, a side re-entry may feed into. */
export const ENTRY_SIDE_ENGAGEMENT = 0.1
const rapid = (p: Point): IrMove => ({ x:p.x,y:p.y,z:p.z, t: 'rapid', role: 'rapid', preserveLinkGeometry: true })

export interface DetachedLinkContext {
  stock: StockField
  cutter: CutterSpec
  machine: LinkMotionFacts
  /** Proof uncertainty added to the cutter on every side, mm. */
  margin: number
  materialTopZ?: number
  proofBounds?: StockBox
  materialBounds?: StockBox
  /** Adaptive proves its own roofs; finishing keeps the machined-surface rule. */
  allowLocalRoof: boolean
  acceptsCandidate?: (from: Point, route: readonly IrMove[]) => boolean
}

export function createDetachedLinks(ctx: DetachedLinkContext) {
  const { stock, cutter, machine, margin } = ctx
  const runtime = linkRuntime()
  const actual = { ...cutter, diameter: cutter.diameter + 2 * margin } as CutterSpec
  // Every proof here is Boolean: does the sweep stay within the runtime's
  // intrusion tolerance? runtime.clear answers exactly that, stopping at the
  // first rejecting column instead of measuring the worst intrusion.
  const sweep = (a: Point, b: Point) => ({ x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z })
  const sideGap = stock.cell <= .05 ? standoffMm('standing_stock') : Math.max(standoffMm('standing_stock'), runtime.floorHop(machine))
  const gapEnvelope: CutterSpec = { kind: 'flat', diameter: cutter.diameter + 2 * (sideGap + margin) }
  const leadFeed = machine.feeds?.leadInRate ?? machine.feedRate
  const inBox = (p: Point, r: number) => {
    const box = ctx.proofBounds
    return !box || !(p.x - r < box.minX || p.x + r > box.maxX || p.y - r < box.minY || p.y + r > box.maxY)
  }
  /** A flight endpoint keeps the full side gap at its actual height. */
  const gapPose = (p: Point) => {
    if (!inBox(p, gapEnvelope.diameter / 2)) return false
    return runtime.clear(stock, sweep(p, p), gapEnvelope) &&
      // Spec L3 option A: a ball keeps the gap in every direction.
      (cutter.kind !== 'ball' || ballGapClear(stock, sweep(p, p), cutter.diameter, sideGap + margin))
  }
  /** A fresh rapid landing needs the full envelope and cell uncertainty;
   * fine fields still represent cells, not continuous solids. A finishing landing
   * sits on the surface it machines, so the envelope is proved one pad above the
   * pose and the pose itself with the proof cutter: the rapid stops at the proved
   * height and the last pad is fed (proveRapidLandings), never rapided. */
  const pad = stock.cell + .01
  const poseCutter = stock.cell <= .05 ? cutter : actual
  const cutterPose = (p: Point) => ctx.allowLocalRoof
    ? inBox(p, actual.diameter / 2) && runtime.clear(stock, sweep(p, p), poseCutter)
    : inBox(p, cutter.diameter / 2 + pad) && runtime.clear(stock, sweep(p, p), poseCutter) &&
      landingIntrusion(stock, sweep({ ...p, z: p.z + pad }, { ...p, z: p.z + pad }), cutter) <= 0
  /** The pose `ok` accepts that a straight feed from `at` reaches with the
   *  bare cutter sweeping nothing (see `leg`), nearest `toward`. With
   *  `shortestFirst` the shortest distance that has one wins instead: the step
   *  is fed, so a shorter step is less time at feed. */
  const stepOff = (at: Point, toward: Point, distances: readonly number[], ok: (p: Point) => boolean, leg: (p: Point) => [Point, Point], shortestFirst = false, legCutter: CutterSpec = cutter): Point | null => {
    const options: Array<Point & { distance: number }> = []
    for (const distance of distances) for (let k = 0; k < 16; k++) {
      const angle = k * Math.PI / 8
      options.push({ x: at.x + distance * Math.cos(angle), y: at.y + distance * Math.sin(angle), z: at.z, distance })
    }
    options.sort((a, b) => (shortestFirst ? a.distance - b.distance : 0) ||
      Math.hypot(a.x - toward.x, a.y - toward.y) - Math.hypot(b.x - toward.x, b.y - toward.y))
    for (const { distance: _, ...p } of options) {
      const [a, b] = leg(p)
      if (ok(p) && runtime.clear(stock, sweep(a, b), legCutter) &&
        (!ctx.acceptsCandidate || ctx.acceptsCandidate(a, [{ ...b, t: 'feed' }]))) return p
    }
    return null
  }
  /** P1-B3: a wall step proved only with the bare cutter may still touch stock
   *  the field hides between columns. Without the proof margin it is not a
   *  link: it runs as a cut at the cutting feed and removes what it touches.
   *  A fine field (<= .05 mm, the side-gap split) proves the bare cutter. */
  const touching = (a: Point, m: IrMove): IrMove => {
    // A departure already occupies its first pose: prove from one margin on.
    const d = Math.hypot(m.x - a.x, m.y - a.y), t = m.linkPhase === 'departure' && d > 0 ? Math.min(1, margin / d) : 0
    const start = { x: a.x + (m.x - a.x) * t, y: a.y + (m.y - a.y) * t, z: a.z }
    return !ctx.allowLocalRoof || stock.cell <= .05 || runtime.clear(stock, sweep(start, m), actual) ? m
      : { ...m, role: 'cut', linkPhase: undefined, f: machine.feedRate }
  }
  // Retain the existing cutting re-entry separately from the arrival. The
  // non-cutting prefix is proved in full; no part of that entry earns stock
  // clearance for the preceding flight or arrival.
  const entryLeg = (to: Point) => (p: Point): [Point, Point] => {
    const d=Math.hypot(to.x-p.x,to.y-p.y),t=Math.max(0,1-.25/d)
    return [p,{x:p.x+(to.x-p.x)*t,y:p.y+(to.y-p.y)*t,z:to.z}]
  }
  const plan = (from: Point, on: Point, clearanceZ: number) => {
    const retract: IrMove[] = [rapid({ ...from, z: clearanceZ }), rapid({ ...on, z: clearanceZ }), rapid(on)]
    try {
      const route = planNonCuttingLink({ from, to: on, cutter, stock, machine, clearanceZ, materialTopZ: ctx.materialTopZ,
        proveLandingEnvelope:!ctx.allowLocalRoof,
        retract, retractTravelCount: 3, proofBounds: ctx.proofBounds, materialBounds: ctx.materialBounds,
        clearedArrival:cutterPose(on)?on:undefined,
        allowLocalRoof: ctx.allowLocalRoof, proofMarginMm: margin, minimumStockGapMm: machine.floorHopMm ?? standoffMm('cleared_floor'), acceptsCandidate: ctx.acceptsCandidate })
      return { kind: route.kind, moves: [...route.moves, ...retract.slice(route.resumeEntryAt)] }
    } catch { return null }
  }
  /** P1 D18: a cutting re-entry (the plan plunges at `to`) may instead be fed
   *  in sideways over its last short step when that step engages at most this
   *  share of the tool radially, proved with the cutter shrunk by that much.
   *  It is a lead-in cut at the lead-in feed, never a link. */
  const entryEngagement = ENTRY_SIDE_ENGAGEMENT * cutter.diameter
  const entryCutter: CutterSpec = { kind: cutter.kind, diameter: Math.max(.001, cutter.diameter - 2 * entryEngagement) } as CutterSpec
  /** Alternatives to a link that climbs over a wall and enters again: step off
   *  both walls and stay low, or descend clear of the wall beside the arrival
   *  and feed on. Each is proved; the caller keeps the fastest. With `entry`
   *  the arrival is a cutting re-entry, so the last step may be a bounded lead-in. */
  const detachedLinks = (from: Point, to: Point, clearanceZ: number, entry = false): IrMove[][] => {
    if (cutter.kind !== 'flat' && cutter.kind !== 'ball') return []
    const out: IrMove[][] = []
    // The bounded lead-in is a fallback: a step the bare cutter proves always wins first.
    const onStep = (at: Point, toward: Point, distances: readonly number[], ok: (p: Point) => boolean, shortestFirst: boolean) =>
      stepOff(at, toward, distances, ok, entryLeg(to), shortestFirst) ??
      (entry ? stepOff(at, toward, distances, ok, entryLeg(to), shortestFirst, entryCutter) : null)
    const approach = (from:Point,to:Point):IrMove[] => {
      const link=(p:Point):IrMove=>({...p,t:'feed',role:'link',linkPhase:'arrival',f:leadFeed,preserveLinkGeometry:true})
      // A coarse column can hide a thin finishing bite beside a row start.
      // Prove the padded cutter before calling this step non-cutting. A bounded
      // side entry remains a lead-in cut, at its entry feed, followed by the full row.
      if(entry && margin>0 && !runtime.clear(stock,sweep(from,to),actual) &&
        runtime.clear(stock,sweep(from,to),entryCutter))
        return [{...to,t:'feed',role:'lead_in',f:leadFeed,preserveLinkGeometry:true}]
      if(runtime.clear(stock,sweep(from,to),cutter))return [touching(from,link(to))]
      const [,stop]=entryLeg(to)(from)
      // Only a step the bare cutter could not prove feeds in whole as the lead-in.
      // It is a cut, not link geometry: the shared lead library rebuilds it as a straight lead.
      if(entry&&!runtime.clear(stock,sweep(from,stop),cutter))return [{...to,t:'feed',role:'lead_in',f:leadFeed}]
      return [touching(from,link(stop)),{...to,t:'feed',role:'lead_in',f:leadFeed,preserveLinkGeometry:true}]
    }
    // Spec L3 option A: a ball's gap holds below it too, so beside a sloping wall the
    // flight starts further out; longer steps stay inside the short wall transition.
    // Half a cell more: a column holds its centre top only, and the wall it hides can
    // stand that far past the last high centre (knob ff57 climb at 0.2 mm).
    const gapSteps = cutter.kind === 'ball'
      ? [sideGap + margin + stock.cell / 2 + .05, 2 * (sideGap + margin) + stock.cell, 3.3, 4.3].filter(d => d <= wallTransitionLengthMm(.05))
      : [sideGap + margin + .05, 2 * (sideGap + margin) + .1]
    // Nearest the far end first, then (WO-2 step 3) the shortest steps: both are
    // proved and priced; a shorter fed step can lose its low link.
    const tried: string[] = []
    for (const shortestFirst of [false, true]) {
      const off = stepOff(from, to, gapSteps, gapPose, p => [from, p], shortestFirst)
      const on = off && onStep(to, off, gapSteps, gapPose, shortestFirst)
      const key = off && on ? `${off.x},${off.y},${on.x},${on.y}` : ''
      if (!off || !on || tried.includes(key)) continue
      tried.push(key)
      const low = plan(off, on, clearanceZ)
      if (low && low.kind !== 'retract') out.push([touching(from,{ ...off, t: 'feed', role: 'link', linkPhase:'departure', f: leadFeed, preserveLinkGeometry:true }), ...low.moves, ...approach(on,to)])
    }
    const beside = onStep(to, from, [.3, .6, margin + sideGap + .05, 2 * (sideGap + margin) + .1], p=>cutterPose(p)&&gapPose(p), false)
    const over = beside && plan(from, beside, clearanceZ)
    if (over) out.push([...over.moves, ...approach(beside!,to)])
    return out
  }
  return { detachedLinks, cutterPose, plan }
}
