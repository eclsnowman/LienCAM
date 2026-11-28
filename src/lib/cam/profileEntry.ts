// CAM orchestration owns clearance queries and operator messages; the kernel
// supplies only the pure arc sampler through the existing manifest registry.
// One profile entry policy. Candidate coordinates never grant clearance: every
// emitted air segment and cutting engagement is checked against the dispatched envelope.
import { profileArcPoints } from './operationManifest'
import type { ToolpathMove, Vec2 } from '../../types'
import { buildToolProfile } from '../tool/toolProfile'
import { checkClearSpaceCandidateSweep, checkChamferEngagementSweep, checkProfileWorkholdingSweep, profileLiftCoordinatesMatch, type ClearSpaceCandidateSweep,
  type ClearSpaceCandidateReport, type ChamferCutSweep } from './holderClearance'
import { rapidEntry, cutLoopWithOverlap, retractFrom } from './moves'
import { prepareProfileClearSpace } from './holderClearanceGate'
import type { ContourWorkerPayload, PocketWorkerPayload } from './types'
import { pointAlongArcMove } from './toolpathArcSampling'
import { PLANAR_FIT_DEFAULT_TOLERANCE_MM, PLANAR_FIT_SHARE } from '../../cam3d/rough/smoothPath'
import { CORNER_FIDELITY_MM } from './face2d/clipperOffset'

function departureEngagementBudget(tolerance = PLANAR_FIT_DEFAULT_TOLERANCE_MM): number {
  if (!Number.isFinite(tolerance) || tolerance <= 0) return 0
  // T1/E3/LK6: reserve half for sampling, the shared fit share and the
  // existing offset-fidelity bound BEFORE allocating this final CUT phase.
  // Round inward; this is never numerical slack or claimed prior removal.
  const available = (0.5 - PLANAR_FIT_SHARE) * tolerance - CORNER_FIDELITY_MM
  return Math.max(0, available - 8 * Number.EPSILON * Math.max(tolerance, CORNER_FIDELITY_MM))
}

/** Replay removal only near the final sweep. Stock outside stays material;
 * every certificate, fixture and non-cutter check remains unchanged. */
export function profileDepartureReplayRegion(moves: readonly ToolpathMove[], payload: PocketWorkerPayload | ContourWorkerPayload) {
  let end = moves.length - 1
  while (end >= 0 && moves[end].type === 'rapid') end--
  const oldExit = moves[end]
  while (end >= 0 && moves[end].role === 'lead_out') end--
  const anchor = moves[end]
  if (!anchor || !oldExit || !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) return undefined
  try {
    const requested = payload.linking.leadInOutSizeMm
    // Pocket AUTO is at most D/4. Contour's existing quarter is bounded by
    // its endpoint displacement; explicit sizing bounds either family.
    const radius = Math.max(payload.tool.diameter / 4, typeof requested === 'number' && Number.isFinite(requested) ? requested : 0,
      Math.hypot(oldExit.x - anchor.x, oldExit.y - anchor.y))
    const reach = Math.max(payload.tool.diameter / 2, (payload.tool.shankDiameter ?? payload.tool.diameter) / 2,
      ...buildToolProfile(payload.tool).vertices.map(v => v.r),
      ...(payload.holder?.segments.flatMap(s => [s.lowerDiameter / 2, s.upperDiameter / 2]) ?? []))
    const allowance = payload.clearanceAllowanceMm !== undefined && Number.isFinite(payload.clearanceAllowanceMm)
      ? Math.max(0, payload.clearanceAllowanceMm) : 0
    const extent = 2 * radius + reach + allowance + 1
    if (!Number.isFinite(extent) || extent <= 0) return undefined
    return { minX: anchor.x - extent, minY: anchor.y - extent, maxX: anchor.x + extent, maxY: anchor.y + extent }
  } catch { return undefined }
}

function profileLeadSizes(input: Omit<ClearSpaceCandidateSweep, 'from' | 'to'>, size?: number | null, autoMaximum?: number) {
  const requestedRadius = typeof size === 'number' && Number.isFinite(size) && size > 0 ? size : undefined
  const maximumRadius = requestedRadius ?? autoMaximum ?? input.tool.diameter
  const minimumRadius = requestedRadius === undefined
    ? Math.min(maximumRadius, Math.max(0.5, input.tool.diameter / 8))
    : Math.min(maximumRadius, 0.001)
  const radiusStep = Math.min(0.25, input.stock!.resolutionMm / 2)
  const radii = Array.from({ length: Math.max(0, Math.ceil((maximumRadius - minimumRadius) / radiusStep)) + 1 },
    (_, n) => Math.max(minimumRadius, maximumRadius - n * radiusStep))
  return { requestedRadius, minimumRadius, radiusStep, radii }
}

