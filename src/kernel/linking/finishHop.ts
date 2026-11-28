// F1b (owner 11-18 knob finish quality seed; his tryout bar: "the rim staples GONE and the sides
// even - a continuous drape, not a lift-per-ring reclassified as a low hop"): the one finish
// stay-down rule's shared pieces, used by every finish linker (finishLinker3d for Scallop and
// Spiral, linkProgram for Parallel, Pencil, Waterline and Steep and Shallow) so all finishes share one rule.
//
// 1. The SURFACE RIDE. Where the tangent bridge (cuttingTransition) is refused, a transition
//    between neighbouring finish passes rides the part: the bare cutter follows the drop-cutter
//    heights along the straight line from the pass end to the next pass start, fed at cutting feed
//    (owner 11-13: bare-cutter routes are cuts). Never below the part (the samples are the cutter's
//    lowest heights there) and never below the lower pass end (a pass never goes below the op's
//    finish floor, so neither does the ride; over a dip or a gap it runs level, in air), never
//    taking more stock than the next pass's own first step.
// 2. The MICROHOP, only where real stock blocks the ride: up off the pass end by the
//    'finished_surface' standoff (about 0.127 mm) over the highest part or standing stock under
//    the line, across, down onto the next pass start, fed.
//    maxStayDownDeviationZ is the ridge limit of both; past it the planner's route stands.
// 3. A rapid that comes closer than the floor hop to standing stock is not a proved clearance
//    (Architect 11-18, benchmark full STEP twin move 1272): it is fed.
import type { IrMove } from './ir'
import { linkRuntime, type CutterSpec, type FinishedPartMesh, type LinkMotionFacts, type StockField } from './runtime'
import { partSweepClear } from './partSweep'
import { standoffMm } from './standoffs'
import { AREA_READ_SPREAD, resample, sequentialEngagement } from './cuttingTransition'

export interface HopPoint { x: number; y: number; z: number }

/** Neighbouring passes up to this far apart (or two stepovers and a cell) may microhop; farther is
 *  a real link. The acceptance oracle's I8 counts lifts between runs under 2 mm apart. */
export const HOP_REACH_MM = 2
/** The ride reaches farther, up to this many cutter diameters: where rows of different lengths
 *  meet a curved region edge, neighbouring row ends sit several mm apart along the rows (medallion
 *  2.7-5.5 mm), and a staple there is still a staple (owner 11-18). The ride is a cut proved like
 *  one; farther than this the planner's link is the honest route. */
export const RIDE_REACH_DIAMETERS = 2
/** Drop-cutter samples along a hop's straight line, mm. */
export const HOP_SAMPLE_MM = 0.1

export type FinishHopRefusal =
  /** The caller omitted the immutable part required to prove a finish ride. */
  | 'no-part'
  /** The continuous cutter/part sweep could not be certified. */
  | 'part'
  /** The passes are farther apart than the ride's reach, or than the microhop's where stock blocked the ride. */
  | 'far'
  /** The ground between rises more than maxStayDownDeviationZ above the higher end: a real ridge. */
  | 'rise'
  /** Neither the ride nor the microhop is proved: the ride would take more stock (depth or load per
   *  mm) than the next pass's own first stretch, and the microhop would come down into stock (a
   *  plunge) or cross it. */
  | 'bite'
  /** A microhop slower than the planner's route (Architect 11-18: a removed lift is a win only if
   *  nothing else gets worse). The ride is not held to the price: it removes a staple, which the owner's
   *  11-18 bar and his 11-14 order (quality before optimisation) put first; the whole-path cycle is
   *  reported instead. */
  | 'slower'
  /** A microhop that would cross higher than the planner's own route (the #1363 lane 11-19, plate
   *  Steep and Shallow: a 1.127 mm microhop where the planner's proved lift was 0.3 mm). */
  | 'higher'

