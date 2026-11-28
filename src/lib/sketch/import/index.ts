// WO-3309 (UI M2 W2-6b): a DXF or SVG drawing as native sketch geometry, for the New UI's
// Import card. Same parsers, curve fit and lift as today's import into a sketch
// (toolController.importFileIntoSketch), so the closed shapes are the same, gaps closed and
// doubled lines merged by the readers' join; on top of that the result keeps the drawing's layers
// apart and says what it did. Pure: no store, no document port (the card commits the result).
import type { Loop2D } from '../../../types'
import { importDXF } from '../../import/dxfImporter'
import { importSVG } from '../../import/svgImporter'
import { optimizeLoops } from '../../geometry/loopOptimizer'
import { liftLoops } from '../lift'
import type { CoincidentConstraint, SketchEntity } from '../types'

export type DrawingKind = 'dxf' | 'svg'

/** A sketch entity with the drawing layer it came from. WO-3299 adds `layer?: string` to
 *  SketchEntityBase (granted on the WO-3309 PR); until that is on main this lane-local type
 *  carries it. When it lands, this becomes plain `SketchEntity`. */
export type LayeredSketchEntity = SketchEntity & { layer?: string }

/** The entity on a drawing layer. */
export function onLayer(e: SketchEntity, layer: string): SketchEntity {
  return { ...e, layer } as LayeredSketchEntity
}

/** The drawing layer an entity carries, if any. */
export function layerOf(e: SketchEntity): string | undefined {
  return (e as LayeredSketchEntity).layer
}

export interface DrawingImportOptions {
  /** DXF only: keep the drawing's own origin (Settings > DXF import) instead of centring. */
  readonly keepOrigin?: boolean
  /** Entity and constraint ids (deterministic in tests). */
  readonly newId?: () => string
}

/** One layer of the drawing and the sketch entities it became. */
export interface DrawingLayer {
  readonly name: string
  readonly entityIds: readonly string[]
  readonly closedShapes: number
  readonly openChains: number
}

export interface DrawingImportReport {
  readonly kind: DrawingKind
  readonly closedShapes: number
  readonly openChains: number
  /** Gaps the join closed, and the largest of them in mm. */
  readonly gapsClosed: number
  readonly largestGapMm: number
  /** Doubled or overlapping lines the readers' join merged into one. */
  readonly overlapsMerged: number
  /** Entity types the reader does not import, with counts (DXF). */
  readonly skipped: readonly { readonly type: string; readonly count: number }[]
  /** Millimetres per drawing unit and the unit's name (DXF $INSUNITS). */
  readonly unitScale: number
  readonly unitLabel: string
  readonly origin: 'drawing' | 'centred'
}

export interface DrawingImport {
  readonly entities: SketchEntity[]
  readonly constraints: CoincidentConstraint[]
  readonly layers: readonly DrawingLayer[]
  readonly report: DrawingImportReport
}

/** The tolerance today's sketch import fits curves with (the shared projection default). */
export const IMPORT_FIT_TOLERANCE_MM = 0.02
// Twice the importers' ~0.5 mm sample spacing: a closed fitted loop that stops closer than this
// to its start is one sample short, not missing an edge (see closeFittedLoops).
const RAW_SAMPLE_GAP_MM = 1.0

/** Loops to line/arc segments with the same fit the Fit arcs card and today's import use. */
export function fitLoops(loops: readonly Loop2D[], toleranceMm: number): Loop2D[] {
  return optimizeLoops([...loops], {
    tolerance: toleranceMm * 0.5,
    resampleStep: Math.max(0.2, toleranceMm * 0.3),
    projectionTolerance: toleranceMm,
  })
}

/** The fit never wraps a closed loop's last segment back to its first point; add the closing
 *  edge unless the gap is only the raw sampling step or the loop is one full circle. Baked sketch
 *  loops have no sampling step: pass `{ rawSamples: false }` to keep every real closing edge. */