/** Ordered terminal cutting-run witness, excluding feeds and the vertical lift.
 * Equality proves the entire retained geometry, not just a coincident endpoint.
 * Fitting preserves the whole source run; capture a fresh witness after fitting.
 * Reach may change earlier features without invalidating this terminal run. */
export function terminalProfileCuts(moves: readonly ToolpathMove[]): string {
  let end = moves.length - 1
  while (end >= 0 && moves[end].type === 'rapid') end--
  if (end < 1 || !['cut', 'finish'].includes(moves[end].role ?? '')) return ''
  let start = end
  while (start > 0 && ['cut', 'finish'].includes(moves[start].role ?? '') &&
      moves[start].z === moves[end].z && moves[start - 1].z === moves[end].z) start--
  return JSON.stringify(moves.slice(start, end + 1).map((m, i) => i === 0 ? [m.x, m.y, m.z]
    : [m.type, m.role, m.x, m.y, m.z, m.cx, m.cy, m.arcPlane]))
}

function profileCutContact(moves: readonly ToolpathMove[], cutEnd: number): ChamferCutSweep {
  const end = moves[cutEnd]
  // Exact finite LINEAR cutting only; never an arc endpoint chord. Folding an
  // open tail back over itself avoids the query's implied closing chord.
  let first = cutEnd
  while (first > 0 && moves[first].type === 'feed' && ['cut', 'finish'].includes(moves[first].role ?? '') &&
    moves[first].z === end.z && moves[first - 1].z === end.z) first--
  const tail: ToolpathMove[] = []
  for (const point of moves.slice(first, cutEnd + 1)) {
    while (tail.length > 1) {
      const a = tail.at(-2)!, b = tail.at(-1)!
      const ux = b.x - a.x, uy = b.y - a.y, vx = point.x - b.x, vy = point.y - b.y
      if (ux * vy - uy * vx !== 0 || ux * vx + uy * vy < 0) break
      tail.pop() // exact collinear union, not fitted or extended removal
    }
    tail.push(point)
  }
  return { path: [...tail, ...tail.slice(1, -1).reverse()], z: end.z, leadChord: true,
    actualSegments: tail.slice(1).map((to, i) => ({ from: tail[i], to })) }
}

// Bound the optional Pocket search. A loose enclosure that still collides at
// this depth keeps the original ending; it never grants clearance.
const POCKET_DEPARTURE_DEPTH = 6
const POCKET_DEPARTURE_SIZES = 3
const POCKET_DEPARTURE_ENGAGEMENTS = 20

