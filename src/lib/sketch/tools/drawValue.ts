// Heads-up "type a value mid-draw" (Tier 1b).
//
// PURE module (toolMachine doctrine): no store, no three.js, no DOM. While
// a draw tool is rubber-banding (anchor placed, cursor moving), the UI
// shows a small numeric box pre-filled with the live PRIMARY SCALAR:
//   line          -> LENGTH (along the current cursor direction from the
//                    chain's previous point)
//   circle-center -> RADIUS (from the center)
//   arc-center    -> RADIUS while placing the start (G5), then the SWEEP
//                    ANGLE (degrees) while placing the end (commitDrawAngle)
//   arc-3pt       -> chord LENGTH while placing the end (G5), then the
//                    RADIUS of the arc through the cursor
//
// Typing a value + Enter commits the entity at EXACTLY that scalar AND
// creates a DRIVING dimension locking it. This module is the SINGLE source
// for that commit so "the value shown is the value baked" holds:
//   - the committed entity geometry is built at the typed scalar, and
//   - the driving dimension's value equals the typed scalar (set exactly,
//     no float drift; the measured value would round-trip anyway).
//
// REUSE: line entities + their auto coincident constraint + chain
// advancement come from the existing toolClick path (we feed it the exact
// world endpoint the typed length implies); circles come from circleClick;
// the line's distance dimension refs come from planDimension. Only the arc
// radius override is built here -- arcClick derives its radius from the
// start click and cannot honor a typed radius.
//
// In-view handles B5 adds: polygon -> RADIUS (reference circle), slot ->
// LENGTH (cap A to B, advances the chain) then WIDTH (commits), and the
// offset tool's armed DISTANCE (a store scalar, like fillet).
//
// Tools/states WITHOUT a single committable scalar return null: circle-3pt,
// arc-tangent, rect, point, the smart-dim / MODIFY
// pick tools, and any chain that has not anchored yet.

import type { Vec2, SketchEntity, SketchArcEntity, SketchDimension } from '../types'
import {
  toolClick, type ToolState, type ToolChainState, type ToolCommit,
} from './toolMachine'
import { circleClick } from './circleTools'
import { rectCorners, buildRectCommit } from './rectTools'
import { planDimension } from './dimTool'
import { ellipseClick, ellipseFromClicks } from './ellipseTools'
import { buildPolygonCommit, buildSlotCommit, type PolygonMode } from './polygonSlotTools'
import { arcThrough3Points } from './arcTools'
import { gearParamsAt, normalizeGearParams, DEFAULT_GEAR_PARAMS, type GearParams } from './gearTool'

const TWO_PI = Math.PI * 2

// ---- Live scalar (what the floating box shows) ----------------------------

export interface DrawValueScalar {
  /** 'length' for the line tool, 'radius' for circle/arc, 'angle' for an
   *  arc's sweep (G5: commit it with commitDrawAngle, not commitDrawValue). */
  kind: 'length' | 'radius' | 'angle'
  /** Live measured value at the current cursor: mm, or DEGREES for 'angle'. */
  value: number
  /** The point the scalar is measured FROM (line prev point / circle
   *  center). Only the measurement origin -- the box positions itself near
   *  the cursor, not here. */
  anchor: Vec2
}

/** Optional scalars the box needs that do NOT live in the tool chain.
 *  Fillet/chamfer sizes are package-store SCALARS, not part of their click
 *  state, so the caller passes them in. */
export interface DrawValueContext {
  /** Current fillet radius (mm). Surfaced by the box while the fillet tool
   *  is armed so the radius can be set NEAR THE CURSOR instead of the
   *  bottom toolbox field. */
  filletRadius?: number
  /** Current equal-distance chamfer setback (mm), surfaced through the
   *  same near-cursor input and live-update path as fillet radius. */
  chamferSetback?: number
  /** In-view handles B5: the sketch offset tool's distance (mm), surfaced
   *  like the fillet radius while the tool is armed. */
  offsetDistance?: number
  /** In-view handles B5: the polygon tool's side count and mode (toolbox
   *  scalars), so a typed radius bakes the polygon the rubber band shows. */
  polygonSides?: number
  polygonMode?: PolygonMode
  /** G7: the gear tool's settings, so the box shows the module the click would bake. */
  gearParams?: GearParams
}

