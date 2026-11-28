// 2D Chamfer toolpath generator — for V-bits and chamfer mills.
//
// ── Tip angle convention ──────────────────────────────────────────────────────
//
//   angleFromAxisDeg is the half-angle measured FROM THE TOOL AXIS (per side), in degrees:
//     angleFromAxisDeg = 45  →  90° included  →  45° each side from centre axis
//     angleFromAxisDeg = 30  →  60° included  →  30° each side from centre axis
//
//   tanHalf = tan(angleFromAxisDeg°) — used to convert between Z depth and XY radius.
//   Use toolHalfAngleRad() (from ./geometry) to deg2rad in ONE place (no halving).
//   For a 90° (included) bit (angleFromAxisDeg = 45): tanHalf = tan(45°) = 1.0, so
//   every 1 mm of depth = 1 mm of radius.
//
// ── Depth and offset model ────────────────────────────────────────────────────
//
//   chamferWidth  — desired Z depth below the reference face (mm).
//                   This is what the operator sets to control how deep the bevel goes.
//
//   tipOffset     — extra Z depth beyond chamferWidth (mm), default 0.5.
//                   Moving deeper lifts the cutting contact point up the flute to a
//                   larger effective radius, improving surface speed and finish quality.
//                   This does NOT change the visual chamfer depth — it shifts the tool
//                   centre outward (XY) by the same amount the cone widens.
//
//   zDrop    = chamferWidth + tipOffset    (total Z from reference face to tool tip)
//   zCut     = topZ − zDrop               (absolute WCS Z of the tip during cutting)
//   xyOffset = tipOffset × tanHalf         (XY path offset produced by the extra depth)
//
//   Example — 90° (included) bit, chamferWidth = 1 mm, tipOffset = 0:
//     zDrop = 1 mm, xyOffset = 0 mm. Tip travels exactly 1 mm below the face,
//     tool centre sits on the profile edge.
//
//   Example — 90° (included) bit, chamferWidth = 1 mm, tipOffset = 1 mm:
//     zDrop = 2 mm, xyOffset = 1 × tan(45°) = 1 mm. Tip is 2 mm below the face,
//     tool centre is shifted 1 mm away from the profile edge.
//
// ── Inner vs outer chamfer ────────────────────────────────────────────────────
//
//   Outer chamfer (side = 'outer'): chamfer on the outside of a wall or part edge.
//     The tool must be positioned OUTSIDE the profile. xyOffset expands the path outward.
//
//   Inner chamfer (side = 'inner'): chamfer on the inside of a hole or pocket wall.
//     The tool must be positioned INSIDE the profile. xyOffset shrinks the path inward.
//
//   When tipOffset = 0: xyOffset = 0 and the tool centre runs exactly on the profile
//   edge regardless of bit angle or which side is selected. No offset is applied.
//
// ── Direction and winding ─────────────────────────────────────────────────────
//
//   Paths are normalised to CCW (ensureCCW) and then reversed when the one
//   milling-direction rule (./millingDirection, WO-1896: climb = material on
//   the cutter's right) wants CW:
//     Outer + climb        → reverse (CW)
//     Inner + conventional → reverse (CW)

import { proveProfileLinks } from './profileLinking'
import { entryFallback, entrySkipMessage, zigzagEntry } from '../../kernel/notices/entryReport'
import { offsetPolygon, ensureCCW, toolHalfAngleRad, pointInPolygon } from './geometry'
import { resolveHeights } from './heights'
import { resolveFeedrates } from './feedrates'
import { directionForTool } from '../tool/cutHand'
import { loopWindingFor, materialSideFor } from './millingDirection'
import { chamferClosedSide, chamferOpenSide, chamferTargetLoops, offsetOpenPath } from './chamferSide'
import type { ToolpathMove } from './types'
import type { Vec2 } from '../../types'
import type { ChamferWorkerPayload } from './types'
import { checkClearSpaceCandidateSweep } from './holderClearance'
import { prepareChamferClearSpace, trimToolpathToToolReach, type ToolReachInputs } from './holderClearanceGate'
import {
  plungeTo,
  rampTo,
  rampDescent,
  cutLoopWithOverlap,
  entryMaterialOf,
  entryStartZ,
  hopTo,
  liftTo,
} from './moves'

