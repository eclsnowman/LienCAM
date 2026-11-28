// pocket2d.ts — 2D Pocket toolpath generator.
//
// Generates concentric offset ring toolpaths for clearing pocket floors with a
// flat or ball end mill. Supports islands, multiple depths, finish contour passes,
// helical entry, ramp entry, and both outside-in and inside-out fill orders.
//
// Algorithm overview
//   1. Offset the pocket boundary inward by (toolRadius + wallStock) to get the
//      outermost ring the tool centre can travel without cutting into the wall stock.
//   2. Generate successive inward rings at the requested stepover, preserving every
//      source vertex while subdividing long segments for smooth output.
//   3. Keep links down only when the accumulated cutter sweep proves them clear;
//      otherwise retract, reposition, and re-enter.
//   4. Expand islands by tool radius plus wall stock, bridge them during ring travel,
//      then cut each complete island roughing contour at every depth.
//   5. Validate complete island contours against the outer tool-center envelope and
//      every other island; fail loudly when the selected cutter cannot fit.
//   6. At final depth, optionally finish both the outer wall and every island wall at
//      their exact tool-radius offsets with internal-wall winding reversed.

import { motionRoleClass } from '../heights/moveRoles'
import { protectIslandAllowance, provePocketLinks, type PocketHelixEntry } from './pocketLinking'
import { entryFallback, reportEntry, zigzagEntry } from '../../kernel/notices/entryReport'
import { signedArea, ensureCCW, centroid, pointInPolygon, largestLoop, minRadiusFrom, minSqDistToLoop, findContainingLoop, distToPolyBoundary, distancesToPolyBoundary } from './geometry'
import { offsetLoop, offsetLoopsUnited } from './face2d/clipperOffset'
import { resolveHeights } from './heights'
import { ZDexelField } from '../../cam3d/stock'
import { LOAD_FEED_FLOOR } from '../../kernel/estimators/loadFeed'
import { loadFeedProbeOnField, PROBE_CELL_MM } from './loadFeedProbe'
import { resolveFeedrates } from './feedrates'
import { assertPocketEntryAllowed } from './pocketEntryPolicy'
import { entryStartZ, entryStartAlong, materialUnder, helixDescent, helixFits, rampDescent, resolveFloorHopMm, usableStock } from './moves'
import { assertToolFluteReach, operatorLoopRef } from './toolFluteReach'
import { resolveDirection, type PassRole } from '../../kernel/direction/service'
import { clearanceAllowanceMmOf, type ToolReachInputs } from './holderClearanceGate'
import { applyRestAir2d } from './restAir2d'
import { finalProfileDeparture, profileDepartureReplayRegion, terminalProfileCuts } from './profileEntry'
import { prepareProfileClearSpace } from './holderClearanceGate'
import { appendCornerRelief } from './cornerRelief2d'
import { roundPocketRingCorners } from './pocketRingCorners'
import { EngagementFeedQuantizer, SweptMaterialIndex, nominalEngagement } from './engagement2d'
import type { StockState } from './stockState'
import type { CutRegion, EarlierPocketCut } from './earlierCutRegions'
import {
  reduceRegionAroundKeepOuts, workholdingDepthBands, workholdingIslandNotice,
  type ReducedRegion,
} from './adaptiveClearing2d/engine/workholdingIsland'
import type { ToolpathMove, LoopData, PocketWorkerPayload, PocketParams, ToolpathStockBlock } from './types'


type Pt2 = { x: number; y: number }

interface IslandContourGroup {
  roughPaths: Pt2[][]
  finishPaths: Pt2[][]
}

const SAMPLE_FRAC   = 0.5
const MAX_MOVES     = 150_000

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

function rapidTo(moves: ToolpathMove[], point: Pt2, z: number): void {
  moves.push({ type: 'rapid', x: point.x, y: point.y, z, role: 'rapid' })
}

function feedTo(
  moves: ToolpathMove[],
  point: Pt2,
  z: number,
  feedRate: number,
  role: ToolpathMove['role'] = 'cut',
): void {
  moves.push({ type: 'feed', x: point.x, y: point.y, z, feed: feedRate, role })
}

function plungeAt(
  moves: ToolpathMove[],
  point: Pt2,
  depth: number,
  feedRate: number,
): void {
  feedTo(moves, point, depth, feedRate, 'plunge')
}

function retractLinkPlunge(
  moves: ToolpathMove[],
  fromPt: Pt2,
  toPt: Pt2,
  retractZ: number,
  depth: number,
  plungeRate: number,
): void {
  rapidTo(moves, fromPt, retractZ)
  rapidTo(moves, toPt, retractZ)
  plungeAt(moves, toPt, depth, plungeRate)
}
const MIN_AREA_FRAC = 0.05   // keep rings with area ≥ MIN_AREA_FRAC × π × R_tool²

// ── Arc-length parameterised closed curve ──────────────────────────────────────

interface ArcCurve { pts: Pt2[]; cumLen: number[]; total: number }

function buildArcCurve(pts: Pt2[]): ArcCurve {
  const n = pts.length
  const cumLen: number[] = [0]
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    cumLen.push(cumLen[i] + Math.hypot(pts[j].x - pts[i].x, pts[j].y - pts[i].y))
  }
  return { pts, cumLen, total: cumLen[n] }
}

function sampleAt(c: ArcCurve, t: number): Pt2 {
  if (c.total < 1e-9) return c.pts[0]
  const target = (((t % 1) + 1) % 1) * c.total
  let lo = 0, hi = c.pts.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (c.cumLen[mid + 1] < target) lo = mid + 1; else hi = mid
  }
  const sl = c.cumLen[lo + 1] - c.cumLen[lo]
  const u  = sl < 1e-10 ? 0 : (target - c.cumLen[lo]) / sl
  const j  = (lo + 1) % c.pts.length
  return { x: c.pts[lo].x + u * (c.pts[j].x - c.pts[lo].x),
           y: c.pts[lo].y + u * (c.pts[j].y - c.pts[lo].y) }
}

function nearestT(pt: Pt2, c: ArcCurve): number {
  // Coarse scan then refine — more samples for longer curves for accuracy
  const samples = Math.max(48, Math.min(400, Math.ceil(c.total / 0.5)))
  let bestT = 0, bestD = Infinity
  for (let i = 0; i < samples; i++) {
    const t = i / samples, p = sampleAt(c, t)
    const d = (p.x - pt.x) ** 2 + (p.y - pt.y) ** 2
    if (d < bestD) { bestD = d; bestT = t }
  }
  return bestT
}

function tangentAt(c: ArcCurve, t: number): Pt2 {
  if (c.total < 1e-9 || c.pts.length < 2) return { x: 1, y: 0 }
  const target = (((t % 1) + 1) % 1) * c.total
  let lo = 0, hi = c.pts.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (c.cumLen[mid + 1] < target) lo = mid + 1; else hi = mid
  }
  const j  = (lo + 1) % c.pts.length
  const dx = c.pts[j].x - c.pts[lo].x, dy = c.pts[j].y - c.pts[lo].y
  const len = Math.hypot(dx, dy)
  return len < 1e-9 ? { x: 1, y: 0 } : { x: dx / len, y: dy / len }
}

// ── Ring generation ────────────────────────────────────────────────────────────
// Returns all generations in outside-in order: generations[0] = outermost.
// Each generation may contain multiple loops (non-convex pockets that split).

/**
 * Walk a directed closed curve by exact arc distance without ever chord-cutting
 * a source vertex. Each source edge is subdivided independently, so every
 * crossed vertex is emitted and every emitted segment is <= maxStep long.
 *
 * With no callback this is the exact move-count preflight. Supplying a callback
 * replays the identical partition and reports exact accumulated travel for Z.
 */
function walkArcDistance(
  curve: ArcCurve, startT: number, totalDistance: number, maxStep: number,
  onSample?: (point: Pt2, traveled: number) => void,
  moveLimit = Number.POSITIVE_INFINITY,
): number {
  if (curve.total < 1e-9 || curve.pts.length === 0 || totalDistance <= 1e-12) return 0

  const epsilon = Math.max(1e-10, curve.total * 1e-12)
  const normalizedT = ((startT % 1) + 1) % 1
  const startDistance = normalizedT * curve.total
  const stepLimit = Math.max(0.01, maxStep)
  const segmentCount = curve.pts.length

  // If startDistance is exactly a source vertex, use its outgoing edge.
  let segment = 0
  while (segment < segmentCount - 1 &&
         curve.cumLen[segment + 1] <= startDistance + epsilon) segment++
  let localDistance = Math.max(0, startDistance - curve.cumLen[segment])
  let traveled = 0
  let moveCount = 0
  let zeroEdgeGuard = 0

  while (traveled < totalDistance - epsilon) {
    const edgeLength = curve.cumLen[segment + 1] - curve.cumLen[segment]
    if (edgeLength <= epsilon || edgeLength - localDistance <= epsilon) {
      segment = (segment + 1) % segmentCount
      localDistance = 0
      zeroEdgeGuard++
      if (zeroEdgeGuard > segmentCount) {
        throw new Error('Pocket 2D Profile Ramp: first scheduled ring contains no walkable edge.')
      }
      continue
    }
    zeroEdgeGuard = 0

    const available = edgeLength - localDistance
    const span = Math.min(totalDistance - traveled, available)
    const subdivisions = Math.max(1, Math.ceil(span / stepLimit))
    if (Number.isFinite(moveLimit) && moveCount + subdivisions > moveLimit)
      return moveLimit + 1
    const a = curve.pts[segment]
    const b = curve.pts[(segment + 1) % segmentCount]

    if (onSample) {
      for (let index = 1; index <= subdivisions; index++) {
        const alongSpan = span * index / subdivisions
        const sampleTravel = traveled + alongSpan
        const reachesVertex = index === subdivisions && span >= available - epsilon
        if (reachesVertex) {
          onSample(b, sampleTravel)
        } else {
          const u = Math.min(1, (localDistance + alongSpan) / edgeLength)
          onSample({
            x: a.x + u * (b.x - a.x),
            y: a.y + u * (b.y - a.y),
          }, sampleTravel)
        }
      }
    }

    moveCount += subdivisions
    traveled += span
    localDistance += span
    if (localDistance >= edgeLength - epsilon) {
      segment = (segment + 1) % segmentCount
      localDistance = 0
    }
  }

  return moveCount
}

function assertPocketMoveCapacity(
  moves: ToolpathMove[], additionalMoves: number, context: string,
): void {
  if (moves.length + Math.max(0, additionalMoves) <= MAX_MOVES) return
  throw new Error(
    `Pocket 2D would exceed the ${MAX_MOVES}-move safety limit while ${context}. ` +
    'Refusing to return a silently truncated or partial toolpath. Increase stepover, ' +
    'increase the ramp angle, reduce pocket depth, or split the operation.',
  )
}

function generateRings(
  outerPts: Pt2[], toolRadius: number, wallStock: number, stepover: number,
): { generations: Pt2[][][]; finishPath: Pt2[] | null } {
  const minArea = Math.PI * toolRadius * toolRadius * MIN_AREA_FRAC

  let current: Pt2[][] = cleanOffsetLoops(offsetLoop(outerPts, -(toolRadius + wallStock)), minArea)
  if (current.length === 0) return { generations: [], finishPath: null }

  const generations: Pt2[][][] = []
  while (generations.length < 2000 && current.length > 0) {
    generations.push(current)
    const next: Pt2[][] = []
    for (const loop of current) {
      const loopArea = Math.abs(signedArea(loop))
      next.push(...cleanOffsetLoops(offsetLoop(loop, -stepover), minArea, loopArea))
    }
    current = next
  }

  // Centre cleanup: step inward from the last regular ring using toolRadius
  // (not stepover) until the robust offsetter returns nothing.
  //
  // Why a separate minArea here: the main-loop minArea (5 % of tool circle)
  // stops rings that are too small for a meaningful stepover pass, but it is
  // far too aggressive for centre cleanup — it truncates the inward march
  // while the enclosed area is still larger than the tool can reach.  We use
  // a near-zero threshold so only truly degenerate geometry is rejected.
  //
  // Each loop in the last generation is processed independently, so pockets
  // that have already split into sub-regions each get their own cleanup chain.
  const cleanupMinArea = 1e-4   // essentially zero — let the geometry decide
  if (generations.length > 0) {
    let cleanupSrc = generations[generations.length - 1]
    for (let guard = 0; guard < 500; guard++) {
      const next: Pt2[][] = []
      for (const loop of cleanupSrc) {
        const loopArea = Math.abs(signedArea(loop))
        next.push(...cleanOffsetLoops(offsetLoop(loop, -toolRadius), cleanupMinArea, loopArea))
      }
      if (next.length === 0) break
      generations.push(next)
      cleanupSrc = next
    }
  }

  // Finish-contour path at exact tool-centre offset (no wall stock)
  let finishPath: Pt2[] | null = null
  if (wallStock > 0) {
    const subs = cleanOffsetLoops(offsetLoop(outerPts, -toolRadius), 0)
    finishPath = subs.length > 0 ? largestLoop(subs) : null
  }
  return { generations, finishPath }
}

/**
 * Subdivide one complete revolution without losing the source polygon vertices.
 *
 * Uniform arc-length sampling alone turns every sharp vertex that falls between
 * samples into a chord. On rectangular offsets that visibly clips all four
 * corners. This walks from the arbitrary start parameter to each subsequent
 * source vertex, subdivides only the intervening segment, and emits the vertex
 * itself exactly before continuing.
 */
function fullLoopSamples(c: ArcCurve, startT: number, maxStep: number): Pt2[] {
  if (c.total < 1e-9 || c.pts.length === 0) return []

  const normalizedT = ((startT % 1) + 1) % 1
  const startDistance = normalizedT * c.total
  const stops: { distance: number; point: Pt2 }[] = []
  const distanceEpsilon = Math.max(1e-9, c.total * 1e-12)

  for (let i = 0; i < c.pts.length; i++) {
    let distance = c.cumLen[i] - startDistance
    while (distance <= distanceEpsilon) distance += c.total
    if (distance <= c.total + distanceEpsilon)
      stops.push({ distance: Math.min(distance, c.total), point: c.pts[i] })
  }

  stops.sort((a, b) => a.distance - b.distance)
  const startPoint = sampleAt(c, normalizedT)
  if (stops.length === 0 || Math.abs(stops[stops.length - 1].distance - c.total) > distanceEpsilon)
    stops.push({ distance: c.total, point: startPoint })

  const samples: Pt2[] = []
  let previousDistance = 0
  for (const stop of stops) {
    const span = stop.distance - previousDistance
    if (span <= distanceEpsilon) continue
    const subdivisions = Math.max(1, Math.ceil(span / Math.max(maxStep, 0.01)))
    for (let i = 1; i <= subdivisions; i++) {
      if (i === subdivisions) {
        samples.push(stop.point)
      } else {
        const distance = previousDistance + span * i / subdivisions
        samples.push(sampleAt(c, (startDistance + distance) / c.total))
      }
    }
    previousDistance = stop.distance
  }

  return samples
}

// ── Loop classifier ────────────────────────────────────────────────────────────

function cleanOffsetLoops(raw: Pt2[][], minArea: number, parentArea = Infinity): Pt2[][] {
  return raw
    .filter(l => l.length >= 3 && l.every(p => isFinite(p.x) && isFinite(p.y)))
    .map(l => ensureCCW([...l]) as Pt2[])
    .filter(l => {
      const area = Math.abs(signedArea(l))
      return area >= minArea && area < parentArea * 0.999
    })
}

function classifyLoops(loops: LoopData[]): { outerBounds: LoopData[]; islandPool: LoopData[] } {
  const byType = loops.some(l => l.type === 'contour' || l.type === 'hole')
  if (byType && loops.some(l => l.type === 'contour')) {
    // A loop's type says which way its source wound it, not what it bounds here. On a
    // drawing a pocket is a 'contour' and its island a 'hole'; on an STL the pocket's
    // opening in the top face is a 'hole' and an island's top is a 'contour'. When the
    // picks nest cleanly (each pair one inside the other, or apart), nest them by where
    // they lie: a loop inside an even number of the other picks (none, two, ...) bounds
    // a region, one inside an odd number is an island of the loop around it. A drawing
    // whose holes lie in its contours nests exactly as its types say. Picks that cross
    // keep their types, so a crossing island is still refused, never silently dropped.
    const area = (l: LoopData) => Math.abs(signedArea(l.points as Pt2[]))
    const inside = (a: LoopData, b: LoopData) => (a.points as Pt2[]).filter(p => pointInPolygon(p, b.points as Pt2[])).length
    // The same outline picked twice (a part's top and bottom chains) counts once.
    const same = (a: LoopData, b: LoopData) => {
      const ca = centroid(a.points as Pt2[]), cb = centroid(b.points as Pt2[])
      return Math.abs(area(a) - area(b)) <= Math.max(1e-6, 1e-6 * area(a)) && Math.hypot(ca.x - cb.x, ca.y - cb.y) <= 1e-4
    }
    const within = (a: LoopData, b: LoopData) => !same(a, b) && area(b) > area(a) && inside(a, b) === a.points.length
    const crossing = loops.some(a => loops.some(b => {
      if (a === b || same(a, b) || area(b) <= area(a)) return false
      const n = inside(a, b)
      return n > 0 && n < a.points.length
    }))
    if (crossing) return { outerBounds: loops.filter(l => l.type === 'contour'), islandPool: loops.filter(l => l.type === 'hole') }
    const depth = (loop: LoopData) => {
      const around = loops.filter(o => o !== loop && within(loop, o))
      return around.filter((o, i) => !around.slice(0, i).some(prior => same(prior, o))).length
    }
    const inner = new Set(loops.filter(l => depth(l) % 2 === 1))
    return { outerBounds: loops.filter(l => !inner.has(l)), islandPool: loops.filter(l => inner.has(l)) }
  }
  if (byType) {
    // Holes picked with no contour: an STL's bores and reliefs load as 'hole'
    // chains, and a bore picked alone is the region to clear. Nest the picks the
    // way 2D Adaptive does (adaptiveClearing2d/engine/index.ts): largest first, a
    // loop inside no larger picked loop bounds a region of its own, and a loop
    // inside one is that region's island.
    const outerBounds: LoopData[] = []
    const islandPool: LoopData[] = []
    const byArea = [...loops].sort((a, b) =>
      Math.abs(signedArea(b.points as Pt2[])) - Math.abs(signedArea(a.points as Pt2[])))
    for (const loop of byArea) {
      const c = centroid(loop.points as Pt2[])
      if (outerBounds.some(o => pointInPolygon(c, o.points as Pt2[]))) islandPool.push(loop)
      else outerBounds.push(loop)
    }
    return { outerBounds: loops.filter(l => outerBounds.includes(l)), islandPool }
  }
  const outer   = loops.filter(l => signedArea(l.points as Pt2[]) > 0)
  const islands = loops.filter(l => signedArea(l.points as Pt2[]) <= 0)
  if (outer.length === 0) {
    const sorted = [...loops].sort((a, b) =>
      Math.abs(signedArea(b.points as Pt2[])) - Math.abs(signedArea(a.points as Pt2[])))
    return { outerBounds: [sorted[0]], islandPool: sorted.slice(1) }
  }
  return { outerBounds: outer, islandPool: islands }
}

