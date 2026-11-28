// In-view handles (B1): the values a running tool lets the operator drag or type in the view, next
// to the geometry they change. A tool lists them as HandleSpecs on its card (runningCard.ts); the
// card's own field stays the one value, so the handle, the box beside it and the card's field are
// three views of the same number. Pure: no three.js, no DOM, no store.
import type { ProfileRegion, ProfileSegment } from '../../../geom/geom-service'
import type { Quantity, UnitPrefs } from '../../../lib/units/types'

export type Vec3Tuple = readonly [number, number, number]

/** A flat region a handle's quick preview sweeps (the picked profile regions, in world space). */
export interface PrismProxy {
  readonly kind: 'prism'
  readonly plane: { readonly origin: Vec3Tuple; readonly normal: Vec3Tuple; readonly xDir: Vec3Tuple }
  /** Each region: outer loop first, then holes; sketch-plane points (mm). */
  readonly regions: readonly (readonly (readonly (readonly [number, number])[])[])[]
}

/** One value the view can drag or type. */
export interface HandleSpec {
  /** The card field this handle edits (setField id). */
  readonly fieldId: string
  /** 'linear': an arrow along `dir`. 'angular' (B4c): an arc about the axis `dir` through `anchor`,
   *  from `ref` (0 degrees) to the value in degrees, at `radius` from the axis. */
  readonly kind: 'linear' | 'angular'
  /** The label the in-view box shows ("Distance"). */
  readonly label: string
  readonly quantity: Quantity
  readonly unitPrefs?: UnitPrefs
  readonly precision?: number
  /** The field's value now, in stored units. */
  readonly value: number
  /** Where the handle starts (world, mm). */
  readonly anchor: Vec3Tuple
  /** Unit direction a growing value moves the handle. */
  readonly dir: Vec3Tuple
  /** The handle sits on this picked edge instead (fillet, chamfer): the view places it from the
   *  body it draws (edgeFrame.ts), and `anchor`/`dir` are unused. */
  readonly edgeId?: string
  /** With `edgeId`: the edge tool, so the view draws the handle along the two faces' bisector into
   *  the fillet arc's (or chamfer face's) middle (edgeFrame.edgeToolAxis). */
  readonly edgeTool?: 'fillet' | 'chamfer'
  /** The handle sits on this picked face's rim instead (shell): placed like `edgeId`. An angular
   *  handle with a face (draft) turns about a line in the face square to `ref` (faceArc). */
  readonly faceId?: string
  /** The handle starts on this source plane instead (offset plane): from its origin along its
   *  unflipped normal; placed by the view like `edgeId`. */
  readonly planeId?: string
  /** World length of one unit of value along `dir` (0.5 for a symmetric extrude: half each way). */
  readonly scale: number
  /** Smallest value a drag may set. */
  readonly min: number
  /** Largest value a drag may set (an angle's 360). */
  readonly max?: number
  /** Angular: the unit direction of 0 degrees, square to `dir`. */
  readonly ref?: Vec3Tuple
  /** Angular on a plane (`planeId`): the plane's own axis it turns about. */
  readonly hinge?: 'x' | 'y'
  /** Angular: the arc's distance from the axis (world mm). */
  readonly radius?: number
  /** A cheap preview drawn while the handle is dragged; the real preview follows. */
  readonly proxy?: PrismProxy
  /** The proxy grows one way along `dir` from the plane, or both ways (a symmetric extrude). */
  readonly proxySpan?: 'one' | 'both'
  /** false: the value already has its own typed box beside the geometry (Resize hole's anchored
   *  entry), so the handle draws the arrow and its grip only. Default: a box at the grip. */
  readonly box?: false
}