function checkDepartureArc(input: Omit<ClearSpaceCandidateSweep, 'from' | 'to'>,
  from: ToolpathMove, arc: ToolpathMove, moves: readonly ToolpathMove[], cutEnd: number, maxDepth = 24, toleranceMm?: number,
  engagementBudget?: { left: number }, endPoseFirst = false): ClearSpaceCandidateReport {
  const segments: { from: { x: number; y: number; z: number }; to: { x: number; y: number; z: number } }[] = []
  for (let end = cutEnd; end > 0; end--) {
    const m = moves[end], previous = moves[end - 1]
    if (m.type !== 'feed' || !['cut', 'finish'].includes(m.role ?? '') || m.z !== from.z || previous.z !== from.z) continue
    segments.push(...profileCutContact(moves, end).actualSegments!)
    while (end > 0 && moves[end].type === 'feed' && ['cut', 'finish'].includes(moves[end].role ?? '') &&
      moves[end].z === from.z && moves[end - 1].z === from.z) end--
  }
  // The final retained cut endpoint is an executed cutter pose even when
  // the preceding cut is a true arc. A zero-length segment grants that pose
  // only; it never grants the arc's endpoint chord.
  if (['cut', 'finish'].includes(moves[cutEnd]?.role ?? '')) segments.push({ from, to: from })
  const contact: ChamferCutSweep | undefined = segments.length ? {
    path: [segments[0].from, segments.at(-1)!.to], z: from.z, leadChord: true, actualSegments: segments,
    departureToleranceMm: departureEngagementBudget(toleranceMm), departureAnchor: from,
  } : undefined
  const radius = Math.hypot(from.x - arc.cx!, from.y - arc.cy!)
  const endRadius = Math.hypot(arc.x - arc.cx!, arc.y - arc.cy!)
  const minimumRadius = Math.min(radius, endRadius), maximumRadius = Math.max(radius, endRadius)
  const sign = arc.type === 'arc_ccw' ? 1 : -1
  const sweep = Math.atan2(sign * ((from.x - arc.cx!) * (arc.y - arc.cy!) - (from.y - arc.cy!) * (arc.x - arc.cx!)),
    (from.x - arc.cx!) * (arc.x - arc.cx!) + (from.y - arc.cy!) * (arc.y - arc.cy!))
  let remaining = 512
  const spend = () => !engagementBudget || engagementBudget.left-- > 0
  // The true arc passes through its end pose, so a cutter there that touches
  // material no cut removed refuses the whole arc after ONE query, not a
  // subdivision tree. The same exact credit applies as for any subarc.
  if (endPoseFirst) {
    const pose = { ...input, from: arc, to: arc, xyHull: [arc, arc, arc] }
    let first = checkClearSpaceCandidateSweep(pose)
    if (first.status !== 'clear' && contact && spend()) first = checkChamferEngagementSweep(pose, contact)
    if (first.status !== 'clear') return first
  }
  // Each subarc is enclosed by its endpoints and intersecting tangents.
  // Subdivision tightens a rejected enclosure only; every interval remains
  // covered. These are proof volumes, never emitted feed chords.
  const check = (a: number, b: number, depth: number): ClearSpaceCandidateReport => {
    const p = a === 0 ? from : pointAlongArcMove(from, arc, a)!
    const q = b === 1 ? arc : pointAlongArcMove(from, arc, b)!
    const mid = pointAlongArcMove(from, arc, (a + b) / 2)!
    const radial = (v: Vec2, r: number) => {
      const scale = r / Math.hypot(v.x - arc.cx!, v.y - arc.cy!)
      return { x: arc.cx! + (v.x - arc.cx!) * scale, y: arc.cy! + (v.y - arc.cy!) * scale }
    }
    // Include the entire radial interval too: the common IR interpolates tiny
    // endpoint-radius differences rather than silently treating them as equal.
    const corner = radial(mid, maximumRadius / Math.cos((b - a) * sweep / 2))
    const candidate = { ...input, from: p, to: q,
      xyHull: [radial(p, minimumRadius), radial(q, minimumRadius), radial(p, maximumRadius), radial(q, maximumRadius), corner] }
    let report = checkClearSpaceCandidateSweep(candidate)
    // A rejected enclosure may still be covered by cuts already made. That
    // exact test is the expensive one, so the optional-arc search spends a fixed
    // number of them; an exhausted budget refuses this proposal only.
    if (report.status !== 'clear' && contact && spend()) {
      report = checkChamferEngagementSweep(candidate, contact)
    }
    if (report.status === 'clear' || depth >= maxDepth || --remaining <= 0 || !(radius > 0)) return report
    const left = check(a, (a + b) / 2, depth + 1)
    return left.status === 'clear' ? check((a + b) / 2, b, depth + 1) : left
  }
  return check(0, 1, 0)
}

/** After the quarter is certified as a CUT, its endpoint pose has actually
 * removed its cutter volume. An upward monotone withdrawal may reuse that
 * exact pose with ZERO tolerance budget; fixtures and non-cutting components
 * still receive the ordinary full assembly check. No unproved future cut. */
function checkDepartureLift(input: Omit<ClearSpaceCandidateSweep, 'from' | 'to'>,
  from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number },
  executed: { x: number; y: number; z: number }): ClearSpaceCandidateReport {
  const candidate = { ...input, from, to, supportPlaneZ: executed.z }
  const ordinary = checkClearSpaceCandidateSweep(candidate)
  if (ordinary.status === 'clear') return ordinary
  return checkChamferEngagementSweep(candidate, { path: [executed, executed], z: executed.z, leadChord: true,
    actualSegments: [{ from: executed, to: executed }] })
}

/** The worker repeats the certificate on the fitted cuts its reach stage
 * actually kept. A pre-trim proposal cannot credit unexecuted removal. */