/**
 * WO-1579. Where workholding reaches into the depths this pocket cuts, its footprint -
 * grown by the Shank clearance - is taken out of the region like an island, so the
 * rings route around a clamp and clear everything else. No workholding in reach
 * leaves the classified loops exactly as they were. The worker's reach trim still
 * runs on the result.
 *
 * WO-1618. The footprint is taken out only at the depths that reach it: the depths
 * are cut in bands, each with its own region, so a vise under a through pocket leaves
 * the pocket cleared in full down to just above the vise top.
 */
interface PocketDepthBand {
  depths: number[]
  reduced: ReducedRegion | null
  addedFloorZ?: number
  workholdingTopZ?: number
}

function pocketDepthBands(
  classified: { outerBounds: LoopData[]; islandPool: LoopData[] },
  payload: PocketWorkerPayload,
  topZ: number,
  allDepths: number[],
): PocketDepthBand[] {
  const reach = payload as PocketWorkerPayload & ToolReachInputs
  if (!reach.workholding || reach.workholding.length === 0) return [{ depths: allDepths, reduced: null }]
  const region = [
    ...classified.outerBounds.map(l => ensureCCW([...l.points as Pt2[]]) as Pt2[]),
    ...classified.islandPool.map(l => {
      const pts = [...l.points as Pt2[]]
      return signedArea(pts) > 0 ? pts.reverse() : pts
    }),
  ]
  const bands: PocketDepthBand[] = []
  for (const band of workholdingDepthBands({
    meshes: reach.workholding,
    depths: allDepths,
    topZ: topZ + Math.max(0, payload.tool.fluteLength || 0),
    allowanceMm: clearanceAllowanceMmOf(reach),
  })) {
    const reduced = reduceRegionAroundKeepOuts(region, band.keepOuts)
    const above = bands[bands.length - 1]
    // A floor added for a footprint that takes nothing more out of THIS region is dropped.
    if (above && Math.abs((above.reduced?.removedAreaMm2 ?? 0) - (reduced?.removedAreaMm2 ?? 0)) <= 1e-3) {
      if (above.addedFloorZ !== undefined) above.depths.pop()
      above.depths.push(...band.depths)
      above.addedFloorZ = band.addedFloorZ
      above.workholdingTopZ = band.workholdingTopZ
      continue
    }
    bands.push({ depths: [...band.depths], reduced, addedFloorZ: band.addedFloorZ, workholdingTopZ: band.workholdingTopZ })
  }
  const last = bands[bands.length - 1]
  if (last.addedFloorZ !== undefined) {
    last.depths.pop()
    delete last.addedFloorZ
    delete last.workholdingTopZ
  }
  return bands
}

function classifyBand(
  classified: { outerBounds: LoopData[]; islandPool: LoopData[] },
  band: PocketDepthBand,
): { outerBounds: LoopData[]; islandPool: LoopData[]; underWorkholding?: true } {
  const { reduced } = band
  if (!reduced) return classified
  if (!reduced.loops.some(points => signedArea(points) > 0)) {
    return { outerBounds: [], islandPool: [], underWorkholding: true }
  }
  const pieces: LoopData[] = reduced.loops.map((points, index) => ({
    id: `workholding-region-${index}`,
    points,
    closed: true,
    type: signedArea(points) > 0 ? 'contour' : 'hole',
  }))
  return {
    outerBounds: pieces.filter(l => l.type === 'contour'),
    islandPool: pieces.filter(l => l.type === 'hole'),
  }
}

function formatMm(mm: number): string {
  return String(Number(mm.toFixed(2)))
}

// ── Depth array ────────────────────────────────────────────────────────────────

// ── Entry: ramp along a curve ──────────────────────────────────────────────────

function rampAlongPath(
  moves: ToolpathMove[], curve: ArcCurve,
  startT: number, fromZ: number, toZ: number,
  tanAngle: number, rampRate: number,
): number {
  if (fromZ <= toZ + 1e-6) return startT
  const totalDrop = fromZ - toZ
  const effectiveTan = Math.max(tanAngle, 0.001)
  const neededArc = totalDrop / effectiveTan
  const step      = Math.max(0.1, Math.min(2.0, curve.total / 36))
  const remainingMoves = Math.max(0, MAX_MOVES - moves.length)
  const rampMoveCount = walkArcDistance(
    curve, startT, neededArc, step, undefined, remainingMoves,
  )
  if (rampMoveCount > remainingMoves) {
    throw new Error(
      `Pocket 2D Profile Ramp requires more than the ${remainingMoves} remaining moves, ` +
      'which would exceed ' +
      `the ${MAX_MOVES}-move safety limit. Increase the ramp angle or use Plunge. ` +
      'Refusing to replace the requested ramp with a silent plunge.',
    )
  }

  rampDescent(moves, (length, visit) => {
    walkArcDistance(curve, startT, length, step, visit)
  }, fromZ, toZ, neededArc, rampRate)
  return (startT + neededArc / curve.total) % 1
}

// P1-T2 (Architect 11-12): where the first cut out of a helix bore would be over the T2 bar even
// at the load pass's 50% floor, the helix ends with one full turn at its floor, as the Adaptive
// helix does. The descent leaves a ramp wedge in the bottom of the bore, and on a small bore the
// cut out of it takes that wedge nearly full width (Full Suite Pocket 2: 2.5 to 2.7 mm on a 3 mm
// tool, stepover 1.1). The turn stays on the helix circle, so it cuts nothing outside the bore.
// Everywhere else the helix is unchanged. Judged on a box of stock over the level (the pocket's
// own material from the level top to its floor), replaying the helix, then the first
// HELIX_EXIT_CHECK_DIAMETERS tool diameters of cutting after it.
const HELIX_FLOOR_TURN_STEPS = 36
const HELIX_EXIT_CHECK_DIAMETERS = 2
/** The T2 bar (1.1 x the normal load) over the pass's 50% floor: widths above this stay over. */
const HELIX_EXIT_MAX_STEPOVERS = 1.1 / LOAD_FEED_FLOOR

function helixFloorTurnIfExitOverloads(
  moves: ToolpathMove[], from: number, levelTopZ: number, depth: number,
  ctr: Pt2, radius: number, toolRadius: number, stepover: number, feed: number,
): void {
  type Pt3 = { x: number; y: number; z: number }
  let end = -1
  for (let i = from; i < moves.length; i++) if (moves[i].role === 'helix') end = i
  if (end < 0 || !(stepover > 0) || !(levelTopZ > depth)) return
  const diameter = 2 * toolRadius
  const reach = radius + diameter * (HELIX_EXIT_CHECK_DIAMETERS + 1)
  const field = ZDexelField.fromBox({
    minX: ctr.x - reach, minY: ctr.y - reach, minZ: depth - 1,
    maxX: ctr.x + reach, maxY: ctr.y + reach, maxZ: levelTopZ,
  }, PROBE_CELL_MM)
  const probe = loadFeedProbeOnField(field, diameter)
  const step = PROBE_CELL_MM
  const walk = (a: ToolpathMove, b: ToolpathMove, visit?: (p: Pt3, q: Pt3) => void) => {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / step))
    for (let k = 1; k <= n; k++) {
      const p = { x: a.x + (b.x - a.x) * (k - 1) / n, y: a.y + (b.y - a.y) * (k - 1) / n, z: a.z + (b.z - a.z) * (k - 1) / n }
      const q = { x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n, z: a.z + (b.z - a.z) * k / n }
      visit?.(p, q)
      probe.remove(p, q)
    }
  }
  for (let i = Math.max(1, from); i <= end; i++) if (moves[i].type !== 'rapid') walk(moves[i - 1], moves[i])
  let widest = 0, walked = 0
  for (let i = end + 1; i < moves.length && walked < HELIX_EXIT_CHECK_DIAMETERS * diameter; i++) {
    const a = moves[i - 1], b = moves[i]
    if (b.type === 'rapid' || Math.abs(b.z - depth) > 1e-6 || Math.abs(a.z - depth) > 1e-6) break
    walk(a, b, (p, q) => { widest = Math.max(widest, probe.measure(p.x, p.y, p.z, q.x - p.x, q.y - p.y)) })
    walked += Math.hypot(b.x - a.x, b.y - a.y)
  }
  if (widest <= HELIX_EXIT_MAX_STEPOVERS * stepover) return
  const last = moves[end]
  const a0 = Math.atan2(last.y - ctr.y, last.x - ctr.x)
  const turn: ToolpathMove[] = []
  for (let i = 1; i <= HELIX_FLOOR_TURN_STEPS; i++) {
    const p = i === HELIX_FLOOR_TURN_STEPS ? { x: last.x, y: last.y }
      : { x: ctr.x + radius * Math.cos(a0 + 2 * Math.PI * i / HELIX_FLOOR_TURN_STEPS), y: ctr.y + radius * Math.sin(a0 + 2 * Math.PI * i / HELIX_FLOOR_TURN_STEPS) }
    feedTo(turn, p, last.z, feed, 'helix')
  }
  moves.splice(end + 1, 0, ...turn)
}

// ── Entry dispatcher ───────────────────────────────────────────────────────────

function performEntry(
  moves: ToolpathMove[], entryType: string, ctr: Pt2,
  rampCurve: ArcCurve, helixR: number,
  fromZ: number, toZ: number, tanAngle: number, rampAngle: number,
  plungeRate: number, rampRate: number,
  entries: WeakMap<ToolpathMove,PocketHelixEntry>,
): { endPt: Pt2 } {
  if (entryType === 'ramp_helical' && helixFits(helixR)) {
    rapidTo(moves, { x: ctr.x + helixR, y: ctr.y }, fromZ)
    entries.set(moves[moves.length-1],{centre:ctr,radius:helixR,
      tanAngle:Math.tan(rampAngle*Math.PI/180),feed:rampRate})
    return {
      endPt: helixDescent(moves, {
        centre: ctr, radius: helixR, fromZ, toZ,
        tanAngle: Math.tan(rampAngle * Math.PI / 180), feed: rampRate,
      }),
    }
  }
  if (entryType !== 'plunge' && rampCurve.total > 1e-6) {
    const endT = rampAlongPath(moves, rampCurve, 0, fromZ, toZ, tanAngle, rampRate)
    return { endPt: sampleAt(rampCurve, endT) }
  }
  if (entryType !== 'plunge') throw new Error('Pocket entry requires a preflighted helix or ramp')
  // Explicit operator-selected Plunge.
  rapidTo(moves, ctr, fromZ)
  plungeAt(moves, ctr, toZ, plungeRate)
  return { endPt: ctr }
}

function emitFallbackRamp(moves: ToolpathMove[], path: Pt2[], fromZ: number, depth: number, ctx: Ctx): EntryResult {
  fromZ=Math.max(fromZ,entryStartAlong({topZ:ctx.topZ,remaining:ctx.remaining,stockBlock:ctx.stockBlock},[{points:path}],ctx.toolRadius))
  const ramp = zigzagEntry(path.map(p => ({...p,z:depth})), fromZ, ctx.tanAngle, MAX_MOVES-moves.length-3)
  if (!ramp) throw new Error('Pocket entry: preflight ramp no longer fits the motion budget')
  const start = path[0]
  const last = moves.at(-1)
  if (last) rapidTo(moves, last, ctx.clearanceZ)
  rapidTo(moves, start, Math.max(ctx.clearanceZ, fromZ))
  rapidTo(moves, start, fromZ)
  for (const p of ramp) moves.push({type:'feed',...p,feed:ctx.rampRate,role:'ramp'})
  return {endPt:start}
}

function emitPreparedEntry(moves:ToolpathMove[],fromZ:number,depth:number,ctx:Ctx):EntryResult {
  const helix=ctx.fallbackHelix
  const centre=helix?.centre??ctx.fallbackVoid!
  const radius=helix?.radius??0
  fromZ=Math.max(fromZ,entryStartZ({topZ:ctx.topZ,remaining:ctx.remaining,stockBlock:ctx.stockBlock},centre,ctx.toolRadius+radius,depth))
  const previous=moves.at(-1)
  if(previous)rapidTo(moves,previous,Math.max(ctx.clearanceZ,fromZ))
  const start={x:centre.x+radius,y:centre.y}
  rapidTo(moves,start,Math.max(ctx.clearanceZ,fromZ))
  rapidTo(moves,start,fromZ)
  if(!helix) {plungeAt(moves,start,depth,ctx.plungeRate);return {endPt:start}}
  ctx.helixEntries.set(moves.at(-1)!,{centre,radius,tanAngle:Math.tan(ctx.rampAngle*Math.PI/180),feed:ctx.rampRate})
  return {endPt:helixDescent(moves,{centre,radius,fromZ,toZ:depth,tanAngle:Math.tan(ctx.rampAngle*Math.PI/180),feed:ctx.rampRate})}
}

/** All candidates are on cutter-offset rings. Split at island crossings rather
 * than chording across a keep-out when a complete profile cannot descend. */
function pocketRampPath(generations: Pt2[][][], islands: Pt2[][]): Pt2[] | null {
  let best: Pt2[] | null = null, bestLength = 0
  for (const gen of generations) for (const ring of gen) {
    const closed = [...ring,ring[0]]
    if (closedPathStaysOutsideKeepOuts(ring,islands)) return closed
    for (let i=1;i<closed.length;i++) {
      const a=closed[i-1],b=closed[i]
      const length=Math.hypot(b.x-a.x,b.y-a.y)
      if (length>bestLength && closedPathStaysOutsideKeepOuts([a,b],islands)) {
        best=[a,b];bestLength=length
      }
    }
  }
  return bestLength>=0.4 ? best : null
}

// ── Island arc bridge ──────────────────────────────────────────────────────────
// Routes around an island boundary instead of cutting through it.
// Validates every bridge point against outerRings — the outermost cutting rings
// define where the tool centre is allowed to be.  Returns true if a valid route
// was emitted; false means the gap is too narrow and the caller must retract.

/** A bridge midpoint this close to the ring lies on it (coordinates here are sums of offsets, exact to ~1e-9). */
const ON_RING_MM = 1e-6

function emitIslandBridge(
  moves: ToolpathMove[], fromPt: Pt2, toPt: Pt2, island: Pt2[],
  depth: number, feedRate: number, useClimb: boolean,
  outerRings: Pt2[][],
  open?: { ring: Pt2[]; inside: boolean },
): boolean {
  const c = buildArcCurve(island)
  if (c.total < 1e-6) return true   // degenerate island — nothing to route around

  const tEntry = nearestT(fromPt, c)
  const tExit  = nearestT(toPt,   c)
  const dtCCW  = ((tExit  - tEntry) + 1) % 1
  const dtCW   = ((tEntry - tExit)  + 1) % 1

  // Which way round (D3 / FD12, DI1). A rough ring's bridge goes round the side of
  // the island its own cut has already opened: inside the ring for inside-out (the
  // smaller rings are cut), outside it for outside-in. The other side is stock no
  // ring has reached, and riding the keep-out through it is a full slot. On the
  // plate pocket every bolt-hole bridge went round the far side, 26.7 mm of slot
  // at the feed floor per level. With no open side known (finish passes), or both
  // ways on the same side, the shorter way goes first; equal ways keep the old
  // preference (climb -> CCW, conventional -> CW).
  const preferred = useClimb
    ? [{ dt: dtCCW, sign:  1 }, { dt: dtCW, sign: -1 }]
    : [{ dt: dtCW,  sign: -1 }, { dt: dtCCW, sign:  1 }]
  // A midpoint that lies ON the ring is on neither side of it: point-in-polygon
  // would answer by rounding accident (boss plate: the ring runs along the
  // keep-out line, and the accident sent the bridge the long way, a 10.5 mm
  // full-width cut beside the boss per level). That is "no side known".
  const onOpenSide = (d: { dt: number; sign: number }): boolean | null => {
    if (!open) return null
    const mid = sampleAt(c, ((tEntry + d.sign * d.dt / 2) % 1 + 1) % 1)
    if (distPointToPath(mid, open.ring, true) <= ON_RING_MM) return null
    return pointInPolygon(mid, open.ring) === open.inside
  }
  const [a, b] = preferred
  const aOpen = onOpenSide(a), bOpen = onOpenSide(b)
  const dirs = aOpen !== bOpen && aOpen !== null && bOpen !== null
    ? (aOpen ? [a, b] : [b, a])
    : b.dt < a.dt - 1e-9 ? [b, a] : [a, b]

  for (const { dt, sign } of dirs) {
    const directed = sign === 1 ? c : buildArcCurve([island[0], ...island.slice(1).reverse()])
    const startT = sign === 1 ? tEntry : 1 - tEntry
    const pts = [sampleAt(directed, startT)]
    // Keep every offset vertex: a chord across a rounded corner can cut inside
    // the keep-out even when the bridge's sample stations lie on its boundary.
    walkArcDistance(directed, startT, dt * directed.total, 0.5, point => pts.push(point))
    const valid = pts.every(pt => outerRings.some(r => pointInPolygon(pt, r))) &&
      pathStaysOutsideKeepOuts([fromPt, ...pts, toPt], [island], false)
    if (valid) {
      for (const pt of pts)
        feedTo(moves, pt, depth, feedRate, 'cut')
      return true
    }
  }
  return false   // no valid path around the island — caller must retract
}

