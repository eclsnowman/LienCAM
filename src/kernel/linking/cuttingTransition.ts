// Shared stay-down fed bridge between two cutting passes (owner 11-18, Architect YES for
// src/kernel/linking): "a three-dimensional lead between rings", like Pocket's smooth
// lead-out and tangent lead-in, staying down at cutting feed, with no engagement spike
// through the stair steps a rough left.
//
// One transition for every caller (Scallop/Parallel via buildLinkedPath, Waterline, Pocket,
// the adaptive final linker). Nothing here is per-operation: a caller hands its own stock.
//
// Shape: an XY biarc (tangentTransition) leaves the cut it ends along that cut's tangent and
// joins the next along its tangent. Each arc is split into short co-centric pieces so Z can
// change smoothly along it (helical pieces, true G2/G3 with Z): a smoothstep blend of the two
// end heights, raised to the surface wherever that stands higher, never descending steeper than
// the ramp angle. Every move is fed, a cutting lead-out then lead-in (owner 11-13: a link
// that cuts is a cut), so nothing here is travel and nothing can travel in stock.
//
// Proofs, all before any move is returned:
//  (a) part: every sample along the curve sits at or above the sampled surface (or the flat
//      floor at the lower end when no sampler is given);
//  (b) every piece is fed; there is no rapid;
//  (c) engagement: linkRuntime().intrusion of the real cutter against the stock as cut so far,
//      sampled along the curve, at or under the limit. Over it: lift Z along the curve, then a
//      wider arc (a longer bridge is the caller's: it hands another `to`), else refuse.
// A refusal is named; the caller falls back to the planner and counts it. Never a spike.
import type { IrMove } from './ir'
import { linkRuntime, type CutterSpec, type RasterStockState, type StockField } from './runtime'
import { tangentTransition, cutTangent } from './tangentTransition'

/** A pass end: where the transition leaves or joins a cut, and the cut's XY tangent there. */
export interface TransitionEnd { x: number; y: number; z: number; heading: { x: number; y: number } }

/** Lowest allowed tip Z at each (x, y) pair (x0,y0,x1,y1,...), one Z per point, deterministic. */
export type TransitionSurface = (xy: Float64Array) => Promise<Float64Array>
/** The same sampler answered synchronously (planner workers that cannot await mid-loop). */
export type TransitionSurfaceSync = (xy: Float64Array) => Float64Array

export interface CuttingTransitionInputSync {
  /** Leaves the cut that ends here, along its tangent. */
  from: TransitionEnd
  /** Joins the cut that starts here, along its tangent. */
  to: TransitionEnd
  cutter: CutterSpec
  /** The shared link stock (linkRuntime().stock(context, cutter)), as cut so far. The caller's own. */
  stock: StockField
  /** Optional drop sampler; none means a flat floor at the lower of the two ends. */
  surface?: TransitionSurfaceSync
  /** Cutting feed, mm/min, written on every move. */
  cutFeed: number
  /** Steepest descent along the curve, degrees from horizontal, in (0, 90). */
  rampAngleDeg: number
  /** Most the standing stock may reach into the cutter anywhere along the curve, mm. */
  engagementLimitMm: number
  /** Optional: most material the curve may remove per mm of path over any LOAD_WINDOW_MM of it,
   *  mm^2 (the acceptance oracle's load). A caller holds it to the cuts the curve joins. */
  areaLimitMm2?: number
  /** Optional: a curve over `areaLimitMm2` by at most this fraction is still cut, at its feed scaled
   *  by limit / area so it removes no more per minute than the cuts it joins. Tried only when no
   *  lift fits at full feed. Default 0. */
  areaFeedHeadroom?: number
  /** End/start tangent-distance ratio of the biarc; 1 keeps the symmetric bridge. */
  tangentRatio?: number
  /** Longest curve (XY length) worth bridging, mm. Default 10 cutter diameters. */
  maxLengthMm?: number
  /** Optional local copy of `stock` (readLocalStock) already read around the curve; read here if absent or short. */
  localStock?: RasterStockState
  /** Optional: told the local copy this call reads or reuses, so a second call on the same curve
   *  (nothing cut between) can pass it back as `localStock` instead of reading it again. */
  keepLocalStock?: (local: RasterStockState) => void
}

/** The async form: same input, the sampler may await (GeometryKernel.dropPoints). */
export type CuttingTransitionInput = Omit<CuttingTransitionInputSync, 'surface'> & { surface?: TransitionSurface }

/** Why no stay-down curve was proved; the caller falls back to the planner and counts it. */
export type CuttingTransitionRefusal =
  | 'no-heading'
  | 'unsupported-cutter'
  | 'no-tangent-curve'
  | 'too-long'
  | 'part'
  | 'ramp'
  | 'engagement'

export type CuttingTransitionResult =
  | { ok: true; moves: IrMove[]; worstEngagementMm: number; worstIndex: number; lengthMm: number; worstAreaMm2: number; feed: number }
  | { ok: false; refusal: CuttingTransitionRefusal; detail: string }

type P = { x: number; y: number; z: number }
/** Largest arc sweep per emitted piece: Z steps stay smooth and chords stay near the arc. */
const PIECE_SWEEP_RAD = Math.PI / 30
/** Largest XY length per emitted piece and per proof sample, mm. A load measured move by move
 * grows with move length, so pieces stay short, near a finish pass's own sample spacing. */