export type { ProfileEntryObservation as ChamferClearSpaceObservation, ProfileEntryStage as ChamferClearSpaceStage } from './profileEntry'
import { planProfilePass, proveProfileWorkholding, type ProfileEntryObservation as ChamferClearSpaceObservation } from './profileEntry'

export function buildChamferToolpath(
  payload: ChamferWorkerPayload,
  onProgress?: (fraction: number, phase?: string) => void,
  notify?: (message: string) => void,
  observe?: (event: ChamferClearSpaceObservation) => void,
  deferLinksToWorker = false,
): ToolpathMove[] {
  const { params, heights, linking, tool, loops, wcsOrigin } = payload
  const plannerDirection = directionForTool(params.direction, tool)

  const angleFromAxisDeg = tool.angleFromAxisDeg
  if (!angleFromAxisDeg || angleFromAxisDeg <= 0) {
    throw new Error(
      'Chamfer operation requires a V-bit or chamfer mill with a tip angle defined. ' +
      'Edit the tool in the library and set the Tip Angle field.'
    )
  }

  // angleFromAxisDeg is already the per-side half-angle; toolHalfAngleRad just
  // converts deg->rad. Its tan converts depth to XY radius.
  const halfAngleRad = toolHalfAngleRad(angleFromAxisDeg)
  const tanHalf      = Math.tan(halfAngleRad)
  if (tanHalf < 1e-9) throw new Error(`Tip angle ${angleFromAxisDeg}° is too small for a valid chamfer calculation.`)

  const { chamferWidth, tipOffset, overlapMm } = params

  const { feedRate, plungeRate, rampRate, leadInRate, leadOutRate } = resolveFeedrates(
    tool, payload.feedrateOverride,
  )

  // All heights are stored relative to WCS origin; resolved to absolute machine Z here.
  // topZ is the reference face Z — set by resolveChamferTopZ in the store before dispatch.
  const { clearanceZ, retractZ, feedZ, topZ } = resolveHeights(heights, wcsOrigin)

  // Compute the single cutting depth for this chamfer pass.
  const zDrop    = chamferWidth + tipOffset  // total Z below the reference face
  const zCut     = topZ - zDrop             // absolute WCS Z for the tip during cutting
  const xyOffset = tipOffset * tanHalf      // XY path shift when tipOffset > 0
  // WO-3083: every entry starts ENTRY_CLEARANCE_MM above the material under the tool at the
  // entry point (was the Feed plane, Top + 5: a 3 deg ramp from there spent ~95 mm in air).
  const material = entryMaterialOf(payload, topZ, feedZ)
  const reach = Math.max(0, tool.diameter / 2)
  const startAt = (p: Vec2) => entryStartZ(material, p, reach, zCut)

  const moves: ToolpathMove[] = []
  const clearSpace = params.entryPolicy === 'clear_space' && linking.entryType !== 'ramp_linear'
  if (params.entryPolicy === 'clear_space' && linking.entryType === 'ramp_linear') notify?.('Chamfer: profile ramp kept as the Z lead-in; no sideways lead added.')
  const prepared = params.entryPolicy === 'clear_space' ? prepareChamferClearSpace(payload) : undefined
  if (params.entryPolicy === 'clear_space' && payload.entryEvidence &&
      (!payload.entryEvidence.workholding.complete || payload.entryEvidence.workholding.omissions.length > 0)) {
    throw new Error('Chamfer entry/exit: workholding evidence is incomplete; no unproved ramp or arc was published.')
  }
  if (clearSpace && !prepared?.input) {
    throw new Error(`Chamfer clear-space is unsupported: ${prepared?.reason} No on-edge entry was substituted.`)
  }

  // Filter to only closed loops; optionally restrict to specific loop IDs.
  // ADR 0003: fail loud on an orphaned selection (loop ids are regenerated on
  // every geometry re-derive) instead of silently emitting nothing.
  // The owner 11-27: an open path is cut too when it is picked (every closed loop when none is picked).
  const targetLoops = chamferTargetLoops(loops, params.loopIds)

  if (targetLoops.length === 0) {
    if (params.loopIds.length > 0 && loops.length > 0) {
      throw new Error(
        'Chamfer: the selected loop(s) no longer exist - the geometry was re-derived ' +
        '(re-import / sketch edit / projection-tolerance change regenerates loop ids). ' +
        'Open the operation, re-select the edge loop in the Geometry tab, and recompute.'
      )
    }
    throw new Error('Chamfer: no closed loop found. Select a closed edge loop, or pick an open path, in the Geometry tab.')
  }

  const isRamp    = clearSpace || linking.entryType !== 'plunge'
  const rampAngle = Math.max(0.5, Math.min(linking.rampAngle ?? 3, 30))
  const tanRamp   = Math.tan(rampAngle * Math.PI / 180)

  let completedLoops = 0
  /** One open pass at the chamfer depth: `normalSign` +1 = the air is on the travel's right. */
  const cutOpenPass = (open: Vec2[], loopId: string, normalSign: number) => {
    if (clearSpace) {
      const planned = planProfilePass({ leadInOutSizeMm: payload.linking.leadInOutSizeMm, path: open, closed: false, isOuter: true, normalSign,
        zCut, feedZ, retractZ, clearanceZ, feedRate, plungeRate, leadInRate, leadOutRate, overlapMm: 0, input: prepared!.input!,
        previous: moves.at(-1), loopId, loopIndex: completedLoops - 1, observe, notify })
      if (planned) { moves.push(...planned); return }
      notify?.(`Chamfer ${loopId}: no free-space approach could be proved; using profile ramp entry.`)
    }
    const startZ = startAt(open[0])
    hopTo(moves, open[0], startZ, retractZ, clearanceZ)
    let landed = 0
    // Spec EN2: a ramp is fed at the ramp rate (1.5 x plunge by default), not the plunge rate.
    if (isRamp) landed = rampAlongOpenPath(moves, open, startZ, zCut, tanRamp, rampRate)
    else plungeTo(moves, open, 0, zCut, plungeRate)
    // A ramp that landed past the start cuts back to it at depth first.
    for (let k = landed - 1; k >= 0; k--) {
      moves.push({ type: 'feed', x: open[k].x, y: open[k].y, z: zCut, feed: feedRate, role: 'cut' })
    }
    for (let k = 1; k < open.length; k++) {
      moves.push({ type: 'feed', x: open[k].x, y: open[k].y, z: zCut, feed: feedRate, role: 'cut' })
    }
    liftTo(moves, retractZ)
  }
  for (const loop of targetLoops) {
    // Progress checkpoint: count at the top so skipped (degenerate) loops still
    // advance the fraction to 1.0 (coarse — per loop).
    completedLoops++
    onProgress?.(completedLoops / targetLoops.length,
      targetLoops.length > 1 ? `Chamfer ${completedLoops}/${targetLoops.length}` : undefined)

    // The owner 11-27: an open path is cut with the cutter on its picked side (chamferSide.ts) and the
    // part on the other. The tool travels with the part where the milling rule wants the material.
    if (!loop.closed) {
      const bevel = chamferOpenSide(params, loop, loops) === 'left' ? 'right' : 'left'
      const materialSide = materialSideFor(plannerDirection)
      const path = bevel === materialSide ? (loop.points as Vec2[]) : ([...loop.points].reverse() as Vec2[])
      // after any reversal the material is on materialSide of the travel; the air is opposite
      const airLeft = materialSide === 'right'
      const open = offsetOpenPath(path, airLeft ? +xyOffset : -xyOffset)
      if (open.length < 2) continue
      cutOpenPass(open, loop.id, airLeft ? -1 : 1)
      continue
    }

    // Per-loop side: the operator's flip, else the loop's own pick, else holes inner (chamferSide.ts).
    const side    = chamferClosedSide(params, loop)
    const isOuter = side === 'outer'

    // WO-3021: a chamfer modeled along part of this loop. Each stretch is its
    // own open pass with the same side, tip-offset shift and direction rule;
    // the loop's other edges are never cut.
    const extent = params.loopExtents?.[loop.id]
    if (extent && extent.length > 0) {
      const wantCW = loopWindingFor(plannerDirection, isOuter) === 'cw'
      for (const span of extent) {
        const open = openChamferPath(loop.points as Vec2[], span, isOuter ? +xyOffset : -xyOffset, wantCW)
        if (!open) continue
        cutOpenPass(open, loop.id, wantCW ? (isOuter ? -1 : 1) : (isOuter ? 1 : -1))
      }
      continue
    }

    // Shift the tool path by xyOffset relative to the profile edge.
    // Positive (outward) for outer chamfer; negative (inward) for inner chamfer.
    // When tipOffset = 0, xyOffset = 0 and the loop is used as-is.
    const offsetDist  = isOuter ? +xyOffset : -xyOffset
    let cutZ = zCut
    let chamferPath = Math.abs(offsetDist) < 1e-9
      ? (loop.points as Vec2[]).map(p => ({ x: p.x, y: p.y }))
      : offsetPolygon(loop.points, offsetDist)
    if (!chamferPath || chamferPath.length < 2) continue
    if (!isOuter && xyOffset > 0 && chamferPath.some(p => !pointInPolygon(p, loop.points))) {
      // A clipped inward miter crosses the opposite wall at an acute corner.
      // An unlimited miter is safe but leaves the corner's bevel uncut. Use
      // the same authored bevel with the tip on its lower edge instead.
      chamferPath = loop.points.map(p => ({ x: p.x, y: p.y }))
      cutZ = topZ - chamferWidth
      notify?.('Chamfer: the inner corner cannot fit the tip offset; used zero tip offset for this loop to finish the same bevel.')
    }

    // Reverse from the CCW default when the combination requires CW travel.
    const needsReverse = loopWindingFor(plannerDirection, isOuter) === 'cw'

    const ccw  = ensureCCW(chamferPath as Vec2[])
    const path = needsReverse ? ([...ccw].reverse() as Vec2[]) : (ccw as Vec2[])

    if (clearSpace) {
      const planned = planProfilePass({ leadInOutSizeMm: payload.linking.leadInOutSizeMm, path, isOuter, zCut: cutZ, feedZ, retractZ, clearanceZ,
        feedRate, plungeRate, leadInRate, leadOutRate, overlapMm, input: prepared!.input!, previous: moves[moves.length - 1],
        loopId: loop.id, loopIndex: completedLoops - 1, observe, notify })
      if (planned) { moves.push(...planned); continue }
      notify?.(`Chamfer ${loop.id}: no free-space approach could be proved; using profile ramp entry.`)
    }

    // First entry through Clearance, later hops at Retract (WO-3083), down to just above the
    // material, then enter at cutting depth.
    const startZ = entryStartZ(material, path[0], reach, cutZ)
    hopTo(moves, path[0], startZ, retractZ, clearanceZ)

    if (isRamp) {
      // Ramp entry: descend gradually along the path profile rather than plunging straight down.
      const lap = rampAtSetAngle(moves, path, startZ, cutZ, tanRamp, rampRate, overlapMm) // Spec EN2
      const lapStart = moves.length
      cutLoopWithOverlap(moves, lap.path, lap.fromIdx, cutZ, feedRate, overlapMm)
      // The tool already stands on the lap's first point: drop that zero-length feed.
      const landed = moves[lapStart - 1], firstCut = moves[lapStart]
      if (landed && firstCut && landed.x === firstCut.x && landed.y === firstCut.y && landed.z === firstCut.z) moves.splice(lapStart, 1)
    } else {
      // Plunge entry: drop straight to cutting depth at the start point.
      plungeTo(moves, path, 0, cutZ, plungeRate)
      cutLoopWithOverlap(moves, path, 0, cutZ, feedRate, overlapMm)
    }

    liftTo(moves, retractZ)
  }
  // The operation's final exit to Clearance (the clear-space plan makes its own).
  liftTo(moves, clearanceZ)

  const linked = deferLinksToWorker ? moves : proveProfileLinks(moves, payload, {topZ,retractZ,clearanceZ})
  if (clearSpace) {
    if (moves.length === 0) throw new Error('Chamfer clear-space is unsupported: no nondegenerate cutting loop was produced.')
    // WO-1941/WO-1575: a later reach trim is not proof that a planned lead worked.
    // Reuse the production check unchanged and refuse a modified strategy here.
    const reach = trimToolpathToToolReach({ ...payload, ...(payload as ToolReachInputs), operation: 'Chamfer', moves: linked, plungeRate })
    if (reach.moves.length !== linked.length || reach.moves.some((m, i) =>
      m.x !== linked[i].x || m.y !== linked[i].y || m.z !== linked[i].z || m.type !== linked[i].type)) {
      throw new Error('Chamfer clear-space is unsupported: the existing reach check modifies the planned motion. No on-edge entry was substituted.')
    }
    for (const notice of prepared!.notices) notify?.(notice)
    const report = checkClearSpaceCandidateSweep({ ...prepared!.input!, from: moves[0], to: moves[0] })
    notify?.(report.scope === 'tool-shank-and-holder'
      ? 'Chamfer clear-space: tool, shank and available holder checked; approach before the first programmed position is not established.'
      : 'Chamfer clear-space: tool and shank checked only; holder clearance and approach before the first programmed position are not established.')
  }
  if (params.entryPolicy === 'clear_space' && payload.workholding?.length && !prepared?.input) {
    throw new Error(`Chamfer entry/exit: ${prepared?.reason} No unproved workholding route was published.`)
  }
  if (prepared?.input) proveProfileWorkholding(linked, prepared.input)
  return linked
}