// ── Keep-out back-off ──────────────────────────────────────────────────────────
// pOut is outside every island keep-out, pIn is inside one. Binary-search the
// crossing along pOut→pIn, then back off a small margin toward pOut so the
// returned point sits strictly OUTSIDE the keep-out. Returns null when the
// clear span is too short to be worth emitting (pOut already at the boundary).

const KEEPOUT_MARGIN = 0.02   // mm strictly outside the keep-out boundary

function backOffFromKeepOut(pOut: Pt2, pIn: Pt2, islands: Pt2[][]): Pt2 | null {
  let lo = 0, hi = 1
  for (let k = 0; k < 24; k++) {
    const mid = (lo + hi) / 2
    const p = { x: pOut.x + mid * (pIn.x - pOut.x), y: pOut.y + mid * (pIn.y - pOut.y) }
    if (findContainingLoop(p, islands) >= 0) hi = mid; else lo = mid
  }
  const len = Math.hypot(pIn.x - pOut.x, pIn.y - pOut.y)
  if (len < 1e-9) return null
  const tSafe = lo - KEEPOUT_MARGIN / len
  if (tSafe < 1e-6) return null
  return { x: pOut.x + tSafe * (pIn.x - pOut.x), y: pOut.y + tSafe * (pIn.y - pOut.y) }
}

// ── Cut one complete ring ──────────────────────────────────────────────────────
// Starts at arc-t = startT, makes one full revolution + optional overlapMm extension.
// Returns { lastPt, exitTangent } — exitTangent is used for arc lead-in to the next ring.

function cutRingFull(
  moves: ToolpathMove[], ring: Pt2[], startT: number,
  islands: Pt2[][], outerRings: Pt2[][],
  depth: number, retractZ: number,
  feedRate: number, plungeRate: number,
  sampleStep: number, useClimb: boolean,
  overlapMm = 0,
  /** Rough rings: which side of the ring its own fill order has already cut. */
  openInside?: boolean,
): { lastPt: Pt2; exitTangent: Pt2 } {
  const curve = buildArcCurve(ring)
  const fallback = ring[0] ?? { x: 0, y: 0 }
  if (curve.total < 1e-6) return { lastPt: fallback, exitTangent: { x: 1, y: 0 } }
  let lastPt: Pt2 = sampleAt(curve, startT)
  let islandActive = false, islandIdx = -1
  let islandEntryPt = lastPt

  for (const pt of fullLoopSamples(curve, startT, sampleStep)) {
    const ii = findContainingLoop(pt, islands)

    if (ii >= 0 && !islandActive) {
      islandActive = true; islandIdx = ii; islandEntryPt = lastPt
    } else if (ii < 0 && islandActive) {
      if (islandIdx >= 0) {
        const ok = emitIslandBridge(
          moves, islandEntryPt, pt, islands[islandIdx],
          depth, feedRate, useClimb, outerRings,
          openInside === undefined ? undefined : { ring, inside: openInside })
        if (!ok) {
          // Gap too narrow to route around the island while staying inside the pocket.
          // Retract, rapid to the exit point, and plunge back in.
          retractLinkPlunge(moves, islandEntryPt, pt, retractZ, depth, plungeRate)
        }
      }
      islandActive = false; islandIdx = -1
      feedTo(moves, pt, depth, feedRate, 'cut')
      lastPt = pt
    } else if (ii < 0) {
      feedTo(moves, pt, depth, feedRate, 'cut')
      lastPt = pt
    }
  }

  // Overlap: continue past the seam to prevent witness marks.
  // Island-checked like the main revolution above — the original block emitted
  // samples unconditionally, which produced cut endpoints inside the island
  // keep-out whenever the seam region grazed an island. When a sample (or the
  // final interpolated endpoint) lands inside a keep-out, bisect back along the
  // segment so the emitted endpoint sits a small margin OUTSIDE, then end the
  // overlap there — a shortened overlap is a cosmetic witness-mark tradeoff,
  // an island nick is a gouge (safety over stay-down).
  if (overlapMm > 0 && curve.total > 1e-6) {
    let distAccum = 0
    let prevPt = lastPt
    let curT = startT
    const step = sampleStep / curve.total
    // When the revolution tail was island-swallowed, lastPt sits far behind the
    // seam and the chord from lastPt to the first overlap sample can pass
    // straight through the keep-out. Never interpolate along that chord: if it
    // intrudes, skip the overlap entirely.
    const firstPt = sampleAt(curve, (curT + step) % 1)
    let chordClear = true
    for (let k = 0; k <= 8; k++) {
      const u = k / 8
      const p = { x: prevPt.x + u * (firstPt.x - prevPt.x),
                  y: prevPt.y + u * (firstPt.y - prevPt.y) }
      if (findContainingLoop(p, islands) >= 0) { chordClear = false; break }
    }
    while (chordClear && distAccum < overlapMm) {
      curT = (curT + step) % 1
      const pt = sampleAt(curve, curT)
      if (findContainingLoop(pt, islands) >= 0) {
        const safe = backOffFromKeepOut(prevPt, pt, islands)
        if (safe) {
          feedTo(moves, safe, depth, feedRate, 'cut')
          lastPt = safe
        }
        break
      }
      const seg = Math.hypot(pt.x - prevPt.x, pt.y - prevPt.y)
      if (distAccum + seg >= overlapMm) {
        const frac = (overlapMm - distAccum) / Math.max(seg, 1e-9)
        const ip = { x: prevPt.x + frac * (pt.x - prevPt.x), y: prevPt.y + frac * (pt.y - prevPt.y) }
        if (findContainingLoop(ip, islands) >= 0) {
          const safe = backOffFromKeepOut(prevPt, ip, islands)
          if (safe) {
            feedTo(moves, safe, depth, feedRate, 'cut')
            lastPt = safe
          }
          break
        }
        feedTo(moves, ip, depth, feedRate, 'cut')
        lastPt = ip
        break
      }
      feedTo(moves, pt, depth, feedRate, 'cut')
      lastPt = pt; prevPt = pt; distAccum += seg
    }
  }

  // Exit tangent from the last two emitted moves for smooth arc lead-in to next ring
  const n = moves.length
  let exitTangent: Pt2
  if (n >= 2) {
    const a = moves[n - 2], b = moves[n - 1]
    const dx = (b.x ?? 0) - (a.x ?? 0), dy = (b.y ?? 0) - (a.y ?? 0)
    const len = Math.hypot(dx, dy)
    exitTangent = len > 1e-6 ? { x: dx / len, y: dy / len } : tangentAt(curve, startT)
  } else {
    exitTangent = tangentAt(curve, startT)
  }

  return { lastPt, exitTangent }
}

// ── Safe direct-feed check ─────────────────────────────────────────────────────
// Checks 9 evenly-spaced points along fromPt→toPt INCLUDING both endpoints.
// The midpoint-only check missed cases where the path arc crosses an island or
// boundary mid-segment (e.g. exiting a helix entry toward a ring point on the
// far side of an island); the interior-only check additionally missed targets
// that sit exactly inside a keep-out (a direct feed TO a gouging point).

// Outside-in first-ring entry planning. The direct-feed safety helper resumes below.
interface FirstRingPlan {
  /** Raw ring object retained so the scheduler can recognize this exact ring. */
  sourceRing: Pt2[]
  /** The same ring in the exact climb/conventional direction that will be cut. */
  directedRing: Pt2[]
  curve: ArcCurve
  startT: number
  startPt: Pt2
}

interface EntryResult {
  endPt: Pt2
  /** Present only when Profile Ramp already completed the first ring at depth. */
  preCutRing?: Pt2[]
  preCutPath?: Pt2[]
  exitTangent?: Pt2
}

function orientPocketRing(
  ring: Pt2[], useClimb: boolean,
  role: Extract<PassRole, 'pocket-rough-ring' | 'pocket-outer-wall' | 'pocket-island-wall'>,
  insideOut = false,
): Pt2[] {
  const ccw = ensureCCW([...ring]) as Pt2[]
  const direction = resolveDirection({ family: 'pocket', role,
    preference: useClimb ? 'climb' : 'conventional',
    fill: insideOut ? 'inside_out' : 'outside_in', loop: { closed: true, winding: 'ccw' } })
  // Change the traversal while keeping its geometric anchor. Moving the first
  // vertex would also move Profile Ramp and can introduce extra region lifts.
  return direction.reverse ? [ccw[0], ...ccw.slice(1).reverse()] : ccw
}

/**
 * Bind entry to the exact ring that the outside-in scheduler will cut first.
 * The scheduler receives this object too, so entry planning and ring ordering
 * cannot independently choose different loops in a split first generation.
 */
function planFirstScheduledRing(
  cutGens: Pt2[][][], useClimb: boolean, islands: Pt2[][],
): FirstRingPlan {
  const sourceRing = largestLoop(cutGens[0])
  const directedRing = orientPocketRing(sourceRing, useClimb, 'pocket-rough-ring')
  const curve = buildArcCurve(directedRing)
  if (curve.total < 1e-6) {
    throw new Error('Pocket 2D: the first scheduled outer ring is degenerate; entry cannot be planned.')
  }
  let startT = 0
  if (findContainingLoop(sampleAt(curve, startT), islands) >= 0) {
    const samples = Math.max(32, Math.ceil(curve.total / 0.25))
    let found = false
    for (let index = 1; index <= samples; index++) {
      const candidateT = index / samples
      if (findContainingLoop(sampleAt(curve, candidateT), islands) < 0) {
        startT = candidateT
        found = true
        break
      }
    }
    if (!found) {
      throw new Error(
        'Pocket 2D: no island-clear start exists on the first scheduled outer ring. ' +
        'Choose different geometry or a smaller tool.',
      )
    }
  }
  return { sourceRing, directedRing, curve, startT, startPt: sampleAt(curve, startT) }
}

function emitProfileCleanupLap(
  moves: ToolpathMove[], curve: ArcCurve, startT: number,
  depth: number, feedRate: number, sampleStep: number, overlapMm: number,
): { lastPt: Pt2; exitTangent: Pt2 } {
  let lastPt = sampleAt(curve, startT)
  for (const point of fullLoopSamples(curve, startT, sampleStep)) {
    feedTo(moves, point, depth, feedRate, 'cut')
    lastPt = point
  }

  let overlapTravel = 0
  const overlapStep = Math.max(0.01, sampleStep)
  walkArcDistance(curve, startT, Math.max(0, overlapMm), overlapStep, (point, traveled) => {
    overlapTravel = traveled
    lastPt = point
    feedTo(moves, lastPt, depth, feedRate, 'cut')
  })

  return {
    lastPt,
    exitTangent: tangentAt(curve, startT + overlapTravel / curve.total),
  }
}

/**
 * Execute an outside-in entry at the first scheduled ring.
 *
 * Profile Ramp descends from the material surface (stock top for the first Z
 * level, the previous machined depth thereafter), then cuts one complete lap
 * at target depth before any stepover. Only that at-depth lap is credited to
 * the cleared-stock model; the descending sweep is deliberately not credited.
 */
function performOutsideInEntry(
  moves: ToolpathMove[], plan: FirstRingPlan, entryType: string,
  materialSurfaceZ: number, depth: number,
  clearanceZ: number, retractZ: number,
  tanAngle: number, plungeRate: number, rampRate: number, feedRate: number,
  sampleStep: number, overlapMm: number, islands: Pt2[][],
  /** E2 (spec v3.2): one operator line when the chosen entry cannot fit. */
  _say?: (message: string) => void,
): EntryResult {
  if (entryType === 'plunge') {
    rapidTo(moves, plan.startPt, clearanceZ)
    rapidTo(moves, plan.startPt, retractZ)
    plungeAt(moves, plan.startPt, depth, plungeRate)
    return { endPt: plan.startPt }
  }

  if (entryType !== 'ramp_linear') {
    throw new Error(`Pocket 2D: unsupported outside-in entry type "${entryType}".`)
  }

  // A profile ramp cannot use the ring cutter's retract-and-bridge behavior:
  // the entire descending motion must remain one continuous profile. When the
  // first scheduled outer ring crosses an expanded island keep-out the ramp
  // cannot fit, so the next entry that fits is used and said in one line
  // (spec E2, Owner 11-13: "Use the best entry that fits there and say so in one
  // line"). The plunge lands on an island-clear point of that ring; with none,
  // there is no entry at all and the operation refuses (ADR 0003).
  if (!closedPathStaysOutsideKeepOuts(plan.directedRing, islands)) {
    throw new Error('Pocket entry requires a preflighted island-clear ramp')
  }

  const neededArc = Math.max(0, materialSurfaceZ - depth) / Math.max(tanAngle, 0.001)
  const endT = (plan.startT + neededArc / plan.curve.total) % 1
  const cleanupMoves = fullLoopSamples(plan.curve, endT, sampleStep).length
  const approachMoves = Math.abs(materialSurfaceZ - retractZ) > 1e-9 ? 3 : 2
  const variableMoveBudget = Math.max(
    0, MAX_MOVES - moves.length - approachMoves - cleanupMoves,
  )
  const overlapStep = Math.max(0.01, sampleStep)
  const overlapMoves = walkArcDistance(
    plan.curve, endT, Math.max(0, overlapMm), overlapStep,
    undefined, variableMoveBudget,
  )
  const rampMoveBudget = Math.max(0, variableMoveBudget - overlapMoves)
  const rampStep = Math.max(0.1, Math.min(2.0, plan.curve.total / 36))
  const rampMoves = walkArcDistance(
    plan.curve, plan.startT, neededArc, rampStep, undefined, rampMoveBudget,
  )
  const plannedMoves = approachMoves + rampMoves + cleanupMoves + overlapMoves
  if (overlapMoves > variableMoveBudget || rampMoves > rampMoveBudget ||
      moves.length + plannedMoves > MAX_MOVES) {
    throw new Error(
      'Pocket 2D Profile Ramp requires more entry and cleanup moves than remain and would ' +
      `exceed the ${MAX_MOVES}-move safety limit. Increase the ramp angle or use Plunge. ` +
      'Refusing to replace the requested ramp with a silent plunge or return a partial path.',
    )
  }

  rapidTo(moves, plan.startPt, clearanceZ)
  rapidTo(moves, plan.startPt, retractZ)
  if (Math.abs(materialSurfaceZ - retractZ) > 1e-9)
    rapidTo(moves, plan.startPt, materialSurfaceZ)

  const actualEndT = rampAlongPath(
    moves, plan.curve, plan.startT, materialSurfaceZ, depth,
    tanAngle, rampRate,
  )
  const cleanup = emitProfileCleanupLap(
    moves, plan.curve, actualEndT, depth, feedRate, sampleStep, overlapMm,
  )
  return {
    endPt: cleanup.lastPt,
    preCutRing: plan.sourceRing,
    preCutPath: plan.directedRing,
    exitTangent: cleanup.exitTangent,
  }
}

// Checks 9 evenly-spaced points along the link, including both endpoints. This
// catches island/boundary crossings and targets that lie inside a keep-out.
function pathIsSafe(fromPt: Pt2, toPt: Pt2, outerPoly: Pt2[], islands: Pt2[][]): boolean {
  const N = 8
  for (let i = 0; i <= N; i++) {
    const t  = i / N
    const pt = { x: fromPt.x + t * (toPt.x - fromPt.x), y: fromPt.y + t * (toPt.y - fromPt.y) }
    if (!pointInPolygon(pt, outerPoly)) return false
    if (islands.some(isl => pointInPolygon(pt, isl))) return false
  }
  return true
}

/**
 * Validate an approach to a point that intentionally lies on a keep-out
 * boundary. The target is omitted because point-in-polygon classification at an
 * exact boundary is numerically ambiguous; every interior station is still
 * checked, so an approach through an island is rejected.
 */
function boundaryApproachIsSafe(
  fromPt: Pt2, toPt: Pt2, outerPoly: Pt2[], islands: Pt2[][],
): boolean {
  const chord = Math.hypot(toPt.x - fromPt.x, toPt.y - fromPt.y)
  const stations = Math.max(8, Math.ceil(chord / 0.5))
  for (let i = 0; i < stations; i++) {
    const t = i / stations
    const pt = { x: fromPt.x + t * (toPt.x - fromPt.x), y: fromPt.y + t * (toPt.y - fromPt.y) }
    if (!pointInPolygon(pt, outerPoly)) return false
    if (islands.some(island => pointInPolygon(pt, island))) return false
  }
  return true
}

// ── Cleared-region accumulator (material-safety: stay-down only over cleared stock) ──
//
// pathIsSafe validates a stay-down link only against the OUTER boundary + islands —
// it has no notion of which stock is already CUT. In a pocket whose offset rings
// SPLIT into separate lobes at a waist/neck (a non-convex boundary that pinches the
// region in two), the link connecting a finished lobe to the next can feed straight
// across the still-UNCLEARED waist at full depth — a gouge/crash on a real machine.
//
// This mirrors the proven adaptive-clearing rule (adaptiveClearing2d/.../processFeature.ts
// :779-785): a kept-down connection may cut at depth ONLY if its swept corridor lies
// inside already-cleared stock; otherwise it plows uncut roughing material and must
// retract. AC builds the corridor as a half-radius capsule and tests
// area(difference(corridor, cleared)) > eps. We reproduce the SAME idea without the
// async clipper2 wasm (buildPocketToolpath is synchronous and uses the pure-JS
// geometry helpers): the cleared region is the union of TOOL SWEEPS, where each cut
// tool-centre path P sweeps the exact Minkowski band { p : dist(p, P) <= toolRadius }.
// dist-to-polyline is exact — no offset self-intersection artefacts, no wasm — and
// naturally yields the annulus of a large ring (its centre is > toolRadius from the
// ring) while overlapping consecutive rings fill the interior in. A point is cleared
// iff it lies within toolRadius of ANY accumulated cut path.

