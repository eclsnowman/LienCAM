// WO-3230: the Sweep dialog's Sketch path picker. One choice = one open,
// connected chain of curves (lines, arcs and, since WO-3268, open splines and
// elliptical arcs) in one upstream sketch, persisted as the WO-3228 selector
// (sketch node id + entity ids with travel direction).
//
// This builds NO second chain authority: every candidate is what
// `expandSweepPathSelection` (src/geom/sweep-path.ts) returns for one of the
// sketch's curves, and the dialog re-resolves the persisted selector through
// `resolveSweepPathChain` exactly as live replay does. Here we only list the
// chains, give each a stable key, and describe where it starts and which way
// it travels.
//
// First route (decide-and-log, WO-3230): a list of uniquely identified open
// chains. Every chain a click could reach is in the list, so nothing is lost
// to the operator by not clicking in the viewport yet.

import {
  expandSweepPathSelection,
  type SketchChainPathSelector,
  type SweepPathCurveOptions,
  type SweepPathDiagnostic,
  type SweepPathNodeLookup,
} from '../../../geom/sweep-path'
import type { PathChain, PathSegment, PlaneDef, ProfileSegment } from '../../../geom/geom-service'
import { expandBlocksForGeometry } from '../../../lib/sketch/blocks'
import { evalNurbs } from '../../../lib/sketch/spline'
import type { Sketch, SketchEntity } from '../../../lib/sketch/types'

export interface SweepPathCandidate {
  /** Transient UI identity, independent of travel direction. Persist `selector`, never this. */
  key: string
  sketchId: string
  selector: SketchChainPathSelector
  path: PathChain
}

export interface SweepPathSketchCandidates {
  sketchId: string
  candidates: SweepPathCandidate[]
  /** Curves of this sketch that belong to no listed chain, with the resolver's reason (one per chain). */
  unavailable: SweepPathDiagnostic[]
}