const PIECE_MM = 0.3
const SAMPLE_MM = 0.1
/** Z lifts tried along the curve, as fractions of the cutter radius, when the bite is too big. */
const LIFTS = [0, 0.05, 0.1, 0.2, 0.35, 0.5]

/** An XY piece of the biarc: from `a` to `b`, an arc about (cx, cy) or a line. */
type Piece = { a: { x: number; y: number }; b: { x: number; y: number }; arc?: { cx: number; cy: number; cw: boolean }; len: number }

/** The biarc as pieces, or 'too-long' when it is longer than `maxLength` (checked before any
 * piece is cut, so a degenerate curve never builds millions of pieces). */
function xyPieces(from: TransitionEnd, to: TransitionEnd, maxLength: number, tangentRatio = 1): Piece[] | 'too-long' | undefined {
  const a = { x: from.x, y: from.y, z: 0 }, b = { x: to.x, y: to.y, z: 0 }
  const curve = tangentTransition(a, b, from.heading, to.heading, tangentRatio)
  if (curve.length === 0) {
    // Collinear ends along a shared heading: a straight fed line is the tangent curve.
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy)
    const n = Math.hypot(from.heading.x, from.heading.y), m = Math.hypot(to.heading.x, to.heading.y)
    if (len < 1e-9 || !n || !m) return undefined
    const along = (dx * from.heading.x + dy * from.heading.y) / (len * n), same = (from.heading.x * to.heading.x + from.heading.y * to.heading.y) / (n * m)
    if (along < 1 - 1e-9 || same < 1 - 1e-9) return undefined
    return len > maxLength ? 'too-long' : split({ a, b, len })
  }
  // Each element's length first; the pieces only once the whole curve is known to be short enough.
  const elements: Piece[] = []
  let at: P = a, total = 0
  for (const move of curve) {
    let piece: Piece
    if (move.t === 'arc') {
      const cx = at.x + move.i!, cy = at.y + move.j!, r = Math.hypot(move.i!, move.j!), sign = move.cw ? -1 : 1
      let sweep = (Math.atan2(move.y - cy, move.x - cx) - Math.atan2(at.y - cy, at.x - cx)) * sign
      while (sweep <= 0) sweep += 2 * Math.PI
      piece = { a: at, b: move, arc: { cx, cy, cw: !!move.cw }, len: r * sweep }
      // A zero-radius arc has no direction to split along: not a curve this bridge can cut.
      if (!(r > 1e-9)) return undefined
    } else piece = { a: at, b: move, len: Math.hypot(move.x - at.x, move.y - at.y) }
    if (!Number.isFinite(piece.len)) return undefined
    total += piece.len
    if (total > maxLength) return 'too-long'
    elements.push(piece)
    at = move
  }
  const out: Piece[] = []
  for (const element of elements) for (const piece of split(element)) out.push(piece)
  return out
}

/** Splits one arc or line into pieces no longer than PIECE_MM and no wider than PIECE_SWEEP_RAD. */
function split(piece: Piece): Piece[] {
  if (!piece.arc) {
    const n = Math.max(1, Math.ceil(piece.len / PIECE_MM))
    return Array.from({ length: n }, (_, k) => ({
      a: lerp(piece.a, piece.b, k / n), b: k === n - 1 ? piece.b : lerp(piece.a, piece.b, (k + 1) / n), len: piece.len / n,
    }))
  }
  const { cx, cy, cw } = piece.arc, r = Math.hypot(piece.a.x - cx, piece.a.y - cy), sweep = piece.len / r, sign = cw ? -1 : 1
  const start = Math.atan2(piece.a.y - cy, piece.a.x - cx)
  const n = Math.max(1, Math.ceil(sweep / PIECE_SWEEP_RAD), Math.ceil(piece.len / PIECE_MM))
  const point = (k: number) => k === n ? piece.b : { x: cx + r * Math.cos(start + sign * sweep * k / n), y: cy + r * Math.sin(start + sign * sweep * k / n) }
  return Array.from({ length: n }, (_, k) => ({ a: k ? point(k) : piece.a, b: point(k + 1), arc: piece.arc, len: piece.len / n }))
}
const lerp = (a: { x: number; y: number }, b: { x: number; y: number }, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })

/** XY point at fraction t of one piece (on the arc for an arc piece). */
function pieceAt(p: Piece, t: number): { x: number; y: number } {
  if (!p.arc) return lerp(p.a, p.b, t)
  const { cx, cy, cw } = p.arc, r = Math.hypot(p.a.x - cx, p.a.y - cy), sign = cw ? -1 : 1
  const angle = Math.atan2(p.a.y - cy, p.a.x - cx) + sign * (p.len / r) * t
  return { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) }
}

const smooth = (t: number) => t * t * (3 - 2 * t)

type Sample = { piece: number; t: number; x: number; y: number; s: number }
/** The curve and its dense proof samples; XY only, so an async sampler can be asked up front. */
function curveSamples(from: TransitionEnd, to: TransitionEnd, maxLength: number, tangentRatio = 1): { pieces: Piece[]; samples: Sample[]; length: number; xy: Float64Array } | 'too-long' | undefined {
  const pieces = xyPieces(from, to, maxLength, tangentRatio)
  if (!pieces || pieces === 'too-long') return pieces
  const samples: Sample[] = []
  let s0 = 0
  for (const [k, p] of pieces.entries()) {
    const n = Math.max(1, Math.ceil(p.len / SAMPLE_MM))
    for (let j = k === 0 ? 0 : 1; j <= n; j++) {
      const q = pieceAt(p, j / n)
      samples.push({ piece: k, t: j / n, ...q, s: s0 + p.len * j / n })
    }
    s0 += p.len
  }
  const xy = new Float64Array(samples.length * 2)
  samples.forEach((q, k) => { xy[2 * k] = q.x; xy[2 * k + 1] = q.y })
  return { pieces, samples, length: s0, xy }
}