/** True when every segment of a closed centerline lies in the union of the
 * valid outer tool-center loops. Segment/boundary intersections split each
 * segment into intervals, so a narrow excursion outside a concave envelope
 * cannot hide between fixed sampling stations. */
function inclusiveSegmentIntersectionT(a: Pt2, b: Pt2, c: Pt2, d: Pt2): number | null {
  const abX = b.x - a.x, abY = b.y - a.y
  const cdX = d.x - c.x, cdY = d.y - c.y
  const denominator = abX * cdY - abY * cdX
  if (Math.abs(denominator) < 1e-12) return null
  const t = ((c.x - a.x) * cdY - (c.y - a.y) * cdX) / denominator
  const u = ((c.x - a.x) * abY - (c.y - a.y) * abX) / denominator
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null
  return Math.max(0, Math.min(1, t))
}

function segmentBoundarySplitTs(a: Pt2, b: Pt2, boundaries: Pt2[][]): number[] {
  const splitTs = [0, 1]
  for (const boundary of boundaries) {
    for (let edge = 0; edge < boundary.length; edge++) {
      const hitT = inclusiveSegmentIntersectionT(
        a, b, boundary[edge], boundary[(edge + 1) % boundary.length],
      )
      if (hitT !== null) splitTs.push(hitT)
    }
  }
  splitTs.sort((left, right) => left - right)
  return splitTs
}

function closedPathFitsOuterEnvelope(path: Pt2[], outerEnvelope: Pt2[][]): boolean {
  if (path.length < 2 || outerEnvelope.length === 0) return false
  const tolerance = 1e-7
  const points: Pt2[] = []
  for (let i = 0; i < path.length; i++) {
    const a = path[i]
    const b = path[(i + 1) % path.length]
    points.push(a, b)

    const splitTs = segmentBoundarySplitTs(a, b, outerEnvelope)
    for (let split = 1; split < splitTs.length; split++) {
      if (splitTs[split] - splitTs[split - 1] <= 1e-10) continue
      const t = (splitTs[split - 1] + splitTs[split]) / 2
      const midpoint = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }
      points.push(midpoint)
    }
  }
  const distances = outerEnvelope.map(loop => distancesToPolyBoundary(points, loop))
  if (points.some((_, i) => !distances.some(batch => batch[i] <= tolerance))) return false
  return true
}

function closedPathIsStrictlyInside(path: Pt2[], outer: Pt2[]): boolean {
  if (!closedPathFitsOuterEnvelope(path, [outer])) return false
  const tolerance = 1e-7
  if (distancesToPolyBoundary(path, outer).some(distance => distance >= -tolerance)) return false

  // Reject crossings and tangencies explicitly. Endpoints can all be inside a
  // concave polygon while the connecting segment leaves through a notch.
  for (let i = 0; i < path.length; i++) {
    const a = path[i]
    const b = path[(i + 1) % path.length]
    for (let edge = 0; edge < outer.length; edge++) {
      if (inclusiveSegmentIntersectionT(a, b, outer[edge], outer[(edge + 1) % outer.length]) !== null)
        return false
    }
  }
  return true
}

/** P1 D11 (LIENCAM rule 11): a selection can carry the same outline twice (a
 *  part's top and bottom chains projected onto one plane) and an island inside
 *  another island (a through hole in a counterbore). Neither changes what is
 *  cut: a repeat bounds the same region and an inner island is already kept
 *  out by the island around it. Count each once instead of refusing the
 *  overlap they would otherwise report. */
function withoutRedundantLoops(
  classified: { outerBounds: LoopData[]; islandPool: LoopData[] },
  notify?: (message: string) => void,
): { outerBounds: LoopData[]; islandPool: LoopData[] } {
  const tolerance = 1e-4
  const coincident = (a: LoopData, b: LoopData) => {
    const pa = a.points as Pt2[], pb = b.points as Pt2[]
    const areaA = Math.abs(signedArea(pa)), areaB = Math.abs(signedArea(pb))
    if (Math.abs(areaA - areaB) > Math.max(1e-6, 1e-6 * areaA)) return false
    return distancesToPolyBoundary(pa, pb).every(d => Math.abs(d) <= tolerance) &&
      distancesToPolyBoundary(pb, pa).every(d => Math.abs(d) <= tolerance)
  }
  const unique = (loops: LoopData[]) => loops.filter((loop, i) => !loops.slice(0, i).some(prior => coincident(prior, loop)))
  const outerBounds = unique(classified.outerBounds)
  const islands = unique(classified.islandPool)
  const ccw = islands.map(l => ensureCCW([...l.points as Pt2[]]) as Pt2[])
  const islandPool = islands.filter((_, i) => !ccw.some((outer, j) => j !== i && closedPathIsStrictlyInside(ccw[i], outer)))
  const dropped = classified.outerBounds.length + classified.islandPool.length - outerBounds.length - islandPool.length
  if (dropped === 0) return classified
  notify?.(`Pocket: ${dropped} selected loop${dropped === 1 ? '' : 's'} repeated another selected loop or lay inside a ` +
    `selected island, so ${dropped === 1 ? 'it was' : 'they were'} counted once; the cut is unchanged by ${dropped === 1 ? 'it' : 'them'}.`)
  return { outerBounds, islandPool }
}

function assignIslandsToOuterBounds(
  outerBounds: LoopData[], islands: LoopData[],
): Map<LoopData, LoopData[]> {
  const assignments = new Map<LoopData, LoopData[]>(
    outerBounds.map(bound => [bound, [] as LoopData[]]),
  )

  for (const island of islands) {
    const islandPath = ensureCCW(island.points as Pt2[]) as Pt2[]
    const containing = outerBounds.filter(bound =>
      closedPathIsStrictlyInside(islandPath, ensureCCW(bound.points as Pt2[]) as Pt2[]))
    if (containing.length === 0) {
      throw new Error(
        `Pocket: selected island ${operatorLoopRef(island, 'loop')} is not fully contained inside any selected ` +
        'outer pocket boundary. It crosses, touches, or lies outside the boundary. Refusing to ' +
        'silently omit or partially machine the island.'
      )
    }
    // P1 D11 (LIENCAM rule 11): nested selected boundaries can both contain
    // one island. Each of those pockets would otherwise cut across it, so the
    // island stays a keep-out in every boundary that contains it.
    for (const bound of containing) assignments.get(bound)!.push(island)
  }
  return assignments
}

/** True when a closed centerline remains outside every other island keep-out. */
function closedPathStaysOutsideKeepOuts(path: Pt2[], keepOuts: Pt2[][]): boolean {
  return pathStaysOutsideKeepOuts(path, keepOuts, true)
}

function pathStaysOutsideKeepOuts(path: Pt2[], keepOuts: Pt2[][], closed: boolean): boolean {
  if (path.length < 2) return false
  if (keepOuts.length === 0) return true
  const tolerance = 1e-7
  const points: Pt2[] = []
  for (let i = 0; i < (closed ? path.length : path.length - 1); i++) {
    const a = path[i]
    const b = path[(i + 1) % path.length]
    points.push(a, b)
    const splitTs = segmentBoundarySplitTs(a, b, keepOuts)
    for (let split = 1; split < splitTs.length; split++) {
      if (splitTs[split] - splitTs[split - 1] <= 1e-10) continue
      const t = (splitTs[split - 1] + splitTs[split]) / 2
      const midpoint = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }
      points.push(midpoint)
    }
  }
  if (keepOuts.some(loop => distancesToPolyBoundary(points, loop).some(distance => !(distance >= -tolerance)))) return false
  return true
}

/** P1 D11 (LIENCAM rule 11): islands closer together than the tool (plus the
 *  stock to leave) can pass have overlapping keep-outs. The tool cannot enter
 *  the gap between them, so it goes around them as one island: their keep-outs
 *  and finish contours are grown from all of them together. Everything the tool
 *  can reach is still cut; only the gap it cannot enter is left, and the
 *  console says so. Islands with room between them are untouched. */
function mergeCrowdedIslands(
  groups: IslandContourGroup[], sources: Pt2[][], toolRadius: number, wallStock: number,
  notify?: (message: string) => void,
): IslandContourGroup[] {
  if (groups.length < 2 || !(toolRadius > 0) || !(toolRadius + wallStock > 0)) return groups
  const parent = groups.map((_, i) => i)
  const find = (i: number): number => parent[i] === i ? i : (parent[i] = find(parent[i]))
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      if (find(i) === find(j)) continue
      const crowded = groups[i].roughPaths.some(path => !closedPathStaysOutsideKeepOuts(path, groups[j].roughPaths)) ||
        groups[j].roughPaths.some(path => !closedPathStaysOutsideKeepOuts(path, groups[i].roughPaths))
      if (crowded) parent[find(j)] = find(i)
    }
  }
  const clusters = new Map<number, number[]>()
  groups.forEach((_, i) => clusters.set(find(i), [...(clusters.get(find(i)) ?? []), i]))
  if (clusters.size === groups.length) return groups
  let merged = 0
  const result = [...clusters.values()].map(members => {
    if (members.length === 1) return groups[members[0]]
    merged += members.length
    const loops = members.map(i => sources[i])
    // Only the outer boundary of each union: a gap the islands close in on all
    // sides is one the tool can never reach, so it is kept out, not contoured.
    const outerOnly = (united: Pt2[][]) => cleanOffsetLoops(united.filter(loop => signedArea(loop) > 0), 0)
    return {
      roughPaths: outerOnly(offsetLoopsUnited(loops, toolRadius + wallStock)),
      finishPaths: outerOnly(offsetLoopsUnited(loops, toolRadius)),
    }
  })
  notify?.(`Pocket: ${merged} islands sit closer together than the tool can pass between, so it cuts around ` +
    'each such group as one; the material in the gaps between them is left.')
  return result
}

function assertIslandContoursFit(
  groups: IslandContourGroup[], roughOuterEnvelope: Pt2[][],
  finishOuterEnvelope: Pt2[][], requireFinish: boolean,
): void {
  for (const group of groups) {
    if (group.roughPaths.length === 0) {
      throw new Error(
        'Pocket: failed to construct a tool-radius-expanded island keep-out. Refusing to emit ' +
        'an unprotected island toolpath.'
      )
    }
    for (const path of group.roughPaths) {
      if (!closedPathFitsOuterEnvelope(path, roughOuterEnvelope)) {
        throw new Error(
          'Pocket: island clearance is too narrow for the selected tool and radial stock to leave. ' +
          'The complete island roughing contour does not fit inside the outer tool-center envelope. ' +
          'Use a smaller tool, reduce stock to leave, or change the geometry. Refusing to emit a ' +
          'wall-overcutting toolpath.'
        )
      }
    }
    if (!requireFinish) continue
    if (group.finishPaths.length === 0) {
      throw new Error(
        'Pocket: failed to construct the requested island finish contour. Refusing to silently ' +
        'omit the island wall finish.'
      )
    }
    for (const path of group.finishPaths) {
      if (!closedPathFitsOuterEnvelope(path, finishOuterEnvelope)) {
        throw new Error(
          'Pocket: island clearance is too narrow for the selected tool. The complete island ' +
          'finish contour does not fit inside the outer tool-center envelope. Use a smaller tool ' +
          'or change the geometry. Refusing to emit a wall-overcutting toolpath.'
        )
      }
    }
  }

  for (let groupIndex = 0; groupIndex < groups.length; groupIndex++) {
    const group = groups[groupIndex]
    const otherRoughKeepOuts = groups.flatMap((other, index) =>
      index === groupIndex ? [] : other.roughPaths)
    for (const path of group.roughPaths) {
      if (!closedPathStaysOutsideKeepOuts(path, otherRoughKeepOuts)) {
        throw new Error(
          'Pocket: clearance between islands is too narrow for the selected tool and radial ' +
          'stock to leave. Complete island contours would overlap. Use a smaller tool, reduce ' +
          'stock to leave, or change the geometry. Refusing to emit an incomplete island toolpath.'
        )
      }
    }
  }
}

interface ClearedRegion {
  /** Fold a cut tool-centre path (a cut ring, closed=true) into the cleared union. */
  addCutPath(pts: Pt2[], closed: boolean): void
  /** True iff the stay-down link fromPt->toPt lies wholly inside cleared stock.
   *  Interior stations only: the endpoints sit on the cut frontier (AC exempts them
   *  via the half-radius corridor), so sampling them would false-positive at edges. */
  linkStaysInCleared(fromPt: Pt2, toPt: Pt2): boolean
  isEmpty(): boolean
}

/** Min distance from pt to a polyline (closed → also the wrap segment). Exact
 *  point-to-segment, so { p : dist <= r } is the true tool sweep of the path. */
function distPointToPath(pt: Pt2, pts: Pt2[], closed: boolean): number {
  const n = pts.length
  if (n === 0) return Infinity
  if (n === 1) return Math.hypot(pt.x - pts[0].x, pt.y - pts[0].y)
  let best = Infinity
  const segs = closed ? n : n - 1
  for (let i = 0; i < segs; i++) {
    const a = pts[i], b = pts[(i + 1) % n]
    const dx = b.x - a.x, dy = b.y - a.y
    const lenSq = dx * dx + dy * dy
    let t = lenSq < 1e-12 ? 0 : ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq
    t = t < 0 ? 0 : t > 1 ? 1 : t
    const ex = a.x + t * dx - pt.x, ey = a.y + t * dy - pt.y
    const d = Math.hypot(ex, ey)
    if (d < best) best = d
  }
  return best
}

function makeClearedRegion(toolRadius: number): ClearedRegion {
  const paths: { pts: Pt2[]; closed: boolean }[] = []
  const r = toolRadius + 1e-6   // tolerance so a point exactly on the band edge counts cleared
  const contains = (pt: Pt2): boolean => {
    for (const p of paths) if (distPointToPath(pt, p.pts, p.closed) <= r) return true
    return false
  }
  return {
    // A single point represents the cutter footprint at a proven at-depth entry
    // endpoint. It is a disk in the distance-to-path model, not an empty path.
    addCutPath(pts, closed) { if (pts.length >= 1) paths.push({ pts, closed }) },
    isEmpty() { return paths.length === 0 },
    linkStaysInCleared(fromPt, toPt) {
      if (paths.length === 0) return false
      const chord = Math.hypot(toPt.x - fromPt.x, toPt.y - fromPt.y)
      if (chord < 1e-9) return true
      // Interior stations spaced <= toolRadius/2 so a waist gap wider than the tool
      // cannot be straddled between two samples (mirrors AC's half-radius corridor).
      const n = Math.max(4, Math.ceil(chord / (toolRadius * 0.5)))
      for (let i = 1; i < n; i++) {
        const t = i / n
        const p = { x: fromPt.x + t * (toPt.x - fromPt.x), y: fromPt.y + t * (toPt.y - fromPt.y) }
        if (!contains(p)) return false
      }
      return true
    },
  }
}

// ── Step over to the next ring ────────────────────────────────────────────────
// Arc mode selects a landing farther along the next ring. The family emits only
// the boundary-checked straight advance; the shared linker owns the curved bridge
// and proves it against stock before substituting it. A refused bridge therefore
// retains the checked chord, never an unchecked curve credited as an intended cut.
// cutRingFull still cuts a full revolution from the selected landing.

/** Nearest island-clear point of an already cut ring from which a straight feed
 *  to `startPt` stays over cleared stock and clear of every keep-out. Null when
 *  there is none, or when `startPt` is itself on that ring (already in air). */
function sideLandingOnCutRing(
  startPt: Pt2, cutRing: Pt2[], outerPoly: Pt2[], islands: Pt2[][], cleared: ClearedRegion,
): Pt2 | null {
  const curve = buildArcCurve(cutRing)
  if (curve.total < 1e-6) return null
  const n = Math.max(32, Math.ceil(curve.total / 0.25))
  const candidates: { pt: Pt2; d: number }[] = []
  for (let i = 0; i < n; i++) {
    const pt = sampleAt(curve, i / n)
    if (findContainingLoop(pt, islands) >= 0) continue
    candidates.push({ pt, d: Math.hypot(pt.x - startPt.x, pt.y - startPt.y) })
  }
  candidates.sort((p, q) => p.d - q.d)
  for (const { pt, d } of candidates) {
    if (d < 0.05) return null
    if (pathIsSafe(pt, startPt, outerPoly, islands) && cleared.linkStaysInCleared(pt, startPt)) return pt
  }
  return null
}