export interface FinishHopInput {
  from: HopPoint
  /** The next pass's start. */
  to: HopPoint
  /** The next pass's second sample, when it has one: the stock its own first step takes. */
  next?: HopPoint
  /** The next pass's first stretch (about two cutter diameters, from its start), when the caller
   *  has it: the ride is held to its load per mm (removed area), not only its depth, the rule the
   *  bridge and the ring step use (#1363 lane 11-19: a ride at bite depth took a wider section). */
  nextStretch?: readonly HopPoint[]
  /** The leaving pass's own load per mm where it ends, read before it was cut, when the caller has it. */
  leavingAreaMm2?: number
  cutter: CutterSpec
  /** The stock the linker proves against, as cut so far (flushed). */
  stock: StockField
  /** Immutable part, independent of the stock already removed. Required to certify a ride. */
  part?: FinishedPartMesh
  motion: LinkMotionFacts
  stepover: number
  /** The hop's ridge limit (the policy's maxStayDownDeviationZ; default stepover). */
  maxDeviationZ: number
  /** The planner's route the hop must not be slower than (omit to skip the price check). */
  planned?: readonly IrMove[]
  /** The planner's own entry into a pass that starts in standing stock, when it has one: the point
   *  its ramp starts from, straight above the pass start, and the fed ramp from there. A microhop
   *  that cannot come down onto the pass start through air comes down onto that point instead, and
   *  the planner's ramp follows (Pencil after rough: the planner climbed 3.9 mm over corner rest to
   *  cross 1 mm and then fed back down to this same point). */
  entry?: { start: HopPoint; ramp: readonly IrMove[] }
}

/** The straight line's sample points (x0, y0, x1, y1, ...) the caller drops the cutter at, or
 *  undefined when the passes are too far apart to hop. */
/** The microhop's reach: two stepovers and a cell, at least HOP_REACH_MM. */
function hopReach(input: Pick<FinishHopInput, 'stepover' | 'stock'>): number {
  return Math.max(HOP_REACH_MM, 2 * input.stepover + input.stock.cell)
}

export function finishHopSamples(input: Pick<FinishHopInput, 'from' | 'to' | 'stepover' | 'stock' | 'cutter'>, spacing = HOP_SAMPLE_MM): Float64Array | undefined {
  const { from, to } = input
  const d = Math.hypot(to.x - from.x, to.y - from.y)
  if (d > Math.max(hopReach(input), RIDE_REACH_DIAMETERS * input.cutter.diameter)) return undefined
  const k = Math.max(1, Math.ceil(d / spacing)), xy = new Float64Array(2 * (k + 1))
  for (let j = 0; j <= k; j++) { xy[2 * j] = from.x + (to.x - from.x) * j / k; xy[2 * j + 1] = from.y + (to.y - from.y) * j / k }
  return xy
}

/** How a transition was made: along the part surface, or over real stock by the microhop. */
export type FinishHopKind = 'ride' | 'hop'

/** Ride samples that sit within this of the chord between their neighbours are dropped, mm. */
export const RIDE_SIMPLIFY_MM = 0.001

export type FinishHopResult =
  | { ok: true; kind: FinishHopKind; moves: IrMove[]; riseMm: number
      /** Set when the microhop came down onto the planner's ramp start: the caller emits this ramp,
       *  then the pass, instead of the pass from its start. */
      ramp?: readonly IrMove[] }
  | { ok: false; refusal: FinishHopRefusal }

/** Keeps the end points and every sample farther than RIDE_SIMPLIFY_MM from its chord. */
function simplifyRide(pts: HopPoint[], clear: (a: HopPoint, b: HopPoint) => boolean): HopPoint[] {
  if (pts.length <= 2) return pts
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1
  const stack: Array<[number, number]> = [[0, pts.length - 1]]
  while (stack.length) {
    const [i0, i1] = stack.pop()!, a = pts[i0], b = pts[i1]
    if (i1 - i0 <= 1) continue
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, len2 = dx * dx + dy * dy + dz * dz
    let worst = -1, at = -1
    for (let j = i0 + 1; j < i1; j++) {
      const p = pts[j], t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy + (p.z - a.z) * dz) / len2)) : 0
      const d = Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy, p.z - a.z - t * dz)
      if (d > worst) { worst = d; at = j }
    }
    if (worst <= RIDE_SIMPLIFY_MM && !clear(a, b)) at = (i0 + i1) >> 1
    else if (worst <= RIDE_SIMPLIFY_MM) continue
    keep[at] = 1; stack.push([i0, at], [at, i1])
  }
  return pts.filter((_, j) => keep[j])
}