export function proveFinalProfileDeparture(moves: readonly ToolpathMove[], payload: PocketWorkerPayload | ContourWorkerPayload, expected: boolean): void {
  if (!expected) return
  let lift = moves.length
  while (lift > 0 && moves[lift - 1].type === 'rapid') lift--
  const departure = moves[lift - 1], from = moves[lift - 2]
  if (departure?.role !== 'lead_out' || (departure.type !== 'arc_cw' && departure.type !== 'arc_ccw')) {
    throw new Error('Profile departure: the approved final arc was removed by reach checking; no motion was published.')
  }
  if (!from || departure.cx === undefined || departure.cy === undefined || departure.z !== from.z) {
    throw new Error('Profile departure: final arc is incomplete after reach checking; no motion was published.')
  }
  const prepared = prepareProfileClearSpace({ ...payload, clearSpacePredecessors: [
    ...(payload.clearSpacePredecessors ?? []),
    { tool: payload.tool, cutter: { kind: payload.tool.type === 'ball_end_mill' ? 'ball' : 'flat', diameter: payload.tool.diameter },
      liftMm: 0, moves: moves.slice(0, lift - 1) },
  ] }, true, profileDepartureReplayRegion(moves, payload))
  if (!prepared.input) throw new Error(`Profile departure: ${prepared.reason} No motion was published.`)
  const radius = Math.hypot(from.x - departure.cx, from.y - departure.cy)
  const sign = departure.type === 'arc_ccw' ? 1 : -1
  const endRadius = Math.hypot(departure.x - departure.cx, departure.y - departure.cy)
  if (!(radius > 0) || Math.abs(endRadius - radius) > 1e-6 ||
    Math.abs((from.x - departure.cx) * (departure.x - departure.cx) +
      (from.y - departure.cy) * (departure.y - departure.cy)) > 1e-6 * radius ||
    sign * ((from.x - departure.cx) * (departure.y - departure.cy) -
      (from.y - departure.cy) * (departure.x - departure.cx)) <= 0) {
    throw new Error('Profile departure: final quarter-circle was changed by reach checking; no motion was published.')
  }
  const report = checkDepartureArc(prepared.input, from, departure, moves, lift - 2, 24, payload.tolerance)
  if (report.status !== 'clear') throw new Error(`Profile departure: kept cuts do not prove ${report.blocker?.component ?? 'assembly'} clearance from ${report.blocker?.obstacle ?? report.reason}; no motion was published.`)
  let previous = departure
  for (const move of moves.slice(lift)) {
    if (move.x !== previous.x || move.y !== previous.y || checkDepartureLift(prepared.input, previous, move, departure).status !== 'clear') {
      throw new Error('Profile departure: final endpoint lift is not clear after reach checking; no motion was published.')
    }
    previous = move
  }
}

/** Owner 2026-11-24, LATER-23: change only the final departure. The caller
 * supplies its completed cutting sequence and resolved lead feed. A quarter
 * circle lies inside the triangle formed by its endpoints and intersecting
 * tangents; proving that whole triangle proves every point of the true arc.
 * No sampled chord is promoted to a continuous-arc clearance certificate. */