function stepToRing(
  moves: ToolpathMove[], fromPt: Pt2, curve: ArcCurve,
  outerPoly: Pt2[], islands: Pt2[][],
  depth: number, retractZ: number, feedRate: number, plungeRate: number,
  exitTangent?: Pt2, stepoverLeadIn: 'none' | 'arc' = 'none',
  cleared?: ClearedRegion | null,
  linkOnly = false, linkEntries?: WeakMap<ToolpathMove,number>, cuttingAdvances?: WeakSet<ToolpathMove>,
  /** The ring cut just before this one, in the same nested region. */
  lastCutRing?: Pt2[],
): { startT: number; startPt: Pt2 } | null {
  const baseT  = nearestT(fromPt, curve)
  const basePt = sampleAt(curve, baseT)

  // Arc mode: advance the entry point along the ring to create an elongated
  // lane-change transition instead of a short perpendicular hop.
  let startT = baseT, startPt = basePt
  if (stepoverLeadIn === 'arc' && exitTangent && curve.total > 1e-6) {
    const radialGap = Math.hypot(basePt.x - fromPt.x, basePt.y - fromPt.y)
    // Look ahead ≈ 2× the stepover distance along the ring arc.
    // Cap at 20% of ring perimeter so we don't overshoot on small rings.
    const lookAheadFrac = Math.min((2 * radialGap) / curve.total, 0.20)
    const advT  = (baseT + lookAheadFrac) % 1
    const advPt = sampleAt(curve, advT)
    // Only use the advanced point if the straight-line path to it is safe.
    if (pathIsSafe(fromPt, advPt, outerPoly, islands)) {
      startT = advT; startPt = advPt
    }
  }

  // Island keep-out guard: rings are offsets of the outer boundary only — they
  // do not subtract islands, so the nearest/advanced sample can sit inside an
  // island keep-out. Landing there gouges the island whether we arrive by feed
  // OR by the retract+plunge fallback below. Advance along the ring in the cut
  // direction to the nearest island-clear sample before emitting any move.
  if (islands.length > 0 && curve.total > 1e-6 &&
      findContainingLoop(startPt, islands) >= 0) {
    const nScan = Math.max(32, Math.ceil(curve.total / 0.25))
    let found = false
    for (let i = 1; i <= nScan; i++) {
      const t  = (startT + i / nScan) % 1
      const pt = sampleAt(curve, t)
      if (findContainingLoop(pt, islands) < 0) { startT = t; startPt = pt; found = true; break }
    }
    // Ring entirely inside a keep-out (e.g. innermost rings of an annular
    // pocket sitting on the island): nothing on it is cuttable — skip it.
    if (!found) return null
  }

  const dx = startPt.x - fromPt.x, dy = startPt.y - fromPt.y
  if (dx * dx + dy * dy < 0.001) return { startT, startPt }

  // Retract when the boundary/island check fails OR (material safety) the stay-down
  // travel would plow uncut stock — its swept corridor leaves the already-cleared
  // region (e.g. a link across an uncleared waist between two lobes). Same retract
  // branch in both cases. The caller seeds the accumulator with only the actual
  // at-depth entry footprint, so even the first approach must be proven clear.
  const plowsUncut = !!cleared && !cleared.linkStaysInCleared(fromPt, startPt)
  if (plowsUncut || !pathIsSafe(fromPt, startPt, outerPoly, islands)) {
    // E2: come in from the side, along stock this level already cut, before a
    // plunge. The tool has stood on every island-clear point of the ring cut just
    // before this one, so landing there is landing in air; the step across to this
    // ring is then the same sideways advance every other ring starts with.
    const landing = !linkOnly && cleared && lastCutRing
      ? sideLandingOnCutRing(startPt, lastCutRing, outerPoly, islands, cleared) : null
    if (landing) {
      retractLinkPlunge(moves, fromPt, landing, retractZ, depth, plungeRate)
      feedTo(moves, startPt, depth, feedRate, 'stepover')
      cuttingAdvances?.add(moves[moves.length - 1])
      return { startT, startPt }
    }
    retractLinkPlunge(moves, fromPt, startPt, retractZ, depth, plungeRate)
    return { startT, startPt }
  }

  const advanceStart=moves.length
  const role = linkOnly ? 'link' : 'stepover'
  feedTo(moves, startPt, depth, feedRate, role)

  if(linkOnly)linkEntries?.set(moves[moves.length-1],plungeRate)
  else for(let i=advanceStart;i<moves.length;i++)cuttingAdvances?.add(moves[i])

  return { startT, startPt }
}

// ── Cut all generations at a single depth ─────────────────────────────────────
// cutGens: ordered list of generations to cut (may be reversed for inside-out).
// Returns final XY position.

// Cut each complete rough island centerline once per depth. The concentric rings
// are generated from the outer boundary only; their local island bridges avoid a
// gouge but do not guarantee 360-degree wall coverage. A dedicated contour closes
// those equatorial cusps. Internal walls use the opposite winding from outer walls
// for the same climb/conventional selection.
function cutRoughIslandContours(
  moves: ToolpathMove[], islands: Pt2[][],
  outerPoly: Pt2[], outerRings: Pt2[][],
  depth: number, fromPt: Pt2,
  feedRate: number, plungeRate: number, retractZ: number,
  sampleStep: number, useClimb: boolean,
  cleared: ClearedRegion, wallLaps?: Set<ToolpathMove>,
): { lastPt: Pt2; exitTangent?: Pt2 } {
  let lastPt = fromPt
  let exitTangent: Pt2 | undefined

  for (let islandIndex = 0; islandIndex < islands.length; islandIndex++) {
    const ccw = ensureCCW([...islands[islandIndex]]) as Pt2[]
    const ring = orientPocketRing(ccw, useClimb, 'pocket-island-wall')
    const curve = buildArcCurve(ring)
    if (curve.total < 1e-6) continue
    assertPocketMoveCapacity(moves, 1, 'cutting an island cleanup contour')

    const startT = nearestT(lastPt, curve)
    const startPt = sampleAt(curve, startT)
    const chordSq = (startPt.x - lastPt.x) ** 2 + (startPt.y - lastPt.y) ** 2
    if (chordSq >= 0.001) {
      const plowsUncut = !cleared.linkStaysInCleared(lastPt, startPt)
      if (plowsUncut || !boundaryApproachIsSafe(lastPt, startPt, outerPoly, islands)) {
        retractLinkPlunge(moves, lastPt, startPt, retractZ, depth, plungeRate)
      } else {
        feedTo(moves, startPt, depth, feedRate, 'stepover')
      }
    }

    // The active island is the boundary being cut, not an obstruction. Other
    // islands remain keep-outs throughout the contour.
    const otherIslands = islands.filter((_, index) => index !== islandIndex)
    const lapStart = moves.length
    const cut = cutRingFull(
      moves, ring, startT, otherIslands, outerRings,
      depth, retractZ, feedRate, plungeRate, sampleStep, useClimb,
    )
    lastPt = cut.lastPt
    if (moves.length > lapStart && ['cut', 'finish'].includes(moves[moves.length - 1].role ?? '')) wallLaps?.add(moves[moves.length - 1])
    exitTangent = cut.exitTangent
    cleared.addCutPath(ring, true)
    assertPocketMoveCapacity(moves, 0, 'cutting an island cleanup contour')
  }

  return { lastPt, exitTangent }
}

function cutAllGenerations(
  moves: ToolpathMove[], cutGens: Pt2[][][],
  islands: Pt2[][], outerPoly: Pt2[], outerRings: Pt2[][],
  depth: number, entryPt: Pt2,
  feedRate: number, plungeRate: number, retractZ: number,
  sampleStep: number, useClimb: boolean,
  overlapMm: number, stepoverLeadIn: 'none' | 'arc',
  cleanupCentroid: Pt2 | null,
  cleared: ClearedRegion,
  firstRingPlan?: FirstRingPlan,
  firstRingAlreadyCut = false,
  initialExitTangent?: Pt2,
  linkEntries?: WeakMap<ToolpathMove,number>, cuttingAdvances?: WeakSet<ToolpathMove>,
  /** Fill order: an inside-out ring has its inside cut, an outside-in ring its outside. */
  insideOut?: boolean, wallLaps?: Set<ToolpathMove>,
): Pt2 {
  let lastPt = entryPt
  let lastExitTangent: Pt2 | undefined = initialExitTangent
  let lastCutRing=firstRingAlreadyCut?firstRingPlan?.directedRing:undefined
  if (firstRingAlreadyCut && !insideOut) wallLaps?.add(moves[moves.length - 1])
  // Cleared stock is seeded only from the proven at-depth entry footprint, so the
  // first ring approach is held to the same material-safety gate as every later link.

  for (let generationIndex = 0; generationIndex < cutGens.length; generationIndex++) {
    const genLoops = cutGens[generationIndex]
    assertPocketMoveCapacity(moves, 0, 'scheduling pocket rings')

    // Orient each loop, then sort by nearest to lastPt. For outside-in, the
    // explicit entry plan owns the first slot so entry and scheduling cannot
    // independently select different loops in a split outer generation.
    const directedLoops = genLoops.map(source => {
      const ring = generationIndex === 0 && source === firstRingPlan?.sourceRing
        ? firstRingPlan.directedRing
        : orientPocketRing(source, useClimb, 'pocket-rough-ring', insideOut)
      return { source, ring }
    })
    directedLoops.sort((a, b) => {
      if (generationIndex === 0 && firstRingPlan) {
        if (a.source === firstRingPlan.sourceRing) return -1
        if (b.source === firstRingPlan.sourceRing) return 1
      }
      return minSqDistToLoop(lastPt, a.ring) - minSqDistToLoop(lastPt, b.ring)
    })

    // Distinct loops in one generation are region transfers, never radial cuts.
    let hasRingInGeneration=generationIndex===0&&firstRingAlreadyCut
    for (const { source, ring } of directedLoops) {
      if (generationIndex === 0 && firstRingAlreadyCut &&
          source === firstRingPlan?.sourceRing) continue
      const curve = buildArcCurve(ring)
      if (curve.total < 1e-6) continue
      assertPocketMoveCapacity(moves, 1, 'cutting a scheduled pocket ring')

      const isPlannedFirstRing = generationIndex === 0 &&
        source === firstRingPlan?.sourceRing
      const atPlannedStart = isPlannedFirstRing &&
        Math.hypot(lastPt.x - firstRingPlan.startPt.x, lastPt.y - firstRingPlan.startPt.y) < 1e-6
      // Successive offset loops are nested or disjoint. A first loop in a
      // new generation is a radial cut only when it shares the last loop's
      // nested region; changing lobes remains a non-cutting transfer.
      const changesRegion=lastCutRing!==undefined&&!pointInPolygon(ring[0],lastCutRing)&&!pointInPolygon(lastCutRing[0],ring)
      const stepped = atPlannedStart
        ? { startT: firstRingPlan.startT, startPt: firstRingPlan.startPt }
        : stepToRing(
            moves, lastPt, curve, outerPoly, islands, depth, retractZ, feedRate, plungeRate,
            lastExitTangent, stepoverLeadIn, cleared, hasRingInGeneration||changesRegion, linkEntries, cuttingAdvances,
            lastCutRing)
      if (!stepped) continue   // ring entirely inside an island keep-out — nothing cuttable
      const { startT, startPt } = stepped
      lastPt = startPt

      const lapStart = moves.length
      const { lastPt: newLastPt, exitTangent } = cutRingFull(
        moves, ring, startT, islands, outerRings,
        depth, retractZ, feedRate, plungeRate, sampleStep, useClimb, overlapMm, insideOut)
      lastPt = newLastPt
      if (moves.length > lapStart && generationIndex === (insideOut ? cutGens.length - 1 : 0) &&
          ['cut', 'finish'].includes(moves[moves.length - 1].role ?? '')) wallLaps?.add(moves[moves.length - 1])
      lastExitTangent = exitTangent
      // Fold this ring's tool sweep into the cleared region so the NEXT link (the
      // next ring or lobe) is validated against what the machine has now removed.
      cleared.addCutPath(ring, true)
      hasRingInGeneration=true
      lastCutRing=ring
      assertPocketMoveCapacity(moves, 0, 'cutting a scheduled pocket ring')
    }
  }

  const islandCleanup = cutRoughIslandContours(
    moves, islands, outerPoly, outerRings,
    depth, lastPt, feedRate, plungeRate, retractZ,
    sampleStep, useClimb, cleared, wallLaps,
  )
  lastPt = islandCleanup.lastPt
  lastExitTangent = islandCleanup.exitTangent ?? lastExitTangent
  assertPocketMoveCapacity(moves, 0, 'finishing island cleanup contours')

  // Centre cleanup: after the last ring the enclosed centre area is still uncut
  // because the tool only swept toolRadius inward from the ring perimeter.
  // For non-circular pockets the last ring's interior can be larger than the tool
  // can reach from the perimeter alone. A single feed to the centroid of the last
  // cleanup ring guarantees the centre material is removed.
  if (cleanupCentroid) {
    // Same material-safety gate as ring links: the feed to the centre may stay down
    // only if it rides over cleared stock; else retract+rapid+plunge.
    const plowsCleanup = !cleared.isEmpty() && !cleared.linkStaysInCleared(lastPt, cleanupCentroid)
    const canStayDown = !plowsCleanup && pathIsSafe(lastPt, cleanupCentroid, outerPoly, islands)
    assertPocketMoveCapacity(
      moves, canStayDown ? 1 : 3,
      'cleaning the pocket center',
    )
    if (canStayDown) {
      feedTo(moves, cleanupCentroid, depth, feedRate, 'cut')
    } else {
      retractLinkPlunge(moves, lastPt, cleanupCentroid, retractZ, depth, plungeRate)
    }
    lastPt = cleanupCentroid
  }

  return lastPt
}

/** True when the rings as cut include the wall ring itself (ring corners rounded onto a new
 *  path leave the sharp wall ring for the finish lap to cut). */
function wallRingIsCut(ringPaths: Pt2[][][], generations: Pt2[][][]): boolean {
  const wallRing = largestLoop(generations[0])
  return (ringPaths[0] ?? []).includes(wallRing)
}

// ── Finish-contour pass ────────────────────────────────────────────────────────
// Uses the same cutRingFull island-avoidance logic as roughing passes.
// The valid area for bridge points is the finish ring itself — bridges must not
// exit it to avoid violating the outer pocket boundary or cutting into islands.

function emitFinishContour(
  moves: ToolpathMove[], finishPath: Pt2[] | null, fallbackRing: Pt2[],
  depth: number, retractZ: number, feedRate: number, plungeRate: number,
  useClimb: boolean, outerPoly: Pt2[], islands: Pt2[][],
  finishPasses: number, springPasses: number,
  stayDown: boolean, stayDownLift: number,
  cleared: ClearedRegion, cuttingAdvances?: WeakSet<ToolpathMove>,
  /** The roughing rings already cut `fallbackRing` at this depth, on this very path. */
  wallRingCutToSize = false, say?: (message: string) => void, wallLaps?: Set<ToolpathMove>,
): void {
  // Spec T3 (the finish skin is applied exactly once), ST4: with no stock to leave there is no
  // skin, and the wall ring the roughing just cut IS the finish path. A lap over it cuts air
  // (toe clamps: 32 mm of 232 mm per recess; oracle removal 0). Spring passes are the
  // operator's own setting for a repeat lap and are kept.
  const noSkin = finishPath === null && wallRingCutToSize
  if (noSkin && Math.max(0, springPasses) === 0) {
    say?.('Pocket: finish lap left out. With no stock to leave, the wall is already cut to size.')
    return
  }
  const lapCount = (noSkin ? 0 : Math.max(1, finishPasses)) + Math.max(0, springPasses)
  const path    = finishPath ?? fallbackRing
  const dirPath = orientPocketRing(path, useClimb, 'pocket-outer-wall')
  const curve   = buildArcCurve(dirPath)
  if (curve.total < 1e-6) return

  // Bridge validation: the tool centre must stay within the finish ring itself.
  const outerRings: Pt2[][] = [path]

  const lastM   = moves[moves.length - 1]
  const lastPt: Pt2 = { x: lastM?.x ?? dirPath[0].x, y: lastM?.y ?? dirPath[0].y }
  const startT  = nearestT(lastPt, curve)
  const startPt = sampleAt(curve, startT)

  if (stayDown && stayDownLift > 0) {
    // Stay-down: lift slightly above current depth, feed to the finish path start,
    // then ramp back down along the path as a lead-in into the wall material.
    // This avoids retracting to clearance height and saves machining time.
    const liftZ      = depth + stayDownLift
    const leadInDist = Math.max(4, stayDownLift * 8)  // ramp distance proportional to lift
    const steps      = 6                               // interpolation points for smooth ramp
    const leadInDT   = Math.min(leadInDist / curve.total, 0.4)  // cap at 40% of loop

    // Lift at current position then feed to finish path start at lifted height.
    feedTo(moves, lastPt, liftZ, feedRate, 'link')
    feedTo(moves, startPt, liftZ, feedRate, 'cut')

    // Ramp down along the path from liftZ to depth — this is the lead-in into the wall.
    const leadInLen = leadInDT * curve.total
    rampDescent(moves, (_length, visit) => {
      for (let i = 1; i <= steps; i++) {
        visit(sampleAt(curve, (startT + leadInDT * i / steps) % 1), leadInLen * i / steps)
      }
    }, liftZ, depth, leadInLen, plungeRate)

    // Finish the loop from the end of the ramp onward (at full depth).
    const afterRampT = (startT + leadInDT) % 1
    const totalPasses = lapCount
    for (let p = 0; p < totalPasses; p++) {
      const lapStart = moves.length
      cutRingFull(
        moves, dirPath, afterRampT, islands, outerRings,
        depth, retractZ, feedRate, plungeRate, 0.5, useClimb)
      if (moves.length > lapStart && ['cut', 'finish'].includes(moves[moves.length - 1].role ?? '')) wallLaps?.add(moves[moves.length - 1])
    }
  } else {
    // Normal approach: retract if path crosses an obstruction OR (material safety)
    // the travel to the finish-pass start would plow uncut stock; otherwise feed.
    const plowsFinish = !cleared.isEmpty() && !cleared.linkStaysInCleared(lastPt, startPt)
    if (plowsFinish || !pathIsSafe(lastPt, startPt, outerPoly, islands)) {
      retractLinkPlunge(moves, lastPt, startPt, retractZ, depth, plungeRate)
    } else {
      feedTo(moves, startPt, depth, feedRate, 'stepover')
    }

    const approach=moves[moves.length-1]
    if(approach?.role==='stepover')cuttingAdvances?.add(approach)
    const totalPasses = lapCount
    for (let p = 0; p < totalPasses; p++) {
      const lapStart = moves.length
      cutRingFull(
        moves, dirPath, startT, islands, outerRings,
        depth, retractZ, feedRate, plungeRate, 0.5, useClimb)
      if (moves.length > lapStart && ['cut', 'finish'].includes(moves[moves.length - 1].role ?? '')) wallLaps?.add(moves[moves.length - 1])
    }
  }
}

// ── Context ────────────────────────────────────────────────────────────────────