/** The transition, given the cutter-location heights at `finishHopSamples` (NaN where nothing is
 *  under the cutter): the surface ride where it is proved, else the microhop; fed at cutting feed. */
export function finishFloorHopSync(input: FinishHopInput, xy: Float64Array | undefined, cl: ArrayLike<number> | undefined, partFallback = false): FinishHopResult {
  if (!xy || !cl) return { ok: false, refusal: 'far' }
  if (!input.part) return { ok: false, refusal: 'no-part' }
  const { from, to, cutter, stock, motion } = input
  const runtime = linkRuntime(), tol = runtime.intrusionToleranceMm, f = motion.feedRate
  const partClear = (a: HopPoint, b: HopPoint) => partSweepClear(input.part,
    { x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z }, cutter)
  const ends = Math.max(from.z, to.z), k = xy.length / 2 - 1
  // The ride's heights: the drop-cutter height (the cutter's lowest place on the part there), never
  // below the lower pass end; level over a gap where nothing of the part is under the cutter.
  const floor = Math.min(from.z, to.z), rideZ = (j: number) => Number.isFinite(cl[j]) ? Math.max(cl[j], floor) : floor
  let surface = ends
  for (let j = 1; j < k; j++) surface = Math.max(surface, rideZ(j))
  if (surface - ends > input.maxDeviationZ + 1e-9) return { ok: false, refusal: 'rise' }
  const first = input.next ? runtime.intrusion(stock, { x0: to.x, y0: to.y, z0: to.z, x1: input.next.x, y1: input.next.y, z1: input.next.z }, cutter).intrusionMm : 0
  const price = (moves: IrMove[]) => !input.planned || runtime.price(from, moves, motion) <= runtime.price(from, input.planned, motion)
  // Load per mm (#1363 lane 11-19): a transition takes no wider a cut than the next pass's own first
  // stretch, or the leaving pass's own, read the bridge's and the ring step's way. Off without a stretch.
  let areaLimit: number | undefined | null = null
  const withinLoad = (path: readonly HopPoint[]): boolean => {
    if (!input.nextStretch || input.nextStretch.length < 2) return true
    if (areaLimit === null) {
      const bite = sequentialEngagement(stock, cutter, resample(input.nextStretch), 0)
      areaLimit = bite ? Math.max(bite.worstAreaMm2, input.leavingAreaMm2 ?? 0) * (1 + AREA_READ_SPREAD) : undefined
    }
    if (areaLimit === undefined) return false
    const read = sequentialEngagement(stock, cutter, resample(path), 0)
    return !!read && read.worstAreaMm2 <= areaLimit
  }
  // 1. The ride.
  {
    const pts: HopPoint[] = [from]
    for (let j = 1; j < k; j++) pts.push({ x: xy[2 * j], y: xy[2 * j + 1], z: rideZ(j) })
    pts.push(to)
    const ride = simplifyRide(pts, partClear)
    const partProved = ride.slice(1).every((b, j) => partClear(ride[j], b))
    // Ask the common query driver to densify before spending a lift. No finite drop spacing
    // is a certificate: even the last, finest candidate must pass the continuous sweep.
    if (!partProved && !partFallback) return { ok: false, refusal: 'part' }
    let proved = partProved
    for (let j = 1; j < ride.length && proved; j++) {
      const a = ride[j - 1], b = ride[j]
      proved = runtime.intrusion(stock, { x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z }, cutter).intrusionMm <= first + tol
    }
    // Load per mm: no wider a cut than the next pass's own first stretch (or the leaving pass's).
    if (proved) proved = withinLoad(ride)
    if (proved) {
      const original = simplifyRide(pts, () => true)
      const changed = k !== Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / HOP_SAMPLE_MM)) ||
        ride.length !== original.length || ride.some((p, j) => p !== original[j])
      const moves: IrMove[] = ride.slice(1).map((p, j, all) => ({ x: p.x, y: p.y, z: p.z, t: 'feed', role: j === all.length - 1 ? 'lead_in' : 'lead_out', f,
        // Lead-outs are excluded from finish fitting; the final lead-in is a singleton before
        // the next pass's cuts. Explicitly retain changed geometry as well, without changing
        // serialization of rides that already passed the continuous proof.
        ...(changed ? { preserveLinkGeometry: true as const } : {}) }))
      return { ok: true, kind: 'ride', moves, riseMm: Math.max(0, surface - ends) }
    }
  }
  // 2. The microhop, only over the real stock that blocked the ride, and only between near passes.
  if (Math.hypot(to.x - from.x, to.y - from.y) > hopReach(input)) return { ok: false, refusal: 'far' }
  // The roof the real cutter meets along this line (Architect 11-19: its own shape at the step's own
  // footprint, not a flat cylinder that also sees a wall top beside the step): how far the cutter at
  // the higher end would sink into stock along the line. The crossing is proved below at the hop height.
  const ground = Math.max(surface, ends + Math.max(0, runtime.intrusion(stock, { x0: from.x, y0: from.y, z0: ends, x1: to.x, y1: to.y, z1: ends }, cutter).intrusionMm))
  // Past the ridge limit only because of the standing stock that blocked the ride: name that.
  if (ground - ends > input.maxDeviationZ + 1e-9) return { ok: false, refusal: 'bite' }
  let z = ground + standoffMm('finished_surface')
  // Straight down onto the pass start only through air: a pass that starts in standing stock is
  // entered by the planner's ramp, never by a plunge (Pencil after rough: a 1.1 mm drop into corner
  // rest put the load peak 3.6 -> 9.5 mm2 on the pass's first cut). The microhop then comes down
  // onto the ramp's start instead, over the stock on the way there by the same standoff, and down
  // through air; the planner's ramp follows.
  const airDown = (p: HopPoint, top: number) => runtime.intrusion(stock, { x0: p.x, y0: p.y, z0: top, x1: p.x, y1: p.y, z1: p.z }, cutter).intrusionMm <= tol
  let onto: HopPoint = to, ramp: readonly IrMove[] | undefined
  if (!airDown(to, z)) {
    const e = input.entry
    if (!e || !(e.start.z > to.z)) return { ok: false, refusal: 'bite' }
    const d = Math.hypot(e.start.x - from.x, e.start.y - from.y)
    if (d > hopReach(input)) return { ok: false, refusal: 'far' }
    let top = Math.max(z, e.start.z)
    for (let j = 0, n = Math.max(1, Math.ceil(d / HOP_SAMPLE_MM)); j <= n; j++) {
      const x = from.x + (e.start.x - from.x) * j / n, y = from.y + (e.start.y - from.y) * j / n
      const at = { x0: x, y0: y, z0: 0, x1: x, y1: y, z1: 0 }
      const roof = runtime.roofTopZ ? runtime.roofTopZ(stock, at, cutter.diameter)
        : runtime.intrusion(stock, at, { kind: 'flat', diameter: cutter.diameter }).materialTopZ
      if (Number.isFinite(roof)) top = Math.max(top, roof + standoffMm('finished_surface'))
    }
    if (top - standoffMm('finished_surface') - ends > input.maxDeviationZ + 1e-9) return { ok: false, refusal: 'bite' }
    z = top
    if (!airDown(e.start, z)) return { ok: false, refusal: 'bite' }
    onto = e.start; ramp = e.ramp
  }
  if (input.planned?.length && z > Math.max(...input.planned.map(m => m.z)) + 1e-9) return { ok: false, refusal: 'higher' }
  if (runtime.intrusion(stock, { x0: from.x, y0: from.y, z0: z, x1: onto.x, y1: onto.y, z1: z }, cutter).intrusionMm > tol) return { ok: false, refusal: 'bite' }
  const moves: IrMove[] = [
    { x: from.x, y: from.y, z, t: 'feed', role: 'lead_out', f },
    { x: onto.x, y: onto.y, z, t: 'feed', role: 'lead_out', f },
    ...(onto.z < z ? [{ x: onto.x, y: onto.y, z: onto.z, t: 'feed' as const, role: ramp ? 'link' as const : 'lead_in' as const, f }] : []),
  ]
  if (input.part && moves.some((b, j) => !partClear(j ? moves[j - 1] : from, b))) return { ok: false, refusal: 'part' }
  if (!price(ramp ? [...moves, ...ramp] : moves)) return { ok: false, refusal: 'slower' }
  return ramp ? { ok: true, kind: 'hop', moves, riseMm: z - ends, ramp } : { ok: true, kind: 'hop', moves, riseMm: z - ends }
}