export function finalProfileDeparture(moves: ToolpathMove[], input: Omit<ClearSpaceCandidateSweep, 'from' | 'to'>,
  feed: number, pocket: boolean, requestedRadius?: number | null, toleranceMm?: number,
  keepsAllowance?: (from: ToolpathMove, departure: ToolpathMove) => boolean): ToolpathMove[] {
  let lift = moves.length
  while (lift > 0 && moves[lift - 1].type === 'rapid') lift--
  if (lift === moves.length || lift < 2) return moves
  let cutEnd = lift - 1
  if (!pocket) {
    while (cutEnd >= 0 && moves[cutEnd].role === 'lead_out') cutEnd--
    if (cutEnd === lift - 1) return moves // ramp route: no added side arc
  }
  const end = moves[cutEnd], previous = moves[cutEnd - 1]
  if (!previous || end.z !== previous.z || !(feed > 0) || !Number.isFinite(feed)) {
    return moves
  }
  if (moves.slice(lift).some(m => !profileLiftCoordinatesMatch(moves[lift - 1], m))) {
    return moves
  }
  const arc = (end.type === 'arc_cw' || end.type === 'arc_ccw') && end.cx !== undefined && end.cy !== undefined
  const dx = arc ? (end.y - end.cy!) * (end.type === 'arc_cw' ? 1 : -1) : end.x - previous.x
  const dy = arc ? (end.x - end.cx!) * (end.type === 'arc_cw' ? -1 : 1) : end.y - previous.y
  const length = Math.hypot(dx, dy)
  if (!(length > 1e-9)) return moves
  const tangent = { x: dx / length, y: dy / length }
  const oldExit = moves[lift - 1]
  // Owner 2026-11-24 approved design; ruling 7153615810 limits only this
  // final AUTO quarter to D/4. Explicit sizes and entry sizing stay shared.
  const radii = pocket ? profileLeadSizes(input, requestedRadius, input.tool.diameter / 4).radii
    : [Math.hypot(oldExit.x - end.x, oldExit.y - end.y) / Math.SQRT2]
  const signs = pocket ? [1, -1] : [Math.sign(tangent.x * (oldExit.y - end.y) - tangent.y * (oldExit.x - end.x))]
  // Generate-time bound (Owner 11-20: never lose time behind his settings): the
  // optional Pocket quarter tries at most POCKET_DEPARTURE_SIZES sizes spread over
  // the shared ladder (largest first); each is screened by its end pose before
  // the full continuous proof, under a fixed engagement budget. Contour keeps its single exact proposal.
  const ladder = pocket && radii.length > POCKET_DEPARTURE_SIZES
    ? Array.from({ length: POCKET_DEPARTURE_SIZES }, (_, i) => radii[Math.round(i * (radii.length - 1) / (POCKET_DEPARTURE_SIZES - 1))])
    : radii
  const budget = pocket ? { left: POCKET_DEPARTURE_ENGAGEMENTS } : undefined
  for (const radius of ladder) {
    for (const sign of signs) {
      if (!sign) continue
      const normal = { x: -tangent.y * sign, y: tangent.x * sign }
      const corner = { x: end.x + tangent.x * radius, y: end.y + tangent.y * radius }
      const to = pocket ? { x: corner.x + normal.x * radius, y: corner.y + normal.y * radius, z: end.z }
        : { x: oldExit.x, y: oldExit.y, z: end.z }
      const departure: ToolpathMove = { type: sign > 0 ? 'arc_ccw' : 'arc_cw', ...to,
        cx: end.x + normal.x * radius, cy: end.y + normal.y * radius, feed, role: 'lead_out' }
      if (keepsAllowance && !keepsAllowance(end, departure)) continue
      const report = checkDepartureArc(input, end, departure, moves, cutEnd, pocket ? POCKET_DEPARTURE_DEPTH : 24, toleranceMm, budget, pocket)
      if (report.status !== 'clear') continue
      let from = to, clearLift = true
      for (const move of moves.slice(lift)) {
        const q = { ...to, z: move.z }
        const report = checkDepartureLift(input, from, q, to)
        if (report.status !== 'clear') { clearLift = false; break }
        from = q
      }
      if (!clearLift) continue
      return [...moves.slice(0, cutEnd + 1), departure, ...moves.slice(lift).map(m => ({ ...m, x: to.x, y: to.y }))]
    }
  }
  // Ruling 7153615810 / #2274 split review: an optional final arc must not
  // refuse the existing ending. Its original moves still pass the caller's
  // link, reach and workholding guards; a rejected proposal grants no clearance.
  return moves
}

/** Optional diagnostic sink; the production worker does not supply one. No
 * observer result participates in candidate selection or movement generation. */
export type ProfileEntryStage =
  | 'loop-input' | 'anchor-edge' | 'cut-engagement' | 'overlap-edge' | 'overlap-edge-length'
  | 'exit-engagement' | 'exit-to-retract' | 'exit-to-clearance'
  | 'previous-transfer' | 'approach-to-retract' | 'approach-to-feed' | 'entry-descent' | 'entry-engagement'
type ObservationPoint = { x: number; y: number; z: number }
export interface ProfileEntryObservation {
  loopId: string
  loopIndex: number
  anchorIndex: number
  stage: ProfileEntryStage
  segmentIndex?: number
  from?: ObservationPoint
  to?: ObservationPoint
  report?: ClearSpaceCandidateReport
  structural?: {
    reason: 'invalid-loop-input' | 'degenerate-anchor-edge' | 'overlap-edge-not-found' | 'degenerate-overlap-edge'
    endpoint?: ObservationPoint
    edgeIndex?: number
    edgeFrom?: Vec2
    edgeTo?: Vec2
    edgeLength?: number
  }
}