/**
 * Finish internal island walls at the exact tool-radius offset. Internal walls
 * require the opposite winding from the outer wall: climb is clockwise and
 * conventional is counter-clockwise. The active rough keep-out is intentionally
 * removed while its stock allowance is cut; every other island remains protected.
 */
function emitIslandFinishContours(
  moves: ToolpathMove[], groups: IslandContourGroup[], roughIslands: Pt2[][],
  outerRings: Pt2[][],
  depth: number, retractZ: number, feedRate: number, plungeRate: number,
  useClimb: boolean, outerPoly: Pt2[],
  finishPasses: number, springPasses: number,
  cleared: ClearedRegion, wallLaps?: Set<ToolpathMove>,
): void {
  for (const group of groups) for (const finishPath of group.finishPaths) {
    const ccw = ensureCCW([...finishPath]) as Pt2[]
    const dirPath = orientPocketRing(ccw, useClimb, 'pocket-island-wall')
    const curve = buildArcCurve(dirPath)
    if (curve.total < 1e-6) continue

    // Keep the source-island association created during offset generation. A
    // concave island's polygon centroid can lie outside it, so geometry-based
    // rematching here would occasionally retain the active rough keep-out and
    // swallow the intended finish contour.
    const activePaths = new Set(group.roughPaths)
    const otherIslands = roughIslands.filter(island => !activePaths.has(island))

    const finishStart = moves.length
    const lastMove = moves[moves.length - 1]
    const lastPt: Pt2 = {
      x: lastMove?.x ?? dirPath[0].x,
      y: lastMove?.y ?? dirPath[0].y,
    }
    const startT = nearestT(lastPt, curve)
    const startPt = sampleAt(curve, startT)
    const chordSq = (startPt.x - lastPt.x) ** 2 + (startPt.y - lastPt.y) ** 2
    if (chordSq >= 0.001) {
      const plowsUncut = !cleared.linkStaysInCleared(lastPt, startPt)
      const approachKeepOuts = [finishPath, ...otherIslands]
      if (plowsUncut || !boundaryApproachIsSafe(lastPt, startPt, outerPoly, approachKeepOuts)) {
        retractLinkPlunge(moves, lastPt, startPt, retractZ, depth, plungeRate)
      } else {
        feedTo(moves, startPt, depth, feedRate, 'stepover')
      }
    }

    const totalPasses = Math.max(1, finishPasses) + Math.max(0, springPasses)
    let completedLap = false
    for (let pass = 0; pass < totalPasses; pass++) {
      const lapStart = moves.length
      cutRingFull(
        moves, dirPath, startT, otherIslands, outerRings,
        depth, retractZ, feedRate, plungeRate, 0.5, useClimb,
      )
      if (moves.length > lapStart) completedLap = ['cut', 'finish'].includes(moves[moves.length - 1].role ?? '')
    }
    // Finish removes the rough wall stock. Carry the existing Finish role
    // through linking and fitting, including the intentional cutting approach.
    for (let i = finishStart; i < moves.length; i++) {
      if (moves[i].role === 'cut' || moves[i].role === 'stepover') moves[i].role = 'finish'
    }
    if (completedLap) wallLaps?.add(moves[moves.length - 1])
    cleared.addCutPath(dirPath, true)
  }
}

interface Ctx {
  wallLaps: Set<ToolpathMove>
  fallbackRamp?: Pt2[]
  fallbackHelix?: {centre:Pt2;radius:number}
  fallbackVoid?: Pt2
  feedRate: number; plungeRate: number; rampRate: number
  helixEntries: WeakMap<ToolpathMove,PocketHelixEntry>
  linkEntries: WeakMap<ToolpathMove,number>
  cuttingAdvances: WeakSet<ToolpathMove>
  tanAngle: number; rampAngle: number
  useClimb: boolean; insideOut: boolean
  clearanceZ: number; retractZ: number; topZ: number; sampleStep: number
  entryType: string
  overlapMm: number; stepoverLeadIn: 'none' | 'arc'
  stepover: number
  toolRadius: number   // for the cleared-region swept-band radius (material-safety links)
  /** Spec E2: an entry fallback is said once per operation. */
  say?: (message: string) => void
  /** WO-1972: mm above the material still standing where a helix begins. */
  entryClearance: number
  /** Material the earlier operations of the setup left (world frame), if sent. */
  remaining?: StockState
  /** The stock block as loaded (world frame), if sent. */
  stockBlock?: ToolpathStockBlock
  /** Lowest Z this operation's earlier depth bands already cut down to; undefined
   *  for the first band, where nothing of this operation has cut yet. */
  entryCeilingZ?: number
}

// -- WO-1972: helix start height and the stay-down link between levels --------
//
// Operator ruling 2026-09-25, on a three-level inside-out pocket that helixed from retract
// at every level: "It should plunge to just before engagement with stock
// remaining, then helix prior to entry... rest stock aware. Not stock top... but
// stock remaining." A helix begins entryClearance above the highest material
// still standing under its footprint, and between levels the tool stays down.

/**
 * Where a helix at `ctr` descending to `depth` begins. The material under it is
 * the highest the remaining stock holds over the helix's swept square, padded by
 * one dexel cell (highestMaterialOver reads too high, never too low); with no
 * remaining stock, the block as loaded; with neither, Top. `ceilingZ` is what
 * this operation already cut there (the level above, or the band above) - the
 * material is never above it. The start is never below the level being cut.
 */
function helixStartZ(
  ctx: Ctx, ctr: Pt2, helixR: number, ceilingZ: number | undefined, depth: number,
): number {
  // WO-3083: the one entry rule every operation shares (moves/index.ts).
  return entryStartZ({ ...(ctx.remaining ? { remaining: ctx.remaining } : {}),
    ...(ctx.stockBlock ? { stockBlock: ctx.stockBlock } : {}), topZ: ctx.topZ },
  ctr, helixR + ctx.toolRadius, depth, { ceilingZ, clearance: ctx.entryClearance })
}

/**
 * The link from where the level above ended (`from`, on that level's floor) to
 * the next helix start, kept down. The lift is straight up, clear of the floor;
 * the traverse runs at that height and is proven the way every pocket link is:
 * the tool centre stays inside the outermost ring envelope and outside every
 * island keep-out (so the cutter reaches neither wall nor island stock), over
 * the sweep that level cleared. Where the helix starts lower still (an earlier
 * operation emptied its footprint deeper), the drop to it is made over the
 * helix footprint alone. Emits nothing and returns false when unproven.
 */
function linkDownToHelix(
  moves: ToolpathMove[], from: ToolpathMove, levelZ: number,
  helixStart: Pt2, startZ: number, entryClearance: number, toolRadius: number,
  outerRings: Pt2[][], islands: Pt2[][], cleared: ClearedRegion,
): boolean {
  if (Math.abs(from.z - levelZ) > 1e-6) return false
  if (!cleared.linkStaysInCleared(from, helixStart)) return false
  const chord = Math.hypot(helixStart.x - from.x, helixStart.y - from.y)
  // The traverse is a rapid, so the cutter's flanks must ride over cleared
  // floor too, not only its centre: check the two lines just inside its sides.
  if (chord > 1e-9) {
    const side = 0.95 * toolRadius / chord
    const nx = -(helixStart.y - from.y) * side, ny = (helixStart.x - from.x) * side
    for (const s of [1, -1]) {
      const a = { x: from.x + s * nx, y: from.y + s * ny }
      const b = { x: helixStart.x + s * nx, y: helixStart.y + s * ny }
      if (!cleared.linkStaysInCleared(a, b)) return false
    }
  }
  const stations = Math.max(8, Math.ceil(chord / 0.5))
  for (let i = 1; i < stations; i++) {
    const t = i / stations
    const pt = { x: from.x + t * (helixStart.x - from.x), y: from.y + t * (helixStart.y - from.y) }
    if (!outerRings.some(ring => pointInPolygon(pt, ring))) return false
    if (islands.some(island => pointInPolygon(pt, island))) return false
  }
  const linkZ = Math.max(startZ, levelZ + entryClearance)
  // WO-2835 (architect ruling 2026-10-20): a link becomes a sideways rapid only where its
  // clearance is certified. Nothing here certifies a rise that moves sideways off the floor
  // through the corner the cut just made, so the lift stays straight up, inside the tool's
  // own cut, and the floor-hop setting does not blend it.
  rapidTo(moves, from, linkZ)
  // performEntry makes the last move to the helix start at startZ.
  if (linkZ > startZ + 1e-9) rapidTo(moves, helixStart, linkZ)
  return true
}

// Returns the centroid of the innermost generation for outside-in fill, to be fed
// to after all rings are cut. Returns null for inside-out fill (centre is first,
// not last) or when the centroid falls outside the pocket or inside an island.
function computeCleanupCentroid(
  generations: Pt2[][][], insideOut: boolean,
  outerPts: Pt2[], islands: Pt2[][],
): Pt2 | null {
  if (insideOut || generations.length === 0) return null
  const lastGen  = generations[generations.length - 1]
  const lastLoop = largestLoop(lastGen)
  const ctr      = centroid(lastLoop)
  if (!pointInPolygon(ctr, outerPts)) return null
  if (islands.some(isl => pointInPolygon(ctr, isl))) return null
  return ctr
}

// ── Machine one region — all depths (by_region order strategy) ─────────────────

function machineRegion(
  moves: ToolpathMove[],
  outerPts: Pt2[], generations: Pt2[][][],
  finishPath: Pt2[] | null, islands: Pt2[][], finishIslandGroups: IslandContourGroup[],
  entryCtr: Pt2, safeHelixR: number,
  allDepths: number[], params: PocketParams,
  passes: { finishPasses?: number; springPasses?: number; stockToLeave?: number },
  ctx: Ctx,
  /** WO-2296: the rings as cut (corners rounded); the geometry rings otherwise. */
  ringPaths: Pt2[][][] = generations,
): void {
  const { feedRate, plungeRate, rampRate, tanAngle, rampAngle,
          useClimb, insideOut, clearanceZ, retractZ, topZ, sampleStep, entryType,
          overlapMm, stepoverLeadIn } = ctx

  const cutGens   = insideOut ? [...ringPaths].reverse() : ringPaths
  // outerRings = the outermost generation in geometry order (always generations[0]).
  // These define the maximum tool-centre extent during both cuts and island bridges.
  const outerRings = generations[0]

  // Centroid of innermost generation — fed to after all rings to clean centre.
  const cleanupCentroid = computeCleanupCentroid(generations, insideOut, outerPts, islands)

  const outsideInPlan = insideOut ? undefined : planFirstScheduledRing(cutGens, useClimb, islands)
  // Inside-out entry follows the same material-side rule as its scheduled rings.
  const insideFirstRing = insideOut ? largestLoop(cutGens[0]) : null
  const insideDirectedRing = insideFirstRing
    ? orientPocketRing(insideFirstRing, useClimb, 'pocket-rough-ring', true)
    : null
  const insideRampCurve = insideDirectedRing ? buildArcCurve(insideDirectedRing) : null
  // WO-1972: a helix entry starts at the material and stays down between levels.
  const helixEntry = insideOut && entryType === 'ramp_helical' && helixFits(safeHelixR)
  const helixStartPt = { x: entryCtr.x + safeHelixR, y: entryCtr.y }
  let prevCleared: ClearedRegion | null = null

  for (let di = 0; di < allDepths.length; di++) {
    const depth   = allDepths[di]
    const isFinal = di === allDepths.length - 1

    // Cleared stock is per-depth: each Z level starts from fully uncut material.
    const cleared = makeClearedRegion(ctx.toolRadius)

    let entry: EntryResult
    let helixFrom = -1, helixLevelTop = depth
    if(ctx.fallbackHelix || ctx.fallbackVoid) {
      entry=emitPreparedEntry(moves,Math.max(retractZ,topZ+1),depth,ctx)
    } else if (ctx.fallbackRamp) {
      entry = emitFallbackRamp(moves, ctx.fallbackRamp, Math.max(retractZ, topZ + 1), depth, ctx)
    } else if (insideOut) {
      const approachPt = entryCtr
      const entryZ = helixEntry
        ? helixStartZ(ctx, entryCtr, safeHelixR, di === 0 ? ctx.entryCeilingZ : allDepths[di - 1], depth)
        : retractZ
      if (di === 0) {
        rapidTo(moves, approachPt, clearanceZ)
        if (!helixEntry || retractZ > entryZ) rapidTo(moves, approachPt, retractZ)
      } else {
        const m = moves[moves.length - 1]
        const stayedDown = helixEntry && prevCleared !== null && linkDownToHelix(
          moves, m, allDepths[di - 1], helixStartPt, entryZ, ctx.entryClearance, ctx.toolRadius,
          outerRings, islands, prevCleared)
        if (!stayedDown) {
          rapidTo(moves, m, retractZ)
          rapidTo(moves, approachPt, retractZ)
        }
      }
      helixFrom = moves.length
      helixLevelTop = di === 0 ? topZ : allDepths[di - 1]
      entry = performEntry(
        moves, entryType, entryCtr, insideRampCurve!, safeHelixR,
        entryZ, depth, tanAngle, rampAngle, plungeRate, rampRate, ctx.helixEntries,
      )
    } else {
      // At later depths, lift vertically before traversing to the entry start.
      // The profile itself begins at the preceding machined depth, not retract Z.
      if (di > 0) {
        const m = moves[moves.length - 1]
        rapidTo(moves, m, clearanceZ)
      }
      entry = performOutsideInEntry(
        moves, outsideInPlan!, entryType,
        di === 0 ? topZ : allDepths[di - 1], depth,
        clearanceZ, retractZ, tanAngle, plungeRate, rampRate, feedRate,
        sampleStep, overlapMm, islands, ctx.say,
      )
    }

    // A helix or plunge proves only its final cutter footprint clear. A Profile
    // Ramp proves the ring only after its explicit full-depth cleanup lap.
    if (entry.preCutPath) cleared.addCutPath(entry.preCutPath, true)
    else cleared.addCutPath([entry.endPt], false)

    cutAllGenerations(moves, cutGens, islands, outerPts, outerRings,
      depth, entry.endPt, feedRate, plungeRate, retractZ, sampleStep, useClimb,
      overlapMm, stepoverLeadIn, cleanupCentroid, cleared,
      outsideInPlan, !!entry.preCutRing, entry.exitTangent, ctx.linkEntries, ctx.cuttingAdvances, ctx.insideOut, ctx.wallLaps)
    if (helixFrom >= 0) helixFloorTurnIfExitOverloads(moves, helixFrom, helixLevelTop, depth, entryCtr, safeHelixR, ctx.toolRadius, ctx.stepover, rampRate)

    if (isFinal && params.finishContour) {
      emitFinishContour(moves, finishPath, largestLoop(generations[0]),
        depth, retractZ, feedRate, plungeRate, useClimb, outerPts, islands,
        passes.finishPasses ?? 1, passes.springPasses ?? 0,
        params.stayDown ?? false, params.stayDownLift ?? 1.0, cleared,
        (passes.stockToLeave??0)>0?ctx.cuttingAdvances:undefined,
        wallRingIsCut(ringPaths, generations), ctx.say, ctx.wallLaps)
      emitIslandFinishContours(
        moves, finishIslandGroups, islands, outerRings,
        depth, retractZ, feedRate, plungeRate, useClimb, outerPts,
        passes.finishPasses ?? 1, passes.springPasses ?? 0, cleared, ctx.wallLaps,
      )
    }
    prevCleared = cleared
  }

  const endM = moves[moves.length - 1]
  rapidTo(moves, endM, retractZ)
  rapidTo(moves, endM, clearanceZ)
}

// ── Machine one region at one depth (by_depth order strategy) ─────────────────

