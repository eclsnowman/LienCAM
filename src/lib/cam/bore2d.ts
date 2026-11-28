import { proveHoleLinks } from './holeLinking'
import type { BoreWorkerPayload } from './types'
import type { MoveRole, ToolpathMove } from '../../types'
import { resolveFeedrates } from './feedrates'
import { fitCircle } from './geometry'
import { orderHoleLikePoints } from './holeOrder'
import { generateHelixArcs } from './threadHelix'
import { resolveHeights } from './heights'
import { entryMaterialOf, entryStartZ, materialUnder, hopTo, liftTo } from './moves'
import { entryFallback, entryChoiceName, reportEntry } from '../../kernel/notices/entryReport'
import { directionForTool } from '../tool/cutHand'
import { loopWindingFor } from './millingDirection'
import { operatorLoopRef, type OperatorLoop } from './toolFluteReach'
import {
  assertInternalCircleEnvelopeInside,
  internalCircleCenterRadius,
  resolveInternalCircleTargetDiameter,
} from './cutterEnvelope'

type Pt = { x: number; y: number }

interface BoreRecord extends Pt {
  loopId: string
  /** How messages name this hole to the operator; never the loop id. */
  label: string
  diameter: number
  selectedDiameter: number
  circularityErr: number
}

interface CircleFit {
  cx: number
  cy: number
  diameter: number
  circularityErr: number
}

const EPS = 1e-6

function buildDepths(topZ: number, bottomZ: number, stepdown: number): number[] {
  const sd = Math.abs(stepdown) || 1
  const depths: number[] = []
  let z = topZ - sd
  while (z > bottomZ + 0.001) {
    depths.push(z)
    z -= sd
  }
  depths.push(bottomZ)
  return depths
}

/**
 * A through bore goes past the bottom of the stock. A level whose whole band lies below the
 * stock cuts nothing (2D-B sweep: Tool storage bar Bore 2 cut its last 0.5 mm level, inner circle,
 * step out, ring and all, in air under the bar). The level that reaches the stock bottom goes on
 * to the bore bottom instead: it engages no more material than before, since there is none
 * under the stock, and the bottom depth is unchanged.
 */
function throughStockBottom(depths: number[], bottomZ: number, stockBottomZ: number | undefined): number[] {
  if (stockBottomZ === undefined || !Number.isFinite(stockBottomZ) || !(bottomZ < stockBottomZ - EPS)) return depths
  const k = depths.findIndex(z => z <= stockBottomZ + EPS)
  return k < 0 || k === depths.length - 1 ? depths : [...depths.slice(0, k), bottomZ]
}

function plungeAt(moves: ToolpathMove[], point: Pt, z: number, feed: number): void {
  moves.push({ type: 'feed', x: point.x, y: point.y, z, feed, role: 'plunge' })
}

function isEndMillType(toolType: string | undefined): boolean {
  return toolType === 'flat_end_mill' || toolType === 'bull_nose'
}

function uniqueOpenPoints(points: Pt[]): Pt[] {
  if (points.length < 2) return points
  const first = points[0]
  const last = points[points.length - 1]
  if (Math.hypot(last.x - first.x, last.y - first.y) < 1e-7) {
    return points.slice(0, -1)
  }
  return points
}

function fitCircularLoop(loop: OperatorLoop & { points: Pt[] }): CircleFit {
  const label = operatorLoopRef(loop)
  const points = uniqueOpenPoints(loop.points)
  if (points.length < 8) {
    throw new Error(`Bore: ${label} is not a sampled circle. Bore is for round holes; a hole of another shape is a Pocket.`)
  }

  const fit = fitCircle(points)
  if (!(fit.radius > EPS)) {
    throw new Error(`Bore: ${label} has no usable diameter.`)
  }

  const diameter = fit.radius * 2
  const radialTol = Math.max(0.05, diameter * 0.025)

  if (!(fit.residual <= radialTol)) {
    throw new Error(
      `Bore: ${label} is not round enough for circular bore milling. ` +
      'Bore is for round holes; a hole of another shape is a Pocket.'
    )
  }

  return { cx: fit.center.x, cy: fit.center.y, diameter, circularityErr: fit.residual }
}