const add = (a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const mul = (a: Vec3Tuple, k: number): Vec3Tuple => [a[0] * k + 0, a[1] * k + 0, a[2] * k + 0]
const sub = (a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: Vec3Tuple): Vec3Tuple => {
  const l = Math.hypot(a[0], a[1], a[2])
  return l < 1e-12 ? [0, 0, 1] : [a[0] / l, a[1] / l, a[2] / l]
}

/** A point on the handle: the anchor moved `value` along the handle's direction. */
export function handleTip(spec: Pick<HandleSpec, 'anchor' | 'dir' | 'scale'>, value: number): Vec3Tuple {
  return add(spec.anchor, mul(spec.dir, value * spec.scale))
}

/** Points along one profile segment, in sketch-plane coordinates (arcs in short chords). */
function segmentPoints(seg: ProfileSegment): [number, number][] {
  if (seg.kind === 'line') return [[seg.a[0], seg.a[1]]]
  let sweep = seg.a1 - seg.a0
  if (seg.ccw && sweep < 0) sweep += Math.PI * 2
  if (!seg.ccw && sweep > 0) sweep -= Math.PI * 2
  if (Math.abs(sweep) < 1e-12) sweep = seg.ccw ? Math.PI * 2 : -Math.PI * 2
  const steps = Math.max(4, Math.ceil(Math.abs(sweep) / (Math.PI / 24)))
  const out: [number, number][] = []
  for (let i = 0; i < steps; i += 1) {
    const a = seg.a0 + (sweep * i) / steps
    out.push([seg.c[0] + seg.r * Math.cos(a), seg.c[1] + seg.r * Math.sin(a)])
  }
  return out
}

/** A loop as a closed polyline (sketch-plane points, last point not repeated). */
export function loopPolyline(loop: readonly ProfileSegment[]): [number, number][] {
  return loop.flatMap(segmentPoints)
}

/** Sketch-plane point to world. */
export function planeToWorld(plane: PrismProxy['plane'], p: readonly [number, number]): Vec3Tuple {
  const n = norm(plane.normal)
  const x = norm(plane.xDir)
  const y = cross(n, x)
  return add(plane.origin, add(mul(x, p[0]), mul(y, p[1])))
}

/** The area-weighted centre of the outer loops (the middle of what is being extruded). */
export function regionsCentre(regions: PrismProxy['regions']): [number, number] | null {
  let area = 0
  let cx = 0
  let cy = 0
  let count = 0
  let sx = 0
  let sy = 0
  for (const region of regions) {
    const outer = region[0]
    if (outer === undefined) continue
    for (let i = 0; i < outer.length; i += 1) {
      const [x0, y0] = outer[i]
      const [x1, y1] = outer[(i + 1) % outer.length]
      const c = x0 * y1 - x1 * y0
      area += c
      cx += (x0 + x1) * c
      cy += (y0 + y1) * c
      sx += x0
      sy += y0
      count += 1
    }
  }
  if (count === 0) return null
  if (Math.abs(area) < 1e-9) return [sx / count, sy / count]
  return [cx / (3 * area), cy / (3 * area)]
}

export interface ExtrudeHandleInput {
  readonly profiles: readonly ProfileRegion[]
  readonly distance: number
  readonly direction: 'up' | 'down' | 'midplane'
  readonly endCondition: string
  /** A driving expression owns the distance: no handle then. */
  readonly expressionBound: boolean
  readonly label: string
  /** B12: a Thin extrude's wall (closed regions only): its thickness gets its own arrow. */
  readonly thin?: { readonly thickness: number; readonly side: string; readonly label: string }
}

/** Extrude's distance handle: an arrow from the middle of the picked profile along the plane's
 *  normal (against it for Down; both ways for a symmetric extrude, half the distance each way).
 *  None for an extent that is not a distance, a bound expression or no profile. */
export function extrudeHandleSpecs(input: ExtrudeHandleInput): HandleSpec[] {
  if (input.expressionBound) return []
  if (input.endCondition !== 'blind' && input.endCondition !== 'symmetric') return []
  const first = input.profiles[0]
  if (first === undefined || !Number.isFinite(input.distance)) return []
  const t = (v: { x: number; y: number; z: number }): Vec3Tuple => [v.x, v.y, v.z]
  const plane: PrismProxy['plane'] = { origin: t(first.plane.origin), normal: t(first.plane.normal), xDir: t(first.plane.xDir) }
  const regions = input.profiles
    .filter((p) => p.loops.length > 0)
    .map((p) => p.loops.map((loop) => loopPolyline(loop)))
  const centre = regionsCentre(regions)
  if (centre === null) return []
  const symmetric = input.endCondition === 'symmetric' || input.direction === 'midplane'
  const n = norm(plane.normal)
  const dir: Vec3Tuple = input.direction === 'down' && !symmetric ? mul(n, -1) : n
  return [{
    fieldId: 'distance',
    kind: 'linear',
    label: input.label,
    quantity: 'length',
    value: input.distance,
    anchor: planeToWorld(plane, centre),
    dir,
    scale: symmetric ? 0.5 : 1,
    min: 0.001,
    proxy: { kind: 'prism', plane, regions },
    proxySpan: symmetric ? 'both' : 'one',
  }, ...thinWallHandle(input, plane, regions, dir, symmetric)]
}

function loopArea(loop: readonly (readonly [number, number])[]): number {
  let a = 0
  for (let i = 0; i < loop.length; i += 1) {
    const [x0, y0] = loop[i]
    const [x1, y1] = loop[(i + 1) % loop.length]
    a += x0 * y1 - x1 * y0
  }
  return a / 2
}

/** B12: a Thin extrude's wall thickness, an arrow across the wall at the middle of the biggest
 *  region's longest outer edge, half way up the extrude: outward for Outside, inward for Inside, and
 *  outward at half scale for Center (the wall straddles the edge, so the grip sits on its outer face). */
function thinWallHandle(
  input: ExtrudeHandleInput, plane: PrismProxy['plane'], regions: PrismProxy['regions'], dir: Vec3Tuple, symmetric: boolean,
): HandleSpec[] {
  const thin = input.thin
  if (thin === undefined || !Number.isFinite(thin.thickness) || thin.thickness <= 0) return []
  if (thin.side !== 'inside' && thin.side !== 'outside' && thin.side !== 'center') return []
  // the biggest region's outer loop: on a whole-sketch pick the first region can be a small island
  let outer: readonly (readonly [number, number])[] | undefined
  let biggest = 0
  for (const region of regions) {
    const loop = region[0]
    if (loop === undefined || loop.length < 3) continue
    const a = Math.abs(loopArea(loop))
    if (a > biggest) { biggest = a; outer = loop }
  }
  if (outer === undefined) return []
  let area = 0
  let best = -1
  let bestLen = 0
  for (let i = 0; i < outer.length; i += 1) {
    const [x0, y0] = outer[i]
    const [x1, y1] = outer[(i + 1) % outer.length]
    area += x0 * y1 - x1 * y0
    const len = Math.hypot(x1 - x0, y1 - y0)
    if (len > bestLen) { bestLen = len; best = i }
  }
  if (best < 0 || bestLen < 1e-9 || Math.abs(area) < 1e-12) return []
  const [x0, y0] = outer[best]
  const [x1, y1] = outer[(best + 1) % outer.length]
  // the outward normal of a counter-clockwise loop's edge is (dy, -dx); clockwise flips it
  const sgn = area > 0 ? 1 : -1
  const out2: [number, number] = [sgn * (y1 - y0) / bestLen, -sgn * (x1 - x0) / bestLen]
  const mid: [number, number] = [(x0 + x1) / 2, (y0 + y1) / 2]
  const onPlane = planeToWorld(plane, mid)
  const lift = symmetric || !Number.isFinite(input.distance) ? 0 : input.distance / 2
  const anchor = add(onPlane, mul(dir, lift))
  const inward = thin.side === 'inside'
  const worldOut = sub(planeToWorld(plane, [mid[0] + out2[0], mid[1] + out2[1]]), onPlane)
  return [linearHandleSpec({
    fieldId: 'wallThickness',
    label: thin.label,
    value: thin.thickness,
    anchor,
    dir: inward ? mul(worldOut, -1) : worldOut,
    scale: thin.side === 'center' ? 0.5 : 1,
  })]
}

export interface LinearHandleInput {
  readonly fieldId: string
  readonly label: string
  readonly value: number
  readonly anchor: Vec3Tuple
  /** Unit direction a growing value moves the handle. */
  readonly dir: Vec3Tuple
  /** World length of one unit of value (0.5 for a diameter drawn from the centre). Default 1. */
  readonly scale?: number
}

/** A plain length along a known line (a hole's depth from its seed point; its diameter across the
 *  face from the seed, at half scale so the grip sits on the rim). */
export function linearHandleSpec(input: LinearHandleInput): HandleSpec {
  return { fieldId: input.fieldId, kind: 'linear', label: input.label, quantity: 'length', value: input.value,
    anchor: input.anchor, dir: input.dir, scale: input.scale ?? 1, min: 0.001 }
}

export interface PlaneHandleInput {
  readonly fieldId: string
  readonly label: string
  /** A signed distance: the handle runs both ways from the plane. */
  readonly value: number
  readonly planeId: string
}

/** An offset plane's signed distance: an arrow from the source plane along its normal, as long as
 *  the distance (behind the plane for a negative one). None before a source is chosen. */
export function planeHandleSpecs(input: PlaneHandleInput): HandleSpec[] {
  if (input.planeId.length === 0 || !Number.isFinite(input.value)) return []
  return [{
    fieldId: input.fieldId,
    kind: 'linear',
    label: input.label,
    quantity: 'length',
    value: input.value,
    anchor: [0, 0, 0],
    dir: [0, 0, 1],
    scale: 1,
    min: -1e6,
    planeId: input.planeId,
  }]
}

export interface FaceRimHandleInput {
  readonly fieldId: string
  readonly label: string
  readonly value: number
  readonly faceIds: readonly string[]
}

/** A shell's wall thickness: an arrow across the first opened face from its rim, as long as the
 *  wall. None before a face is picked or for a value that is not a number. */
export function faceRimHandleSpecs(input: FaceRimHandleInput): HandleSpec[] {
  const faceId = input.faceIds[0]
  if (faceId === undefined || !Number.isFinite(input.value)) return []
  return [{
    fieldId: input.fieldId,
    kind: 'linear',
    label: input.label,
    quantity: 'length',
    value: input.value,
    anchor: [0, 0, 0],
    dir: [0, 0, 1],
    scale: 1,
    min: 0.001,
    faceId,
  }]
}

export interface EdgeHandleInput {
  readonly fieldId: string
  readonly label: string
  readonly value: number
  readonly edgeIds: readonly string[]
  /** Which edge tool: the handle then runs along the faces' bisector (edgeFrame.edgeToolAxis). */
  readonly tool?: 'fillet' | 'chamfer'
}

/** A fillet's radius or a chamfer's distance: an arrow from the first picked edge's middle, across
 *  the edge along the two faces' bisector for a named tool (else on one face). None before an edge
 *  is picked or for a value that is not a number. */
export function edgeHandleSpecs(input: EdgeHandleInput): HandleSpec[] {
  const edgeId = input.edgeIds[0]
  if (edgeId === undefined || !Number.isFinite(input.value)) return []
  return [{
    fieldId: input.fieldId,
    kind: 'linear',
    label: input.label,
    quantity: 'length',
    value: input.value,
    anchor: [0, 0, 0],
    dir: [0, 0, 1],
    scale: 1,
    min: 0.001,
    edgeId,
    ...(input.tool === undefined ? {} : { edgeTool: input.tool }),
  }]
}

const dot3 = (a: Vec3Tuple, b: Vec3Tuple): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** A point on an angular handle's arc at `deg` degrees. */
export function arcPoint(spec: Pick<HandleSpec, 'anchor' | 'dir' | 'ref' | 'radius'>, deg: number): Vec3Tuple {
  const ref = spec.ref ?? [1, 0, 0]
  const r = spec.radius ?? 1
  const side = cross(spec.dir, ref)
  const a = (deg * Math.PI) / 180
  return add(spec.anchor, add(mul(ref, r * Math.cos(a)), mul(side, r * Math.sin(a))))
}

export interface AngleHandleInput {
  readonly fieldId: string
  readonly label: string
  /** Degrees. */
  readonly value: number
  /** A point on the axis, and its direction (need not be unit). */
  readonly axisOrigin: Vec3Tuple
  readonly axisDir: Vec3Tuple
  /** A point the arc starts from (a revolve's profile middle): 0 degrees points at it. */
  readonly from: Vec3Tuple
  readonly min: number
  readonly max: number
}

/** An angle as an arc about an axis, starting at the point `from` (B4c: Revolve's angle). None
 *  when the point sits on the axis or the value is not a number. */
export function angleHandleSpec(input: AngleHandleInput): HandleSpec[] {
  if (!Number.isFinite(input.value)) return []
  const axis = norm(input.axisDir)
  const v: Vec3Tuple = [input.from[0] - input.axisOrigin[0], input.from[1] - input.axisOrigin[1], input.from[2] - input.axisOrigin[2]]
  const along = dot3(v, axis)
  const radial: Vec3Tuple = [v[0] - axis[0] * along, v[1] - axis[1] * along, v[2] - axis[2] * along]
  const radius = Math.hypot(radial[0], radial[1], radial[2])
  if (radius < 1e-6) return []
  return [{
    fieldId: input.fieldId,
    kind: 'angular',
    label: input.label,
    quantity: 'angle',
    value: input.value,
    anchor: add(input.axisOrigin, mul(axis, along)),
    dir: axis,
    ref: mul(radial, 1 / radius),
    radius,
    scale: 1,
    min: input.min,
    max: input.max,
  }]
}

/** The world middle of a set of profile regions (for an angle handle's start). */
export function profilesCentre(profiles: readonly ProfileRegion[]): Vec3Tuple | null {
  const first = profiles[0]
  // a region this cannot read a plane or loops from has no middle (no handle; nothing else changes)
  const ok = (v: unknown): v is { x: number; y: number; z: number } =>
    typeof v === 'object' && v !== null && [(v as { x: unknown }).x, (v as { y: unknown }).y, (v as { z: unknown }).z].every((n) => typeof n === 'number' && Number.isFinite(n))
  if (first === undefined || typeof first.plane !== 'object' || first.plane === null) return null
  if (!ok(first.plane.origin) || !ok(first.plane.normal) || !ok(first.plane.xDir)) return null
  if (!profiles.every((p) => Array.isArray(p.loops))) return null
  const t = (v: { x: number; y: number; z: number }): Vec3Tuple => [v.x, v.y, v.z]
  const plane: PrismProxy['plane'] = { origin: t(first.plane.origin), normal: t(first.plane.normal), xDir: t(first.plane.xDir) }
  const regions = profiles.filter((p) => p.loops.length > 0).map((p) => p.loops.map((loop) => loopPolyline(loop)))
  const centre = regionsCentre(regions)
  return centre === null ? null : planeToWorld(plane, centre)
}

export interface FaceAngleHandleInput {
  readonly fieldId: string
  readonly label: string
  /** Degrees. */
  readonly value: number
  readonly faceIds: readonly string[]
  /** The direction 0 degrees points (a draft's pull direction). */
  readonly from: Vec3Tuple
  readonly min: number
  readonly max: number
}

/** A draft's angle (B4d): an arc on the first drafted face's rim, from the pull direction, tilting
 *  the face. The view places it from the face it draws (faceArc). None before a face is picked or
 *  for a value that is not a number. */
export function faceAngleHandleSpecs(input: FaceAngleHandleInput): HandleSpec[] {
  const faceId = input.faceIds[0]
  if (faceId === undefined || !Number.isFinite(input.value)) return []
  return [{
    fieldId: input.fieldId,
    kind: 'angular',
    label: input.label,
    quantity: 'angle',
    value: input.value,
    anchor: [0, 0, 0],
    dir: [0, 0, 1],
    ref: norm(input.from),
    scale: 1,
    min: input.min,
    max: input.max,
    faceId,
  }]
}

/** Where a face-placed angle handle goes on the drawn face: on its rim, turning about the line in
 *  the face square to the pull direction, 0 degrees along the pull and growing into the face (a
 *  draft narrows the part along its pull). Null when the face is square to the pull (a top or
 *  bottom face: no draft to show) or the frame has no normal. */
export function faceArc(spec: HandleSpec, frame: { anchor: Vec3Tuple; normal?: Vec3Tuple; length?: number }): HandleSpec | null {
  if (frame.normal === undefined || spec.ref === undefined) return null
  const pull = norm(spec.ref)
  const raw = cross(frame.normal, pull)
  const l = Math.hypot(raw[0], raw[1], raw[2])
  if (l < 1e-3) return null
  const axis = mul(raw, 1 / l)
  const along = dot3(pull, axis)
  const ref = norm([pull[0] - axis[0] * along, pull[1] - axis[1] * along, pull[2] - axis[2] * along])
  const side = frame.length !== undefined && frame.length > 0 ? frame.length : 20
  return { ...spec, anchor: frame.anchor, dir: axis, ref, radius: Math.min(80, Math.max(8, side * 0.75)) }
}

export interface PlaneAngleHandleInput {
  readonly fieldId: string
  readonly label: string
  /** Degrees, signed. */
  readonly value: number
  readonly planeId: string
  readonly hinge: 'x' | 'y'
}

/** A plane at an angle (B4d): an arc about the source plane's own X or Y axis through its origin,
 *  from the source plane's normal. Placed by the view from the plane (planeArc). None before a
 *  source is chosen or for a value that is not a number. */
export function planeAngleHandleSpecs(input: PlaneAngleHandleInput): HandleSpec[] {
  if (input.planeId.length === 0 || !Number.isFinite(input.value)) return []
  return [{
    fieldId: input.fieldId,
    kind: 'angular',
    label: input.label,
    quantity: 'angle',
    value: input.value,
    anchor: [0, 0, 0],
    dir: [0, 0, 1],
    scale: 1,
    min: -180,
    max: 180,
    planeId: input.planeId,
    hinge: input.hinge,
  }]
}

/** Where a plane-placed angle handle goes: about the hinge (the plane's X, or its Y = normal x X)
 *  through the plane's origin, 0 degrees along the normal, turning right-handed about the hinge
 *  as referencePlaneMath's makeAngledPlaneFrame does. Null without the plane's X direction. */
export function planeArc(spec: HandleSpec, frame: { anchor: Vec3Tuple; dir: Vec3Tuple; xDir?: Vec3Tuple }): HandleSpec | null {
  if (frame.xDir === undefined) return null
  const n = norm(frame.dir)
  const along = dot3(frame.xDir, n)
  const rawX: Vec3Tuple = [frame.xDir[0] - n[0] * along, frame.xDir[1] - n[1] * along, frame.xDir[2] - n[2] * along]
  if (Math.hypot(rawX[0], rawX[1], rawX[2]) < 1e-9) return null
  const x = norm(rawX)
  const axis = spec.hinge === 'y' ? cross(n, x) : x
  return { ...spec, anchor: frame.anchor, dir: axis, ref: n, radius: spec.radius ?? 30 }
}

export interface HolePatternHandleInput {
  /** The seed point: the first hole of a row, the centre of a bolt circle. */
  readonly seed: Vec3Tuple
  /** The face's outward unit normal and its in-face basis (perpBasis: v = normal x u). */
  readonly normal: Vec3Tuple
  readonly u: Vec3Tuple
  readonly v: Vec3Tuple
  readonly placement:
    | { readonly kind: 'single' }
    | { readonly kind: 'linear'; readonly count: number; readonly spacing: number }
    | { readonly kind: 'circular'; readonly count: number; readonly radius: number; readonly startAngleDeg: number }
  readonly labels: { readonly spacing: string; readonly radius: string; readonly startAngle: string }
}

/** The hole a pattern's size handles (diameter, depth) sit on: the seed, or on a bolt circle the hole
 *  across from the first one, so they stay clear of the radius and start-angle grips there. */
export function holeSizeAnchor(input: Pick<HolePatternHandleInput, 'seed' | 'u' | 'v' | 'placement'>): Vec3Tuple {
  const p = input.placement
  if (p.kind !== 'circular' || !Number.isFinite(p.radius) || !Number.isFinite(p.startAngleDeg) || !(p.count >= 2)) return input.seed
  const a = ((p.startAngleDeg + 360 * Math.floor(p.count / 2) / p.count) * Math.PI) / 180
  return add(input.seed, add(mul(input.u, p.radius * Math.cos(a)), mul(input.v, p.radius * Math.sin(a))))
}

/** In-view handles B8: a hole pattern's values beside its holes.
 *  - A row's spacing is an arrow from the seed along u to the LAST hole (scale count-1), so the grip
 *    is the last hole and a drag spreads the whole row.
 *  - A bolt circle's radius is an arrow from the centre to the first hole; its start angle is an arc
 *    about the face normal from u, a little outside the circle so its grip never sits on the
 *    radius grip. */
export function holePatternHandleSpecs(input: HolePatternHandleInput): HandleSpec[] {
  const p = input.placement
  if (p.kind === 'linear') {
    if (!Number.isFinite(p.spacing) || !(p.count >= 2)) return []
    return [linearHandleSpec({ fieldId: 'spacing', label: input.labels.spacing, value: p.spacing, anchor: input.seed, dir: input.u, scale: p.count - 1 })]
  }
  if (p.kind === 'circular') {
    if (!Number.isFinite(p.radius) || !(p.radius > 0) || !Number.isFinite(p.startAngleDeg)) return []
    const a = (p.startAngleDeg * Math.PI) / 180
    const toFirst = norm(add(mul(input.u, Math.cos(a)), mul(input.v, Math.sin(a))))
    return [
      linearHandleSpec({ fieldId: 'radius', label: input.labels.radius, value: p.radius, anchor: input.seed, dir: toFirst }),
      ...angleHandleSpec({ fieldId: 'startAngle', label: input.labels.startAngle, value: p.startAngleDeg,
        axisOrigin: input.seed, axisDir: input.normal, from: add(input.seed, mul(input.u, p.radius * 1.3)), min: -360, max: 360 }),
    ]
  }
  return []
}

export interface ReliefDepthHandleInput {
  readonly label: string
  /** The picked face (relief FaceFrame: centre, in-plane axes, outward normal). */
  readonly face: {
    readonly centre: { readonly x: number; readonly y: number; readonly z: number }
    readonly xDir: { readonly x: number; readonly y: number; readonly z: number }
    readonly yDir: { readonly x: number; readonly y: number; readonly z: number }
    readonly normal: { readonly x: number; readonly y: number; readonly z: number }
  }
  /** The picture's place on the face, and its heights (ReliefSettings). */
  readonly offsetXMm: number
  readonly offsetYMm: number
  readonly baseMm: number
  readonly depthMm: number
  /** Engrave (direction 'cut'): the relief sinks into the part. */
  readonly cut: boolean
}

/** A relief's depth (audit #7): an arrow from the middle of the picture on the face, out of the part
 *  for Raise and Emboss and into it for Engrave, starting at the base and as long as the depth (so its
 *  tip is the relief's deepest or tallest point, as heightOfValue signs it). None for a depth that is
 *  not a number. */
export function reliefDepthHandleSpecs(input: ReliefDepthHandleInput): HandleSpec[] {
  if (!Number.isFinite(input.depthMm) || !Number.isFinite(input.baseMm)) return []
  const t = (v: { x: number; y: number; z: number }): Vec3Tuple => [v.x, v.y, v.z]
  const sign = input.cut ? -1 : 1
  const dir = mul(norm(t(input.face.normal)), sign)
  const centre = add(add(t(input.face.centre), mul(t(input.face.xDir), input.offsetXMm)), mul(t(input.face.yDir), input.offsetYMm))
  return [{
    fieldId: 'depthMm',
    kind: 'linear',
    label: input.label,
    quantity: 'length',
    value: input.depthMm,
    anchor: add(centre, mul(dir, input.baseMm)),
    dir,
    scale: 1,
    min: 0.05,
    max: 50,
  }]
}

/** A recognized hole's key: `hole:x:y:z:dx:dy:dz:r` (a point on its axis, the axis, the radius). */
function holeAxisOfKey(key: string): { origin: Vec3Tuple; axis: Vec3Tuple } | null {
  const parts = key.split(':')
  if (parts.length !== 8 || parts[0] !== 'hole') return null
  const n = parts.slice(1, 7).map(Number)
  if (!n.every(Number.isFinite) || Math.hypot(n[3], n[4], n[5]) < 1e-9) return null
  return { origin: [n[0], n[1], n[2]], axis: norm([n[3], n[4], n[5]]) }
}

export interface ResizeHoleHandleInput {
  readonly label: string
  /** The armed hole's recognition key (ResizeHolePickMode.featureKey). */
  readonly featureKey: string
  /** Where the anchored entry sits (the picked wall's middle): the arrow starts on the axis level with it. */
  readonly anchorPoint: { readonly x: number; readonly y: number; readonly z: number }
  /** The diameter the entry shows now (its draft, else the hole's). */
  readonly diameter: number
}

/** Resize hole's new diameter (audit #8): an arrow across the hole from its axis, level with the
 *  picked wall, at half scale so the grip sits on the wall. It points AWAY from the picked wall: the
 *  wall a click can reach is the far one, and the anchored entry opens over it, so an arrow toward it
 *  would put the grip under the entry. Drawn without a box of its own: the entry is the typed value. None for a key that is not a hole's or a
 *  diameter that is not a number. */
export function resizeHoleHandleSpecs(input: ResizeHoleHandleInput): HandleSpec[] {
  const hole = holeAxisOfKey(input.featureKey)
  if (hole === null || !Number.isFinite(input.diameter) || input.diameter <= 0) return []
  const p: Vec3Tuple = [input.anchorPoint.x, input.anchorPoint.y, input.anchorPoint.z]
  const along = dot3(sub(p, hole.origin), hole.axis)
  const anchor = add(hole.origin, mul(hole.axis, along))
  // across the hole: away from the picked wall when it is off the axis, else square to the axis
  const radial = sub(anchor, p)
  const world: Vec3Tuple = Math.abs(hole.axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
  const dir = Math.hypot(radial[0], radial[1], radial[2]) > 1e-6 ? norm(radial) : norm(cross(hole.axis, world))
  return [{
    fieldId: 'newDiameter',
    kind: 'linear',
    label: input.label,
    quantity: 'length',
    value: input.diameter,
    anchor,
    dir,
    scale: 0.5,
    min: 0.01,
    box: false,
  }]
}