/**
 * The primary scalar the value box shows for the in-progress draw state,
 * or null when the state has no single committable scalar (the box is
 * hidden). `cursor` is the current cursor (already ortho-locked upstream
 * when Shift is held), so the shown value matches what Enter would bake.
 *
 * FILLET is special: it is an accumulate-then-confirm MODIFY tool, not a
 * rubber-band draw. Its radius is a persistent store scalar, not a cursor
 * measurement, so the box shows the CURRENT sketchFilletRadius (passed via
 * ctx) whenever the tool is armed -- even before a corner is staged. Typing
 * there sets the radius live (the ghost arc restyles) rather than committing
 * geometry; the overlay Apply still commits the batch. anchor = cursor since
 * there is no single measurement origin.
 *
 * arc-center (G5): the radius is fixed by the start click, so the end step
 * shows the live SWEEP (degrees, CCW from the start, as the click commits)
 * and commits through commitDrawAngle. The older radius override in
 * commitDrawValue stays for its headless coverage; the box never reaches it.
 */
export function drawValueScalar(
  state: ToolState, cursor: Vec2, ctx: DrawValueContext = {},
): DrawValueScalar | null {
  // Fillet/chamfer: armed is enough (chain may still be null before the
  // first corner). The value is a store scalar, not a cursor measurement.
  if (state.tool === 'fillet') {
    const r = ctx.filletRadius
    if (r === undefined || !Number.isFinite(r) || !(r > 0)) return null
    return { kind: 'radius', value: r, anchor: cursor }
  }
  if (state.tool === 'chamfer') {
    const setback = ctx.chamferSetback
    if (setback === undefined || !Number.isFinite(setback) || !(setback > 0)) return null
    return { kind: 'length', value: setback, anchor: cursor }
  }
  if (state.tool === 'offset') {
    const d = ctx.offsetDistance
    if (d === undefined || !Number.isFinite(d) || !(d > 0)) return null
    return { kind: 'length', value: d, anchor: cursor }
  }
  const chain = state.chain
  if (!chain) return null
  if (state.tool === 'line' && chain.kind === 'line') {
    return { kind: 'length', value: dist(chain.prev, cursor), anchor: chain.prev }
  }
  // In-view handles B5: polygon radius from its center (the reference
  // circle's radius: a vertex inscribed, a side's middle circumscribed);
  // slot length from cap A, then its width across the axis.
  if (state.tool === 'polygon' && chain.kind === 'polygon') {
    return { kind: 'radius', value: dist(chain.center, cursor), anchor: chain.center }
  }
  if (state.tool === 'slot' && chain.kind === 'slot') {
    if (chain.b === null) return { kind: 'length', value: dist(chain.a, cursor), anchor: chain.a }
    return { kind: 'length', value: 2 * distToAxis(chain.a, chain.b, cursor), anchor: cursor }
  }
  if (
    state.tool === 'circle-center' &&
    chain.kind === 'circle' && chain.mode === 'center'
  ) {
    return { kind: 'radius', value: dist(chain.p1, cursor), anchor: chain.p1 }
  }
  // G7: the gear's MODULE while sizing it (the value its second click bakes, B-17)
  if (state.tool === 'gear' && chain.kind === 'gear') {
    if (dist(chain.center, cursor) < 1e-6) return null
    return { kind: 'length', value: gearParamsAt(chain.center, cursor, ctx.gearParams ?? DEFAULT_GEAR_PARAMS).module, anchor: chain.center }
  }
  // G5: arc values while drawing.
  if (state.tool === 'arc-center' && chain.kind === 'arc' && chain.mode === 'center') {
    if (!chain.start) return { kind: 'radius', value: dist(chain.center, cursor), anchor: chain.center }
    const sweep = arcCenterSweep(chain.center, chain.start, cursor)
    if (sweep <= 0) return null
    return { kind: 'angle', value: sweep * 180 / Math.PI, anchor: chain.center }
  }
  if (state.tool === 'arc-3pt' && chain.kind === 'arc' && chain.mode === '3pt') {
    if (!chain.end) return { kind: 'length', value: dist(chain.start, cursor), anchor: chain.start }
    const arc = arcThrough3Points(chain.start, chain.end, cursor, 0)
    if (!arc) return null
    return { kind: 'radius', value: arc.radius, anchor: arc.center }
  }
  // In-view handles B11: the ellipse's major radius while rubber-banding the
  // major axis, then its minor radius (the same numbers liveDims labels show).
  if (state.tool === 'ellipse' && chain.kind === 'ellipse') {
    if (!chain.major) return { kind: 'radius', value: dist(chain.center, cursor), anchor: chain.center }
    return { kind: 'radius', value: ellipseFromClicks(chain.center, chain.major, cursor).minorRadius, anchor: chain.center }
  }
  return null
}