/**
 * WO-3362: the fewest orbits that clear the disc out to `maxRadius` (WO-3319 section 4,
 * "rings only as many as the geometry needs"). An orbit at r sweeps the annulus
 * [r - toolRadius, r + toolRadius], so orbits may sit one tool diameter apart and the
 * innermost reaches the centre once it is within one tool radius of it. Spacing them evenly at
 * (k - 1/2) x step meets both with n = ceil(maxRadius / D + 1/2) orbits - the published
 * "one continuous spiral clears a hole up to 2 x D", and no core left in a wider one. The radial
 * step field no longer sets the count: it only ever added orbits over the same wall.
 */
function buildRings(maxRadius: number, toolRadius: number): number[] {
  if (maxRadius <= EPS) return []
  const n = Math.max(1, Math.ceil(maxRadius / (2 * toolRadius) + 0.5 - 1e-9))
  const step = maxRadius / (n - 0.5)
  const rings: number[] = []
  for (let k = 1; k < n; k++) rings.push((k - 0.5) * step)
  rings.push(maxRadius)
  return rings
}

// The bore wall surrounds the orbit, so the one milling-direction rule
// (./millingDirection, WO-1896) makes climb counter-clockwise for an M3 spindle.
function orbitIsCCW(direction: 'climb' | 'conventional'): boolean {
  return loopWindingFor(direction, false) === 'ccw'
}

function arcTypeForDirection(direction: 'climb' | 'conventional'): 'arc_cw' | 'arc_ccw' {
  return orbitIsCCW(direction) ? 'arc_ccw' : 'arc_cw'
}

function dirSignForDirection(direction: 'climb' | 'conventional'): 1 | -1 {
  // generateHelixArcs uses +1 = CCW, -1 = CW.
  return orbitIsCCW(direction) ? 1 : -1
}

function circleStart(c: Pt, radius: number): Pt {
  return pointOnCircle(c, radius, 0)
}

function pointOnCircle(c: Pt, radius: number, angle: number): Pt {
  return { x: c.x + radius * Math.cos(angle), y: c.y + radius * Math.sin(angle) }
}

function angleFromLast(moves: ToolpathMove[], c: Pt, fallback = 0): number {
  const last = moves[moves.length - 1]
  if (!last) return fallback
  const dx = last.x - c.x
  const dy = last.y - c.y
  if (Math.hypot(dx, dy) <= EPS) return fallback
  return Math.atan2(dy, dx)
}

function cutCircle(
  moves: ToolpathMove[],
  c: Pt,
  radius: number,
  z: number,
  direction: 'climb' | 'conventional',
  feed: number,
  role: MoveRole,
  overlapMm = 0,
): void {
  if (radius <= EPS) return
  const type = arcTypeForDirection(direction)
  const startAngle = angleFromLast(moves, c)
  const sign = dirSignForDirection(direction)
  const mid = pointOnCircle(c, radius, startAngle + sign * Math.PI)
  const end = pointOnCircle(c, radius, startAngle + sign * Math.PI * 2)
  moves.push({ type, x: mid.x, y: mid.y, z, cx: c.x, cy: c.y, feed, role })
  moves.push({ type, x: end.x, y: end.y, z, cx: c.x, cy: c.y, feed, role })
  if (overlapMm > EPS) {
    const maxAngle = Math.PI * 1.5
    const angle = Math.min(maxAngle, overlapMm / radius)
    const overlap = pointOnCircle(c, radius, startAngle + sign * (Math.PI * 2 + angle))
    moves.push({
      type,
      x: overlap.x,
      y: overlap.y,
      z,
      cx: c.x,
      cy: c.y,
      feed,
      role,
    })
  }
}

/**
 * WO-3398: move from the orbit the tool is on to the orbit at `radius`, at depth `z`, in half
 * a turn: one arc in the orbit direction whose centre sits on the line through the hole centre,
 * so the distance from the centre changes steadily from one radius to the other (the
 * semicircular step of the circular-pocket cycles). Outward the cut widens gradually into the
 * next ring instead of a straight slot; inward it crosses only the floor this level just cleared.
 */