export interface ProfilePass {
  path: Vec2[]; isOuter: boolean; closed?: boolean; normalSign?: number; zCut: number; feedZ: number; retractZ: number; clearanceZ: number
  feedRate: number; plungeRate: number; leadInRate?: number; leadOutRate?: number; overlapMm: number
  /** Absent/null uses the unchanged automatic sizing ladder. */
  leadInOutSizeMm?: number | null
  input: Omit<ClearSpaceCandidateSweep, 'from' | 'to'>
  /** Optional tab-aware pass, anchored at the proposed point on edge anchorIndex. */
  cutting?: (path: Vec2[], anchorIndex: number, anchor: Vec2) => ToolpathMove[] | undefined
  previous?: ToolpathMove
  loopId: string; loopIndex: number
  observe?: (event: ProfileEntryObservation) => void
  notify?: (message: string) => void
}

/** Normal candidates are proposals only: every emitted segment is proved against
 * the supplied material envelope. No center/centroid or own-bore assumption.
 * Start at a segment midpoint to avoid an arbitrary sharp-vertex lead. */
export function planProfilePass(p: ProfilePass): ToolpathMove[] | undefined {
  const { path, zCut, feedZ, retractZ, clearanceZ, input, feedRate, overlapMm } = p
  const point = (v: ObservationPoint): ObservationPoint => ({ x: v.x, y: v.y, z: v.z })
  const structural = (anchorIndex: number, stage: ProfileEntryStage, detail: NonNullable<ProfileEntryObservation['structural']>) =>
    p.observe?.({ loopId: p.loopId, loopIndex: p.loopIndex, anchorIndex, stage, structural: detail })
  if (path.some(v => !Number.isFinite(v.x) || !Number.isFinite(v.y)) ||
      ![zCut, feedZ, retractZ, clearanceZ, overlapMm].every(Number.isFinite) ||
      clearanceZ < retractZ || retractZ < feedZ || feedZ < zCut || overlapMm < 0) {
    structural(-1, 'loop-input', { reason: 'invalid-loop-input' })
    return undefined
  }
  const signedArea = path.reduce((sum, a, i) => {
    const b = path[(i + 1) % path.length]
    return sum + a.x * b.y - b.x * a.y
  }, 0)
  const closed = p.closed !== false
  const outward = p.normalSign ?? (signedArea > 0 ? 1 : -1) * (p.isOuter ? 1 : -1)
  // Search the available swept free space from largest to smallest. A fixed
  // spatial tolerance (not a tool-radius landing ladder) bounds the sizing
  // uncertainty. Obstacles need not be monotone in radius, so do not bisect.
  const { requestedRadius, minimumRadius, radiusStep, radii } = profileLeadSizes(input, p.leadInOutSizeMm)
  const record = (anchorIndex: number, stage: ProfileEntryStage, from: ObservationPoint,
    to: ObservationPoint, report: ClearSpaceCandidateReport, segmentIndex?: number) => {
    const accepted = report.status === 'clear'
    // Copies prevent the observer from mutating planner points or query results.
    p.observe?.({ loopId: p.loopId, loopIndex: p.loopIndex, anchorIndex, stage, segmentIndex,
      from: point(from), to: point(to), report: { ...report,
        blocker: report.blocker ? { ...report.blocker } : undefined, warnings: [...report.warnings],
        ...(report.firstStockRejection ? { firstStockRejection: {
          ...report.firstStockRejection, cell: { ...report.firstStockRejection.cell }, band: { ...report.firstStockRejection.band },
          permission: { ...report.firstStockRejection.permission,
            anchor: report.firstStockRejection.permission.anchor ? point(report.firstStockRejection.permission.anchor) : null,
            free: report.firstStockRejection.permission.free ? point(report.firstStockRejection.permission.free) : null },
        } } : {}) } })
    return accepted
  }
  const clear = (anchorIndex: number, stage: ProfileEntryStage, from: ObservationPoint, to: ObservationPoint) =>
    record(anchorIndex, stage, from, to, checkClearSpaceCandidateSweep({ ...input, from, to,
      ...(p.observe ? { includeFirstStockRejection: true } : {}) }))
  const engagement = (anchorIndex: number, stage: ProfileEntryStage, from: ObservationPoint,
    to: ObservationPoint, cutPath: Vec2[], segmentIndex?: number, actualSegments?: ChamferCutSweep['actualSegments']) =>
    record(anchorIndex, stage, from, to,
      checkChamferEngagementSweep({ ...input, from, to,
        ...(p.observe ? { includeFirstStockRejection: true } : {}) }, { path: p.closed === false ? [...cutPath, ...cutPath.slice(1, -1).reverse()] : cutPath, z: zCut, ...(stage === 'entry-engagement' || stage === 'exit-engagement' ? { leadChord: true } : {}), ...(actualSegments ? { actualSegments } : {}) }), segmentIndex)
  type SizedPass = { moves: ToolpathMove[]; entryRadius: number; exitRadius: number }
  let best: SizedPass | undefined
  const finish = ({ moves, entryRadius, exitRadius }: SizedPass) => {
    if (requestedRadius !== undefined && (entryRadius < requestedRadius - 1e-8 || exitRadius < requestedRadius - 1e-8)) {
      p.notify?.(`Lead-in/out size ${requestedRadius.toFixed(3)} mm reduced to entry ${entryRadius.toFixed(3)} mm / exit ${exitRadius.toFixed(3)} mm to fit proved free space and workholding (within ${radiusStep.toFixed(3)} mm).`)
    }
    p.notify?.(`Profile ${p.loopId}: 3D tangent arc entry radius ${entryRadius.toFixed(3)} mm, exit radius ${exitRadius.toFixed(3)} mm; largest proved at this anchor within ${radiusStep.toFixed(3)} mm, ${requestedRadius === undefined ? 'capped at tool diameter' : 'capped at requested size'} (minimum ${minimumRadius.toFixed(3)} mm).`)
    return moves
  }
  for (let i = 0; i < (closed ? path.length : 1); i++) {
    const a = path[i], b = path[(i + 1) % path.length]
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (!(length > 1e-9)) {
      structural(i, 'anchor-edge', { reason: 'degenerate-anchor-edge', edgeIndex: i,
        edgeFrom: { ...a }, edgeTo: { ...b }, edgeLength: length })
      continue
    }
    const anchor = closed ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : { ...a }
    const normal = { x: outward * (b.y - a.y) / length, y: -outward * (b.x - a.x) / length }
    const cutPath = closed ? [anchor, ...Array.from({ length: path.length }, (_, n) => path[(i + 1 + n) % path.length])] : path
    let cutting: ToolpathMove[] = []
    if (p.cutting) {
      const custom = p.cutting(cutPath, i, anchor)
      if (!custom?.length) continue
      cutting = custom
    } else if (closed) cutLoopWithOverlap(cutting, cutPath, 0, zCut, feedRate, overlapMm)
    else cutting = path.slice(1).map(v => ({ type: 'feed', role: 'cut', ...v, z: zCut, feed: feedRate }))
    // This OPEN sequence is the actual cutting, including its rounded
    // overlap endpoint. Do not invent an endpoint-to-start closing chord.
    const actualSegments = cutting.map((move, n) => ({
      from: point(n === 0 ? { ...anchor, z: zCut } : cutting[n - 1]), to: point(move),
    }))
    const end = cutting[cutting.length - 1]
    const exitEdge = closed ? cutPath.findIndex((v, n) => {
      const next = cutPath[(n + 1) % cutPath.length]
      const dx = next.x - v.x, dy = next.y - v.y
      const cross = (end.x - v.x) * dy - (end.y - v.y) * dx
      return Math.abs(cross) <= 1e-8 && (end.x - v.x) * (end.x - next.x) + (end.y - v.y) * (end.y - next.y) <= 1e-8
    }) : cutPath.length - 2
    if (exitEdge < 0) {
      structural(i, 'overlap-edge', { reason: 'overlap-edge-not-found', endpoint: point(end), edgeIndex: exitEdge })
      continue
    }
    const e0 = cutPath[exitEdge], e1 = cutPath[(exitEdge + 1) % cutPath.length]
    const exitLength = Math.hypot(e1.x - e0.x, e1.y - e0.y)
    if (!(exitLength > 1e-9)) {
      structural(i, 'overlap-edge-length', { reason: 'degenerate-overlap-edge', endpoint: point(end),
        edgeIndex: exitEdge, edgeFrom: { ...e0 }, edgeTo: { ...e1 }, edgeLength: exitLength })
      continue
    }
    const exitNormal = { x: outward * (e1.y - e0.y) / exitLength, y: -outward * (e1.x - e0.x) / exitLength }
    const exitTangent = { x: (e1.x - e0.x) / exitLength, y: (e1.y - e0.y) / exitLength }
    const proveLead = (points: ObservationPoint[], stage: 'entry-engagement' | 'exit-engagement') =>
      points.slice(1).every((q, n) => {
        if (clear(i, stage, points[n], q)) return true
        if (!p.cutting || actualSegments.every(s => s.from.z === zCut && s.to.z === zCut)) return engagement(i, stage, points[n], q, cutPath, n, actualSegments)
        // Tabbed/custom cutting stays owned by its strategy. A lead may only
        // claim contact from an actual horizontal segment at this depth, never
        // from a projected chord across a raised tab or a ramp.
        return actualSegments.filter(s => s.from.z === zCut && s.to.z === zCut).some(s =>
          engagement(i, stage, points[n], q, [s.from, s.to, s.from], n))
      })
    let cutsProven: boolean | undefined
    const proveCuts = () => cutsProven ??= !!p.cutting || !cutting.some((m, n) =>
      !engagement(i, 'cut-engagement', n === 0 ? { ...anchor, z: zCut } : cutting[n - 1], m, cutPath, n))
    const exit = radii.map(radius => profileArcPoints(end, exitTangent, exitNormal, radius, zCut, feedZ, false))
      .find(points => {
        const q = points[points.length - 1]
        return clear(i, 'exit-to-retract', { ...q, z: zCut }, { ...q, z: retractZ }) &&
          clear(i, 'exit-to-clearance', { ...q, z: retractZ }, { ...q, z: clearanceZ }) && proveCuts() && proveLead(points, 'exit-engagement')
      })
    if (!exit) continue
    // Occupied exit landings reject the candidate before expensive cut/contact
    // proofs. Any accepted exit has also proved its intentional cuts first.
    const tangent = { x: (b.x - a.x) / length, y: (b.y - a.y) / length }
    for (const radius of radii) {
      const lead = profileArcPoints(anchor, tangent, normal, radius, zCut, feedZ, true)
      const candidate = lead[0]
      const first = { ...candidate, z: clearanceZ }
      if (!clear(i, 'previous-transfer', p.previous ?? first, first) || !clear(i, 'approach-to-retract', first, { ...candidate, z: retractZ }) ||
          !clear(i, 'approach-to-feed', { ...candidate, z: retractZ }, { ...candidate, z: feedZ }) ||
          !clear(i, 'entry-descent', { ...candidate, z: feedZ }, { ...candidate, z: zCut }) ||
          !proveLead(lead, 'entry-engagement')) continue
      const result: ToolpathMove[] = []
      rapidEntry(result, [candidate], feedZ, retractZ, clearanceZ)
      for (const q of lead.slice(1)) result.push({ type: 'feed', role: 'lead_in', ...q, feed: p.leadInRate ?? feedRate })
      result.push(...cutting)
      for (const q of exit.slice(1)) result.push({ type: 'feed', role: 'lead_out', ...q, feed: p.leadOutRate ?? feedRate })
      retractFrom(result, retractZ, clearanceZ)
      const exitRadius = Math.hypot(exit.at(-1)!.x - end.x, exit.at(-1)!.y - end.y) / Math.SQRT2
      const candidatePass = { moves: result, entryRadius: radius, exitRadius }
      // Auto keeps its original first-proved anchor and exact move sequence.
      if (requestedRadius === undefined || Math.min(radius, exitRadius) >= requestedRadius - 1e-8) return finish(candidatePass)
      // A manual size searches every anchor before shrinking, so an obstruction at
      // the first seam cannot hide a larger usable entry elsewhere on the loop.
      if (!best || Math.min(radius, exitRadius) > Math.min(best.entryRadius, best.exitRadius)) best = candidatePass
      break
    }
  }
  if (best) return finish(best)
  p.notify?.(`Profile ${p.loopId}: no 3D tangent arc of at least ${minimumRadius.toFixed(3)} mm fits the proved free space; next fallback is the existing profile ramp/helix, otherwise no motion.`)
  return undefined
}

/** Existing ramp/helix access and fallback are still checked against every
 * dispatched fixture/other-part solid. Reject before publishing any motion. */
export function proveProfileWorkholding(moves: readonly ToolpathMove[], input: Omit<ClearSpaceCandidateSweep, 'from' | 'to'>): void {
  if (!input.workholding?.length) return
  for (let i = 0; i < moves.length; i++) {
    const report = checkProfileWorkholdingSweep({ ...input, from: moves[Math.max(0, i - 1)], to: moves[i] })
    if (report.status !== 'clear') throw new Error(`Profile entry/exit: ${report.blocker?.component ?? 'assembly'} clearance from workholding/other parts is ${report.status}; no motion was published.`)
  }
}