/**
 * WO-3021: the stretch [start, end] (mm along the closed loop's own point
 * order from points[0]; end may pass the loop's length) as an open path,
 * shifted by `offset` (+ outward) the way offsetPolygon shifts a whole loop
 * (mitred joins, capped at 4x), in the travel direction the milling rule
 * wants. undefined when the stretch is shorter than a micron.
 */
export function openChamferPath(points: Vec2[], span: [number, number], offset: number, wantCW: boolean): Vec2[] | undefined {
  const n = points.length
  if (n < 2) return undefined
  const cum = [0]
  for (let i = 0; i < n; i++) {
    const a = points[i], b = points[(i + 1) % n]
    cum.push(cum[i] + Math.hypot(b.x - a.x, b.y - a.y))
  }
  const total = cum[n]
  if (!(total > 1e-9)) return undefined
  const start = Math.max(0, span[0])
  const end = Math.min(span[1], start + total)
  if (!(end - start > 1e-3)) return undefined
  const at = (s: number): Vec2 => {
    const lap = Math.floor(s / total)
    const local = s - lap * total
    let i = 0
    while (i < n - 1 && cum[i + 1] < local) i++
    const segLen = cum[i + 1] - cum[i]
    const t = segLen > 1e-12 ? (local - cum[i]) / segLen : 0
    const a = points[i], b = points[(i + 1) % n]
    return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }
  }
  const raw: Vec2[] = [at(start)]
  for (let lap = 0; lap < 2; lap++) {
    for (let i = 0; i < n; i++) {
      const s = cum[i] + lap * total
      if (s > start + 1e-9 && s < end - 1e-9) raw.push({ x: points[i].x, y: points[i].y })
    }
  }
  raw.push(at(end))
  const path = raw.filter((p, i) => i === 0 || Math.hypot(p.x - raw[i - 1].x, p.y - raw[i - 1].y) > 1e-9)
  if (path.length < 2) return undefined

  let area = 0
  for (let i = 0; i < n; i++) {
    const a = points[i], b = points[(i + 1) % n]
    area += a.x * b.y - b.x * a.y
  }
  const ccw = area > 0
  let shifted = path
  if (Math.abs(offset) > 1e-9) {
    // Outward normal of travel (dx, dy) along the loop's own order.
    const normal = (a: Vec2, b: Vec2): Vec2 => {
      const len = Math.hypot(b.x - a.x, b.y - a.y)
      const nx = (b.y - a.y) / len, ny = -(b.x - a.x) / len
      return ccw ? { x: nx, y: ny } : { x: -nx, y: -ny }
    }
    shifted = path.map((p, i) => {
      const n1 = i > 0 ? normal(path[i - 1], p) : undefined
      const n2 = i < path.length - 1 ? normal(p, path[i + 1]) : undefined
      if (!n1 || !n2) {
        const only = (n1 ?? n2)!
        return { x: p.x + only.x * offset, y: p.y + only.y * offset }
      }
      const bx = n1.x + n2.x, by = n1.y + n2.y
      const bLen = Math.hypot(bx, by)
      if (bLen < 1e-10) return { x: p.x + n1.x * offset, y: p.y + n1.y * offset }
      const cos = (bx * n1.x + by * n1.y) / bLen
      const miter = Math.max(-4 * Math.abs(offset), Math.min(4 * Math.abs(offset), offset / Math.max(cos, 1e-10)))
      return { x: p.x + (bx / bLen) * miter, y: p.y + (by / bLen) * miter }
    })
  }
  return ccw === wantCW ? [...shifted].reverse() : shifted
}