function stepTo(
  moves: ToolpathMove[],
  c: Pt,
  radius: number,
  z: number,
  direction: 'climb' | 'conventional',
  feed: number,
  role: MoveRole = 'cut',
): void {
  const last = moves[moves.length - 1]
  if (!last) return
  const from = Math.hypot(last.x - c.x, last.y - c.y)
  if (Math.abs(from - radius) <= EPS) return
  const angle = angleFromLast(moves, c)
  const ux = Math.cos(angle)
  const uy = Math.sin(angle)
  const offset = (from - radius) / 2
  const end = pointOnCircle(c, radius, angle + Math.PI)
  moves.push({
    type: arcTypeForDirection(direction),
    x: end.x,
    y: end.y,
    z,
    cx: c.x + offset * ux,
    cy: c.y + offset * uy,
    feed,
    role,
  })
}

/**
 * The way back from the outer ring to the inner orbit before the next level's helix, through
 * the disc this level just cleared. stepTo's half turn is the only single arc tangent to both
 * orbits, and it is pure air: half a turn of the mean radius every level (2D-B sweep: 7.1 mm a
 * level, 85 mm of the Gear pair bore's 182 mm of air). A tighter turn, a straight and a tighter
 * turn (arc, line, arc, tangent all the way) gets there in about half the length. Both turns
 * are tangent inside their orbit (the first touches the outer ring, the second the inner
 * orbit), so the whole path stays inside the outer ring; the floor under it is this level's.
 * The second orbit point is the one that makes the path shortest.
 */
function returnTo(
  moves: ToolpathMove[],
  c: Pt,
  inner: number,
  z: number,
  direction: 'climb' | 'conventional',
  feed: number,
): void {
  const last = moves[moves.length - 1]
  if (!last) return
  const outer = Math.hypot(last.x - c.x, last.y - c.y)
  const rho = Math.min(inner, outer - inner) / 2
  if (!(rho > 0.05) || outer <= inner + EPS) { stepTo(moves, c, inner, z, direction, feed); return }
  const s = dirSignForDirection(direction)
  const type = arcTypeForDirection(direction)
  const theta = angleFromLast(moves, c)
  const TAU = 2 * Math.PI
  const turn = (from: number, to: number) => ((s * (to - from)) % TAU + TAU) % TAU
  const c1 = pointOnCircle(c, outer - rho, theta)
  const heading0 = theta + s * Math.PI / 2
  let best: { len: number; phi: number; h: number; a1: number; a2: number; c2: Pt } | undefined
  for (let k = 1; k < 360; k++) {
    const phi = theta + s * k * TAU / 360
    const c2 = pointOnCircle(c, inner - rho, phi)
    const d = Math.hypot(c2.x - c1.x, c2.y - c1.y)
    if (!(d > EPS)) continue
    const h = Math.atan2(c2.y - c1.y, c2.x - c1.x)
    const a1 = turn(heading0, h), a2 = turn(h, phi + s * Math.PI / 2)
    const len = rho * (a1 + a2) + d
    if (!best || len < best.len) best = { len, phi, h, a1, a2, c2 }
  }
  if (!best || best.len >= Math.PI * (outer + inner) / 2) { stepTo(moves, c, inner, z, direction, feed); return }
  // The straight leaves each turn on its outer side (right of a left turn, left of a right one).
  const side = best.h - s * Math.PI / 2
  const arc = (centre: Pt, from: Pt, sweep: number, to: Pt) => {
    if (sweep <= 1e-9) return
    // Over a half turn, split so no single arc is ambiguous.
    if (sweep > Math.PI) {
      const a = Math.atan2(from.y - centre.y, from.x - centre.x) + s * sweep / 2
      const mid = pointOnCircle(centre, rho, a)
      moves.push({ type, x: mid.x, y: mid.y, z, cx: centre.x, cy: centre.y, feed, role: 'cut' })
    }
    moves.push({ type, x: to.x, y: to.y, z, cx: centre.x, cy: centre.y, feed, role: 'cut' })
  }
  const t1 = pointOnCircle(c1, rho, side)
  const t2 = pointOnCircle(best.c2, rho, side)
  arc(c1, last, best.a1, t1)
  moves.push({ type: 'feed', x: t2.x, y: t2.y, z, feed, role: 'cut' })
  arc(best.c2, t2, best.a2, pointOnCircle(c, inner, best.phi))
}

