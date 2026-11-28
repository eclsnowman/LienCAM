// G1 (in-view editing audit, 11-04): the Toolpath view's depth arrow. The operation the card shows
// gets an arrow from work zero down to where it ends (its Target end, WCS Z), with a grip to drag
// and a box to type in, like the Model view's handles. The value is the card's own Target end row:
// a drag or a typed value makes the end an explicit plane at that Z (the End row's "explicit depth"
// and the Target end row, one card edit, one undo step: editStoredHeightPlan). Nothing new is
// stored and nothing in CAM changes. Pure: no DOM, no three.js, no store.
import { readValues, type ParamDecl, type StoredOperation } from '../../lib/opschema'
import { schemaFor } from '../../lib/opschema/schemas'
import type { Operation, ToolpathMove } from '../../types'
import { planBottomWcs } from '../operation-card/heights'
import type { HandleSpec, Vec3Tuple } from '../../components/model3d/inview/handleSpec'

const MODE = 'heightPlan.mode'
const EXPLICIT = 'explicit_depth'
/** G10 follow-up: the policy that sets the end at one plane. Adaptive 3D's is its WCS band. */
const EXPLICIT_OF: Readonly<Record<string, string>> = { adaptive_3d: 'bounded_band' }
const explicitOf = (type: string): string => EXPLICIT_OF[type] ?? EXPLICIT
/** The Target end row: Contour, Pocket, Adaptive and Face end at one plane; Drill and Bore end
 *  every hole at one plane; an Adaptive 3D band ends at its Band bottom. */
const TARGETS = ['heightPlan.explicitTargetWcsMm', 'heightPlan.explicitEndWcsMm', 'heightPlan.bottomWcsMm'] as const
/** Where the plan's explicit policy starts cutting, for each end row that has one. */
const START_OF: Readonly<Record<string, string>> = {
  'heightPlan.explicitEndWcsMm': 'heightPlan.explicitStartWcsMm',
  'heightPlan.bottomWcsMm': 'heightPlan.topWcsMm',
}
/** The arrow's field id (one per view). */
export const DEPTH_FIELD = 'depth'

/** Lowest end the arrow drags to (mm below work zero); the box takes any value the card takes. */
const FLOOR_MM = -10_000