// ---- Commit ----------------------------------------------------------------

export interface DrawValueResult {
  /** Entities + auto constraints + the driving dimension to apply as ONE
   *  undo step (same shape the store applies for a normal tool commit). */
  commit: ToolCommit
  /** Chain state AFTER the commit: the line tool continues (next anchor =
   *  the typed endpoint), circle / arc end (null). */
  nextChain: ToolChainState | null
}

/**
 * Commit the in-progress draw at EXACTLY `value` (mm) along the current
 * cursor direction, plus the driving dimension that locks it. Returns null
 * when the state has no single committable scalar, or when `value` is not a
 * finite positive number, or when the cursor gives no usable direction.
 */
export function commitDrawValue(
  state: ToolState,
  cursor: Vec2,
  value: number,
  newId: () => string,
  construction = false,
  ctx: DrawValueContext = {},
): DrawValueResult | null {
  if (!Number.isFinite(value) || value <= 0) return null
  const chain = state.chain
  if (!chain) return null

  // ---- POLYGON (In-view handles B5): radius along the cursor direction ----
  if (state.tool === 'polygon' && chain.kind === 'polygon') {
    const dir = unit(chain.center, cursor) ?? { x: 1, y: 0 }
    const rim: Vec2 = { x: chain.center.x + dir.x * value, y: chain.center.y + dir.y * value }
    const sides = Math.max(3, Math.round(ctx.polygonSides ?? 6))
    const commit = buildPolygonCommit(chain.center, rim, sides, construction, newId, ctx.polygonMode ?? 'inscribed')
    // the construction reference circle carries the size: dimension it
    const circle = commit.entities[commit.entities.length - 1]
    const dim: SketchDimension = {
      kind: 'radius', entityId: circle.id, id: newId(), driving: true,
      value, labelAnchor: { x: chain.center.x, y: chain.center.y + value },
    }
    return { commit: { ...commit, dimensions: [dim] }, nextChain: null }
  }

  // ---- SLOT (In-view handles B5): length places cap B; width commits ------
  if (state.tool === 'slot' && chain.kind === 'slot') {
    if (chain.b === null) {
      const dir = unit(chain.a, cursor)
      if (!dir) return null
      const b: Vec2 = { x: chain.a.x + dir.x * value, y: chain.a.y + dir.y * value }
      // no geometry yet: the chain moves on to the width step, as a click on B does
      return { commit: { entities: [], constraints: [], dimensions: [] }, nextChain: { kind: 'slot', a: chain.a, b } }
    }
    const commit = buildSlotCommit(chain.a, chain.b, value / 2, construction, newId)
    const [top, bottom] = commit.entities
    const out = planDimension(commit.entities, [top.id, bottom.id], commit.constraints)
    const dims: SketchDimension[] = []
    if (out.ok && out.plan.kind === 'distancePL' && bottom.kind === 'line') {
      const mid = { x: (bottom.start.x + bottom.end.x) / 2, y: (bottom.start.y + bottom.end.y) / 2 }
      dims.push({ ...out.plan, id: newId(), driving: true, value, labelAnchor: mid } as SketchDimension)
    }
    return { commit: { ...commit, dimensions: dims }, nextChain: null }
  }

  // ---- ELLIPSE (In-view handles B11): major radius, then minor radius ------
  // The major step only places the axis end (no geometry, as its click); the
  // minor step commits the ellipse. Ellipses are solver-inert: no dimension.
  if (state.tool === 'ellipse' && chain.kind === 'ellipse') {
    if (!chain.major) {
      const dir = unit(chain.center, cursor) ?? { x: 1, y: 0 }
      const major: Vec2 = { x: chain.center.x + dir.x * value, y: chain.center.y + dir.y * value }
      return { commit: { entities: [], constraints: [], dimensions: [] }, nextChain: { kind: 'ellipse', center: chain.center, major } }
    }
    const axis = unit(chain.center, chain.major)
    if (!axis) return null
    const minorPoint: Vec2 = { x: chain.center.x - axis.y * value, y: chain.center.y + axis.x * value }
    const r = ellipseClick(chain, minorPoint, 0, construction, newId)
    if (!r.commit || r.commit.entities.length === 0) return null
    return { commit: { ...r.commit, dimensions: [] }, nextChain: null }
  }

  // ---- LINE: length along the current cursor direction --------------------
  if (state.tool === 'line' && chain.kind === 'line') {
    const dir = unit(chain.prev, cursor)
    if (!dir) return null // cursor on the anchor: no direction to place along
    const endpoint: Vec2 = {
      x: chain.prev.x + dir.x * value,
      y: chain.prev.y + dir.y * value,
    }
    // Reuse the real line commit (segment entity + auto coincident
    // constraint + chain advancement) by feeding it the exact endpoint.
    // Tol 0: a typed length never trips the close / zero-length guard
    // unless the endpoint lands exactly on the chain start.
    const r = toolClick(state, endpoint, 0, newId, { entities: [], construction })
    if (!r.commit || r.commit.entities.length === 0) return null
    const lineId = r.commit.entities[0].id
    const dim = lineDistanceDim(r.commit.entities, lineId, value, newId)
    return {
      commit: {
        entities: r.commit.entities,
        constraints: r.commit.constraints,
        dimensions: dim ? [dim] : [],
      },
      nextChain: r.state.chain,
    }
  }

  // ---- CIRCLE (center mode): radius from the center -----------------------
  if (
    state.tool === 'circle-center' &&
    chain.kind === 'circle' && chain.mode === 'center'
  ) {
    // Radius is rotation-invariant; any ray from the center yields the same
    // circle. Use the cursor direction when it exists for a stable rim point.
    const dir = unit(chain.p1, cursor) ?? { x: 1, y: 0 }
    const rim: Vec2 = { x: chain.p1.x + dir.x * value, y: chain.p1.y + dir.y * value }
    const r = circleClick(chain, 'center', rim, 0, construction, newId)
    if (!r.commit || r.commit.entities.length === 0) return null
    const circleId = r.commit.entities[0].id
    // Box shows RADIUS -> bake a RADIUS dim so the shown value IS the baked
    // value (planDimension would pick diameter for a circle; that would
    // show R but lock 2R, breaking preview === commit).
    const dim: SketchDimension = {
      kind: 'radius', entityId: circleId, id: newId(), driving: true,
      value, labelAnchor: { x: chain.p1.x, y: chain.p1.y + value },
    }
    return {
      commit: {
        entities: r.commit.entities,
        constraints: r.commit.constraints,
        dimensions: [dim],
      },
      nextChain: null,
    }
  }

  // ---- ARC (center mode, G5): the typed radius places the start point -----
  if (state.tool === 'arc-center' && chain.kind === 'arc' && chain.mode === 'center' && !chain.start) {
    const dir = unit(chain.center, cursor) ?? { x: 1, y: 0 }
    const start: Vec2 = { x: chain.center.x + dir.x * value, y: chain.center.y + dir.y * value }
    return { commit: { entities: [], constraints: [], dimensions: [] }, nextChain: { ...chain, start } }
  }

  // ---- ARC (3-point, G5): chord length places the end; radius commits ------
  if (state.tool === 'arc-3pt' && chain.kind === 'arc' && chain.mode === '3pt') {
    if (!chain.end) {
      const dir = unit(chain.start, cursor)
      if (!dir) return null
      const end: Vec2 = { x: chain.start.x + dir.x * value, y: chain.start.y + dir.y * value }
      return { commit: { entities: [], constraints: [], dimensions: [] }, nextChain: { ...chain, end } }
    }
    const arc = arcAtRadius(chain.start, chain.end, cursor, value)
    if (!arc) return null
    const a: SketchArcEntity = {
      id: newId(), kind: 'arc', construction,
      center: { x: arc.center.x, y: arc.center.y },
      radius: arc.radius, startAngle: arc.startAngle, endAngle: arc.endAngle,
    }
    const dim: SketchDimension = {
      kind: 'radius', entityId: a.id, id: newId(), driving: true,
      value, labelAnchor: { x: arc.center.x, y: arc.center.y + value },
    }
    return { commit: { entities: [a], constraints: [], dimensions: [dim] }, nextChain: null }
  }

  // ---- ARC (center mode, radius override) -- PURE-ONLY (see header) -------
  if (
    state.tool === 'arc-center' &&
    chain.kind === 'arc' && chain.mode === 'center' && chain.start
  ) {
    const startAngle = Math.atan2(chain.start.y - chain.center.y, chain.start.x - chain.center.x)
    const endAngle = Math.atan2(cursor.y - chain.center.y, cursor.x - chain.center.x)
    // Document arcs wind CCW; reject a zero (or full) sweep.
    if (norm(endAngle - startAngle) <= 1e-9) return null
    const arc: SketchArcEntity = {
      id: newId(), kind: 'arc', construction,
      center: { x: chain.center.x, y: chain.center.y },
      radius: value, startAngle, endAngle,
    }
    const dim: SketchDimension = {
      kind: 'radius', entityId: arc.id, id: newId(), driving: true,
      value, labelAnchor: { x: chain.center.x, y: chain.center.y + value },
    }
    return { commit: { entities: [arc], constraints: [], dimensions: [dim] }, nextChain: null }
  }

  return null
}