// Below this orbit radius the tool center has nowhere left to orbit (the tool
// nearly fills the hole); helical entry has no room and a plunge is the only
// option.
const MIN_HELIX_ORBIT_RADIUS_MM = 0.05

function enterDepth(
  moves: ToolpathMove[],
  c: Pt,
  currentZ: number,
  targetZ: number,
  orbitRadius: number,
  direction: 'climb' | 'conventional',
  rampAngleDeg: number,
  toolDiameter: number,
  rampRate: number,
  plungeRate: number,
  fastTraverseRate: number,
  entryType: string,
  _notify: (message: string) => void,
): void {
  if (currentZ <= targetZ + EPS) return

  const startAngle = angleFromLast(moves, c)
  if (entryType !== 'plunge' && orbitRadius > MIN_HELIX_ORBIT_RADIUS_MM) {
    const tanAngle = Math.tan(Math.max(0.25, rampAngleDeg) * Math.PI / 180)
    // WO-3403: small inner orbits must not creep down at a fraction of a millimetre
    // per turn. Half the cutter diameter is the minimum; a steeper authored angle wins.
    const pitch = Math.max(toolDiameter / 2, EPS, 2 * Math.PI * orbitRadius * tanAngle)
    // WO-2039: the helix goes out as helical arcs (G2/G3 with Z), not as the
    // ~0.01 mm chords a small orbit samples into - 38,744 of them for one bore,
    // which ran at the board's move rate instead of the programmed feed.
    const helix = generateHelixArcs({
      cx: c.x,
      cy: c.y,
      radius: orbitRadius,
      pitch,
      bottomZ: targetZ,
      topZ: currentZ,
      dir: dirSignForDirection(direction),
      descend: true,
      feed: rampRate,
      role: 'helix',
      startAngle,
    })
    moves.push(...helix)
    return
  }

  // Non-helical descent reaches here only for an authored Plunge or a shaft
  // proved empty by the per-hole preflight.

  void fastTraverseRate
  plungeAt(moves, pointOnCircle(c, orbitRadius, startAngle), targetZ, plungeRate)
}