export function closeFittedLoops(loops: readonly Loop2D[], options: { rawSamples?: boolean } = {}): Loop2D[] {
  const skipBelow = options.rawSamples === false ? 1e-9 : RAW_SAMPLE_GAP_MM
  return loops.map((loop) => {
    if (!loop.closed || !loop.segments || loop.segments.length === 0) return loop
    const first = loop.points[0]
    const last = loop.segments[loop.segments.length - 1].to
    if (Math.hypot(last.x - first.x, last.y - first.y) <= skipBelow) return loop
    return { ...loop, segments: [...loop.segments, { type: 'line' as const, to: { x: first.x, y: first.y } }] }
  })
}

/** Parse a drawing and lift it into sketch entities, layer by layer. */
export function importDrawingIntoSketch(text: string, kind: DrawingKind, options: DrawingImportOptions = {}): DrawingImport {
  let loops: Loop2D[]
  let layerNames: Map<string, string>
  let report: Omit<DrawingImportReport, 'closedShapes' | 'openChains'>
  if (kind === 'dxf') {
    const parsed = importDXF(text, { keepOrigin: options.keepOrigin })
    loops = parsed.loops
    layerNames = new Map(parsed.layers.map(l => [l.id, l.name]))
    report = {
      kind, gapsClosed: parsed.report.gapsClosed, largestGapMm: parsed.report.largestGapMM,
      overlapsMerged: parsed.report.overlapsMerged ?? 0, skipped: parsed.report.skipped,
      unitScale: parsed.unitScale, unitLabel: parsed.unitLabel, origin: parsed.report.origin ?? 'centred',
    }
  } else {
    const parsed = importSVG(text)
    loops = parsed.loops
    layerNames = new Map(parsed.layers.map(l => [l.id, l.name]))
    report = {
      kind, gapsClosed: parsed.report?.gapsClosed ?? 0, largestGapMm: parsed.report?.largestGapMM ?? 0,
      overlapsMerged: parsed.report?.overlapsMerged ?? 0, skipped: [],
      unitScale: 1, unitLabel: 'millimetres', origin: 'centred',
    }
  }

  const fitted = closeFittedLoops(fitLoops(loops, IMPORT_FIT_TOLERANCE_MM))
  const newId = options.newId ?? (() => crypto.randomUUID())

  // Lift layer by layer, in the order the drawing first uses each layer.
  const order: string[] = []
  for (const loop of fitted) if (!order.includes(loop.layerId)) order.push(loop.layerId)
  const entities: SketchEntity[] = []
  const constraints: CoincidentConstraint[] = []
  const layers: DrawingLayer[] = []
  for (const layerId of order) {
    const layerLoops = fitted.filter(l => l.layerId === layerId)
    const lifted = liftLoops(layerLoops, { newId })
    if (lifted.entities.length === 0) continue
    const name = layerNames.get(layerId) ?? layerId
    entities.push(...lifted.entities.map(e => onLayer(e, name)))
    constraints.push(...lifted.constraints)
    layers.push({
      name,
      entityIds: lifted.entities.map(e => e.id),
      closedShapes: layerLoops.filter(l => l.closed).length,
      openChains: layerLoops.filter(l => !l.closed).length,
    })
  }
  return {
    entities, constraints, layers,
    report: {
      ...report,
      closedShapes: layers.reduce((n, l) => n + l.closedShapes, 0),
      openChains: layers.reduce((n, l) => n + l.openChains, 0),
    },
  }
}

/** Lines and arcs a set of loops is drawn with (a loop without segments is all lines). */
export function loopPieceCounts(loops: readonly Loop2D[]): { lines: number; arcs: number } {
  let lines = 0, arcs = 0
  for (const loop of loops) {
    if (loop.segments) {
      for (const s of loop.segments) { if (s.type === 'arc') arcs++; else lines++ }
    } else {
      lines += Math.max(0, loop.points.length - (loop.closed ? 0 : 1))
    }
  }
  return { lines, arcs }
}

export interface FitArcsProposal {
  readonly proposed: Loop2D[]
  readonly before: { lines: number; arcs: number }
  readonly after: { lines: number; arcs: number }
}

/** Fit arcs and merge lines: today's layer optimiser, with the piece counts the card shows. */
export function fitArcsProposal(loops: readonly Loop2D[], toleranceMm: number): FitArcsProposal {
  const proposed = fitLoops(loops, toleranceMm)
  return { proposed, before: loopPieceCounts(loops), after: loopPieceCounts(proposed) }
}