function machineRegionAtDepth(
  moves: ToolpathMove[],
  outerPts: Pt2[], generations: Pt2[][][],
  finishPath: Pt2[] | null, islands: Pt2[][], finishIslandGroups: IslandContourGroup[],
  entryCtr: Pt2, safeHelixR: number,
  depth: number, materialSurfaceZ: number, isFinal: boolean,
  params: PocketParams,
  passes: { finishPasses?: number; springPasses?: number; stockToLeave?: number },
  ctx: Ctx,
  /** WO-1972: what this operation already cut over the entry (undefined on the
   *  first level of the first band). */
  ceilingZ?: number,
  /** WO-1972: the cleared sweep of the level above, when the tool was left down on it. */
  prevCleared?: ClearedRegion,
  /** WO-1972: leave the tool down at the end of this level for the next one. */
  holdDown = false,
  /** WO-2296: the rings as cut (corners rounded); the geometry rings otherwise. */
  ringPaths: Pt2[][][] = generations,
): ClearedRegion {
  const { feedRate, plungeRate, rampRate, tanAngle, rampAngle,
          useClimb, insideOut, clearanceZ, retractZ, sampleStep, entryType,
          overlapMm, stepoverLeadIn } = ctx

  const cutGens    = insideOut ? [...ringPaths].reverse() : ringPaths
  const outerRings = generations[0]

  const cleanupCentroid = computeCleanupCentroid(generations, insideOut, outerPts, islands)

  const outsideInPlan = insideOut ? undefined : planFirstScheduledRing(cutGens, useClimb, islands)
  let entry: EntryResult
  let helixFrom = -1
  if(ctx.fallbackHelix || ctx.fallbackVoid) {
    entry=emitPreparedEntry(moves,Math.max(retractZ,materialSurfaceZ+1),depth,ctx)
  } else if (ctx.fallbackRamp) {
    entry = emitFallbackRamp(moves, ctx.fallbackRamp, Math.max(retractZ, materialSurfaceZ + 1), depth, ctx)
  } else if (insideOut) {
    const firstRing = largestLoop(cutGens[0])
    const dirFirstRing = orientPocketRing(firstRing, useClimb, 'pocket-rough-ring', true)
    const rampCurve = buildArcCurve(dirFirstRing)
    // WO-1972: a helix entry starts at the material; from a level the tool was
    // left down on, it stays down.
    const helixEntry = entryType === 'ramp_helical' && helixFits(safeHelixR)
    const entryZ = helixEntry ? helixStartZ(ctx, entryCtr, safeHelixR, ceilingZ, depth) : retractZ
    if (prevCleared) {
      const m = moves[moves.length - 1]
      const helixStartPt = { x: entryCtr.x + safeHelixR, y: entryCtr.y }
      const stayedDown = helixEntry && linkDownToHelix(
        moves, m, materialSurfaceZ, helixStartPt, entryZ, ctx.entryClearance, ctx.toolRadius,
        outerRings, islands, prevCleared)
      if (!stayedDown) {
        rapidTo(moves, m, retractZ)
        rapidTo(moves, m, clearanceZ)
        rapidTo(moves, entryCtr, clearanceZ)
        rapidTo(moves, entryCtr, retractZ)
      }
    } else {
      rapidTo(moves, entryCtr, clearanceZ)
      if (!helixEntry || retractZ > entryZ) rapidTo(moves, entryCtr, retractZ)
    }
    helixFrom = moves.length
    entry = performEntry(
      moves, entryType, entryCtr, rampCurve, safeHelixR,
      entryZ, depth, tanAngle, rampAngle, plungeRate, rampRate, ctx.helixEntries,
    )
  } else {
    entry = performOutsideInEntry(
      moves, outsideInPlan!, entryType, materialSurfaceZ, depth,
      clearanceZ, retractZ, tanAngle, plungeRate, rampRate, feedRate,
      sampleStep, overlapMm, islands, ctx.say,
    )
  }

  // Cleared stock is per-depth: this Z level starts from fully uncut material.
  const cleared = makeClearedRegion(ctx.toolRadius)
  if (entry.preCutPath) cleared.addCutPath(entry.preCutPath, true)
  else cleared.addCutPath([entry.endPt], false)

  cutAllGenerations(moves, cutGens, islands, outerPts, outerRings,
    depth, entry.endPt, feedRate, plungeRate, retractZ, sampleStep, useClimb,
    overlapMm, stepoverLeadIn, cleanupCentroid, cleared,
    outsideInPlan, !!entry.preCutRing, entry.exitTangent, ctx.linkEntries, ctx.cuttingAdvances, ctx.insideOut, ctx.wallLaps)
  if (helixFrom >= 0) helixFloorTurnIfExitOverloads(moves, helixFrom, materialSurfaceZ, depth, entryCtr, safeHelixR, ctx.toolRadius, ctx.stepover, rampRate)

  if (isFinal && params.finishContour) {
    emitFinishContour(moves, finishPath, largestLoop(generations[0]),
      depth, retractZ, feedRate, plungeRate, useClimb, outerPts, islands,
      passes.finishPasses ?? 1, passes.springPasses ?? 0,
      params.stayDown ?? false, params.stayDownLift ?? 1.0, cleared,
        (passes.stockToLeave??0)>0?ctx.cuttingAdvances:undefined,
      wallRingIsCut(ringPaths, generations), ctx.say, ctx.wallLaps)
    emitIslandFinishContours(
      moves, finishIslandGroups, islands, outerRings,
      depth, retractZ, feedRate, plungeRate, useClimb, outerPts,
      passes.finishPasses ?? 1, passes.springPasses ?? 0, cleared, ctx.wallLaps,
    )
  }

  if (!holdDown) {
    const endM = moves[moves.length - 1]
    rapidTo(moves, endM, retractZ)
    rapidTo(moves, endM, clearanceZ)
  }
  return cleared
}

// ── Island-aware entry placement (both fill orders) ───────────────────────────
// The naive entry centre — centroid of the innermost ring for inside-out,
// centroid of the outer boundary for outside-in — lands ON the island for
// annular pockets, and performEntry would silently downgrade the helix to a
// straight plunge into the island (ADR 0003 violation: silent fallback that
// gouges). This validates the naive centre against the toolRadius-expanded
// island keep-outs first; when invalid, it scans the innermost-generation ring
// vertices (the deepest interior points) plus the naive centre for the
// island-clear point with the best clearance to both islands and the pocket
// wall, and fits the helix radius to that clearance.
//
// WO-2876: the rings are offsets of the outer boundary alone, so around a
// central island the innermost generations shrink onto the island and every
// one of their vertices lies inside its keep-out (a 40 mm square round a 12 mm
// circle refused with ~11 mm of room on every side). When the innermost
// generation offers nothing, the scan walks outward to the first generation
// that does - the ring inside-out actually cuts first, since stepToRing skips
// rings wholly inside a keep-out - sampling along its rings, not only at their
// corners. A Helix entry walks on past a clear ring too tight for its helix to
// the first one the requested helix fits (a 1 mm stepover's first clear ring
// left 0.28 mm, the next ring out 1.69 mm); when no ring fits it the roomiest
// one takes a reduced helix if helixFits accepts it, and otherwise the
// operation refuses - it never plunges for a Helix (rule 11). A pocket whose
// innermost generation already had a point is placed exactly as before.

/** Min distance from pt to every expanded-island boundary (positive outside). */
function minDistToIslands(pt: Pt2, islands: Pt2[][]): number {
  let d = Infinity
  for (const isl of islands) d = Math.min(d, distToPolyBoundary(pt, isl))
  return d
}

/** Points every `step` mm along each closed loop, its vertices included. */
function ringSamples(loops: Pt2[][], step: number): Pt2[] {
  const out: Pt2[] = []
  for (const loop of loops) {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length]
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step))
      for (let k = 0; k < n; k++) out.push({ x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n })
    }
  }
  return out
}

/** The island-clear candidate with the best clearance to the islands and the pocket wall. */
function bestIslandClearPoint(
  candidates: Pt2[], outerRings: Pt2[][], expandedIslands: Pt2[][],
): { pt: Pt2; clear: number } | null {
  let bestPt: Pt2 | null = null
  let bestClear = -Infinity
  const walls = outerRings.map(ring => distancesToPolyBoundary(candidates, ring))
  const islands = expandedIslands.map(ring => distancesToPolyBoundary(candidates, ring))
  for (const [i, c] of candidates.entries()) {
    if (expandedIslands.some(isl => pointInPolygon(c, isl))) continue
    const wall = outerRings.findIndex(r => pointInPolygon(c, r))
    if (wall < 0) continue
    const wallClear = -walls[wall][i]
    const islClear = islands.reduce((d, batch) => Math.min(d, batch[i]), Infinity)
    const clear     = Math.min(wallClear, islClear)
    if (clear > bestClear) { bestClear = clear; bestPt = c }
  }
  return bestPt && bestClear > 0 ? { pt: bestPt, clear: bestClear } : null
}

/** Spec E2: an entry fallback repeats per depth and region; the operator hears it once per message. */
function onceSaid(notify?: (message: string) => void): ((message: string) => void) | undefined {
  if (!notify) return undefined
  const said = new Set<string>()
  return message => { if (!said.has(message)) { said.add(message); notify(message) } }
}

/** Spacing of the WO-2876 outward ring scan; stepToRing scans rings at the same 0.25 mm. */
const ENTRY_RING_SCAN_STEP = 0.25

function placeEntry(
  naiveCtr: Pt2, clampRing: Pt2[], candidateGen: Pt2[][],
  outerRings: Pt2[][], expandedIslands: Pt2[][],
  requestedHelixR: number, toolRadius: number,
  /** WO-2876: the generations outside candidateGen, innermost first. */
  outwardGens: Pt2[][][] = [],
  /** WO-2876: the entry is a Helix, so the outward scan looks for room for it. */
  wantsHelix = false,
  /** E2 (spec v3.2): one operator line when the Helix cannot fit. */
  _say?: (message: string) => void,
): { entryCtr: Pt2; safeHelixR: number } {
  const margin = toolRadius * 0.1

  // Legacy clamp against the clamp ring (vertex distance), unchanged: the innermost ring
  // for inside-out, the outermost ring for outside-in. Review T3/S1 (corpus 11-13): the
  // orbit must also stay inside the room the pocket walls leave the tool centre, the
  // distance to the nearest SIDE of the outermost ring holding it. A vertex distance let a
  // 5.4 mm helix into an 8 mm slot with a 6 mm tool (deep-pocket), a 6.2 mm rib pocket and
  // a sharp tip, cutting the walls 4 mm deep. A centre in no outer ring has no room.
  const holder      = outerRings.filter(r => pointInPolygon(naiveCtr, r))
  const roomR       = holder.length ? Math.min(...holder.map(r => Math.abs(distToPolyBoundary(naiveCtr, r)))) : 0
  const maxR        = Math.min(minRadiusFrom(clampRing, naiveCtr), roomR) - margin
  const legacyHelixR = maxR > margin ? Math.min(requestedHelixR, maxR) : 0

  // Fast path: no islands, or the centre clears every island keep-out by the
  // helix radius in use (plus margin).
  if (expandedIslands.length === 0) return { entryCtr: naiveCtr, safeHelixR: legacyHelixR }
  if (!expandedIslands.some(isl => pointInPolygon(naiveCtr, isl)) &&
      minDistToIslands(naiveCtr, expandedIslands) - margin >= legacyHelixR)
    return { entryCtr: naiveCtr, safeHelixR: legacyHelixR }

  // Candidate scan: innermost-generation ring vertices + the naive centre.
  // Score island-clear candidates by clearance = min(dist to islands, dist to
  // the outermost-ring wall boundary); pick the best.
  const candidates: Pt2[] = [naiveCtr]
  for (const loop of candidateGen) candidates.push(...loop)

  let best = bestIslandClearPoint(candidates, outerRings, expandedIslands)
  if (!best) {
    let roomiest: { pt: Pt2; clear: number } | null = null
    for (const gen of outwardGens) {
      const found = bestIslandClearPoint(ringSamples(gen, ENTRY_RING_SCAN_STEP), outerRings, expandedIslands)
      if (!found) continue
      if (!wantsHelix || found.clear - margin >= requestedHelixR) { best = found; break }
      if (!roomiest || found.clear > roomiest.clear) roomiest = found
    }
    best ??= roomiest
  }

  if (!best) {
    // ADR 0003: never emit a gouging entry — surface the error through the worker.
    throw new Error(
      'pocket2d entry: no island-clear entry point — every candidate lies ' +
      'inside an island keep-out or outside the pocket. Refusing to emit a ' +
      'gouging entry (ADR 0003).')
  }
  const { pt: bestPt, clear: bestClear } = best

  const fitR = Math.min(requestedHelixR, bestClear - margin)
  // The region preflight tries a validated ramp when no real helix fits.
  if (wantsHelix && !(fitR > margin && helixFits(fitR))) {
    return { entryCtr: bestPt, safeHelixR: 0 }
  }
  if (fitR <= margin) {
    // Structured, non-silent degradation (ADR 0003): the plunge point itself is
    // verified island-clear above.
    return { entryCtr: bestPt, safeHelixR: 0 }
  }
  return { entryCtr: bestPt, safeHelixR: fitR }
}

// ── WO-2291: slot feed ─────────────────────────────────────────────────────────
//
// Below 100%, a cut move slows where the cutter is buried: its engagement is read
// against everything this Z level has already swept (engagement2d), and the feed
// eases from the cutting feed at the stepover's engagement down to the slot feed at
// a full-width slot. Only the feed of 'cut' moves changes; a move whose feed changes
// part-way is split at that point on its own line. Links, plunges, ramps and helixes
// keep their feeds, and every horizontal feed move on a level is a prior sweep.

/** Engagement is sampled at most this fraction of the tool diameter apart. */
const SLOT_FEED_CHUNK_FRAC = 0.25
const SLOT_FEED_SAMPLES_PER_CHUNK = 3

export function resolveSlotFeedScale(params: PocketParams): number | null {
  const percent = params.slotFeedPercent
  if (percent === undefined || !Number.isFinite(percent) || percent >= 100) return null
  return Math.max(1, percent) / 100
}

function applySlotFeed(
  moves: ToolpathMove[], levels: number[], toolRadius: number, stepover: number, slotScale: number,
): ToolpathMove[] {
  const sortedLevels = [...new Set(levels)].sort((a, b) => b - a)
  // A move belongs to the level whose slab (down from the level above) holds it.
  const levelOf = (z: number): number | undefined => sortedLevels.find(d => d <= z + 1e-6)
  const indices = new Map<number, SweptMaterialIndex>()
  const quantizer = new EngagementFeedQuantizer({
    nominal: nominalEngagement(stepover, toolRadius), slotScale, minStretch: 2 * toolRadius,
  })
  const chunkLen = 2 * toolRadius * SLOT_FEED_CHUNK_FRAC
  const out: ToolpathMove[] = []
  let prev: ToolpathMove | undefined
  for (const m of moves) {
    const from = prev
    prev = m
    const level = from && m.type === 'feed' && Math.abs(m.z - from.z) < 1e-6 ? levelOf(m.z) : undefined
    if (from === undefined || level === undefined) {
      quantizer.reset()
      out.push(m)
      continue
    }
    let index = indices.get(level)
    if (!index) { index = new SweptMaterialIndex(toolRadius); indices.set(level, index) }
    const dx = m.x - from.x, dy = m.y - from.y
    const len = Math.hypot(dx, dy)
    if (m.role !== 'cut' || m.feed === undefined || len <= 1e-9) {
      if (m.role !== 'cut') quantizer.reset()
      out.push(m)
    } else {
      const n = Math.max(1, Math.ceil(len / chunkLen))
      let groupScale = 1
      for (let k = 0; k < n; k++) {
        let engagement = 0
        for (let s = 1; s <= SLOT_FEED_SAMPLES_PER_CHUNK; s++) {
          const t = (k + s / (SLOT_FEED_SAMPLES_PER_CHUNK + 1)) / n
          engagement = Math.max(engagement, index.engagementAt(from.x + dx * t, from.y + dy * t, dx, dy))
        }
        const scale = quantizer.push(engagement, len / n)
        if (k > 0 && scale !== groupScale) {
          const t = k / n
          out.push({ ...m, x: from.x + dx * t, y: from.y + dy * t, feed: m.feed * groupScale })
        }
        groupScale = scale
      }
      out.push(groupScale === 1 ? m : { ...m, feed: m.feed * groupScale })
    }
    if (Math.abs(m.z - level) < 1e-6) index.addSweptSegment(from.x, from.y, m.x, m.y)
  }
  return out
}

function selectedPocketLoops(loops: LoopData[], ids: string[]): LoopData[] {
  return loops.filter(loop => loop.closed && (!ids.length || ids.includes(loop.id)))
}

/** LATER-78: the region a Pocket clears, as its own classifier reads its picks -
 *  the outer bounds and the islands kept out of them. The Chamfer's reach trim
 *  reads it as the part model of a 2D job (earlierCutRegions.ts). */
export function pocketClearedRegion(loops: LoopData[], ids: string[]): { outer: Pt2[][]; islands: Pt2[][] } {
  const classified = withoutRedundantLoops(classifyLoops(selectedPocketLoops(loops, ids)))
  return {
    outer: classified.outerBounds.map(loop => loop.points.map(p => ({ x: p.x, y: p.y }))),
    islands: classified.islandPool.map(loop => loop.points.map(p => ({ x: p.x, y: p.y }))),
  }
}

/** LATER-78: each earlier Pocket's cleared region. A pick its classifier cannot read
 *  adds nothing, so the stock there stays a wall to the Chamfer: the safe side. */
export function pocketCutRegions(pockets: readonly EarlierPocketCut[] | undefined): CutRegion[] | undefined {
  if (!Array.isArray(pockets) || pockets.length === 0) return undefined
  const regions: CutRegion[] = []
  for (const pocket of pockets) {
    if (!pocket || !Array.isArray(pocket.loops) || !Number.isFinite(pocket.floorZ)) continue
    try {
      const region = pocketClearedRegion([...pocket.loops], [...(pocket.loopIds ?? [])])
      if (region.outer.length > 0) regions.push({ ...region, floorZ: pocket.floorZ })
    } catch {
      // unreadable pick: nothing added
    }
  }
  return regions.length > 0 ? regions : undefined
}

/** The worker's fit can keep the authored run when its replacement reduces the island skin. */
export function pocketFitPreservesAllowance(payload: PocketWorkerPayload) {
  const loops = selectedPocketLoops(payload.loops, payload.params.loopIds)
  if (loops.length < 2) return undefined
  const islands = withoutRedundantLoops(classifyLoops(loops)).islandPool.map(island => island.points)
  const clearance = protectIslandAllowance(islands, payload.tool.diameter / 2 + Math.max(0, payload.passes.stockToLeave ?? 0))
  if (!clearance) return undefined
  const finishClearance = protectIslandAllowance(islands, payload.tool.diameter / 2)!
  return (from: ToolpathMove, fitted: readonly ToolpathMove[]) => fitted.every((move, index) => {
    const arc = move.cx !== undefined && move.cy !== undefined
      ? { cx: move.cx, cy: move.cy, cw: move.type === 'arc_cw' }
      : undefined
    const check = motionRoleClass(move.role, move.motionRole) === 'finish' ? finishClearance : clearance
    return check(fitted[index - 1] ?? from, move, arc)
  })
}

// ── Main export ────────────────────────────────────────────────────────────────