export function buildBoreToolpath(
  payload: BoreWorkerPayload,
  onProgress?: (fraction: number, phase?: string) => void,
  notify?: (message: string) => void,
): ToolpathMove[] {
  const { params, heights, tool, loops, wcsOrigin, feedrateOverride, boreBottoms } = payload
  // WO-1540: one notice per distinct fact, however many orbits and depths repeat it.
  const notices = new Set<string>()
  const note = (message: string) => { notices.add(message) }
  const plannerDirection = directionForTool(params.direction, tool)
  const { clearanceZ, retractZ, feedZ, topZ, bottomZ } = resolveHeights(heights, wcsOrigin)
  const { feedRate, plungeRate, rampRate, fastTraverseRate, finishRate } = resolveFeedrates(tool, feedrateOverride)
  const material = entryMaterialOf(payload, topZ, feedZ)

  if (!isEndMillType(tool.type)) {
    throw new Error('Bore: use a flat or bull-nose end mill. Drill bits, V-bits, and ball mills are not valid bore milling tools.')
  }

  const selectedLoops = params.loopIds.length === 0
    ? loops.filter(l => l.closed)
    : loops.filter(l => params.loopIds.includes(l.id))

  if (selectedLoops.length === 0) {
    if (params.loopIds.length > 0 && loops.length > 0) {
      throw new Error(
        'Bore: the selected bore loop(s) no longer exist - the geometry was re-derived. ' +
        'Open the operation, re-select the circular loops or cylinder faces, and recompute.'
      )
    }
    throw new Error('Bore: no circular bore loop found. Select circular loops or pick 3D cylindrical bore faces in the Geometry tab.')
  }

  // Spec section 7: Bore is for round holes only; a hole of another shape is a Pocket. A loop the
  // operator picked must be round (refused otherwise). With nothing picked, Bore takes the round
  // closed loops and leaves the rest for a Pocket - unless none is round.
  const fitted = selectedLoops.map(loop => {
    try { return { loop, fit: fitCircularLoop(loop) } } catch (error) { return { loop, error } }
  })
  const round = fitted.filter((f): f is { loop: typeof f.loop; fit: CircleFit } => 'fit' in f)
  const notRound = fitted.find(f => 'error' in f)
  if (notRound && (params.loopIds.length > 0 || round.length === 0)) throw notRound.error
  for (const f of fitted) {
    if ('error' in f) note(`Bore: ${operatorLoopRef(f.loop)} is not round, so Bore left it for a Pocket.`)
  }

  const records: BoreRecord[] = round.map(({ loop, fit }) => {
    // The Geometry list shows an unnamed bore loop by its diameter.
    const label = operatorLoopRef(loop, `the ${fit.diameter.toFixed(3)} mm hole`)
    const targetDiameter = resolveInternalCircleTargetDiameter({
      operation: 'Bore',
      loopId: loop.id,
      loop: label,
      selectedDiameter: fit.diameter,
      targetDiameter: params.targetDiameter,
    })
    return {
      loopId: loop.id,
      label,
      x: fit.cx,
      y: fit.cy,
      diameter: targetDiameter,
      selectedDiameter: fit.diameter,
      circularityErr: fit.circularityErr,
    }
  })

  // rc1 (Architect 11-14): bore every hole the tool can enter and skip only the ones it cannot,
  // with one line naming them and the fix. Every hole too small still refuses, as before.
  const enters = (rec: BoreRecord) => {
    try {
      internalCircleCenterRadius({ operation: 'Bore', loopId: rec.loopId, loop: rec.label, targetDiameter: rec.diameter,
        toolDiameter: tool.diameter, minRadialClearance: 0.025 })
      return true
    } catch { return false }
  }
  const tooSmall = records.filter(rec => !enters(rec))
  const boreable = tooSmall.length > 0 && tooSmall.length < records.length ? records.filter(enters) : records
  if (boreable.length < records.length) {
    const bySize = new Map<string, number>()
    for (const rec of tooSmall) { const d = rec.diameter.toFixed(2); bySize.set(d, (bySize.get(d) ?? 0) + 1) }
    const sizes = [...bySize].map(([d, n]) => `${n} hole${n === 1 ? '' : 's'} of ${d} mm`).join(', ')
    const smallest = Math.min(...tooSmall.map(rec => rec.diameter)).toFixed(2)
    note(`Bore: ${sizes} skipped - need a tool under ${smallest} mm (this ${tool.diameter} mm tool cannot enter them); every other hole is bored.`)
  }

  const ordered = orderHoleLikePoints(boreable, params.sortStrategy)
  const moves: ToolpathMove[] = []
  const stockToLeave = Math.max(0, payload.passes.stockToLeave ?? 0)
  const finishPasses = Math.max(0, Math.round(payload.passes.finishPasses ?? 0))
  const springPasses = Math.max(0, Math.round(payload.passes.springPasses ?? 0))
  const overlapMm = Math.max(0, payload.passes.overlapMm ?? 0)

  for (let i = 0; i < ordered.length; i++) {
    const rec = ordered[i]
    const center = { x: rec.x, y: rec.y }
    const mappedBottom = boreBottoms?.[rec.loopId]
    if (boreBottoms !== undefined && mappedBottom == null) {
      console.warn(`bore: boreBottoms has no entry for loop "${rec.loopId}" - using op-level bottom height`)
      note(`${rec.label[0].toUpperCase()}${rec.label.slice(1)} has no bore bottom of its own, so the operation's bottom height was used.`)
    }
    const boreBottomZ = mappedBottom != null ? mappedBottom + wcsOrigin.z : bottomZ
    if (topZ <= boreBottomZ + EPS) {
      throw new Error(`Bore: top of cut must be above bottom of cut for ${rec.label}.`)
    }

    const finalRadius = internalCircleCenterRadius({
      operation: 'Bore',
      loopId: rec.loopId,
      loop: rec.label,
      targetDiameter: rec.diameter,
      toolDiameter: tool.diameter,
      minRadialClearance: 0.025,
    })
    assertInternalCircleEnvelopeInside({
      operation: 'Bore',
      loopId: rec.loopId,
      loop: rec.label,
      centerRadius: finalRadius,
      toolDiameter: tool.diameter,
      boundaryDiameter: rec.selectedDiameter,
    })
    const roughMaxRadius = Math.max(0, finalRadius - stockToLeave)
    const rings = buildRings(roughMaxRadius, tool.diameter / 2)
    const depths = throughStockBottom(buildDepths(topZ, boreBottomZ, payload.passes.stepdown), boreBottomZ, payload.stockBlock?.min.z)

    const hasFinishOrSpring = finishPasses > 0 || springPasses > 0
    if (rings.length === 0 && !hasFinishOrSpring) {
      throw new Error(
        `Bore: stock to leave ${stockToLeave.toFixed(3)} mm leaves no valid roughing orbit for ${rec.label}. ` +
        'Reduce stock to leave or enable a finish pass.'
      )
    }
    const hasFinish = finalRadius > EPS && hasFinishOrSpring
    if (payload.linking.entryType !== 'plunge') {
      const radius = rings[0] ?? finalRadius
      const selected = entryFallback({
        helix: () => radius > MIN_HELIX_ORBIT_RADIUS_MM ? true : null,
        // Below this bore's orbit floor there is less than 0.4 mm of path:
        // neither a smaller helix nor a real linear ramp fits the round hole.
        void: () => material.remaining && materialUnder(material,center,finalRadius+tool.diameter/2) <= boreBottomZ+EPS ? true : null,
      })
      reportEntry(note, { chosen: entryChoiceName(payload.linking.entryType), used: selected ? selected.kind : 'skip', at: `bore ${rec.label}`,
        reason: 'the bore is too small to orbit a helix' })
      if (!selected) continue
    }
    const helicalAt = (radius: number) => payload.linking.entryType !== 'plunge' && radius > MIN_HELIX_ORBIT_RADIUS_MM
    const report = (fraction: number) => onProgress?.(
      (i + fraction) / ordered.length,
      ordered.length > 1 ? `Bore ${i + 1}/${ordered.length}` : undefined,
    )
    const roughShare = hasFinish ? rings.length / (rings.length + 1) : 1

    // WO-3398: roughing goes down level by level like a circular pocket (the controller
    // circular-pocket cycles and CAM's depth-ordered stay-down linking, evidence/WO-3398/
    // REFERENCE.md): enter on the inner orbit (helix, or a plunge where it cannot orbit), clean
    // the level with one circle there, step out and cut each ring at that depth, then return
    // inside the cleared disc to the inner orbit before the next helical entry.
    // A hole one orbit clears keeps WO-3362's single
    // continuous helix to the bottom: it has nothing to step out to, so it needs no levels.
    if (rings.length > 0) {
      const inner = rings[0]
      // WO-3083: rapid down to just above the material the inner orbit sweeps, first entry
      // through Clearance, later hops at Retract.
      const entryZ = entryStartZ(material, center, inner + tool.diameter / 2, boreBottomZ)
      hopTo(moves, circleStart(center, inner), entryZ, retractZ, clearanceZ)
      // Earlier operations can leave the entry below an authored air-only level.
      // Enter the first remaining level helically instead of circling above it.
      const levels = helicalAt(inner) && rings.length === 1 ? [boreBottomZ] : depths.filter(z => z < entryZ - EPS)
      let currentZ = entryZ
      for (let d = 0; d < levels.length; d++) {
        const depth = levels[d]
        // Owner 2026-11-11: restore the approved helix at EVERY level, without lifting.
        // Every ring at currentZ is complete, and buildRings covers the whole disc.
        // stepTo's inward semicircle stays inside its outer radius, so the complete
        // cutter sweep is contained in that cleared disc. It ends tangent to the inner
        // orbit at currentZ; enterDepth then descends at the same pitch/feed as entry 1.
        if (d > 0 && rings.length > 1 && helicalAt(inner)) {
          returnTo(moves, center, inner, currentZ, plannerDirection, feedRate)
        }
        // Retain the existing transition for authored non-helical entries.
        // The XY segment stays inside the disc cleared by the previous level; only
        // the next stepdown band is engaged. Feed it as a cutting ramp, never a rapid
        // or a relabelled flat link. Bound both total feed and axial descent speed
        // by the approved initial entry, including its half-D helix pitch floor.
        if (d > 0 && rings.length > 1 && !helicalAt(inner)) {
          const last = moves[moves.length - 1]
          // Tangent arrival joins the inner cutting circle without a reversal.
          const fromRadius = Math.hypot(last.x - center.x, last.y - center.y)
          const tangentAngle = angleFromLast(moves, center) + dirSignForDirection(plannerDirection) * Math.acos(Math.min(1, inner / fromRadius))
          const end = pointOnCircle(center, inner, tangentAngle)
          const distance = Math.hypot(end.x - last.x, end.y - last.y, depth - currentZ)
          const slope = Math.max(
            Math.tan(Math.max(0.25, payload.linking.rampAngle) * Math.PI / 180),
            tool.diameter / (4 * Math.PI * inner),
          )
          const verticalRate = rampRate * Math.sin(Math.atan(slope))
          const feed = Math.min(rampRate, plungeRate, verticalRate * distance / (currentZ - depth))
          moves.push({ type: 'feed', ...end, z: depth, feed, role: 'ramp' })
          currentZ = depth
        }
        enterDepth(
          moves,
          center,
          currentZ,
          depth,
          inner,
          plannerDirection,
          payload.linking.rampAngle,
          tool.diameter,
          rampRate,
          plungeRate,
          fastTraverseRate,
          payload.linking.entryType,
          note,
        )
        currentZ = depth
        cutCircle(moves, center, inner, depth, plannerDirection, feedRate, 'cut', overlapMm)
        for (let k = 1; k < rings.length; k++) {
          stepTo(moves, center, rings[k], depth, plannerDirection, feedRate)
          cutCircle(moves, center, rings[k], depth, plannerDirection, feedRate, 'cut', overlapMm)
        }
        report(roughShare * (d + 1) / levels.length)
      }
    }

    if (hasFinish && rings.length > 0 && tool.fluteLength >= topZ - boreBottomZ - EPS) {
      // The single roughing descent already reached the floor. Step directly into
      // the allowance and finish with the full flute; never lift and plunge again.
      stepTo(moves, center, finalRadius, boreBottomZ, plannerDirection, finishRate, 'lead_in')
      for (let n = 0; n < Math.max(1, finishPasses + springPasses); n++) {
        cutCircle(moves, center, finalRadius, boreBottomZ, plannerDirection, finishRate, 'finish', overlapMm)
      }
      report(1)
    } else if (hasFinish) {
      // No cleared roughing orbit, or the flute cannot span the wall in one circle: retain
      // the depth-covering finish. In particular, never plunge into untouched material
      // merely because roughing was suppressed by the stock-to-leave setting.
      const start = circleStart(center, finalRadius)
      const entryZ = entryStartZ(material, center, finalRadius + tool.diameter / 2, boreBottomZ)
      hopTo(moves, start, entryZ, retractZ, clearanceZ)

      // WO-3362: a helical finish is ONE continuous helix down the wall, then one flat circle at
      // the bottom. A plunge finish (no room to orbit, or a non-helical entry) steps down and
      // cuts a circle at each level. Each finish or spring pass is a whole wall pass: a repeat
      // goes back up inside the finished bore and descends the wall again.
      const helical = helicalAt(finalRadius)
      const levels = helical ? [boreBottomZ] : depths
      const wallPasses = helical ? Math.max(1, finishPasses + springPasses) : 1
      const circlesPerLevel = helical ? 1 : Math.max(1, finishPasses + springPasses)

      for (let w = 0; w < wallPasses; w++) {
        if (w > 0) liftTo(moves, entryZ)
        let currentZ = entryZ
        for (let d = 0; d < levels.length; d++) {
          const depth = levels[d]
          enterDepth(
            moves,
            center,
            currentZ,
            depth,
            finalRadius,
            plannerDirection,
            payload.linking.rampAngle,
            tool.diameter,
            rampRate,
            plungeRate,
            fastTraverseRate,
            payload.linking.entryType,
            note,
          )
          currentZ = depth

          for (let n = 0; n < circlesPerLevel; n++) {
            cutCircle(moves, center, finalRadius, depth, plannerDirection, finishRate, 'finish', overlapMm)
          }
          report(roughShare + (1 - roughShare) * (w * levels.length + d + 1) / (wallPasses * levels.length))
        }
      }
    }

    liftTo(moves, retractZ)
  }
  liftTo(moves, clearanceZ)

  for (const message of notices) notify?.(message)
  return proveHoleLinks(moves, payload, {clearanceZ,retractZ,topZ}, false, true)
}