/** Ramp from fromZ to toZ along an open path from its start, turning back at
 *  each end when the path is shorter than the ramp. Returns the index where
 *  toZ is reached. */
function rampAlongOpenPath(
  moves: ToolpathMove[], path: Vec2[], fromZ: number, toZ: number, tanAngle: number, rampRate: number,
): number {
  const drop = fromZ - toZ
  if (drop <= 1e-6) {
    plungeTo(moves, path, 0, toZ, rampRate)
    return 0
  }
  let available=0
  for(let i=1;i<path.length;i++)available+=Math.hypot(path[i].x-path[i-1].x,path[i].y-path[i-1].y)
  if(drop/tanAngle>available*100) {
    const selected=entryFallback({ramp:()=>zigzagEntry(path.map(p=>({...p,z:toZ})),fromZ,tanAngle)})
    if(!selected)throw new Error(entrySkipMessage(`Chamfer at (${path[0].x.toFixed(2)}, ${path[0].y.toFixed(2)})`))
    for(const p of selected.value)moves.push({type:'feed',...p,feed:rampRate,role:'ramp'})
    return 0
  }
  let landed = 0
  rampDescent(moves, (length, visit) => {
    let traveled = 0, i = 0, dir = 1
    for (let step = 0; step < path.length * 100 && traveled < length; step++) {
      let j = i + dir
      if (j < 0 || j >= path.length) { dir = -dir; j = i + dir }
      traveled += Math.hypot(path[j].x - path[i].x, path[j].y - path[i].y)
      visit(path[j], traveled)
      i = j
    }
    landed = i
  }, fromZ, toZ, drop / tanAngle, rampRate)
  return landed
}