/**
 * G5: commit the center-point arc at EXACTLY `degrees` of CCW sweep from its
 * start point (the angle the box shows), plus a DRIVING included-angle
 * dimension (the same angle3 shape Smart Dimension makes for an arc picked
 * twice). Null outside the arc-center end step or for a sweep that is not in
 * (0, 360) degrees.
 */
export function commitDrawAngle(
  state: ToolState, degrees: number, newId: () => string, construction = false,
): DrawValueResult | null {
  if (!Number.isFinite(degrees) || degrees <= 0 || degrees >= 360) return null
  const chain = state.chain
  if (state.tool !== 'arc-center' || !chain || chain.kind !== 'arc' || chain.mode !== 'center' || !chain.start) return null
  const radius = dist(chain.center, chain.start)
  if (radius < 1e-9) return null
  const startAngle = Math.atan2(chain.start.y - chain.center.y, chain.start.x - chain.center.x)
  const sweep = degrees * Math.PI / 180
  const arc: SketchArcEntity = {
    id: newId(), kind: 'arc', construction,
    center: { x: chain.center.x, y: chain.center.y },
    radius, startAngle, endAngle: startAngle + sweep,
  }
  const mid = startAngle + sweep / 2
  const dim: SketchDimension = {
    kind: 'angle3', id: newId(), driving: true, value: sweep, ccw: true,
    vertex: { entityId: arc.id, site: 'center' },
    a: { entityId: arc.id, site: 'start' },
    b: { entityId: arc.id, site: 'end' },
    labelAnchor: { x: chain.center.x + Math.cos(mid) * radius * 0.6, y: chain.center.y + Math.sin(mid) * radius * 0.6 },
  }
  return { commit: { entities: [arc], constraints: [], dimensions: [dim] }, nextChain: null }
}