/** Async form: asks the sampler once for every proof sample, then runs the one synchronous body. */
export async function cuttingTransition(input: CuttingTransitionInput): Promise<CuttingTransitionResult> {
  const { surface, ...rest } = input
  if (!surface) return cuttingTransitionSync(rest)
  const curve = curveSamples(input.from, input.to, input.maxLengthMm ?? 10 * input.cutter.diameter, input.tangentRatio)
  if (!curve || curve === 'too-long') return cuttingTransitionSync(rest)
  const answered = await surface(curve.xy)
  return cuttingTransitionSync({ ...rest, surface: xy => {
    if (xy.length !== curve.xy.length || xy.some((v, k) => v !== curve.xy[k])) throw new Error('cuttingTransition: sampler asked for points it was not pre-sampled at')
    return answered
  } })
}

/** The one implementation. Every move fed (f = `cutFeed`); arcs in XY with Z changing along them.
 * Roles: 'lead_out' for the first half of the curve, 'lead_in' for the second (owner 11-18: "like
 * Pocket's smooth lead-out and tangent lead-in"). Both are cutting roles, posted at the operation's
 * own lead feeds. Not 'stepover': linkFinishProgram (Waterline) and the Pocket linker read that as
 * a travel candidate to re-prove, and the raster link census pins it as touching nothing. Not
 * 'cut': surface checks read every 'cut' as the tip on the surface, which a lifted bridge is not. */
