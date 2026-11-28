// LATER-26: hole and thread callouts on drawings, written from the model's holes.
//
// docs/design/HOLE-CALLOUTS.md. A callout is a diameter dimension that carries `hole` (document.ts): it points at a
// hole's wall face the same way a dimension does, so it follows the hole through a model edit and reads stale, with its
// last text, when the wall is gone. What it SAYS (depth, thread, counterbore, count) is not on the face; it is read
// from the hole feature's payload through the feature id inside the wall's stable id (`F3:HOL:i0:wall`).
//
// Pure: no kernel, no React, no store.

import type { DrawingDocument, DrawingDimension, DrawingSheet } from './document'
import { addDimension, directionToSheet, modelToSheet, resolveDimension, type DimensionContext, type DimensionGraphic, type DimensionStatus, type FaceFacts, type NewDimensionInput, type Pt } from './annotations'

/** What a callout reads from a Hole feature (HoleFeaturePayload in HoleDialog.tsx), nothing else. */
export interface HoleRecipe {
  style:
    | { kind: 'simple'; diameter: number }
    | { kind: 'counterbore'; diameter: number; cbDiameter: number; cbDepth: number }
    | { kind: 'countersink'; diameter: number; csDiameter: number; csAngleDeg: number }
  depth: { kind: 'blind'; distance: number } | { kind: 'throughAll' }
  /** present only on a tapped hole, whose style is its pilot */
  thread?: { designation: string; tapDepth: number }
  /** how many holes the feature makes (a row or circle) */
  count: number
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** The recipe a Hole feature payload holds, or undefined when it is not a readable hole. */
export function readHoleRecipe(payload: Record<string, unknown> | undefined): HoleRecipe | undefined {
  if (payload === undefined || payload.opType !== 'hole') return undefined
  const s = payload.style
  const d = payload.depth
  if (!isRecord(s) || !num(s.diameter) || !isRecord(d)) return undefined
  let style: HoleRecipe['style']
  if (s.kind === 'simple') style = { kind: 'simple', diameter: s.diameter }
  else if (s.kind === 'counterbore' && num(s.cbDiameter) && num(s.cbDepth)) style = { kind: 'counterbore', diameter: s.diameter, cbDiameter: s.cbDiameter, cbDepth: s.cbDepth }
  else if (s.kind === 'countersink' && num(s.csDiameter) && num(s.csAngleDeg)) style = { kind: 'countersink', diameter: s.diameter, csDiameter: s.csDiameter, csAngleDeg: s.csAngleDeg }
  else return undefined
  let depth: HoleRecipe['depth']
  if (d.kind === 'throughAll') depth = { kind: 'throughAll' }
  else if (d.kind === 'blind' && num(d.distance)) depth = { kind: 'blind', distance: d.distance }
  else return undefined
  const t = payload.thread
  const thread = style.kind === 'simple' && isRecord(t) && typeof t.designation === 'string' && num(t.tapDepth)
    ? { designation: t.designation, tapDepth: t.tapDepth }
    : undefined
  const count = Array.isArray(payload.points) && payload.points.length > 1 ? payload.points.length : 1
  return { style, depth, ...(thread !== undefined ? { thread } : {}), count }
}

/** `F3:HOL:i0:wall` or `F3:HOL:i1:wall#0` -> `F3`. Anything else (a pattern copy, an imported face) has no feature id. */
export function holeFeatureIdOfFace(faceId: string): string | undefined {
  const m = /^(.+):HOL:i\d+:(?:wall|floor)(?:#\d+)?$/.exec(faceId)
  return m === null ? undefined : m[1]
}

const MM_PER_INCH = 25.4

/** Lines of text a hole callout shows, top to bottom. `measuredDiameterMm` is the wall the callout points at. */
export function holeCalloutLines(
  recipe: HoleRecipe | undefined,
  measuredDiameterMm: number,
  unit: DrawingSheet['unit'],
  precision: number,
): string[] {
  const places = Math.max(0, Math.min(6, Math.round(precision)))
  const f = (mm: number): string => (unit === 'inch' ? mm / MM_PER_INCH : mm).toFixed(places)
  const dia = (mm: number): string => `⌀${f(mm)}`
  if (recipe === undefined) return [dia(measuredDiameterMm)]
  const times = recipe.count > 1 ? `${recipe.count}X ` : ''
  const deep = (mm: number): string => `X ${f(mm)} DEEP`
  if (recipe.thread !== undefined) {
    // the thread depth is the model's own tapDepth and is independent of the drill depth: never say THRU from the drill alone
    const main = `${times}${recipe.thread.designation} ${deep(recipe.thread.tapDepth)}`
    return [main, `${dia(measuredDiameterMm)} DRILL ${recipe.depth.kind === 'blind' ? deep(recipe.depth.distance) : 'THRU'}`]
  }
  // a counterbore's wall may be either step, so its size comes from the recipe; any other hole is the wall the callout points at
  const first = `${times}${dia(recipe.style.kind === 'counterbore' ? recipe.style.diameter : measuredDiameterMm)} ${recipe.depth.kind === 'blind' ? deep(recipe.depth.distance) : 'THRU'}`
  if (recipe.style.kind === 'counterbore') return [first, `CBORE ${dia(recipe.style.cbDiameter)} ${deep(recipe.style.cbDepth)}`]
  if (recipe.style.kind === 'countersink') return [first, `CSK ${dia(recipe.style.csDiameter)} X ${Number(recipe.style.csAngleDeg.toFixed(2))}°`]
  return [first]
}

export interface HoleCalloutContext extends DimensionContext {
  /** the recipe of the Hole feature `featureId` as the model has it now; undefined when there is none */
  recipeOf(featureId: string): HoleRecipe | undefined
}

export interface HoleCalloutStatus {
  /** the diameter dimension underneath: state, value, faces for the leader */
  status: DimensionStatus
  /** the text to draw: proved now when current, the last-known text otherwise */
  lines: string[]
  /** the text is the cached last-known one */
  lastKnown: boolean
}

/** Resolve one callout against the model as it is now. A dimension that is not a callout is returned unchanged by the caller. */
export function resolveHoleCallout(
  dim: DrawingDimension,
  doc: DrawingDocument,
  ctx: HoleCalloutContext,
  sheet: Pick<DrawingSheet, 'unit' | 'precision'>,
): HoleCalloutStatus {
  const status = resolveDimension(dim, doc, ctx)
  const last = dim.hole?.lastGoodText ?? []
  if (status.state !== 'current' || status.value === undefined) return { status, lines: last, lastKnown: true }
  const faceId = status.references[0]?.resolvedIds[0]
  const featureId = (faceId !== undefined ? holeFeatureIdOfFace(faceId) : undefined) ?? dim.hole?.featureId
  const recipe = featureId === undefined ? undefined : ctx.recipeOf(featureId)
  return { status, lines: holeCalloutLines(recipe, status.value, sheet.unit, dim.precision ?? sheet.precision), lastKnown: false }
}

/** Add a hole callout: a diameter dimension on the hole's wall that also names the hole feature and caches its text. */
export function addHoleCallout(
  doc: DrawingDocument,
  input: Omit<NewDimensionInput, 'kind'> & { featureId?: string; lines: string[] },
  now?: string,
): { doc: DrawingDocument; id: string } {
  const made = addDimension(doc, { ...input, kind: 'diameter' }, now)
  const hole = { ...(input.featureId !== undefined ? { featureId: input.featureId } : {}), lastGoodText: input.lines }
  return { id: made.id, doc: { ...made.doc, annotations: made.doc.annotations.map((a) => (a.kind === 'dimension' && a.id === made.id ? { ...a, hole } : a)) } }
}

/** A callout's leader: one arrow on the hole's rim (a ring seen end-on) or its wall, never a diameter line across it. */
export function calloutGraphic(view: Parameters<typeof modelToSheet>[0], face: FaceFacts, label: Pt): DimensionGraphic {
  const k = view.scale.numerator / view.scale.denominator
  const axis = face.axis ?? [0, 0, 1]
  const onSheet = directionToSheet(view, axis)
  let tip: Pt
  if (Math.hypot(onSheet[0], onSheet[1]) < 0.15) {
    const c = modelToSheet(view, face.centroid)
    const d = Math.hypot(label[0] - c[0], label[1] - c[1]) || 1
    const r = (face.radiusMm ?? 0) * k
    tip = [c[0] + ((label[0] - c[0]) / d) * r, c[1] + ((label[1] - c[1]) / d) * r]
  } else {
    tip = modelToSheet(view, face.centroid)
    let best = Infinity
    for (const p of face.points) {
      const s = modelToSheet(view, p)
      const dist = Math.hypot(s[0] - label[0], s[1] - label[1])
      if (dist < best) { best = dist; tip = s }
    }
  }
  const dx = tip[0] - label[0], dy = tip[1] - label[1]
  const len = Math.hypot(dx, dy) || 1
  return { lines: [[label, tip]], arrows: [{ tip, dir: [dx / len, dy / len] }], label }
}

/** Which way a callout's text runs from its label point: away from the hole, so it never lies across the part. */
export function calloutTextSide(label: Pt, tip: Pt): 'start' | 'end' {
  return label[0] >= tip[0] ? 'start' : 'end'
}

/** Half the width kept clear for the view's name under its geometry, sheet mm. */
const VIEW_NAME_HALF_WIDTH_MM = 14

/** Gap between a callout's leader end and its text, sheet mm. */
export const CALLOUT_TEXT_GAP_MM = 1.2

/** Rough width of a callout's text on paper, sheet mm (the 3.5 mm text runs about 1.6 mm a character). */
export function calloutTextWidthMm(lines: readonly string[]): number {
  return Math.max(0, ...lines.map((l) => l.length)) * 1.6
}

/**
 * Where a new callout's label goes: out from the hole to the nearest side of the view's geometry (left, right, below or
 * above), level or plumb with it, so the leader leaves the part by the shortest way. A side is skipped when the text
 * would run past the sheet frame there or land on another callout's text; when none is free the nearest side is used
 * and the label steps down a text block at a time.
 */
export function defaultCalloutLabel(
  view: Parameters<typeof modelToSheet>[0],
  face: FaceFacts,
  bounds: { min: Pt; max: Pt } | undefined,
  room?: { minX: number; maxX: number; minY: number; maxY: number; textWidthMm: number; lineCount: number; taken?: ReadonlyArray<TextRect> },
): Pt {
  const c = modelToSheet(view, face.centroid)
  if (bounds === undefined) return [c[0] + (face.radiusMm ?? 0) * (view.scale.numerator / view.scale.denominator) + 10, c[1]]
  const out = 6
  const sides: Array<{ at: Pt; dist: number; vertical: boolean; beyondMaxX: boolean }> = [
    { at: [bounds.min[0] - out, c[1]], dist: c[0] - bounds.min[0], vertical: false, beyondMaxX: false },
    { at: [bounds.max[0] + out, c[1]], dist: bounds.max[0] - c[0], vertical: false, beyondMaxX: true },
    // below the view's own name ("Top"), which sits just under the geometry
    { at: [c[0], bounds.max[1] + 12], dist: bounds.max[1] - c[1], vertical: true, beyondMaxX: false },
    { at: [c[0], bounds.min[1] - out], dist: c[1] - bounds.min[1], vertical: true, beyondMaxX: false },
  ]
  sides.sort((p, q) => p.dist - q.dist)
  if (room === undefined) return sides[0].at
  const w = room.textWidthMm + CALLOUT_TEXT_GAP_MM
  const blockH = CALLOUT_LINE_MM * room.lineCount + 2
  const rect = (at: Pt, start: boolean): TextRect => ({
    x0: start ? at[0] : at[0] - w, x1: start ? at[0] + w : at[0], y0: at[1] - CALLOUT_LINE_MM, y1: at[1] - CALLOUT_LINE_MM + blockH,
  })
  // the view's own name ("TOP (1:2)") is printed centred just under the geometry; neither callout text nor its leader may cross it
  const name: TextRect = { x0: view.sheetOriginMm[0] - VIEW_NAME_HALF_WIDTH_MM, x1: view.sheetOriginMm[0] + VIEW_NAME_HALF_WIDTH_MM, y0: bounds.max[1] + 1, y1: bounds.max[1] + 9 }
  const crossesName = (r: TextRect): boolean => r.x0 < name.x1 && r.x1 > name.x0 && r.y0 < name.y1 && r.y1 > name.y0
  const hits = (r: TextRect): boolean => crossesName(r) || (room.taken ?? []).some((t) => r.x0 < t.x1 && r.x1 > t.x0 && r.y0 < t.y1 && r.y1 > t.y0)
  for (const side of sides) {
    // text runs right of a label that is on or right of the hole, else left; a vertical leader tries both
    const starts = side.vertical ? [true, false] : [!(side.at[0] < c[0])]
    for (const start of starts) {
      const at: Pt = side.vertical && !start ? [c[0] - 0.5, side.at[1]] : side.at
      const r = rect(at, start)
      // the leader runs from the hole to the label point; a vertical one that passes through the view name is refused too
      const leader: TextRect = { x0: Math.min(c[0], at[0]) - 0.1, x1: Math.max(c[0], at[0]) + 0.1, y0: Math.min(c[1], at[1]), y1: Math.max(c[1], at[1]) }
      if (crossesName(leader)) continue
      if (r.x0 < room.minX || r.x1 > room.maxX || r.y0 < room.minY || r.y1 > room.maxY || hits(r)) continue
      return at
    }
  }
  // nothing is free: the nearest side, stepped down until clear of the callouts already there
  const first = sides[0]
  const start = first.vertical ? true : !(first.at[0] < c[0])
  let y = first.at[1]
  for (let i = 0; i < 40 && hits(rect([first.at[0], y], start)); i++) y += blockH
  return [first.at[0], y]
}

/** A callout's text block on paper, sheet mm. */
export interface TextRect { x0: number; y0: number; x1: number; y1: number }

/** Line spacing of a callout's text, sheet mm (matches the extra-line step in scene.ts and the editor). */
export const CALLOUT_LINE_MM = 4

/** The text block a placed callout covers, from its label point, its lines and the side its leader runs to. */
export function calloutTextRect(label: Pt, tip: Pt, lines: readonly string[]): TextRect {
  const w = calloutTextWidthMm(lines) + CALLOUT_TEXT_GAP_MM
  const h = CALLOUT_LINE_MM * Math.max(1, lines.length) + 2
  return calloutTextSide(label, tip) === 'start'
    ? { x0: label[0], x1: label[0] + w, y0: label[1] - CALLOUT_LINE_MM, y1: label[1] - CALLOUT_LINE_MM + h }
    : { x0: label[0] - w, x1: label[0], y0: label[1] - CALLOUT_LINE_MM, y1: label[1] - CALLOUT_LINE_MM + h }
}