/**
 * G7: the point the gear tool's second click must land on to bake EXACTLY
 * `module` (its pitch radius, module x teeth / 2, along the cursor direction
 * so the gear keeps the rotation the preview shows). The gear itself is a
 * lifted block built by the click path, so the caller clicks this point.
 * Null outside the gear's sizing step or for a module that is not positive.
 */
export function gearRimForModule(
  state: ToolState, cursor: Vec2, module: number, params: GearParams = DEFAULT_GEAR_PARAMS,
): Vec2 | null {
  const chain = state.chain
  if (state.tool !== 'gear' || !chain || chain.kind !== 'gear') return null
  if (!Number.isFinite(module) || module <= 0) return null
  const teeth = normalizeGearParams(params).teeth
  const r = module * teeth / 2
  const dir = unit(chain.center, cursor) ?? { x: 1, y: 0 }
  return { x: chain.center.x + dir.x * r, y: chain.center.y + dir.y * r }
}

// ---- Helpers ---------------------------------------------------------------

/** CCW sweep (radians, [0, 2pi)) from the start ray to the cursor ray, the
 *  same reading arcClick commits. */
function arcCenterSweep(center: Vec2, start: Vec2, cursor: Vec2): number {
  if (dist(center, cursor) < 1e-9) return 0
  const a0 = Math.atan2(start.y - center.y, start.x - center.x)
  const a1 = Math.atan2(cursor.y - center.y, cursor.x - center.x)
  return norm(a1 - a0)
}