/** A landing closer than this to a loop vertex moves off it, so no feed move is shorter (spec F4). */
const RAMP_LANDING_MIN_PIECE_MM = 0.11

/**
 * Ramp from fromZ to toZ along the closed loop from path[0] at the operator's ramp angle
 * (spec EN2). The ramp lands where its own length ends, on the edge it is on, and not at the
 * next corner: on a long edge a corner landing made the ramp shallower than set and ran the
 * rest of that edge at ramp feed. Never steeper than set: when the landing, or the end of the
 * seam overlap that starts from it, would leave a piece shorter than RAMP_LANDING_MIN_PIECE_MM
 * beside a vertex, the landing moves forward (at most about 1 mm).
 * Returns the loop to cut at full depth and its start index. That loop starts AT the landing
 * point, so the lap closes there and no stretch is cut twice (spec F2).
 */
function rampAtSetAngle(
  moves: ToolpathMove[], path: Vec2[], fromZ: number, toZ: number, tanAngle: number, rampRate: number, overlapMm: number,
): { path: Vec2[]; fromIdx: number } {
  const n = path.length, drop = fromZ - toZ
  if (drop <= 1e-6) return { path, fromIdx: 0 }
  const length = drop / tanAngle
  const segs = path.map((p, i) => Math.hypot(path[(i + 1) % n].x - p.x, path[(i + 1) % n].y - p.y))
  const perimeter = segs.reduce((sum, seg) => sum + seg, 0)
  // A ramp far longer than the loop keeps the shared builder and its zigzag fallback.
  if (!(perimeter > 1e-9) || length > 50 * perimeter) return { path, fromIdx: rampTo(moves, path, 0, fromZ, toZ, tanAngle, rampRate) }
  /** Segment index and offset into it of the point `distance` along the loop from path[0]. */
  const locate = (distance: number): { i: number; along: number } => {
    let rest = ((distance % perimeter) + perimeter) % perimeter
    for (let i = 0; i < n; i++) { if (rest < segs[i]) return { i, along: rest }; rest -= segs[i] }
    return { i: 0, along: 0 }
  }
  const leavesShortPiece = (distance: number): boolean => {
    const at = locate(distance), min = RAMP_LANDING_MIN_PIECE_MM
    return segs[at.i] >= 2 * min && (at.along < min || segs[at.i] - at.along < min) && at.along > 1e-9
  }
  // First landing at or past the set length that leaves no short piece, at itself or at the overlap end.
  let landingAt = length
  for (let tries = 0; tries < 20; tries++) {
    if (!leavesShortPiece(landingAt) && !(overlapMm > 0 && leavesShortPiece(landingAt + overlapMm))) break
    landingAt += RAMP_LANDING_MIN_PIECE_MM / 2
    if (tries === 19) landingAt = length
  }
  let traveled = 0
  for (let step = 0; step < n * 50; step++) {
    const i = step % n, j = (i + 1) % n, seg = segs[i]
    if (!(seg > 1e-12)) continue
    if (traveled + seg >= landingAt - 1e-9) {
      const along = landingAt - traveled
      if (seg - along < RAMP_LANDING_MIN_PIECE_MM) {
        moves.push({ type: 'feed', x: path[j].x, y: path[j].y, z: toZ, feed: rampRate, role: 'ramp' })
        return { path, fromIdx: j }
      }
      const t = along / seg
      const landing = { x: path[i].x + t * (path[j].x - path[i].x), y: path[i].y + t * (path[j].y - path[i].y) }
      moves.push({ type: 'feed', ...landing, z: toZ, feed: rampRate, role: 'ramp' })
      return { path: [landing, ...Array.from({ length: n }, (_, k) => path[(j + k) % n])], fromIdx: 0 }
    }
    traveled += seg
    moves.push({ type: 'feed', x: path[j].x, y: path[j].y, z: fromZ - (traveled / landingAt) * drop, feed: rampRate, role: 'ramp' })
  }
  return { path, fromIdx: 0 }
}