/** The single query driver for async finish linkers and the batched synchronous planner.
 * Only failed part proofs ask for denser heights; at the bound the existing hop/lift stands. */
export function* finishHopQueries(input: FinishHopInput, initial?: { xy: Float64Array; cl: ArrayLike<number> }): Generator<Float64Array, FinishHopResult, ArrayLike<number>> {
  let xy = initial?.xy ?? finishHopSamples(input)
  if (!xy) return { ok: false, refusal: 'far' }
  if (!input.part) return { ok: false, refusal: 'no-part' }
  let cl = initial?.cl ?? (yield xy)
  for (let round = 0; round <= 4; round++) {
    const result = finishFloorHopSync(input, xy, cl, round === 4)
    if (result.ok || result.refusal !== 'part' || round === 4) return result
    xy = finishHopSamples(input, HOP_SAMPLE_MM / 4 ** (round + 1))!
    cl = yield xy
  }
  return { ok: false, refusal: 'part' }
}

/** The hop with an async drop-cutter sampler (xy pairs in, cutter-location z out). */
export async function finishFloorHop(input: FinishHopInput, sampler: (xy: Float64Array) => Promise<Float64Array>): Promise<FinishHopResult> {
  const queries = finishHopQueries(input)
  let step = queries.next()
  while (!step.done) step = queries.next(await sampler(step.value))
  return step.value
}