/** Direction-free key: the same chain walked either way is the same choice. */
export function sweepPathKey(selector: SketchChainPathSelector): string {
  return `${selector.sketchId}:${selector.steps.map((s) => s.entityId).slice().sort().join('\u001f')}`
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Ids of the non-construction open curves a sketch draws -- lines, arcs, open
 *  splines and elliptical arcs (block members flattened the way the resolver
 *  reads them). Closed curves are no path, as a circle is not. */
function pathCurveIds(node: ReturnType<SweepPathNodeLookup>, opts: SweepPathCurveOptions): string[] {
  if (node === undefined || node.kind !== 'sketch') return []
  const payload = node.payload
  let entities: readonly SketchEntity[] = []
  if (isRecord(payload.sketch)) {
    const sketch = payload.sketch as unknown as Sketch
    entities = expandBlocksForGeometry(sketch.entities ?? [], sketch.constraints ?? [], sketch.blockDefs).entities
  } else if (isRecord(payload.document) && Array.isArray(payload.document.entities)) {
    entities = payload.document.entities as SketchEntity[]
  }
  return entities
    .filter((e) => (e.kind === 'line' || e.kind === 'arc'
      || (opts.linesAndArcsOnly !== true && (e.kind === 'elliptical-arc' || (e.kind === 'spline' && !e.closed))))
      && e.construction !== true)
    .map((e) => e.id)
}

/** Every open chain one click on a curve of this sketch would pick, each listed
 *  once (`linesAndArcsOnly`: the line/arc chains, as before WO-3268). */
export function sweepPathCandidatesForSketch(sketchId: string, lookup: SweepPathNodeLookup, opts: SweepPathCurveOptions = {}): SweepPathSketchCandidates {
  const candidates: SweepPathCandidate[] = []
  const unavailable: SweepPathDiagnostic[] = []
  const covered = new Set<string>()
  for (const entityId of pathCurveIds(lookup(sketchId), opts)) {
    if (covered.has(entityId)) continue
    const expanded = expandSweepPathSelection(sketchId, entityId, lookup, opts)
    if (!expanded.ok) {
      for (const id of expanded.diagnostic.entityIds) covered.add(id)
      covered.add(entityId)
      unavailable.push(expanded.diagnostic)
      continue
    }
    for (const step of expanded.selector.steps) covered.add(step.entityId)
    candidates.push({ key: sweepPathKey(expanded.selector), sketchId, selector: expanded.selector, path: expanded.path })
  }
  return { sketchId, candidates, unavailable }
}

export interface Vec3Like { x: number; y: number; z: number }

function lift(plane: PlaneDef, p: readonly [number, number]): Vec3Like {
  const n = plane.normal
  const x = plane.xDir
  const y = { x: n.y * x.z - n.z * x.y, y: n.z * x.x - n.x * x.z, z: n.x * x.y - n.y * x.x }
  return {
    x: plane.origin.x + x.x * p[0] + y.x * p[1],
    y: plane.origin.y + x.y * p[0] + y.y * p[1],
    z: plane.origin.z + x.z * p[0] + y.z * p[1],
  }
}

/** Start point and unit travel direction of a path segment, in its sketch plane's 2D coordinates. */
export function segmentStartAndTangent(segment: PathSegment): { start: readonly [number, number]; tangent: readonly [number, number] } {
  if (segment.kind === 'spline') {
    // A Bezier leaves its first pole towards the first pole apart from it
    // (weights never turn that direction): the curve's own end tangent.
    const poles = segment.spans[0]?.poles ?? []
    const start = poles[0] ?? [0, 0]
    const next = poles.find((q) => Math.hypot(q[0] - start[0], q[1] - start[1]) > 1e-12)
    const length = next === undefined ? 0 : Math.hypot(next[0] - start[0], next[1] - start[1])
    return { start, tangent: next === undefined ? [0, 0] : [(next[0] - start[0]) / length, (next[1] - start[1]) / length] }
  }
  if (segment.kind === 'line') {
    const dx = segment.b[0] - segment.a[0]
    const dy = segment.b[1] - segment.a[1]
    const length = Math.hypot(dx, dy)
    return { start: segment.a, tangent: length > 0 ? [dx / length, dy / length] : [0, 0] }
  }
  const angle = segment.a0
  const start: readonly [number, number] = [segment.c[0] + Math.cos(angle) * segment.r, segment.c[1] + Math.sin(angle) * segment.r]
  const sign = segment.ccw ? 1 : -1
  return { start, tangent: [-Math.sin(angle) * sign, Math.cos(angle) * sign] }
}

/** Where the path starts and which way it leaves its start, in world millimetres. */
export function sweepPathStart(path: PathChain): { point: Vec3Like; direction: Vec3Like } | null {
  const first = path.segments[0]
  if (first === undefined) return null
  const { start, tangent } = segmentStartAndTangent(first)
  const origin = lift(path.plane, [0, 0])
  const tip = lift(path.plane, tangent)
  return {
    point: lift(path.plane, start),
    direction: { x: tip.x - origin.x, y: tip.y - origin.y, z: tip.z - origin.z },
  }
}

/** On-screen outline of a spline path step: each exact span drawn through
 *  points of the curve itself (display only; the sweep's spine is the exact
 *  span, never this outline). */
function splineOutline(segment: Extract<PathSegment, { kind: 'spline' }>): ProfileSegment[] {
  const out: ProfileSegment[] = []
  for (const span of segment.spans) {
    const p = span.poles.length - 1
    const ctrl = span.poles.map((q) => ({ x: q[0], y: q[1] }))
    const knots = [...Array<number>(p + 1).fill(0), ...Array<number>(p + 1).fill(1)]
    const steps = p <= 1 ? 1 : 32
    let prev = span.poles[0]
    for (let i = 1; i <= steps; i++) {
      const at = i === steps ? span.poles[p] : ((q) => [q.x, q.y] as [number, number])(evalNurbs(ctrl, p, knots, span.weights, i / steps))
      out.push({ kind: 'line', a: [prev[0], prev[1]], b: [at[0], at[1]], srcId: segment.srcId })
      prev = at
    }
  }
  return out
}

/** The path's own segments plus a start arrow (along the travel direction), in the path plane --
 *  what the viewport draws while the Sweep dialog has a sketch path chosen. */
export function sweepPathPreviewSegments(path: PathChain): ProfileSegment[] {
  const first = path.segments[0]
  if (first === undefined) return []
  const { start, tangent } = segmentStartAndTangent(first)
  const extent = path.segments.reduce((max, segment) => Math.max(max, segment.kind === 'line'
    ? Math.hypot(segment.b[0] - segment.a[0], segment.b[1] - segment.a[1])
    : segment.kind === 'arc'
      ? segment.r
      : segment.spans.reduce((m, span) => Math.max(m, Math.hypot(
        span.poles[span.poles.length - 1][0] - span.poles[0][0], span.poles[span.poles.length - 1][1] - span.poles[0][1])), 0)), 0)
  const length = Math.max(1, Math.min(10, extent * 0.25))
  const head = length * 0.35
  const tip: [number, number] = [start[0] + tangent[0] * length, start[1] + tangent[1] * length]
  const normal: [number, number] = [-tangent[1], tangent[0]]
  const barb = (side: number): [number, number] => [
    tip[0] - tangent[0] * head + normal[0] * head * 0.6 * side,
    tip[1] - tangent[1] * head + normal[1] * head * 0.6 * side,
  ]
  return [
    ...path.segments.flatMap((segment) => segment.kind === 'spline' ? splineOutline(segment) : [segment]),
    { kind: 'line', a: [start[0], start[1]], b: tip, srcId: 'sweep-path-start-arrow' },
    { kind: 'line', a: tip, b: barb(1), srcId: 'sweep-path-start-arrow' },
    { kind: 'line', a: tip, b: barb(-1), srcId: 'sweep-path-start-arrow' },
  ]
}