export function cuttingTransitionSync(input: CuttingTransitionInputSync): CuttingTransitionResult {
  const { from, to, cutter, stock } = input
  if (!Math.hypot(from.heading.x, from.heading.y) || !Math.hypot(to.heading.x, to.heading.y))
    return { ok: false, refusal: 'no-heading', detail: 'a pass end has no tangent' }
  if (cutter.kind !== 'flat' && cutter.kind !== 'ball' && cutter.kind !== 'bull')
    return { ok: false, refusal: 'unsupported-cutter', detail: `the stock proof sweeps flat, ball and bull-nose cutters, not ${cutter.kind}` }
  const maxLength = input.maxLengthMm ?? 10 * cutter.diameter
  const curve = curveSamples(from, to, maxLength, input.tangentRatio)
  if (!curve) return { ok: false, refusal: 'no-tangent-curve', detail: 'no biarc joins the two pass tangents' }
  if (curve === 'too-long') return { ok: false, refusal: 'too-long', detail: `the tangent curve is over ${maxLength.toFixed(2)} mm` }
  const { pieces, samples, length, xy } = curve
  const floorZ = Math.min(from.z, to.z)
  const surface = input.surface ? input.surface(xy) : new Float64Array(samples.length).fill(floorZ)
  if (surface.length !== samples.length) throw new Error('cuttingTransition: the surface sampler must answer one Z per point')
  // A sample the drop sampler cannot answer (off the model, a miss) proves nothing: refuse.
  for (let k = 1; k < samples.length - 1; k++) if (!Number.isFinite(surface[k]))
    return { ok: false, refusal: 'part', detail: `the surface could not be read at (${samples[k].x.toFixed(2)}, ${samples[k].y.toFixed(2)})` }
  // The ends are the passes' own samples: hold them exactly, the surface may read a hair above.
  const rampTan = Math.tan(input.rampAngleDeg * Math.PI / 180)
  if (!(rampTan > 0) || !Number.isFinite(rampTan)) throw new Error(`cuttingTransition: ramp angle ${input.rampAngleDeg} outside (0, 90)`)

  const radius = cutter.diameter / 2
  let worst: { lift: number; engagement: number; area: number } | undefined
  const areaLimit = input.areaLimitMm2 ?? Infinity, stopArea = areaLimit * (1 + (input.areaFeedHeadroom ?? 0))
  const read = new Set<string>()
  // The first lift that fits only at a scaled feed, kept in case no lift fits at full feed.
  let scaled: { zb: number[]; engagement: number; area: number; worstIndex: number } | undefined
  const emit = (zb: number[], feed: number, engagement: number, area: number, worstIndex: number): CuttingTransitionResult => {
    let at: P = { x: from.x, y: from.y, z: from.z }, walked = 0
    const moves: IrMove[] = pieces.map((p, k) => {
      const role = walked < length / 2 - 1e-9 ? 'lead_out' as const : 'lead_in' as const
      walked += p.len
      const end = k === last - 1 ? { x: to.x, y: to.y, z: to.z } : { ...p.b, z: zb[k + 1] }
      const move: IrMove = p.arc
        ? { t: 'arc', ...end, i: p.arc.cx - at.x, j: p.arc.cy - at.y, cw: p.arc.cw, f: feed, role }
        : { t: 'feed', ...end, f: feed, role }
      at = end
      return move
    })
    return { ok: true, moves, worstEngagementMm: engagement, worstIndex, lengthMm: length, worstAreaMm2: area, feed }
  }
  // One local read of the stock around the curve, replayed afresh for each lift tried.
  const local = input.localStock && covers(input.localStock, samples, cutter) ? input.localStock : readLocalStock(stock, cutter, samples.map(q => ({ x: q.x, y: q.y, z: Math.min(from.z, to.z) })), true)
  if (!local) return { ok: false, refusal: 'too-long', detail: 'the curve is too large to read its stock locally' }
  input.keepLocalStock?.(local)
  // Piece boundaries in sample index; Z is linear in arc length along each emitted piece.
  const bound = [0]
  samples.forEach((q, k) => { if (q.t === 1) bound.push(k) })
  const last = pieces.length
  let refusedFor: 'part' | 'ramp' | undefined
  // Between proof samples an arc bends away from the chord its surface was read on: a surface of
  // slope g read along an arc of radius r can stand up to g h^2 / (8 r) over the straight-in-Z run
  // between samples h apart. Each piece clears its samples by that much.
  const margin = pieces.map((p, b) => {
    if (!p.arc) return 0
    const r = Math.hypot(p.a.x - p.arc.cx, p.a.y - p.arc.cy)
    let slope = 0
    for (let j = bound[b] + 1; j <= bound[b + 1]; j++) slope = Math.max(slope, Math.abs(surface[j] - surface[j - 1]) / Math.max(1e-9, samples[j].s - samples[j - 1].s))
    const h = p.len / Math.max(1, bound[b + 1] - bound[b])
    return slope * h * h / (8 * r)
  })
  for (const liftFraction of LIFTS) {
    const lift = liftFraction * radius
    // Z at each piece boundary: the blend, raised to the surface, plus a lift that is zero at
    // both ends. The ends are the passes' own samples and are held exactly.
    const zb = bound.map((k, b) => {
      if (b === 0) return from.z
      if (b === last) return to.z
      const t = samples[k].s / length
      // Bull transitions now reach this proof through the shared pass replay.
      // Their surface-following joints need both adjoining arc sag allowances;
      // interior-only raising otherwise falsely refuses a clear sloping bridge.
      // Retain the existing flat/ball profiles in this bull support change.
      const clearance = cutter.kind === 'bull' ? Math.max(margin[b - 1] ?? 0, margin[b] ?? 0) : 0
      return Math.max(from.z + (to.z - from.z) * smooth(t), surface[k] + clearance)
    })
    // Lift along the curve when the bite is too big: a bump that is zero at both ends. On a
    // climb (or a descent) the lifted curve stays monotone: it climbs sooner (descends later)
    // instead of rising over the higher end and dropping back.
    if (lift > 0) {
      const lifted = zb.map((v, b) => v + lift * Math.sin(Math.PI * samples[bound[b]].s / length))
      if (to.z > from.z) for (let b = 1; b < last; b++) zb[b] = Math.max(zb[b], Math.min(Math.max(lifted[b], zb[b - 1]), Math.max(to.z, zb[b])))
      else if (to.z < from.z) for (let b = last - 1; b > 0; b--) zb[b] = Math.max(zb[b], Math.min(Math.max(lifted[b], zb[b + 1]), Math.max(from.z, zb[b])))
      else for (let b = 1; b < last; b++) zb[b] = lifted[b]
    }
    // (a) part: raise a piece's free ends until its straight-in-Z run clears every sample under it.
    for (let round = 0; round < 3; round++) for (let p = 0; p < last; p++) {
      const k0 = bound[p], k1 = bound[p + 1], free0 = p > 0, free1 = p + 1 < last
      let need0 = 0, need1 = 0, need = 0
      for (let j = k0 + 1; j < k1; j++) {
        const t = (samples[j].s - samples[k0].s) / pieces[p].len, deficit = surface[j] + margin[p] - (zb[p] + (zb[p + 1] - zb[p]) * t)
        if (deficit <= 0) continue
        need = Math.max(need, deficit); need0 = Math.max(need0, deficit / (1 - t)); need1 = Math.max(need1, deficit / t)
      }
      if (need <= 0) continue
      if (free0 && free1) { zb[p] += need; zb[p + 1] += need } else if (free1) zb[p + 1] += need1; else if (free0) zb[p] += need0
    }
    const z = samples.map((q, k) => {
      const p = q.piece, k0 = bound[p]
      return k === k0 ? zb[p] : zb[p] + (zb[p + 1] - zb[p]) * (q.s - samples[k0].s) / pieces[p].len
    })
    if (z.some((v, k) => k > 0 && k < z.length - 1 && v < surface[k] + margin[samples[k].piece] - 1e-9)) { refusedFor ??= 'part'; continue }
    // Descent within the ramp angle, piece by piece (Z is linear along each).
    if (zb.some((v, p) => p > 0 && zb[p - 1] - v > rampTan * pieces[p - 1].len + 1e-9)) { refusedFor ??= 'ramp'; continue }
    // (c) engagement of the real cutter against the stock as cut so far, step by step along the
    // curve, each step meeting only what the earlier ones left. The caller reads its pass the same
    // way (sequentialEngagement on a path resampled to ENGAGEMENT_STEP_MM).
    // A lift the climb or descent caps back to a curve already read reads the same: skip it.
    const key = zb.join(',')
    if (read.has(key)) continue
    read.add(key)
    const path = resample(samples.map((q, k) => ({ x: q.x, y: q.y, z: z[k] })))
    // The area alone first, on the same copy (no stock field to build): over the most it may take,
    // the try is refused before its depth is read.
    if (stopArea < Infinity && path.length >= 2 && covers(local, path, cutter)) {
      const area = areaOnly(local, cutter, path, stopArea)
      if (area > stopArea) {
        // Its depth was not read: it names the closest try only when no try was read in full.
        worst ??= { lift, engagement: NaN, area }
        continue
      }
    }
    const walk = path.length >= 2 ? engagementWalk(stock, cutter, path, 0, local) : undefined
    if (path.length >= 2 && !walk) return { ok: false, refusal: 'too-long', detail: 'the curve is too large to read its stock locally' }
    // Read step by step, stopping once over a limit (the try is refused whatever the rest reads;
    // a refusal then names the bite read so far).
    let bite = { worstMm: 0, worstIndex: -1, worstAreaMm2: 0 }
    if (walk) for (let m = 1; m < path.length; m++) {
      bite = walk(m)
      if (bite.worstMm > input.engagementLimitMm || bite.worstAreaMm2 > stopArea) break
    }
    const engagement = bite.worstMm
    let worstIndex = -1
    if (bite.worstIndex > 0) { const s = bite.worstIndex * ENGAGEMENT_STEP_MM; worstIndex = Math.max(0, samples.findIndex(q => q.s >= s - 1e-9)); worstIndex = samples[worstIndex]?.piece ?? -1 }
    const area = bite.worstAreaMm2
    // The least excess over either limit, as a fraction of it, names the closest try.
    const excess = (e: number, a: number) => Math.max(e / input.engagementLimitMm, a / areaLimit)
    if (!worst || Number.isNaN(worst.engagement) || excess(engagement, area) < excess(worst.engagement, worst.area)) worst = { lift, engagement, area }
    if (engagement > input.engagementLimitMm) continue
    if (area > areaLimit) {
      if (!scaled && area <= areaLimit * (1 + (input.areaFeedHeadroom ?? 0))) scaled = { zb: [...zb], engagement, area, worstIndex }
      continue
    }
    return emit(zb, input.cutFeed, engagement, area, worstIndex)
  }
  if (scaled) return emit(scaled.zb, input.cutFeed * areaLimit / scaled.area, scaled.engagement, scaled.area, scaled.worstIndex)
  return worst
    ? { ok: false, refusal: 'engagement', detail: `least bite ${Number.isNaN(worst.engagement) ? '(depth not read)' : `${worst.engagement.toFixed(3)} mm`} and ${worst.area.toFixed(2)} mm2 per mm (lift ${worst.lift.toFixed(2)} mm) is over the ${input.engagementLimitMm.toFixed(3)} mm${input.areaLimitMm2 === undefined ? '' : ` or ${input.areaLimitMm2.toFixed(2)} mm2`} limit` }
    : refusedFor === 'part'
      ? { ok: false, refusal: 'part', detail: 'no curve height kept every sample at or above the surface' }
      : { ok: false, refusal: 'ramp', detail: `no lift kept the descent within ${input.rampAngleDeg} degrees` }
}