/** True when a rapid from `from` to `to` comes, sideways or downwards, closer than the floor hop
 *  to the stock (a stock model that keeps every stored top at or above the real stock). Straight
 *  up, away from the stock, needs no gap. */
export function rapidUnderFloorHop(from: HopPoint, to: HopPoint, cutter: CutterSpec, stock: StockField, motion: LinkMotionFacts): boolean {
  const runtime = linkRuntime(), gap = runtime.floorHop(motion)
  if (!(gap > 0) || !Number.isFinite(from.x)) return false
  if (to.x === from.x && to.y === from.y && to.z >= from.z) return false
  const sweep = { x0: from.x, y0: from.y, z0: from.z - gap, x1: to.x, y1: to.y, z1: to.z - gap }
  return runtime.intrusion(stock, sweep, cutter).intrusionMm > runtime.intrusionToleranceMm
}

/** A route with every rapid that comes closer than the floor hop to standing stock fed as a
 *  'link' at the cutting feed; other moves unchanged. `from` is where the route starts. */
export function feedRapidsNearStock(from: HopPoint, route: readonly IrMove[], cutter: CutterSpec, stock: StockField, motion: LinkMotionFacts): IrMove[] {
  let at = from
  return route.map(move => {
    const out: IrMove = move.t === 'rapid' && rapidUnderFloorHop(at, move, cutter, stock, motion)
      ? { ...move, t: 'feed', role: 'link', f: motion.feedRate } : move
    at = move
    return out
  })
}