export function buildPocketToolpath(
  payload: PocketWorkerPayload,
  onProgress?: (fraction: number, phase?: string) => void,
  notify?: (message: string) => void,
  deferDeparture?: (finish: (kept: ToolpathMove[]) => ToolpathMove[]) => void,
): ToolpathMove[] {
  const { params, heights, passes, linking, tool, loops, wcsOrigin } = payload
  const moves: ToolpathMove[] = []

  // Saved projects are migrated before dispatch, but the worker remains a
  // deterministic fail-loud boundary for stale or programmatic payloads.
  assertPocketEntryAllowed(params.fillStrategy, linking.entryType)

  const toolRadius  = tool.diameter / 2
  const { feedRate, plungeRate, rampRate } = resolveFeedrates(
    tool, payload.feedrateOverride,
  )

  const { clearanceZ, retractZ, feedZ, topZ, bottomZ: rawBottomZ } = resolveHeights(heights, wcsOrigin)
  assertToolFluteReach({
    operation: 'Pocket',
    topZ,
    bottomZ: rawBottomZ,
    fluteLength: tool.fluteLength,
  })
  const bottomZ = rawBottomZ

  const stepover   = Math.max(0.1, passes.stepover)
  const wallStock  = Math.max(0, passes.stockToLeave ?? 0)
  // Axial (floor) stock: shared PassParams field wins; legacy per-op
  // PocketParams.floorStockToLeave is the back-compat fallback.
  const floorStock = Math.max(0, passes.floorStockToLeave ?? params.floorStockToLeave ?? 0)
  const sampleStep = Math.max(0.1, stepover * SAMPLE_FRAC)

  const roughBottomZ = floorStock > 0 ? bottomZ + floorStock : bottomZ
  const roughDepths  = buildDepths(topZ, roughBottomZ, passes.stepdown)
  const allDepths    = floorStock > 0 ? [...roughDepths, bottomZ] : roughDepths
  if (allDepths.length === 0) return moves

  const entryType  = linking.entryType
  const rampAngle  = Math.max(0.5, Math.min(linking.rampAngle ?? 3, 30))
  const tanAngle   = Math.tan(rampAngle * Math.PI / 180)
  const helixDiaPct = params.helixDiameter ?? 90
  const insideOut  = (params.fillStrategy ?? 'outside_in') === 'inside_out'
  const useClimb = resolveDirection({ family: 'pocket', preference: params.direction, cutHand: tool.cutHand }).planner !== 'conventional'

  // ADR 0003: never silently emit an empty toolpath. A non-empty loop selection
  // that matches NO current loop means the op's saved loop ids were orphaned -
  // loop ids are minted fresh every time a geometry's loops are re-derived
  // (re-import, sketch bake, projection-tolerance change), so a stored selection
  // points at ids that no longer exist. Fail loud and tell the user to re-select
  // instead of producing nothing (the silent "ready / 0 moves / nothing renders"
  // bug, Operator 2026-06-13).
  const targetLoops = selectedPocketLoops(loops, params.loopIds)
  if (targetLoops.length === 0) {
    if (params.loopIds.length > 0 && loops.some(loop => loop.closed)) {
      throw new Error(
        'Pocket: the selected loop(s) no longer exist - the geometry was re-derived ' +
        '(re-import / sketch edit / projection-tolerance change regenerates loop ids). ' +
        'Open the operation, re-select the loop in the Geometry tab, and recompute.'
      )
    }
    throw new Error('Pocket: no closed loop found to cut. Select a closed contour in the Geometry tab.')
  }

  const classified = withoutRedundantLoops(classifyLoops(targetLoops), notify)
  // This worker-owned association comes from the islands actually protected by this strategy.
  payload.entryProtectedIslands = classified.islandPool.map(loop => loop.points)
  const bands = pocketDepthBands(classified, payload, topZ, allDepths)
  const allowanceMm = clearanceAllowanceMmOf(payload)
  const overlapMm       = Math.max(0, params.overlapMm ?? 0)
  const stepoverLeadIn  = (params.stepoverLeadIn ?? 'none') as 'none' | 'arc'

  const requestedClearance = params.entryClearance
  const entryClearance = requestedClearance !== undefined && Number.isFinite(requestedClearance) &&
    requestedClearance >= 0 ? requestedClearance : 1
  const helixEntries=new WeakMap<ToolpathMove,PocketHelixEntry>()
  const linkEntries=new WeakMap<ToolpathMove,number>()
  const cuttingAdvances=new WeakSet<ToolpathMove>()
  const ctx: Ctx = { wallLaps: new Set(), helixEntries, linkEntries, cuttingAdvances, feedRate, plungeRate, rampRate, tanAngle, rampAngle,
                      useClimb, insideOut, clearanceZ, retractZ, topZ, sampleStep, entryType,
                      overlapMm, stepoverLeadIn, toolRadius, stepover, entryClearance,
                      remaining: usableStock((payload as ToolReachInputs).remainingStock),
                      stockBlock: payload.stockBlock, say: onceSaid(notify) }

  let bandTopZ = topZ
  for (let bi = 0; bi < bands.length; bi++) {
    const band = bands[bi]
    const bandDepths = band.depths
    const bandCtx: Ctx = { ...ctx, topZ: bandTopZ, entryCeilingZ: bi > 0 ? bandTopZ : undefined }
    const { outerBounds, islandPool, underWorkholding } = classifyBand(classified, band)
    const above = bi > 0 ? bands[bi - 1] : undefined
    if (above?.addedFloorZ !== undefined) {
      notify?.(
        `Pocket: over the workholding the cut stops ${allowanceMm} mm above its top, so the last ` +
        `${formatMm(above.addedFloorZ - bandDepths[bandDepths.length - 1])} mm of the depth was not cut there; ` +
        'everything above it is cleared.',
      )
    }
    // The footprint only grows with depth, so every band below this one is under it too.
    if (underWorkholding) {
      if (above) break
      notify?.(workholdingIslandNotice('Pocket', band.reduced!.removedAreaMm2, allowanceMm))
      notify?.('Pocket: the whole region sits under the workholding, so there was nothing to cut.')
      return moves
    }
    if (band.reduced) notify?.(workholdingIslandNotice('Pocket', band.reduced.removedAreaMm2, allowanceMm))
    if (outerBounds.length === 0) {
      throw new Error('Pocket: the selected loops contain no usable closed boundary to pocket.')
    }
    const islandsByOuter = assignIslandsToOuterBounds(outerBounds, islandPool)

    const boundsTotal = outerBounds.length
    let completedBounds = 0
    const byDepth: { staysDown: boolean; level: (di: number, holdDown: boolean) => void }[] = []
    for (const bound of outerBounds) {
      const outerPts = ensureCCW(bound.points as Pt2[])

      // Expand islands by (toolRadius + wallStock) to get keep-out zones for the
      // tool centre — mirroring generateRings, which offsets the outer boundary by
      // -(toolRadius + wallStock). Without the wallStock term the tool centre could
      // approach the island to toolRadius and machine away the island's wall stock.
      const myIslands = islandsByOuter.get(bound) ?? []
      const islandSources = myIslands.map(isl => ensureCCW(isl.points as Pt2[]) as Pt2[])
      const islandContourGroups: IslandContourGroup[] = mergeCrowdedIslands(islandSources.map(source => {
        const expanded = cleanOffsetLoops(offsetLoop(source, toolRadius + wallStock), 0)
        return {
          roughPaths: expanded,
          finishPaths: cleanOffsetLoops(offsetLoop(source, toolRadius), 0),
        }
      }), islandSources, toolRadius, wallStock, notify)
      const expandedIslands = islandContourGroups.flatMap(group => group.roughPaths)

      const { generations, finishPath } = generateRings(outerPts, toolRadius, wallStock, stepover)
      if (generations.length === 0) continue
      // WO-2296: the rings as cut. Every envelope, entry and centre decision keeps
      // reading the geometry rings; only the cut paths take their corners as arcs.
      const ringPaths = params.roundRingCorners === true
        ? roundPocketRingCorners(generations, { toolRadius, islands: expandedIslands })
        : generations
      const finishOuterEnvelope = params.finishContour
        ? cleanOffsetLoops(offsetLoop(outerPts, -toolRadius), 0)
        : []
      assertIslandContoursFit(
        islandContourGroups,
        generations[0],
        finishOuterEnvelope,
        params.finishContour,
      )

      // Inside-out retains its island-aware centroid entry placement. Outside-in
      // Profile Ramp and Plunge instead use the exact scheduled outer-ring plan;
      // entryCtr and safeHelixR are unused placeholders on that path.
      let entryCtr: Pt2
      let safeHelixR = 0
      const requestedHelixR = (helixDiaPct / 100) * toolRadius
      const innerGen = generations[generations.length - 1]

      if (insideOut) {
        const innerRing = largestLoop(innerGen)
        const placed = placeEntry(centroid(innerRing), innerRing, innerGen,
          generations[0], expandedIslands, requestedHelixR, toolRadius,
          generations.slice(0, -1).reverse(), entryType === 'ramp_helical', ctx.say)
        entryCtr   = placed.entryCtr
        safeHelixR = placed.safeHelixR
        // Spec E-NOTICE: a reduced helix is a switch too; say it.
        if (entryType === 'ramp_helical' && helixFits(safeHelixR) && safeHelixR < requestedHelixR - 1e-6) {
          reportEntry(ctx.say ?? (() => {}), {chosen: 'Helix', used: 'helix', smaller: true, at: {x: entryCtr.x, y: entryCtr.y},
            reason: `no room for a ${(2*requestedHelixR).toFixed(1)} mm helix; used ${(2*safeHelixR).toFixed(1)} mm`})
        }
      } else if (entryType === 'ramp_linear' || entryType === 'plunge') {
        // Both allowed outside-in entries are bound to the scheduled outer ring;
        // these legacy centroid/helix values are intentionally unused.
        // Entry execution uses only the first-ring plan, so no island-interior
        // placement search is needed for either allowed outside-in strategy.
        entryCtr = centroid(outerPts)
        safeHelixR = 0
      } else {
        // The policy assertion above makes this branch unreachable. Keep a
        // defensive failure here in case a future entry type bypasses that policy.
        throw new Error('Pocket 2D: unreachable outside-in entry strategy after compatibility validation.')
      }

      const regionCtx = {...bandCtx}
      const profileBlocked = !insideOut && entryType === 'ramp_linear' &&
        !closedPathStaysOutsideKeepOuts(planFirstScheduledRing(generations,useClimb,expandedIslands).directedRing,expandedIslands)
      if (entryType !== 'plunge' && ((insideOut && !helixFits(safeHelixR)) || profileBlocked)) {
        const selected = entryFallback<{path?:Pt2[];helix?:{centre:Pt2;radius:number};voidPoint?:Pt2}>({helix:()=> {
          if(!profileBlocked)return null
          const candidate=bestIslandClearPoint(ringSamples(generations.flat(),ENTRY_RING_SCAN_STEP),generations[0],expandedIslands)
          const radius=candidate ? Math.min(requestedHelixR,candidate.clear-toolRadius*0.1):0
          return candidate && helixFits(radius) ? {helix:{centre:candidate.pt,radius}}:null
        },ramp:()=> {
          const path=pocketRampPath(generations,expandedIslands)
          return path && zigzagEntry(path.map(p=>({...p,z:bandDepths.at(-1)!})),
            Math.max(retractZ,bandTopZ+1),ctx.tanAngle) ? {path} : null
        },void:()=>ctx.remaining && materialUnder({remaining:ctx.remaining,topZ:bandTopZ},entryCtr,toolRadius)<=bandDepths.at(-1)!
          ? {voidPoint:entryCtr}:null})
        const chosen = entryType === 'ramp_linear' ? 'Profile ramp' as const : 'Helix' as const
        const reason = profileBlocked ? 'the profile ramp would cross an island' : `no room for a ${(2*requestedHelixR).toFixed(1)} mm helix`
        reportEntry(ctx.say ?? (() => {}), {chosen, used: selected ? selected.kind : 'skip', at: {x: entryCtr.x, y: entryCtr.y}, reason})
        if (!selected) continue
        regionCtx.fallbackRamp=selected.value.path
        regionCtx.fallbackHelix=selected.value.helix
        regionCtx.fallbackVoid=selected.value.voidPoint
      }
      if (params.orderStrategy === 'by_region') {
        machineRegion(moves, outerPts, generations, finishPath, expandedIslands, islandContourGroups,
          entryCtr, safeHelixR, bandDepths, params, passes, regionCtx, ringPaths)
        // Progress checkpoint: region machined (coarse — per outer boundary).
        onProgress?.((completedBounds + 1) / boundsTotal,
          boundsTotal > 1 ? `Region ${completedBounds + 1}/${boundsTotal}` : undefined)
      } else {
        // P1 D10 (H3): By depth cuts each level in every region before the next level, as its
        // label says; the levels run after the region loop below. WO-1972: with a helix entry and
        // one region the tool stays down from one level to the next.
        const staysDown = insideOut && entryType === 'ramp_helical' && helixFits(safeHelixR)
        const levelTopZ = bandTopZ
        let heldCleared: ClearedRegion | undefined
        byDepth.push({ staysDown, level: (di, holdDown) => {
          const isLast = di === bandDepths.length - 1
          const levelCleared = machineRegionAtDepth(moves, outerPts, generations, finishPath, expandedIslands,
            islandContourGroups, entryCtr, safeHelixR, bandDepths[di], di === 0 ? levelTopZ : bandDepths[di - 1],
            isLast, params, passes, regionCtx,
            di === 0 ? bandCtx.entryCeilingZ : bandDepths[di - 1], heldCleared, holdDown, ringPaths)
          heldCleared = holdDown ? levelCleared : undefined
        } })
      }
      completedBounds++
    }
    for (let di = 0; di < bandDepths.length; di++) {
      const isLast = di === bandDepths.length - 1
      for (const region of byDepth) region.level(di, byDepth.length === 1 && region.staysDown && !isLast)
      // Progress checkpoint: one Z level across the regions (coarse — per depth pass).
      if (byDepth.length > 0) onProgress?.((di + 1) / bandDepths.length,
        bandDepths.length > 1 ? `Z level ${di + 1}/${bandDepths.length}` : undefined)
    }
    bandTopZ = bandDepths[bandDepths.length - 1]
  }

  // ADR 0003: a selection that matched closed loops but still produced no motion
  // (e.g. every ring collapsed because the tool is larger than the pocket) must
  // surface, not return silently.
  if (moves.length === 0) {
    throw new Error(
      'Pocket: produced no toolpath - the selected region is smaller than the tool ' +
      '(rings collapse). Use a smaller tool or a larger pocket.'
    )
  }

  // WO-2291: slot feed on the main path (rings, islands, finish). Absent/100% leaves
  // every move untouched.
  const terminalWall = moves.findLast(m => m.type !== 'rapid')
  const wallEnding = !!terminalWall && ctx.wallLaps.has(terminalWall)
  const slotScale = resolveSlotFeedScale(params)
  if (slotScale !== null) {
    const fed = applySlotFeed(moves, bands.flatMap(band => band.depths), toolRadius, stepover, slotScale)
    moves.length = 0
    for (const m of fed) moves.push(m)
  }

  const wallWitness = wallEnding ? terminalProfileCuts(moves) : ''

  // WO-2287: corner relief, after the whole main path so it reads where the walls were
  // really cut. The pocket boundary is cleared inside, its islands outside. None/absent
  // appends nothing.
  appendCornerRelief(moves, params, toolRadius, wallStock, [{
    loops: [
      ...classified.outerBounds.map(l => ({ points: l.points, clearedInside: true })),
      ...classified.islandPool.map(l => ({ points: l.points, clearedInside: false })),
    ],
    levels: allDepths,
  }], { feedZ, retractZ, clearanceZ, feedRate, plungeRate, direction: useClimb ? 'climb' : 'conventional' })

  assertPocketMoveCapacity(moves, 0, 'completing the operation')

  // WO-1888: last, on the finished path, so the rings, islands, entries and
  // finish passes are planned exactly as they always were and only the ones the
  // earlier operations already emptied are dropped. Nothing happens without a
  // remaining stock on the request, so a first operation is byte-identical.
  const linked=provePocketLinks(applyRestAir2d(
    'Pocket', moves, tool, (payload as ToolReachInputs).remainingStock, retractZ, notify,
    resolveFloorHopMm(linking),
  ), payload, { clearanceZ, retractZ, topZ }, helixEntries, linkEntries, cuttingAdvances, notify, classified.islandPool.map(island => island.points))
  assertPocketMoveCapacity(linked,0,'linking the completed operation')
  // Ruling 7153615810: actual lap completion and its whole ordered run must
  // survive cleanup/linking. A historical matching endpoint grants nothing.
  if (!wallWitness || terminalProfileCuts(linked) !== wallWitness) return linked
  const finish = (kept: ToolpathMove[]): ToolpathMove[] => {
    const predecessors = [...(payload.clearSpacePredecessors ?? []),
      { tool, cutter: { kind: tool.type === 'ball_end_mill' ? 'ball' as const : 'flat' as const, diameter: tool.diameter }, liftMm: 0, moves: kept }]
    const region = profileDepartureReplayRegion(kept, payload)
    const keepsAllowance = pocketFitPreservesAllowance(payload)
    const search = (input: NonNullable<ReturnType<typeof prepareProfileClearSpace>['input']>) =>
      finalProfileDeparture(kept, input, resolveFeedrates(tool, payload.feedrateOverride).leadOutRate,
        true, linking.leadInOutSizeMm, payload.tolerance, keepsAllowance && ((from, departure) =>
          keepsAllowance(from, [{ ...departure, role: from.role }])))
    // Fixtures and parts only ever add collisions. Search the stock alone first
    // (cheap); when nothing clears there, nothing can clear with them, so their
    // meshes are never enclosed. Otherwise the full obstacle set decides.
    const stockOnly = prepareProfileClearSpace({ ...payload, clearSpacePredecessors: predecessors,
      workholding: undefined, entryKeepOuts: undefined, entryPart: undefined, clearancePart: undefined, entryParts: undefined,
    }, true, region)
    // Ruling 7153615810 / #2274 split review: keep the existing, guarded
    // wall lift when departure-only evidence cannot certify an added arc.
    if (!stockOnly.input) return kept
    const stockCandidate = search(stockOnly.input)
    if (stockCandidate === kept) return kept
    // With no mesh obstacles the stock certificate is already the complete
    // certificate. Do not reconstruct and certify the identical proposal twice.
    if (!payload.entryPart && !payload.clearancePart && !payload.entryParts?.length &&
      !payload.entryKeepOuts?.length && !payload.workholding?.length) return stockCandidate
    const prepared = prepareProfileClearSpace({ ...payload, clearSpacePredecessors: predecessors }, true, region)
    return prepared.input ? search(prepared.input) : kept
  }
  if (deferDeparture) { deferDeparture(finish); return linked }
  return finish(linked)
}