/** Step along a path at which engagement is read, for the bridge and for the pass it is held to. */
export const ENGAGEMENT_STEP_MM = 0.2

/** The path through the same points, resampled at ENGAGEMENT_STEP_MM of XY length (Z linear). */
export function resample(path: readonly P[]): P[] {
  if (path.length < 2) return [...path]
  const out: P[] = [path[0]]
  let carry = 0
  for (let k = 1; k < path.length; k++) {
    const a = path[k - 1], b = path[k], len = Math.hypot(b.x - a.x, b.y - a.y)
    let d = ENGAGEMENT_STEP_MM - carry
    while (d < len - 1e-9) { const t = d / len; out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }); d += ENGAGEMENT_STEP_MM }
    carry = len - (d - ENGAGEMENT_STEP_MM)
    if (carry >= ENGAGEMENT_STEP_MM - 1e-9) carry = 0
  }
  const last = path[path.length - 1], end = out[out.length - 1]
  if (end.x !== last.x || end.y !== last.y || end.z !== last.z) out.push(last)
  return out
}

/** Most local columns read for one engagement measurement. */
const LOCAL_COLUMNS = 250_000

/**
 * The bite of the real cutter along a path, the way the cut takes it: before each step, how deep
 * the standing stock reaches into the cutter swept along it; then that step is removed, so a
 * step only meets what its own earlier steps left. Read on a local copy of the stock around the
 * path (each column's top is the highest standing top within a column's half-diagonal of its
 * centre, so the copy never stands lower than the stock), and the shared stock is never changed.
 * The cutter is first removed where it stands at the path's start (it got there by cutting), and
 * the first `warmup` steps are removed without being counted (a stretch cut into from before it).
 * Undefined when the path's surroundings are too large to copy.
 */
export function sequentialEngagement(stock: StockField, cutter: CutterSpec, path: readonly P[], warmup = 0, local?: RasterStockState): { worstMm: number; worstIndex: number; worstAreaMm2: number } | undefined {
  if (path.length < 2 + warmup) return { worstMm: 0, worstIndex: -1, worstAreaMm2: 0 }
  return engagementWalk(stock, cutter, path, warmup, local)?.(path.length - 1)
}