/** The arc from s to e at radius r, bulging to the cursor's side of the chord
 *  and keeping the cursor arc's minor/major choice. Null when r is shorter
 *  than half the chord or the cursor sits on the chord line. */
function arcAtRadius(s: Vec2, e: Vec2, cursor: Vec2, r: number) {
  const c = dist(s, e)
  if (c < 1e-9 || r < c / 2 - 1e-9) return null
  const u = { x: (e.x - s.x) / c, y: (e.y - s.y) / c }
  const n = { x: -u.y, y: u.x }
  const m = { x: (s.x + e.x) / 2, y: (s.y + e.y) / 2 }
  const side = Math.sign((cursor.x - m.x) * n.x + (cursor.y - m.y) * n.y)
  if (side === 0) return null
  const now = arcThrough3Points(s, e, cursor, 0)
  if (!now) return null
  const major = ((now.center.x - m.x) * n.x + (now.center.y - m.y) * n.y) * side > 0
  const h = Math.sqrt(Math.max(0, r * r - (c / 2) * (c / 2)))
  const centerSide = major ? side : -side
  const center = { x: m.x + n.x * h * centerSide, y: m.y + n.y * h * centerSide }
  const bulge = { x: center.x + n.x * r * side, y: center.y + n.y * r * side }
  return arcThrough3Points(s, e, bulge, 0)
}


function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/** Unit direction from->to, or null when the points coincide. */
function unit(from: Vec2, to: Vec2): Vec2 | null {
  const dx = to.x - from.x, dy = to.y - from.y
  const len = Math.hypot(dx, dy)
  if (len < 1e-9) return null
  return { x: dx / len, y: dy / len }
}