interface DepthPlan {
  /** The Target end row's key, and its own label. */
  readonly target: string
  readonly labelKey: string
  /** The End row's policy that sets the end at one plane. */
  readonly mode: string
  /** True when the end is already an explicit plane (only the Target end row changes). */
  readonly explicit: boolean
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Whether the operation's card can set its end to one explicit plane, and through which rows:
 *  the types whose height plan the card authors (reauthorsOnCard), with an End row that offers an
 *  explicit depth and a Target end row it shows for it. Pocket and Adaptive clearing the whole
 *  stock have no end to choose, so they get no arrow. */
export function depthPlanOf(op: Operation, reauthors: (type: string) => boolean): DepthPlan | null {
  if (!reauthors(op.type)) return null
  const schema = schemaFor(op.type)
  if (!schema) return null
  const values = readValues(schema, op as unknown as StoredOperation)
  const explicit = explicitOf(op.type)
  const mode = schema.params.find(d => d.key === MODE)
  if (!mode || !(mode.choices ?? []).some(c => c.value === explicit)) return null
  const shown = (d: ParamDecl, v: Readonly<Record<string, unknown>>) => d.visible === undefined || d.visible(v as never)
  if (!shown(mode, values)) return null
  const asExplicit = { ...values, [MODE]: explicit }
  const target = schema.params.find(d => (TARGETS as readonly string[]).includes(d.key) && shown(d, asExplicit))
  if (!target) return null
  return { target: target.key, labelKey: target.labelKey, mode: explicit, explicit: values[MODE] === explicit }
}

/** The edits a new end makes, in order: the End row to an explicit plane (when it is not one yet),
 *  then the Target end row. */
export function depthEdits(plan: DepthPlan, z: number): readonly (readonly [string, number | string])[] {
  return plan.explicit ? [[plan.target, z]] : [[MODE, plan.mode], [plan.target, z]]
}

/** Where the operation ends now (WCS Z): its explicit plane, else where the cutter ends in the plan
 *  its last generation used (the card's Bottom, heights.ts), else that generation's bottom, else
 *  its stored seed. */
export function currentEnd(op: Operation, plan: DepthPlan): number | null {
  const schema = schemaFor(op.type)
  const values = schema ? readValues(schema, op as unknown as StoredOperation) : {}
  const typed = values[plan.target]
  if (plan.explicit && finite(typed)) return typed
  // P4-143: a Contour on Side Auto stops a pocket's wall and islands at the pocket floor, above the
  // plan's end; the end shown is where its deepest cut is (the arrow's foot), never a deeper one
  if (op.type === 'contour_2d' && values['params.side'] === 'auto') {
    // the moves are in the machine frame; the generation's own heights give the WCS offset
    const used = op.resolvedHeights
    const shift = used && finite(used.machine?.bottom) && finite(used.wcs?.bottom) ? used.machine.bottom - used.wcs.bottom : undefined
    const deepestMachine = deepestCut(op.toolpathMoves)
    const deepest = deepestMachine !== null && finite(shift) ? deepestMachine - shift : null
    const planned = op.resolvedHeightPlan ? planBottomWcs(op.resolvedHeightPlan) : used?.wcs.bottom
    if (deepest !== null && (!finite(planned) || deepest > planned + 1e-6)) return deepest
  }
  const planned = op.resolvedHeightPlan ? planBottomWcs(op.resolvedHeightPlan) : undefined
  if (finite(planned)) return planned
  const used = op.resolvedHeights?.wcs.bottom
  if (finite(used)) return used
  const seed = (op.heights as { bottomHeight?: unknown } | undefined)?.bottomHeight
  return finite(seed) ? seed : null
}

/** Where the operation's top is (WCS Z), the highest end the arrow drags to. */
export function currentTop(op: Operation): number {
  const used = op.resolvedHeights?.wcs.top
  if (finite(used)) return used
  const seed = (op.heights as { topHeight?: unknown } | undefined)?.topHeight
  return finite(seed) ? seed : 0
}

/** Where on the part the arrow stands (WCS X, Y): at the deepest cutting move of the operation's
 *  toolpath, the place the end is read off the part. Null when it has no cutting move. */
export function arrowFoot(moves: readonly ToolpathMove[] | undefined): readonly [number, number] | null {
  let best: ToolpathMove | null = null
  for (const m of moves ?? []) {
    if (m.type === 'rapid' || !finite(m.x) || !finite(m.y) || !finite(m.z)) continue
    if (best === null || m.z < best.z - 1e-9) best = m
  }
  return best === null ? null : [best.x, best.y]
}

/** The Z (WCS) of the deepest cutting move, or null with none. */
function deepestCut(moves: readonly ToolpathMove[] | undefined): number | null {
  let z: number | null = null
  for (const m of moves ?? []) if (m.type !== 'rapid' && finite(m.z) && (z === null || m.z < z)) z = m.z
  return z
}

/** The arrow as an in-view handle: from work zero at the foot, straight down (a lower end is a
 *  more negative Z) to the end. The value is the end's WCS Z; the toolpath view draws WCS as its
 *  world (the program frame moves only in Control). */
export function depthHandle(foot: readonly [number, number], end: number, top: number, label: string): HandleSpec {
  const anchor: Vec3Tuple = [foot[0], foot[1], 0]
  return {
    fieldId: DEPTH_FIELD,
    kind: 'linear',
    label,
    quantity: 'length',
    value: end,
    anchor,
    dir: [0, 0, 1],
    scale: 1,
    min: FLOOR_MM,
    max: top,
  }
}

// G2 and G9 (in-view editing audit, 11-04): the other card values the Toolpath view can show on the
// part, each a card row the operation already has. Stepdown: an arrow from the top down one pass.
// Material start (Drill, Bore): an arrow from work zero to where every hole starts. Stock to leave
// (Contour, Pocket, Adaptive): an arrow from the wall toward the cutter, as long as the stock left
// on it. Each writes its own row (editStoredOperation, or editStoredHeightPlan for the start).

const STEPDOWN = 'passes.stepdown'
const START = 'heightPlan.explicitStartWcsMm'
const STOCK = 'passes.stockToLeave'
export const STEPDOWN_FIELD = 'stepdown'
export const START_FIELD = 'start'
export const STOCK_FIELD = 'stock'
/** Highest Material start the arrow drags to (mm above work zero). */
const CEILING_MM = 10_000

/** A card row the view shows as an arrow: the row's key, its label, its range and value now. */
interface RowPlan {
  readonly key: string
  readonly labelKey: string
  readonly min: number
  readonly max?: number
  readonly value: number
}

/** The row `key` when the card shows it on this operation (with `over` applied first, as the card
 *  would after that edit) and it holds a number. */
function rowOf(op: Operation, key: string, over: Readonly<Record<string, unknown>> = {}): RowPlan | null {
  const schema = schemaFor(op.type)
  if (!schema) return null
  const values = { ...readValues(schema, op as unknown as StoredOperation), ...over }
  const decl = schema.params.find(d => d.key === key)
  if (!decl || decl.type !== 'number' || (decl.visible !== undefined && !decl.visible(values as never))) return null
  const value = values[key]
  return {
    key, labelKey: decl.labelKey, min: decl.range?.min ?? 0,
    ...(decl.range?.max !== undefined ? { max: decl.range.max } : {}),
    value: finite(value) ? value : NaN,
  }
}

/** The Stepdown row, when the card authors this operation and shows one with a depth to cut. */
export function stepdownPlanOf(op: Operation, reauthors: (type: string) => boolean): RowPlan | null {
  if (!reauthors(op.type)) return null
  const row = rowOf(op, STEPDOWN)
  return row !== null && row.value > 0 ? row : null
}

/** Drill and Bore's Material start row, or an Adaptive 3D band's Band top (shown for the explicit
 *  policy), and where cutting starts now: the typed start when the policy is explicit, else the
 *  operation's top. */
export function startPlanOf(op: Operation, depth: DepthPlan | null): (RowPlan & { readonly explicit: boolean; readonly mode: string }) | null {
  const key = depth === null ? undefined : START_OF[depth.target]
  if (depth === null || key === undefined) return null
  const row = rowOf(op, key, { [MODE]: depth.mode })
  if (row === null) return null
  const value = depth.explicit && finite(row.value) ? row.value : currentTop(op)
  return { ...row, value, explicit: depth.explicit, mode: depth.mode }
}

/** The edits a new start makes: the policy to explicit (which seeds both rows from the plan in
 *  effect) when it is not yet, then the start. */
export function startEdits(plan: { readonly explicit: boolean; readonly key?: string; readonly mode?: string }, z: number): readonly (readonly [string, number | string])[] {
  const key = plan.key ?? START
  return plan.explicit ? [[key, z]] : [[MODE, plan.mode ?? EXPLICIT], [key, z]]
}

/** Where the stepdown arrow stands: on the cutting move farthest from the Target end arrow's foot,
 *  so the two arrows (both from the top down, both drawn at least the shortest grabbable length
 *  when the part is small on screen) never share a grip. Null without a cutting move. */
export function stepFoot(moves: readonly ToolpathMove[] | undefined, from: readonly [number, number]): readonly [number, number] | null {
  let best: ToolpathMove | null = null
  let far = -1
  for (const m of moves ?? []) {
    if (m.type === 'rapid' || !finite(m.x) || !finite(m.y) || !finite(m.z)) continue
    const d = Math.hypot(m.x - from[0], m.y - from[1])
    if (d > far + 1e-9) { far = d; best = m }
  }
  return best === null ? null : [best.x, best.y]
}

/** The stepdown arrow: from the top at the foot, straight down one pass. */
export function stepdownHandle(foot: readonly [number, number], top: number, row: RowPlan, label: string): HandleSpec {
  return {
    fieldId: STEPDOWN_FIELD, kind: 'linear', label, quantity: 'length', value: row.value,
    anchor: [foot[0], foot[1], top], dir: [0, 0, -1], scale: 1, min: row.min,
    ...(row.max !== undefined ? { max: row.max } : {}),
  }
}

/** The Material start arrow: from work zero at the foot, up (a higher start is a larger Z). */
export function startHandle(foot: readonly [number, number], row: RowPlan, end: number | null, label: string): HandleSpec {
  return {
    fieldId: START_FIELD, kind: 'linear', label, quantity: 'length', value: row.value,
    anchor: [foot[0], foot[1], 0], dir: [0, 0, 1], scale: 1, min: end ?? FLOOR_MM, max: CEILING_MM,
  }
}

/** Which way the wall is from the cutter: Pocket, Adaptive and an inside Contour cut inside a
 *  boundary (the wall is outward), an outside Contour cuts around one (the wall is inward). Null
 *  for an open Contour (no inside to read). */
type WallSide = 'outward' | 'inward'

/** The Stock to leave row (walls), when the card authors this operation and shows one, and which
 *  way the wall is from the cutter. */
export function stockPlanOf(op: Operation, reauthors: (type: string) => boolean): (RowPlan & { readonly wall: WallSide }) | null {
  if (!reauthors(op.type)) return null
  let wall: WallSide
  if (op.type === 'pocket_2d' || op.type === 'adaptive_clearing_2d') wall = 'outward'
  else if (op.type === 'contour_2d') {
    const schema = schemaFor(op.type)
    const values = schema ? readValues(schema, op as unknown as StoredOperation) : {}
    if (values['params.pathType'] === 'open') return null
    wall = values['params.side'] === 'inner' ? 'outward' : 'inward'   // Auto: the outline is Outside
  } else return null
  const row = rowOf(op, STOCK)
  return row !== null && finite(row.value) ? { ...row, wall } : null
}

/** Where the stock-to-leave arrow stands: on the wall the operation's last level cuts, beside the
 *  cutting move farthest from that level's middle (a straight move's middle, an arc's end). The cutter's centre runs (tool radius + stock to
 *  leave) off the wall, square to its path, so the wall is that far along the path's normal on the
 *  wall's side. Returns the wall point (WCS) and the unit direction from the wall toward the cutter;
 *  null without a cutting move at the last level. */
export function wallFoot(moves: readonly ToolpathMove[] | undefined, toolRadius: number, stock: number, wall: WallSide):
  { readonly at: Vec3Tuple; readonly toward: Vec3Tuple } | null {
  const list = moves ?? []
  const cutting = (m: ToolpathMove) => m.type !== 'rapid' && finite(m.x) && finite(m.y) && finite(m.z)
  let low = Infinity
  for (const m of list) if (cutting(m) && m.z < low) low = m.z
  if (!Number.isFinite(low)) return null
  const level: number[] = []
  list.forEach((m, i) => { if (cutting(m) && Math.abs(m.z - low) < 1e-3) level.push(i) })
  // each move's own point on the path: a straight move's middle (a corner joins two walls), an
  // arc's end (its radius is square to the wall there)
  const pointOf = (i: number): readonly [number, number, number, number] | null => {
    const m = list[i]
    if ((m.type === 'arc_cw' || m.type === 'arc_ccw') && finite(m.cx) && finite(m.cy)) return [m.x, m.y, m.x - m.cx, m.y - m.cy]
    const p = list[i - 1]
    if (p === undefined || !finite(p.x) || !finite(p.y) || !finite(p.z) || Math.abs(p.z - low) >= 1e-3) return null
    if (Math.hypot(m.x - p.x, m.y - p.y) < 1e-6) return null
    return [(m.x + p.x) / 2, (m.y + p.y) / 2, -(m.y - p.y), m.x - p.x]
  }
  const points = level.map(pointOf).filter((q): q is readonly [number, number, number, number] => q !== null)
  if (points.length === 0) return null
  // the level's middle: the mean of those points (a repeated start point does not pull it)
  let cx = 0, cy = 0
  for (const q of points) { cx += q[0]; cy += q[1] }
  cx /= points.length; cy /= points.length
  let best: readonly [number, number, number, number] | null = null
  let far = -1
  for (const q of points) {
    const d = Math.hypot(q[0] - cx, q[1] - cy)
    if (d > far + 1e-9) { far = d; best = q }
  }
  if (best === null) return null
  const [qx, qy] = best
  const nl = Math.hypot(best[2], best[3])
  const nx = best[2] / nl, ny = best[3] / nl
  // the normal pointing away from the level's middle
  const out = nx * (qx - cx) + ny * (qy - cy) >= 0 ? 1 : -1
  const sign = wall === 'outward' ? out : -out
  const reach = toolRadius + stock
  const at: Vec3Tuple = [qx + sign * nx * reach, qy + sign * ny * reach, low]
  return { at, toward: [-sign * nx, -sign * ny, 0] }
}

/** The stock-to-leave arrow: from the wall toward the cutter, as long as the stock left. */
export function stockHandle(foot: { readonly at: Vec3Tuple; readonly toward: Vec3Tuple }, row: RowPlan, label: string): HandleSpec {
  return {
    fieldId: STOCK_FIELD, kind: 'linear', label, quantity: 'length', value: row.value,
    anchor: foot.at, dir: foot.toward, scale: 1, min: row.min,
    ...(row.max !== undefined ? { max: row.max } : {}),
  }
}

// G10 follow-up (Architect YES 11-05): the 3D finishing passes' Finish depth limit (Parallel,
// Waterline, Scallop, Steep and shallow, Pencil) as an arrow from the part's top down to the
// lowest depth they finish. A blank row finishes the whole surface: the arrow then reaches the
// operation's own bottom, and a drag sets a limit. One card edit (editStoredOperation), which
// re-authors the formula as the card's row does.

const FINISH = 'params.finishDepth'
export const FINISH_FIELD = 'finish'

/** The Finish depth row, when the card shows one, and the depth it holds (else the depth from the
 *  top to the operation's bottom). Null when neither is known. */
export function finishPlanOf(op: Operation): RowPlan | null {
  const row = rowOf(op, FINISH)
  if (row === null) return null
  if (finite(row.value) && row.value > 0) return row
  const bottom = op.resolvedHeights?.wcs.bottom
  const full = finite(bottom) ? currentTop(op) - bottom : NaN
  return finite(full) && full > 0 ? { ...row, value: full } : null
}

/** The finish depth arrow: from the top at the foot, straight down to the lowest depth finished. */
export function finishHandle(foot: readonly [number, number], top: number, row: RowPlan, label: string): HandleSpec {
  return {
    fieldId: FINISH_FIELD, kind: 'linear', label, quantity: 'length', value: row.value,
    anchor: [foot[0], foot[1], top], dir: [0, 0, -1], scale: 1, min: row.min,
    ...(row.max !== undefined ? { max: row.max } : {}),
  }
}