/**
 * `sequentialEngagement` read step by step: `upTo(m)` is the bite of `path[0..m]`, and `upTo(m, to)`
 * the bite of `path[0..m]` then `to`, walking on from where the last call stopped (calls must not go back).
 * `pre`, when given, is cut first and never counted (a stretch the cut took before this path). One walk serves every prefix of
 * one path, so a caller trying longer and longer stretches of the same path reads each step once.
 */
export function engagementWalk(stock: StockField, cutter: CutterSpec, path: readonly P[], warmup = 0, local?: RasterStockState, pre: readonly P[] = []): ((upTo: number, to?: P) => { worstMm: number; worstIndex: number; worstAreaMm2: number }) | undefined {
  const copy = local && covers(local, [...pre, ...path], cutter) ? local : readLocalStock(stock, cutter, [...path, ...pre])
  if (!copy) return undefined
  const runtime = linkRuntime()
  const field = runtime.stock({ remaining: copy }, cutter)
  if (!field) return undefined
  const area = removedArea(copy, cutter)
  // Cut before the path and not counted: `pre`, swept in order.
  for (let q = 1; q < pre.length; q++) {
    runtime.remove(field, { x0: pre[q - 1].x, y0: pre[q - 1].y, z0: pre[q - 1].z, x1: pre[q].x, y1: pre[q].y, z1: pre[q].z }, cutter)
    area.cut(pre[q - 1], pre[q], true)
  }
  let worstMm = 0, worstIndex = -1, k = 1
  runtime.remove(field, { x0: path[0].x, y0: path[0].y, z0: path[0].z, x1: path[0].x, y1: path[0].y, z1: path[0].z }, cutter)
  area.cut(path[0], path[0], true)
  // The removed area per mm over the last LOAD_WINDOW_MM of the path (warmup steps included, so a
  // window that runs into the counted stretch reads the cut before it), worst over windows that end
  // in the counted stretch.
  const steps: { len: number; vol: number }[] = []
  let first = 0, windowLength = 0, windowVolume = 0, worstAreaMm2 = 0
  const windowWith = (len: number, vol: number): number => {
    let L = windowLength + len, V = windowVolume + vol, f = first
    while (f < steps.length && L - steps[f].len >= LOAD_WINDOW_MM - 1e-9) { L -= steps[f].len; V -= steps[f].vol; f++ }
    return L >= LOAD_WINDOW_MM - 1e-9 || f === 0 ? (L > 0 ? V / L : 0) : 0
  }
  return (upTo, to) => {
    if (upTo < k - 1) throw new Error('engagementWalk: a walk cannot go back')
    for (; k <= Math.min(upTo, path.length - 1); k++) {
      const move = { x0: path[k - 1].x, y0: path[k - 1].y, z0: path[k - 1].z, x1: path[k].x, y1: path[k].y, z1: path[k].z }
      if (k > warmup) {
        const hit = runtime.intrusion(field, move, cutter)
        const depth = Number.isFinite(hit.intrusionMm) ? Math.max(0, hit.intrusionMm) : 0
        if (depth > worstMm) { worstMm = depth; worstIndex = k }
      }
      runtime.remove(field, move, cutter)
      const len = Math.hypot(move.x1 - move.x0, move.y1 - move.y0, move.z1 - move.z0), vol = area.cut(path[k - 1], path[k], true)
      if (k > warmup) worstAreaMm2 = Math.max(worstAreaMm2, windowWith(len, vol))
      steps.push({ len, vol }); windowLength += len; windowVolume += vol
      while (first < steps.length && windowLength - steps[first].len >= LOAD_WINDOW_MM - 1e-9) { windowLength -= steps[first].len; windowVolume -= steps[first].vol; first++ }
    }
    // A path that ends at `to` after path[upTo]: its last step read, not removed (the walk goes on
    // along `path`, which never took it).
    if (to && upTo + 1 > warmup) {
      const from = path[upTo], hit = runtime.intrusion(field, { x0: from.x, y0: from.y, z0: from.z, x1: to.x, y1: to.y, z1: to.z }, cutter)
      const depth = Number.isFinite(hit.intrusionMm) ? Math.max(0, hit.intrusionMm) : 0
      const tail = windowWith(Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z), area.cut(from, to, false))
      return { worstMm: Math.max(worstMm, depth), worstIndex: depth > worstMm ? upTo + 1 : worstIndex, worstAreaMm2: Math.max(worstAreaMm2, tail) }
    }
    return { worstMm, worstIndex, worstAreaMm2 }
  }
}

/** engagementWalk's worstAreaMm2 for a whole path (no warmup, nothing before it) on this copy,
 *  without the depth read: stops once it is over `stopAbove` (then answers that much or more). */
function areaOnly(copy: RasterStockState, cutter: CutterSpec, path: readonly P[], stopAbove: number): number {
  const area = removedArea(copy, cutter)
  area.cut(path[0], path[0], true)
  const steps: { len: number; vol: number }[] = []
  let first = 0, windowLength = 0, windowVolume = 0, worst = 0
  for (let k = 1; k < path.length; k++) {
    const a = path[k - 1], b = path[k], len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), vol = area.cut(a, b, true)
    let L = windowLength + len, V = windowVolume + vol, f = first
    while (f < steps.length && L - steps[f].len >= LOAD_WINDOW_MM - 1e-9) { L -= steps[f].len; V -= steps[f].vol; f++ }
    worst = Math.max(worst, L >= LOAD_WINDOW_MM - 1e-9 || f === 0 ? (L > 0 ? V / L : 0) : 0)
    if (worst > stopAbove) return worst
    steps.push({ len, vol }); windowLength += len; windowVolume += vol
    while (first < steps.length && windowLength - steps[first].len >= LOAD_WINDOW_MM - 1e-9) { windowLength -= steps[first].len; windowVolume -= steps[first].vol; first++ }
  }
  return worst
}