/** Perpendicular distance from p to the infinite line through a-b. */
function distToAxis(a: Vec2, b: Vec2, p: Vec2): number {
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  if (len < 1e-12) return dist(a, p)
  return Math.abs(((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / len)
}

function norm(a: number): number {
  return ((a % TWO_PI) + TWO_PI) % TWO_PI
}

/** Reuse planDimension for the line's own length (distance) refs, then set
 *  the EXACT typed value (driving) and a label offset beside the line. */
function lineDistanceDim(
  entities: readonly SketchEntity[], lineId: string, value: number, newId: () => string,
): SketchDimension | null {
  const out = planDimension(entities, [lineId])
  if (!out.ok || out.plan.kind !== 'distance') return null
  const line = entities.find((e) => e.id === lineId)
  if (!line || line.kind !== 'line') return null
  const mid = { x: (line.start.x + line.end.x) / 2, y: (line.start.y + line.end.y) / 2 }
  const dx = line.end.x - line.start.x, dy = line.end.y - line.start.y
  const len = Math.hypot(dx, dy) || 1
  const nx = -dy / len, ny = dx / len // left normal: place the label beside the line
  const off = Math.max(2, value * 0.15)
  return {
    ...out.plan, id: newId(), driving: true, value,
    labelAnchor: { x: mid.x + nx * off, y: mid.y + ny * off },
  }
}

// WO-3116: transient full side lengths. undefined follows the pointer; null
// preserves an invalid edited field and must never fall back to pointer geometry.
export interface CreationSizeDraft {
  width?: number | null
  height?: number | null
  signX: number
  signY: number
}

export function hasCreationSize(draft: CreationSizeDraft | null): boolean {
  return !!draft && (draft.width !== undefined || draft.height !== undefined)
}

export function resolveCreationSize(
  state: ToolState, cursor: Vec2, draft: CreationSizeDraft | null,
): { cursor: Vec2; width: number; height: number } | null {
  const ch = state.chain
  if ((state.tool !== 'rect-corner' && state.tool !== 'rect-center') ||
      ch?.kind !== 'rect' || ch.rotated || !ch.anchor) return null
  const factor = ch.mode === 'center' ? 2 : 1
  const dx = cursor.x - ch.anchor.x, dy = cursor.y - ch.anchor.y
  const width = draft?.width === undefined ? Math.abs(dx) * factor : draft.width
  const height = draft?.height === undefined ? Math.abs(dy) * factor : draft.height
  if (width === null || height === null || !Number.isFinite(width) || !Number.isFinite(height)) return null
  const sx = Math.sign(dx) || draft?.signX || 1
  const sy = Math.sign(dy) || draft?.signY || 1
  return { width, height, cursor: {
    x: ch.anchor.x + sx * width / factor,
    y: ch.anchor.y + sy * height / factor,
  } }
}

export function commitCreationSize(
  state: ToolState, cursor: Vec2, draft: CreationSizeDraft | null,
  newId: () => string, construction = false, shiftKey = false,
): DrawValueResult | null {
  if (!hasCreationSize(draft)) return null
  const size = resolveCreationSize(state, cursor, draft)
  if (!size || size.width <= 0 || size.height <= 0 || state.chain?.kind !== 'rect') return null
  const { a, b } = rectCorners(state.chain, size.cursor)
  const both = draft!.width !== undefined && draft!.height !== undefined
  const square = shiftKey && !both && Math.abs(size.width - size.height) < 1e-9
  const commit = buildRectCommit(a, b, construction, newId, square)
  const dimensions: SketchDimension[] = []
  for (const [index, value] of [draft!.width, draft!.height].entries()) {
    if (value === undefined || value === null) continue
    const dim = lineDistanceDim(commit.entities, commit.entities[index].id, value, newId)
    if (dim) dimensions.push(dim)
  }
  return { commit: { ...commit, dimensions }, nextChain: null }
}