/** Length of path the removed area per mm is averaged over: the acceptance oracle's 1 mm load window */
export const LOAD_WINDOW_MM = 1
/** How much one cut's removed area per mm reads apart at different headings across the column
 *  grid (measured 1.3% at 0.25 mm columns, 0.1% at 0.1 mm): a bridge read at its own heading is
 *  held to a ring read at another within this fraction, never more. */
export const AREA_READ_SPREAD = 0.02

/**
 * The material a flat, ball or bull cutter removes from a local copy's column tops, step by step, as the
 * acceptance oracle reads load (removed volume per mm of path). Each column within the cutter's
 * reach of the step is cut to the cutter's underside where the step passes nearest it. Columns at
 * the copy's floor hold nothing. `apply` false reads a step without cutting it.
 */
function removedArea(copy: RasterStockState, cutter: CutterSpec): { cut(a: P, b: P, apply: boolean): number } {
  const tops = copy.topZ.slice(), { nx, ny, resolutionMm: cell, bottomZ } = copy, { minX, minY } = copy.bounds
  const R = cutter.diameter / 2, R2 = R * R, ball = cutter.kind === 'ball', cellArea = cell * cell
  // A bull: flat core to R - c, then the corner torus (the stock sweep's profile, cutterProfile.ts).
  const c = cutter.kind === 'bull' ? Math.min(cutter.cornerRadius, R) : 0, core = R - c
  const rise = (d2: number) => ball ? R - Math.sqrt(R2 - d2) : c > 0 && d2 > core * core ? c - Math.sqrt(Math.max(0, c * c - (Math.sqrt(d2) - core) ** 2)) : 0
  return { cut(a, b, apply) {
    const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy
    const i0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - R - minX) / cell)), i1 = Math.min(nx - 1, Math.floor((Math.max(a.x, b.x) + R - minX) / cell))
    const j0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - R - minY) / cell)), j1 = Math.min(ny - 1, Math.floor((Math.max(a.y, b.y) + R - minY) / cell))
    let volume = 0
    for (let j = j0; j <= j1; j++) {
      const y = minY + (j + 0.5) * cell
      for (let i = i0; i <= i1; i++) {
        const c = j * nx + i, top = tops[c]
        if (!(top > bottomZ)) continue
        const x = minX + (i + 0.5) * cell
        const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2)) : 0
        const ex = x - a.x - t * dx, ey = y - a.y - t * dy, d2 = ex * ex + ey * ey
        if (d2 > R2) continue
        const under = Math.max(bottomZ, a.z + (b.z - a.z) * t + rise(d2))
        if (top <= under) continue
        volume += (top - under) * cellArea
        if (apply) tops[c] = under
      }
    }
    return volume
  } }
}

const padOf = (stock: { cell: number } | { resolutionMm: number }, cutter: CutterSpec) =>
  cutter.diameter / 2 + 2 * ('cell' in stock ? (stock.cell > 0 ? stock.cell : 0.1) : stock.resolutionMm)
/** Corridor copies: per column, 2 = on the polyline it was read along, 1 = read, 0 = not read. */
const corridors = new WeakMap<RasterStockState, Uint8Array>()
/** Whether a local copy holds every column a cutter on this path can reach. */
export function covers(local: RasterStockState, path: readonly { x: number; y: number }[], cutter: CutterSpec): boolean {
  const pad = padOf(local, cutter) - local.resolutionMm, b = local.bounds
  if (!path.every(p => p.x - pad >= b.minX && p.x + pad <= b.maxX && p.y - pad >= b.minY && p.y + pad <= b.maxY)) return false
  const mask = corridors.get(local)
  if (!mask) return true
  const cell = local.resolutionMm
  return path.every(p => mask[Math.floor((p.y - b.minY) / cell) * local.nx + Math.floor((p.x - b.minX) / cell)] === 2)
}

/**
 * A local copy of the stock around some points (padded by the cutter radius and two cells), to
 * replay cuts on without touching the shared stock. Each column's top is the highest standing
 * top within a column's half-diagonal of its centre, so the copy never stands lower than the
 * stock. Undefined when the surroundings are too large to copy. Read once and reuse it for every
 * measurement around the same points (each measurement replays on its own field built from it).
 */
export function readLocalStock(stock: StockField, cutter: CutterSpec, points: readonly P[], corridor = false): RasterStockState | undefined {
  const runtime = linkRuntime(), cell = stock.cell > 0 ? stock.cell : 0.1, pad = padOf(stock, cutter)
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, minZ = Infinity
  for (const p of points) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); minZ = Math.min(minZ, p.z) }
  // On the stock's own column lattice where it has one (Architect 11-18): the copy's columns are
  // the stock's columns, so every copy of any stretch, try or twin holds the same tops wherever
  // they overlap, and each reads exactly the one column centred under it. Otherwise each column
  // reads the highest top within its half-diagonal, so the copy never stands lower than the stock.
  const ox = stock.originX, oy = stock.originY, lattice = stock.cell > 0 && Number.isFinite(ox) && Number.isFinite(oy)
  if (lattice) { minX = ox! + Math.floor((minX - pad - ox!) / cell) * cell; minY = oy! + Math.floor((minY - pad - oy!) / cell) * cell }
  else { minX -= pad; minY -= pad }
  maxX += pad; maxY += pad
  const nx = Math.ceil((maxX - minX) / cell), ny = Math.ceil((maxY - minY) / cell)
  if (!(nx > 0 && ny > 0) || nx * ny > LOCAL_COLUMNS) return undefined
  const topZ = new Float32Array(nx * ny), probe = lattice ? cell / 2 : cell * Math.SQRT2 * 1.001
  // A corridor copy reads only the columns within reach of the polyline through `points` (a cutter
  // standing on it reaches no farther than `pad`); `covers` then accepts only paths on that polyline.
  const mask = corridor ? corridorMask(points, minX, minY, nx, ny, cell, pad + 2 * cell) : undefined
  let lowest = minZ, highest = -Infinity
  // One bulk read of the window where the runtime offers it; the same answer column by column otherwise.
  const bulk = runtime.readTops?.(stock, { minX, minY, nx, ny, cell }, probe, mask)
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (mask && !mask[j * nx + i]) { topZ[j * nx + i] = NaN; continue }
    const x = minX + (i + 0.5) * cell, y = minY + (j + 0.5) * cell, at = { x0: x, y0: y, z0: minZ, x1: x, y1: y, z1: minZ }
    const top = bulk ? bulk[j * nx + i] : runtime.roofTopZ ? runtime.roofTopZ(stock, at, probe) : runtime.intrusion(stock, at, { kind: 'flat', diameter: probe }).materialTopZ
    topZ[j * nx + i] = Number.isFinite(top) ? top : NaN
    if (Number.isFinite(top)) { lowest = Math.min(lowest, top); highest = Math.max(highest, top) }
  }
  const bottomZ = lowest - 1
  for (let k = 0; k < topZ.length; k++) if (Number.isNaN(topZ[k])) topZ[k] = bottomZ
  const local = { bounds: { minX, minY, minZ: bottomZ, maxX: minX + nx * cell, maxY: minY + ny * cell, maxZ: Math.max(highest, bottomZ) }, nx, ny, resolutionMm: cell, topZ, bottomZ }
  if (mask) corridors.set(local, mask)
  return local
}

/**
 * Columns within 0.75 cell of the polyline (2), and every column within `reach` of it (1, a few
 * more past it). Reach is marked by discs centred on the polyline no more than `s` of arc apart,
 * of radius reach + s/2: every point of the polyline lies within s/2 of a centre.
 */
function corridorMask(points: readonly P[], minX: number, minY: number, nx: number, ny: number, cell: number, reach: number): Uint8Array {
  const mask = new Uint8Array(nx * ny), on = 0.75 * cell, s = Math.max(cell, reach / 4), disc = reach + s / 2
  const mark = (x0: number, y0: number, x1: number, y1: number, pad: number, test: (x: number, y: number) => boolean, value: number) => {
    const i0 = Math.max(0, Math.floor((Math.min(x0, x1) - pad - minX) / cell)), i1 = Math.min(nx - 1, Math.floor((Math.max(x0, x1) + pad - minX) / cell))
    const j0 = Math.max(0, Math.floor((Math.min(y0, y1) - pad - minY) / cell)), j1 = Math.min(ny - 1, Math.floor((Math.max(y0, y1) + pad - minY) / cell))
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * nx + i
      if (mask[k] < value && test(minX + (i + 0.5) * cell, minY + (j + 0.5) * cell)) mask[k] = value
    }
  }
  const centre = (x: number, y: number) => mark(x, y, x, y, disc, (cx, cy) => (cx - x) ** 2 + (cy - y) ** 2 <= disc * disc, 1)
  centre(points[0].x, points[0].y)
  let since = 0
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1], b = points[k], dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy), len2 = len * len
    mark(a.x, a.y, b.x, b.y, on, (x, y) => {
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2)) : 0
      return Math.hypot(x - a.x - t * dx, y - a.y - t * dy) <= on
    }, 2)
    let d = s - since
    for (; d <= len; d += s) centre(a.x + dx * d / len, a.y + dy * d / len)
    since = len - (d - s)
  }
  const end = points[points.length - 1]
  centre(end.x, end.y)
  return mask
}

/** The XY tangent where a pass ends (atEnd) or starts, from its xyz-triple samples. */
export function passTangent(pass: Float64Array, atEnd: boolean): { x: number; y: number } {
  const n = pass.length / 3
  if (atEnd) for (let j = n - 2; j >= 0; j--) {
    const t = cutTangent({ x: pass[j * 3], y: pass[j * 3 + 1], z: 0 }, { t: 'feed', x: pass[(n - 1) * 3], y: pass[(n - 1) * 3 + 1], z: 0 }, true)
    if (Math.hypot(t.x, t.y) > 1e-9) return t
  }
  else for (let j = 1; j < n; j++) {
    const t = { x: pass[j * 3] - pass[0], y: pass[j * 3 + 1] - pass[1] }
    if (Math.hypot(t.x, t.y) > 1e-9) return t
  }
  return { x: 0, y: 0 }
}
