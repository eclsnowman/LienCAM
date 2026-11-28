import {radiusAtMostDistance} from './radialBoundary'
import type { Tool, ToolHolder, ToolpathMove } from '../../types'
import { CORNER_FIDELITY_MM } from './face2d/clipperOffset'
import { buildRadialLUT, buildToolProfile, evalRadialLUT, undercutBodyTopAtRadius, undercutSolidFor } from '../tool/toolProfile'
import { toolTypeMeta } from '../tool/toolMeta'
import { keptTopAt, type CutRegion } from './earlierCutRegions'
import { createStockState, isStockRegionEmpty, type StockState, type StockStateCutter } from './stockState'
import { effectiveMoveRole, isStockCuttingRole, motionRoleClass } from './stockCuttingRoles'
import { pointAlongArcMove, sampleArcMovesForLinearConsumers } from './toolpathArcSampling'
import { resolveFeedrates } from './feedrates'
import { ENTRY_CLEARANCE_MM } from './moves'
import { linkRuntime, underRemovingReplay, ENTRY_SIDE_ENGAGEMENT } from './operationManifest'
import { entryFallback, reportEntry, zigzagEntry } from '../../kernel/notices/entryReport'

export type ClearanceComponent = 'neck' | 'shank' | 'holder'

export interface HolderClearanceCollision {
  readonly moveIndex: number
  readonly move: ToolpathMove
  readonly components: readonly ClearanceComponent[]
}

export interface HolderClearanceReport {
  readonly complete: boolean
  readonly shankStatus: 'checked' | 'invalid-profile'
  readonly holderStatus: 'checked' | 'missing-profile' | 'missing-stickout'
  readonly boundaryPolicy: 'contact-is-collision'
  readonly contactBiasMm: number
  readonly collisions: readonly HolderClearanceCollision[]
  readonly warnings: readonly string[]
}

export interface HolderClearanceCheck {
  readonly stock: StockState
  readonly moves: readonly ToolpathMove[]
  readonly tool: Tool
  readonly holder?: ToolHolder
}

interface RadialComponent {
  kind: ClearanceComponent
  bottomOffsetMm: number
  /** Absent = the component runs on up (the z-dexel stock query is unbounded
   *  upward anyway); only the reach check against the part uses a finite top. */
  topOffsetMm?: number
  diameterMm: number
}

// WO-262 deliberately treats zero intrusion as clear because its primitive asks
// about positive-volume overlap. Clearance checking has the opposite safety
// boundary: physical contact is already a crash. Stock tops are stored as f32,
// so align the queried assembly bottom to that representation before lowering
// it by one micron. Otherwise f32 downward rounding can swallow a fixed nudge.
const CONTACT_BIAS_MM = 1e-6

function contactCollisionZ(z: number): number {
  return Math.fround(z) - CONTACT_BIAS_MM
}

function isPositiveFinite(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value > 0
}

function holderComponents(
  tool: Tool,
  holder: ToolHolder | undefined,
  warnings: string[],
): { status: HolderClearanceReport['holderStatus']; components: RadialComponent[] } {
  // WO-1626 (Operator ruling 2026-09-16): whether to define a holder or a stickout is the
  // operator's decision, not ours to nag about, so neither missing case warns -
  // the check simply has no holder component to add. A holder the operator DID
  // define but that is unreadable (below) is their data being broken, not a
  // choice, and still says so.
  if (!holder || holder.segments.length === 0 || (tool.holderId && holder.id !== tool.holderId)) {
    return { status: 'missing-profile', components: [] }
  }
  if (!isPositiveFinite(tool.lengthBelowHolder)) {
    return { status: 'missing-stickout', components: [] }
  }

  const components: RadialComponent[] = []
  let segmentBottom = tool.lengthBelowHolder
  for (const [index, segment] of holder.segments.entries()) {
    if (
      !isPositiveFinite(segment.height) ||
      !isPositiveFinite(segment.lowerDiameter) ||
      !isPositiveFinite(segment.upperDiameter)
    ) {
      warnings.push(`Holder segment ${index} is invalid; holder clearance was not checked.`)
      return { status: 'missing-profile', components: [] }
    }
    components.push({
      kind: 'holder',
      bottomOffsetMm: segmentBottom,
      // The top segment runs on into the spindle nose.
      ...(index < holder.segments.length - 1 ? { topOffsetMm: segmentBottom + segment.height } : {}),
      // A tapered segment is represented conservatively by its widest diameter
      // from the segment bottom upward. This can over-report; it cannot miss a
      // holder hit in the z-dexel stock representation.
      diameterMm: Math.max(segment.lowerDiameter, segment.upperDiameter),
    })
    segmentBottom += segment.height
  }
  return { status: 'checked', components }
}

/**
 * WO-1565. The neck of an undercut tool (lollipop, disc, dovetail, necked thread
 * mill), read from the tool's own revolved profile - the one source of truth for
 * its shape - as a band from the top of the cutting head to where the shank
 * begins. Absent when the tool declares no neck narrower than its cutter, or its
 * profile carries none; such a tool keeps cutter -> shank -> holder.
 */
export function toolNeckBand(tool: Tool): { bottomMm: number; topMm: number; diameterMm: number } | undefined {
  if (!isPositiveFinite(tool.neckDiameter) || !(tool.neckDiameter < tool.diameter)) return undefined
  const profile = buildToolProfile(tool)
  const shankRadius = tool.shankDiameter / 2
  let widest = 0
  let top = profile.cuttingMaxZ
  const vertices = profile.vertices
  for (let i = 0; i < vertices.length - 1; i++) {
    const a = vertices[i]
    const b = vertices[i + 1]
    if (b.z <= profile.cuttingMaxZ + 1e-9 || b.z <= a.z) continue
    if (a.z > top + 1e-9) break
    const radius = Math.max(a.r, b.r)
    // The shank (or the cone rising to it) starts here; it is modelled as shank.
    if (radius >= shankRadius - 1e-9) break
    widest = Math.max(widest, radius)
    top = b.z
  }
  if (!(top > profile.cuttingMaxZ) || !(widest > 0)) return undefined
  return { bottomMm: profile.cuttingMaxZ, topMm: top, diameterMm: 2 * widest }
}

function shankComponents(
  tool: Tool,
  warnings: string[],
): { status: HolderClearanceReport['shankStatus']; components: RadialComponent[] } {
  if (!isPositiveFinite(tool.fluteLength) || !isPositiveFinite(tool.shankDiameter)) {
    warnings.push('Tool shank profile is invalid; shank clearance was not checked.')
    return { status: 'invalid-profile', components: [] }
  }

  const exposedTop = isPositiveFinite(tool.lengthBelowHolder)
    ? tool.lengthBelowHolder
    : tool.overallLength
  const neck = toolNeckBand(tool)
  if (neck && isPositiveFinite(exposedTop) && exposedTop > neck.bottomMm) {
    const components: RadialComponent[] = [{
      kind: 'neck',
      bottomOffsetMm: neck.bottomMm,
      topOffsetMm: Math.min(neck.topMm, exposedTop),
      diameterMm: neck.diameterMm,
    }]
    if (exposedTop > neck.topMm) {
      components.push({ kind: 'shank', bottomOffsetMm: neck.topMm, diameterMm: tool.shankDiameter })
    }
    return { status: 'checked', components }
  }
  if (!isPositiveFinite(exposedTop) || exposedTop <= tool.fluteLength) {
    return { status: 'checked', components: [] }
  }
  return {
    status: 'checked',
    components: [{
      kind: 'shank',
      bottomOffsetMm: tool.fluteLength,
      diameterMm: tool.shankDiameter,
    }],
  }
}

function componentHitsMove(
  stock: StockState,
  from: ToolpathMove,
  to: ToolpathMove,
  component: RadialComponent,
): boolean {
  return !isStockRegionEmpty(stock, {
    kind: 'swept-cutter',
    move: {
      x0: from.x,
      y0: from.y,
      z0: contactCollisionZ(from.z + component.bottomOffsetMm),
      x1: to.x,
      y1: to.y,
      z1: contactCollisionZ(to.z + component.bottomOffsetMm),
    },
    cutter: { kind: 'flat', diameter: component.diameterMm },
  })
}

/**
 * Report the original toolpath moves whose non-cutting shank or explicit
 * holder profile intersects remaining stock. The toolpath is never changed.
 * Arc samples are attributed back to their original G2/G3 move index.
 */
export function checkHolderAndShankClearance({
  stock,
  moves,
  tool,
  holder,
}: HolderClearanceCheck): HolderClearanceReport {
  const warnings: string[] = []
  const shank = shankComponents(tool, warnings)
  const holderResult = holderComponents(tool, holder, warnings)
  const components = [...shank.components, ...holderResult.components]
  const hits = new Map<number, Set<ClearanceComponent>>()

  if (moves.length > 0 && components.length > 0) {
    const originIndices: number[] = []
    const sampled = sampleArcMovesForLinearConsumers(moves, {}, originIndices)
    for (let sampleIndex = 0; sampleIndex < sampled.length; sampleIndex++) {
      const to = sampled[sampleIndex]
      const from = sampleIndex === 0 ? to : sampled[sampleIndex - 1]
      const moveIndex = originIndices[sampleIndex]
      for (const component of components) {
        if (!componentHitsMove(stock, from, to, component)) continue
        let moveHits = hits.get(moveIndex)
        if (!moveHits) {
          moveHits = new Set()
          hits.set(moveIndex, moveHits)
        }
        moveHits.add(component.kind)
      }
    }
  }

  const collisions = [...hits.entries()]
    .sort(([a], [b]) => a - b)
    .map(([moveIndex, componentsForMove]) => ({
      moveIndex,
      move: moves[moveIndex],
      components: [...componentsForMove].sort() as ClearanceComponent[],
    }))

  return {
    complete: shank.status === 'checked' && holderResult.status === 'checked',
    shankStatus: shank.status,
    holderStatus: holderResult.status,
    boundaryPolicy: 'contact-is-collision',
    contactBiasMm: CONTACT_BIAS_MM,
    collisions,
    warnings,
  }
}

// ── WO-1565: cut only what the tool assembly can reach ───────────────────────
//
// Operator's rule, 2026-09-15: the cutting head may take material under an overhang,
// but the neck, shank and holder never rub the part or the stock left behind.
// Where going on would make them rub, the cut stops at the last position that
// keeps the allowance, and picks up again where the assembly clears.
//
// The z-dexel stock above cannot hold an overhang (it is one top per column),
// so the PART is represented as vertical solid spans per column, cast from its
// triangle mesh. The remaining stock stays a z-dexel: material from the column
// bottom up to its top is exactly what a stock-left-behind state claims.

/** A triangle mesh in the SAME frame as the moves. */
export interface ClearanceMesh {
  /** xyz triples, mm. */
  readonly positions: ArrayLike<number>
  /** Triangle vertex indices into positions / 3. */
  readonly indices: ArrayLike<number>
}

/** The part as solid Z spans on a regular XY grid of column centres. */
export interface SolidColumns {
  readonly originX: number
  readonly originY: number
  readonly cell: number
  readonly nx: number
  readonly ny: number
  /** Column c = j * nx + i owns spanZ[spanStart[c] .. spanStart[c + 1]):
   *  sorted [bottom, top, bottom, top, ...]; an empty range is air. */
  readonly spanStart: Uint32Array
  readonly spanZ: Float64Array
}

const DEFAULT_PART_CELL_MM = 0.05
const MAX_PART_COLUMNS = 2_000_000
// A cutter that sits exactly on a wall it is cutting touches it by design; only
// an intrusion past this is a gouge. The grid tests column centres, so the head
// is widened by the half-diagonal of a cell to never miss a deeper intrusion, and
// the tolerance is kept at least twice that so a wall it only touches never counts.
const GOUGE_TOLERANCE_MM = 0.05
// Path sampling pitch for the reach check, and bisection depth for the stop.
const REACH_STEP_MM = 0.25
const STOP_BISECTIONS = 14
// Speed S2: a point of an emitted run that lies on the straight line between its
// neighbours (within this, mm) adds a move but no geometry, and is not emitted.
const COLLINEAR_MM = 1e-9

/**
 * Speed S2. The reach verdicts walk the path every REACH_STEP_MM, and a ramp built
 * along those samples carries every one of them as a vertex. Drop the vertices that
 * lie on the segment between their kept neighbours: the polyline is the same (each
 * dropped point within COLLINEAR_MM of it), the first and last points always stay,
 * and so does every turn, kink and reversal.
 */
export function dropCollinearPoints<T extends { x: number; y: number; z: number }>(points: readonly T[]): T[] {
  if (points.length < 3) return [...points]
  const onSegment = (a: T, c: T, b: T): boolean => {
    const ux = c.x - a.x, uy = c.y - a.y, uz = c.z - a.z
    const vx = b.x - a.x, vy = b.y - a.y, vz = b.z - a.z
    const uu = ux * ux + uy * uy + uz * uz
    const t = uu > 0 ? (ux * vx + uy * vy + uz * vz) / uu : -1
    if (!(t > 0 && t < 1)) return false
    const dx = vx - ux * t, dy = vy - uy * t, dz = vz - uz * t
    return dx * dx + dy * dy + dz * dz <= COLLINEAR_MM * COLLINEAR_MM
  }
  const out: T[] = [points[0]]
  // Every point dropped since the last kept one must lie on the segment that replaces it.
  let dropped: T[] = []
  for (let i = 1; i < points.length - 1; i++) {
    const a = out[out.length - 1], b = points[i], c = points[i + 1]
    if (onSegment(a, c, b) && dropped.every(d => onSegment(a, c, d))) { dropped.push(b); continue }
    out.push(b)
    dropped = []
  }
  out.push(points[points.length - 1])
  return out
}
// WO-3343. A kept piece of an arc shorter than this end to end is emitted as its
// chords: an arc whose ends (written to a micron) nearly meet reads as a full circle.
const MIN_KEPT_ARC_CHORD_MM = 0.01
// WO-1577. A raise is computed as "workholding top + allowance", which puts the
// tool exactly ON the boundary the clearance test asks about. This much extra
// keeps the emitted move STRICTLY clear of it, so f32 span tops and the raise's
// own arithmetic can never round the answer back onto the jaw. Small enough to
// be invisible in the program (a micron), large enough to beat float noise.
const RAISE_MARGIN_MM = 1e-3
/** LK1 / L3: travel keeps this gap from standing stock in every direction, so the rapid down
 *  to a re-entry ramp stops this far over (and this far beside) the highest stock near it. */
const REENTRY_STOCK_GAP_MM = 1
/** zigzagEntry ramps over the first 20 mm of the path (kernel/entry/fallback.ts). */
const RAMP_FOOTPRINT_MM = 20

/**
 * Cast the mesh into vertical solid spans. Vertical faces carry no XY area and
 * contribute nothing; a column centre on an edge shared by two faces reports the
 * same height twice and is de-duplicated. An odd crossing count (an open mesh)
 * is closed conservatively into one span from the lowest to the highest hit.
 */
export function buildSolidColumns(
  mesh: ClearanceMesh,
  requestedCellMm: number = DEFAULT_PART_CELL_MM,
  maxColumns: number = MAX_PART_COLUMNS,
): SolidColumns | null {
  const { positions, indices } = mesh
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (let v = 0; v + 2 < positions.length; v += 3) {
    const x = positions[v]
    const y = positions[v + 1]
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(positions[v + 2])) continue
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  if (indices.length < 3 || !(maxX > minX) || !(maxY > minY)) return null

  const area = (maxX - minX) * (maxY - minY)
  const cell = Math.max(requestedCellMm, Math.sqrt(area / maxColumns))
  const nx = Math.max(1, Math.ceil((maxX - minX) / cell))
  const ny = Math.max(1, Math.ceil((maxY - minY) / cell))
  const columns = nx * ny

  // One pass over the triangles collects (column, z) hits into flat growable arrays, then a
  // stable counting sort groups them per column, so a large grid holds flat typed arrays
  // rather than one small array per column. WO-3: each row visits only the cells between
  // where the triangle's edges cross it (one cell of margin each side), not the whole
  // bounding box; every visited cell still takes the exact barycentric test below.
  let hitColumn = new Uint32Array(1 << 16)
  let hitValue = new Float64Array(1 << 16)
  let hitCount = 0
  const push = (column: number, z: number) => {
    if (hitCount === hitColumn.length) {
      const grownColumn = new Uint32Array(hitCount * 2); grownColumn.set(hitColumn); hitColumn = grownColumn
      const grownValue = new Float64Array(hitCount * 2); grownValue.set(hitValue); hitValue = grownValue
    }
    hitColumn[hitCount] = column
    hitValue[hitCount++] = z
  }
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t] * 3
    const b = indices[t + 1] * 3
    const c = indices[t + 2] * 3
    const ax = positions[a], ay = positions[a + 1], az = positions[a + 2]
    const bx = positions[b], by = positions[b + 1], bz = positions[b + 2]
    const cx = positions[c], cy = positions[c + 1], cz = positions[c + 2]
    const area2 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
    if (!Number.isFinite(area2) || Math.abs(area2) < 1e-12) continue
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - minX) / cell - 0.5))
    const i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - minX) / cell - 0.5))
    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - minY) / cell - 0.5))
    const j1 = Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - minY) / cell - 0.5))
    for (let j = j0; j <= j1; j++) {
      const py = minY + (j + 0.5) * cell
      // Where the row crosses the triangle's edges; a row that meets fewer than two keeps
      // the full bounding-box range.
      let lo = Number.POSITIVE_INFINITY, hi = Number.NEGATIVE_INFINITY, crossings = 0
      if ((ay <= py) !== (by <= py)) { const x = ax + (py - ay) * (bx - ax) / (by - ay); lo = Math.min(lo, x); hi = Math.max(hi, x); crossings++ }
      if ((by <= py) !== (cy <= py)) { const x = bx + (py - by) * (cx - bx) / (cy - by); lo = Math.min(lo, x); hi = Math.max(hi, x); crossings++ }
      if ((cy <= py) !== (ay <= py)) { const x = cx + (py - cy) * (ax - cx) / (ay - cy); lo = Math.min(lo, x); hi = Math.max(hi, x); crossings++ }
      const ia = crossings >= 2 && Number.isFinite(lo) ? Math.max(i0, Math.ceil((lo - minX) / cell - 0.5) - 1) : i0
      const ib = crossings >= 2 && Number.isFinite(hi) ? Math.min(i1, Math.floor((hi - minX) / cell - 0.5) + 1) : i1
      for (let i = ia; i <= ib; i++) {
        const px = minX + (i + 0.5) * cell
        const wa = ((cx - bx) * (py - by) - (cy - by) * (px - bx)) / area2
        const wb = ((ax - cx) * (py - cy) - (ay - cy) * (px - cx)) / area2
        const wc = 1 - wa - wb
        if (wa < -1e-12 || wb < -1e-12 || wc < -1e-12) continue
        push(j * nx + i, wa * az + wb * bz + wc * cz)
      }
    }
  }

  const hitStart = new Uint32Array(columns + 1)
  for (let h = 0; h < hitCount; h++) hitStart[hitColumn[h] + 1]++
  for (let column = 0; column < columns; column++) hitStart[column + 1] += hitStart[column]
  const hitZ = new Float64Array(hitCount)
  const filled = hitStart.slice(0, columns)
  for (let h = 0; h < hitCount; h++) hitZ[filled[hitColumn[h]]++] = hitValue[h]

  const spanStart = new Uint32Array(columns + 1)
  const spanZ = new Float64Array(hitZ.length)
  let written = 0
  for (let column = 0; column < columns; column++) {
    spanStart[column] = written
    const from = hitStart[column]
    const to = hitStart[column + 1]
    if (to - from < 2) continue
    const hits = hitZ.subarray(from, to).sort()
    let unique = 0
    for (let k = 0; k < hits.length; k++) {
      if (unique === 0 || hits[k] - hits[unique - 1] > 1e-6) hits[unique++] = hits[k]
    }
    if (unique < 2) continue
    if (unique % 2 === 0) {
      for (let k = 0; k < unique; k++) spanZ[written++] = hits[k]
    } else {
      spanZ[written++] = hits[0]
      spanZ[written++] = hits[unique - 1]
    }
  }
  spanStart[columns] = written
  return { originX: minX, originY: minY, cell, nx, ny, spanStart, spanZ: spanZ.slice(0, written) }
}

/** WO-2754: a separate enclosure for clear-space proof, never the sampled reach
 * model. Every triangle whose XY projection touches a cell contributes its
 * FULL Z extent, including vertical faces. A closed solid's occupied vertical
 * interval has boundary triangles at both ends, so joining all such extents
 * encloses its interior too. Through cavities remain empty where no boundary
 * projects; multiple spans/overhang gaps and sloping faces can be over-filled.
 * Exact welded edge closure is required: unreadable/open/nonconforming meshes
 * cannot establish this proof and return null rather than sampled clearance. */
/** Each independent input must close using its OWN local vertex range.
 * Merging must never let a malformed body borrow another body's vertices or
 * complementary open faces. This is the same exact welded-edge policy. */
export function isClosedClearanceMesh(mesh: ClearanceMesh): boolean {
  const { positions, indices } = mesh
  if (positions.length < 9 || positions.length % 3 !== 0 || indices.length < 3 || indices.length % 3 !== 0) return false
  const ids = new Map<string, number>(), welded: number[] = []
  for (let i = 0; i < positions.length; i += 3) {
    if (![positions[i], positions[i + 1], positions[i + 2]].every(Number.isFinite)) return false
    const key = `${positions[i]},${positions[i + 1]},${positions[i + 2]}`
    if (!ids.has(key)) ids.set(key, ids.size)
    welded.push(ids.get(key)!)
  }
  const edges = new Map<string, { uses: number; balance: number }>()
  for (let i = 0; i < indices.length; i += 3) {
    const local = [indices[i], indices[i + 1], indices[i + 2]]
    if (local.some(v => !Number.isInteger(v) || v < 0 || v >= welded.length)) return false
    const vertices = local.map(v => welded[v])
    if (new Set(vertices).size !== 3) continue
    for (let e = 0; e < 3; e++) {
      const a = vertices[e], b = vertices[(e + 1) % 3], key = a < b ? `${a},${b}` : `${b},${a}`
      const previous = edges.get(key) ?? { uses: 0, balance: 0 }
      edges.set(key, { uses: previous.uses + 1, balance: previous.balance + (a < b ? 1 : -1) })
    }
  }
  return edges.size > 0 && ![...edges.values()].some(({ uses, balance }) => uses !== 2 && balance !== 0)
}

interface ClearSpaceTriangle {
  readonly xs: readonly number[]
  readonly ys: readonly number[]
  readonly bottom: number
  readonly top: number
}
// Private snapshots of the same closed mesh that produced these enclosures.
// Arbitrary or copied columns cannot acquire triangle-refinement authority.
const clearSpaceColumnTriangles = new WeakMap<SolidColumns, { triangles: readonly ClearSpaceTriangle[]; coordinateMagnitude: number }>()

export function buildClearSpaceSolidColumns(
  mesh: ClearanceMesh,
  requestedCellMm: number = DEFAULT_PART_CELL_MM,
  maxColumns: number = MAX_PART_COLUMNS,
  /** Optional query region: columns cover only mesh XY inside it. The closure
   * proof and the leaf-refinement triangles still use the whole mesh. A caller
   * must keep every query inside the region (no column exists outside it). */
  clip?: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number },
): SolidColumns | null {
  const { positions, indices } = mesh
  if (positions.length < 9 || positions.length % 3 !== 0 || indices.length < 3 || indices.length % 3 !== 0 ||
      !Number.isFinite(requestedCellMm) || requestedCellMm <= 0 || !Number.isInteger(maxColumns) || maxColumns <= 0) return null
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, magnitude = 1
  // STL meshes may repeat the same vertex for each face. Weld exact coordinates
  // only: a near match cannot certify that a missing boundary was closed.
  const vertexIds = new Map<string, number>()
  const welded: number[] = []
  for (let v = 0; v < positions.length; v += 3) {
    const x = positions[v], y = positions[v + 1], z = positions[v + 2]
    if (![x, y, z].every(Number.isFinite)) return null
    minX = Math.min(minX, x); maxX = Math.max(maxX, x)
    minY = Math.min(minY, y); maxY = Math.max(maxY, y)
    magnitude = Math.max(magnitude, Math.abs(x), Math.abs(y))
    const key = `${x},${y},${z}`
    if (!vertexIds.has(key)) vertexIds.set(key, vertexIds.size)
    welded.push(vertexIds.get(key)!)
  }
  const edges = new Map<string, { uses: number; balance: number }>()
  for (let t = 0; t < indices.length; t += 3) {
    const vertices = [indices[t], indices[t + 1], indices[t + 2]]
    if (vertices.some(v => !Number.isInteger(v) || v < 0 || v >= welded.length)) return null
    const ids = vertices.map(v => welded[v])
    // P1 D11: a triangle with a repeated vertex has no area and bounds nothing.
    // Exporters leave such slivers (the Full Suite vise had one in 1431); it
    // must not void the closure proof of the faces around it. The remaining
    // faces still have to close exactly, and every triangle is still drawn
    // into the columns below.
    if (new Set(ids).size !== 3) continue
    for (let e = 0; e < 3; e++) {
      const a = ids[e], b = ids[(e + 1) % 3]
      const key = a < b ? `${a},${b}` : `${b},${a}`
      const previous = edges.get(key) ?? { uses: 0, balance: 0 }
      edges.set(key, { uses: previous.uses + 1, balance: previous.balance + (a < b ? 1 : -1) })
    }
  }
  // Touching closed shells (the example toe clamps) can share an edge four
  // times. Their directed boundaries cancel; rejecting them as open discards
  // a usable conservative enclosure. Extra uses must cancel exactly, while
  // the existing two-use closure rule remains valid regardless of winding.
  if ([...edges.values()].some(({ uses, balance }) => uses !== 2 && balance !== 0)) return null
  if (clip && Object.values(clip).every(Number.isFinite) && clip.minX <= maxX && clip.maxX >= minX && clip.minY <= maxY && clip.maxY >= minY) {
    minX = Math.max(minX, clip.minX); maxX = Math.min(maxX, clip.maxX)
    minY = Math.max(minY, clip.minY); maxY = Math.min(maxY, clip.maxY)
  }
  const width = maxX - minX, height = maxY - minY
  if (!Number.isFinite(width * height)) return null
  let cell = Math.max(requestedCellMm, Math.sqrt(width * height / maxColumns), width / maxColumns, height / maxColumns)
  let nx = Math.max(1, Math.ceil(width / cell)), ny = Math.max(1, Math.ceil(height / cell))
  // Ceilings may exceed the requested memory bound even after area scaling.
  while (nx * ny > maxColumns) {
    cell *= 1.01
    nx = Math.max(1, Math.ceil(width / cell)); ny = Math.max(1, Math.ceil(height / cell))
  }
  const columns = nx * ny
  const triangles: ClearSpaceTriangle[] = []
  const bottoms = new Float64Array(columns).fill(Infinity)
  const tops = new Float64Array(columns).fill(-Infinity)
  const epsilon = Math.max(1e-9, magnitude * Number.EPSILON * 32)
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3
    const xs = [positions[a], positions[b], positions[c]]
    const ys = [positions[a + 1], positions[b + 1], positions[c + 1]]
    const bottom = Math.min(positions[a + 2], positions[b + 2], positions[c + 2])
    const top = Math.max(positions[a + 2], positions[b + 2], positions[c + 2])
    triangles.push({ xs, ys, bottom, top })
    const i0 = Math.max(0, Math.floor((Math.min(...xs) - minX - epsilon) / cell))
    const i1 = Math.min(nx - 1, Math.floor((Math.max(...xs) - minX + epsilon) / cell))
    const j0 = Math.max(0, Math.floor((Math.min(...ys) - minY - epsilon) / cell))
    const j1 = Math.min(ny - 1, Math.floor((Math.max(...ys) - minY + epsilon) / cell))
    const half = cell / 2 + epsilon
    for (let j = j0; j <= j1; j++) {
      const y = minY + (j + 0.5) * cell
      const y0 = ys[0] - y, y1 = ys[1] - y, y2 = ys[2] - y
      for (let i = i0; i <= i1; i++) {
        const column = j * nx + i
        const x = minX + (i + 0.5) * cell
        const x0 = xs[0] - x, x1 = xs[1] - x, x2 = xs[2] - x
        // Keep the original cell-local arithmetic and normalized axes, including
        // degenerate projections. Scalar tests avoid arrays and closures for
        // every triangle/cell pair; row-local Y coordinates are reused.
        if (clearSpaceAxisSeparated(1, 0, x0, y0, x1, y1, x2, y2, half) ||
            clearSpaceAxisSeparated(0, 1, x0, y0, x1, y1, x2, y2, half)) continue
        let separated = false
        for (let k = 0; k < 3; k++) {
          const dx = k === 0 ? x1 - x0 : k === 1 ? x2 - x1 : x0 - x2
          const dy = k === 0 ? y1 - y0 : k === 1 ? y2 - y1 : y0 - y2
          const length = Math.hypot(dx, dy)
          if (length > 0 && clearSpaceAxisSeparated(-dy / length, dx / length, x0, y0, x1, y1, x2, y2, half)) {
            separated = true
            break
          }
        }
        if (separated) continue
        bottoms[column] = Math.min(bottoms[column], bottom)
        tops[column] = Math.max(tops[column], top)
      }
    }
  }
  const spanStart = new Uint32Array(columns + 1)
  for (let column = 0; column < columns; column++) {
    spanStart[column + 1] = spanStart[column] + (tops[column] >= bottoms[column] ? 2 : 0)
  }
  const spanZ = new Float64Array(spanStart[columns])
  for (let column = 0; column < columns; column++) {
    if (spanStart[column + 1] === spanStart[column]) continue
    spanZ[spanStart[column]] = bottoms[column]
    spanZ[spanStart[column] + 1] = tops[column]
  }
  const result = { originX: minX, originY: minY, cell, nx, ny, spanStart, spanZ }
  clearSpaceColumnTriangles.set(result, { triangles, coordinateMagnitude: magnitude })
  return result
}

/** Same separating-axis arithmetic as the enclosure rasterizer, without a
 * temporary projection array in its innermost loop. */
function clearSpaceAxisSeparated(
  ax: number, ay: number,
  x0: number, y0: number, x1: number, y1: number, x2: number, y2: number,
  half: number,
): boolean {
  const extent = half * (Math.abs(ax) + Math.abs(ay))
  const p0 = x0 * ax + y0 * ay, p1 = x1 * ax + y1 * ay, p2 = x2 * ax + y2 * ay
  return Math.min(p0, p1, p2) > extent || Math.max(p0, p1, p2) < -extent
}

/** Re-enclose a rejected part leaf using the original closed mesh. This only
 * removes empty enclosure space; no mesh material or cutting permission is
 * inferred from prior stock removal. Fixtures keep their ordinary strict query. */
function clearSpacePartLeafDisjoint(columns: SolidColumns, x: number, y: number, width: number,
  low: number, high: number, supportPlane?: number): boolean {
  const source = clearSpaceColumnTriangles.get(columns)
  if (!source) return false
  const { triangles, coordinateMagnitude } = source
  const centreX = x + width / 2, centreY = y + width / 2
  const half = width / 2 + CONTACT_BIAS_MM + 256 * Number.EPSILON * Math.max(coordinateMagnitude, Math.abs(x), Math.abs(y), width)
  let bottom = Infinity, top = -Infinity
  for (const triangle of triangles) {
    const { xs, ys } = triangle
    const x0 = xs[0] - centreX, x1 = xs[1] - centreX, x2 = xs[2] - centreX
    const y0 = ys[0] - centreY, y1 = ys[1] - centreY, y2 = ys[2] - centreY
    if (clearSpaceAxisSeparated(1, 0, x0, y0, x1, y1, x2, y2, half) ||
        clearSpaceAxisSeparated(0, 1, x0, y0, x1, y1, x2, y2, half)) continue
    let separated = false
    for (let k = 0; k < 3; k++) {
      const next = (k + 1) % 3, dx = xs[next] - xs[k], dy = ys[next] - ys[k]
      const length = Math.hypot(dx, dy)
      if (length > 0 && clearSpaceAxisSeparated(-dy / length, dx / length, x0, y0, x1, y1, x2, y2, half)) {
        separated = true
        break
      }
    }
    if (separated) continue
    bottom = Math.min(bottom, triangle.bottom)
    top = Math.max(top, triangle.top)
  }
  // The closed mesh's complete projected boundary encloses every solid span,
  // including stacked bodies and vertical faces. Uncertain overlap is retained.
  return top < bottom || bottom > high || top < low || (supportPlane !== undefined && top <= supportPlane)
}

interface HeadBand {
  bottom: number
  top: number
  radius: number
}

/**
 * WO-1813. A cutting-head profile compiled once for all reach samples in one
 * trim. Monotone profiles can use two exact lower-bound searches: first for a
 * radius that passes the existing strict radial comparison, then for a band
 * top that passes the existing strict Z comparison. Profiles whose radius or
 * axial order is not proved monotone keep the original scan.
 */
interface HeadBandIndex {
  readonly bands: readonly HeadBand[]
  readonly maxRadius: number
  /** WO-1975: radii never narrow before `peak` and never widen after it, and
   *  bands are ordered tip-up - a ball or lollipop as well as a cone or flat. The
   *  bands wider than any distance are then one contiguous run around the peak. */
  readonly monotone: boolean
  /** Index of the first widest band. */
  readonly peak: number
}

function indexHeadBands(bands: readonly HeadBand[]): HeadBandIndex {
  let maxRadius = 0
  let peak = 0
  let monotone = true
  let narrowing = false
  for (let i = 0; i < bands.length; i++) {
    const band = bands[i]
    if (band.radius > maxRadius) {
      maxRadius = band.radius
      peak = i
    }
    if (i > 0) {
      const previous = bands[i - 1]
      if (band.bottom < previous.bottom || band.top < previous.top) monotone = false
      if (band.radius < previous.radius) narrowing = true
      else if (band.radius > previous.radius && narrowing) monotone = false
    }
  }
  return { bands, maxRadius, monotone, peak }
}

/** WO-2930: column cells the reach trim's scans (`partHitsCylinder`, `partHitsHead`,
 *  `stockHitsCylinder`) have visited since the last reset. A deterministic measure of the
 *  trim's work, read by the profile test; wall time is not. */
let columnCellsVisited = 0
export function reachColumnScanStats(): { cellsVisited: number } {
  return { cellsVisited: columnCellsVisited }
}
export function resetReachColumnScanStats(): void {
  columnCellsVisited = 0
}

/**
 * WO-2930. A coarse grid over a column grid: per tile of TILE_CELLS x TILE_CELLS cells,
 * the highest solid top (part / fixture span tops, or stock column tops) in it, or
 * -Infinity where the tile is all air. Every scan below asks only "is some top above
 * this floor?" (`spanZ[k + 1] > z0`, `> bottom`, `top > zBottom`) of each cell, so a
 * tile whose highest top is <= that floor holds no cell that can answer yes and is
 * skipped. The boolean is the same as the full scan's; only the visits change. The
 * reach trim makes one per grid per trim (`columnTiles`, default on); a tile is measured
 * the first time a scan reaches it, so a trim pays only for the tiles it touches.
 */
interface ColumnTiles {
  readonly tnx: number
  /** Highest top per tile; NaN until the first scan that reaches the tile measures it. */
  readonly maxTop: Float64Array
  /** Measure tile (ti, tj) into maxTop. */
  readonly measure: (ti: number, tj: number) => number
}
const TILE_CELLS = 8

function lazyTiles(nx: number, ny: number, topOfTile: (i0: number, i1: number, j0: number, j1: number) => number): ColumnTiles {
  const tnx = Math.ceil(nx / TILE_CELLS)
  const maxTop = new Float64Array(tnx * Math.ceil(ny / TILE_CELLS)).fill(Number.NaN)
  const measure = (ti: number, tj: number): number => {
    const i0 = ti * TILE_CELLS, j0 = tj * TILE_CELLS
    const top = topOfTile(i0, Math.min(nx - 1, i0 + TILE_CELLS - 1), j0, Math.min(ny - 1, j0 + TILE_CELLS - 1))
    maxTop[tj * tnx + ti] = top
    return top
  }
  return { tnx, maxTop, measure }
}

function buildColumnTiles(columns: SolidColumns): ColumnTiles {
  const { nx, ny, spanStart, spanZ } = columns
  return lazyTiles(nx, ny, (i0, i1, j0, j1) => {
    let top = Number.NEGATIVE_INFINITY
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        columnCellsVisited++
        const column = j * nx + i
        for (let k = spanStart[column]; k < spanStart[column + 1]; k += 2) {
          if (spanZ[k + 1] > top) top = spanZ[k + 1]
        }
      }
    }
    return top
  })
}

function buildStockTiles(stock: StockState): ColumnTiles {
  const { nx, ny, topZ } = stock
  return lazyTiles(nx, ny, (i0, i1, j0, j1) => {
    let top = Number.NEGATIVE_INFINITY
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        columnCellsVisited++
        if (topZ[j * nx + i] > top) top = topZ[j * nx + i]
      }
    }
    return top
  })
}

/** Cell scan over rows j0..j1 and columns i0..i1, true at the first cell that answers yes. */
type CellScan = (j0: number, j1: number, i0: number, i1: number) => boolean

/** Run `scan` over the cell window, tile by tile, skipping tiles whose highest top is
 *  <= `floor`; without tiles, over the whole window at once (the plain scan). */
function scanLiveTiles(
  tiles: ColumnTiles | null | undefined, floor: number,
  j0: number, j1: number, i0: number, i1: number, scan: CellScan,
  windowFloor?: (j0: number, j1: number, i0: number, i1: number) => number,
): boolean {
  if (!tiles) return scan(j0, j1, i0, i1)
  if (j0 > j1 || i0 > i1) return false
  const { tnx, maxTop, measure } = tiles
  const tj1 = Math.floor(j1 / TILE_CELLS), ti0 = Math.floor(i0 / TILE_CELLS), ti1 = Math.floor(i1 / TILE_CELLS)
  for (let tj = Math.floor(j0 / TILE_CELLS); tj <= tj1; tj++) {
    for (let ti = ti0; ti <= ti1; ti++) {
      let top = maxTop[tj * tnx + ti]
      if (Number.isNaN(top)) top = measure(ti, tj)
      if (top <= floor) continue
      const ja = Math.max(j0, tj * TILE_CELLS), jb = Math.min(j1, tj * TILE_CELLS + TILE_CELLS - 1)
      const ia = Math.max(i0, ti * TILE_CELLS), ib = Math.min(i1, ti * TILE_CELLS + TILE_CELLS - 1)
      // WO-3: a floor that holds for every cell of this window only (see partHitsHead).
      if (windowFloor && top <= windowFloor(ja, jb, ia, ib)) continue
      if (scan(ja, jb, ia, ib)) return true
    }
  }
  return false
}

/** Whether any part column under a disc of `radius` holds solid between z0 and z1. */
function partHitsCylinder(
  part: SolidColumns, x: number, y: number, radius: number, z0: number, z1: number, tiles?: ColumnTiles | null,
): boolean {
  const { originX, originY, cell, nx, ny, spanStart, spanZ } = part
  const i0 = Math.max(0, Math.ceil((x - radius - originX) / cell - 0.5))
  const i1 = Math.min(nx - 1, Math.floor((x + radius - originX) / cell - 0.5))
  const j0 = Math.max(0, Math.ceil((y - radius - originY) / cell - 0.5))
  const j1 = Math.min(ny - 1, Math.floor((y + radius - originY) / cell - 0.5))
  const r2 = radius * radius
  return scanLiveTiles(tiles, z0, j0, j1, i0, i1, (ja, jb, ia, ib) => {
    for (let j = ja; j <= jb; j++) {
      const dy = originY + (j + 0.5) * cell - y
      if (dy * dy > r2) continue
      for (let i = ia; i <= ib; i++) {
        columnCellsVisited++
        const column = j * nx + i
        const end = spanStart[column + 1]
        if (spanStart[column] === end) continue
        const dx = originX + (i + 0.5) * cell - x
        if (dx * dx + dy * dy > r2) continue
        for (let k = spanStart[column]; k < end; k += 2) {
          if (spanZ[k] < z1 && spanZ[k + 1] > z0) return true
        }
      }
    }
    return false
  })
}

/**
 * WO-1577. The highest solid top under a disc of `radius`, or -Infinity where
 * every column in reach is air. Spans are stored sorted, so a column's last
 * entry is its highest top - an overhanging clamp nose included.
 */
function highestSpanTop(columns: SolidColumns, x: number, y: number, radius: number): number {
  const { originX, originY, cell, nx, ny, spanStart, spanZ } = columns
  const i0 = Math.max(0, Math.ceil((x - radius - originX) / cell - 0.5))
  const i1 = Math.min(nx - 1, Math.floor((x + radius - originX) / cell - 0.5))
  const j0 = Math.max(0, Math.ceil((y - radius - originY) / cell - 0.5))
  const j1 = Math.min(ny - 1, Math.floor((y + radius - originY) / cell - 0.5))
  const r2 = radius * radius
  let top = Number.NEGATIVE_INFINITY
  for (let j = j0; j <= j1; j++) {
    const dy = originY + (j + 0.5) * cell - y
    if (dy * dy > r2) continue
    for (let i = i0; i <= i1; i++) {
      const column = j * nx + i
      const end = spanStart[column + 1]
      if (spanStart[column] === end) continue
      const dx = originX + (i + 0.5) * cell - x
      if (dx * dx + dy * dy > r2) continue
      if (spanZ[end - 1] > top) top = spanZ[end - 1]
    }
  }
  return top
}

/** WO-1577. The highest solid top anywhere in an XY window, or -Infinity for air. */
function highestSpanTopInWindow(
  columns: SolidColumns, minX: number, minY: number, maxX: number, maxY: number,
): number {
  const { originX, originY, cell, nx, ny, spanStart, spanZ } = columns
  const i0 = Math.max(0, Math.ceil((minX - originX) / cell - 0.5))
  const i1 = Math.min(nx - 1, Math.floor((maxX - originX) / cell - 0.5))
  const j0 = Math.max(0, Math.ceil((minY - originY) / cell - 0.5))
  const j1 = Math.min(ny - 1, Math.floor((maxY - originY) / cell - 0.5))
  let top = Number.NEGATIVE_INFINITY
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const column = j * nx + i
      const end = spanStart[column + 1]
      if (spanStart[column] === end) continue
      if (spanZ[end - 1] > top) top = spanZ[end - 1]
    }
  }
  return top
}

/**
 * WO-1577. The lowest tool-tip Z at which a disc of `radius` standing at (x, y)
 * keeps `allowanceMm` from every piece of workholding under it, or -Infinity
 * where nothing stands there.
 *
 * This is the whole arithmetic of going OVER a jaw rather than through it, and
 * it is short because everything on the assembly sits at the tip or above it:
 * put the tip above the highest thing in the way plus the allowance and the
 * neck, shank and holder are above that again. `cam3d`'s stay-down links use it
 * with the cutter's own radius; `trimToolpathToAssemblyReach` applies the same
 * rule per component so a wide holder 40 mm up does not lift a link it clears.
 */
export function workholdingClearTipZ(
  workholding: readonly SolidColumns[],
  x: number,
  y: number,
  radius: number,
  allowanceMm: number,
): number {
  let need = Number.NEGATIVE_INFINITY
  for (const fixture of workholding) {
    const top = highestSpanTop(fixture, x, y, radius + allowanceMm + fixture.cell * Math.SQRT1_2)
    if (top > Number.NEGATIVE_INFINITY) need = Math.max(need, top + allowanceMm + RAISE_MARGIN_MM)
  }
  return need
}

/** Whether the revolved cutting head, translated to world Z, enters the part. */
function partHitsHead(
  part: SolidColumns,
  x: number,
  y: number,
  index: HeadBandIndex,
  z: number,
  lift: number,
  bottomOffset: number,
  tiles?: ColumnTiles | null,
): boolean {
  const { bands, maxRadius } = index
  const { originX, originY, cell, nx, ny, spanStart, spanZ } = part
  const i0 = Math.max(0, Math.ceil((x - maxRadius - originX) / cell - 0.5))
  const i1 = Math.min(nx - 1, Math.floor((x + maxRadius - originX) / cell - 0.5))
  const j0 = Math.max(0, Math.ceil((y - maxRadius - originY) / cell - 0.5))
  const j1 = Math.min(ny - 1, Math.floor((y + maxRadius - originY) / cell - 0.5))
  // Every route below answers yes only for a span top above some band's bottom,
  // z + band.bottom + bottomOffset; a tile topping out at or below the lowest is skipped.
  let floor = Number.POSITIVE_INFINITY
  let ceiling=Number.NEGATIVE_INFINITY
  if (tiles) for (const band of bands) {
    floor=Math.min(floor,z+band.bottom+bottomOffset)
    ceiling=Math.max(ceiling,z+lift+band.top)
  }
  const axialBounds=tiles && Number.isFinite(floor) && Number.isFinite(ceiling)
  // WO-3. On a monotone head (radii widen to the peak, bands ordered tip-up) a cell at
  // distance d can only meet a band wider than d, and the first such band has the lowest
  // bottom of them all. Every cell of a window is at least the window's nearest centre
  // away, so that band's bottom is a floor for the whole window: a tile under it at that
  // distance holds no cell that can answer yes. The answer is the full scan's.
  const windowFloor = tiles && index.monotone && bands.length > 0
    ? (ja: number, jb: number, ia: number, ib: number): number => {
      const x0 = originX + (ia + 0.5) * cell, x1 = originX + (ib + 0.5) * cell
      const y0 = originY + (ja + 0.5) * cell, y1 = originY + (jb + 0.5) * cell
      const dx = x < x0 ? x0 - x : x > x1 ? x - x1 : 0
      const dy = y < y0 ? y0 - y : y > y1 ? y - y1 : 0
      // Below every rounding of the per-cell distance and its strict radial test.
      const near = Math.sqrt(dx * dx + dy * dy) * (1 - 1e-9) - 1e-9
      if (!Number.isFinite(near)) return Number.NEGATIVE_INFINITY
      const { peak } = index
      if (!(bands[peak].radius > near)) return Number.POSITIVE_INFINITY
      let lo = 0, hi = peak
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (bands[mid].radius > near) hi = mid
        else lo = mid + 1
      }
      return z + bands[lo].bottom + bottomOffset
    }
    : undefined
  return scanLiveTiles(tiles, floor, j0, j1, i0, i1, (ja, jb, ia, ib) => {
    for (let j = ja; j <= jb; j++) {
      const dy = originY + (j + 0.5) * cell - y
      for (let i = ia; i <= ib; i++) {
        columnCellsVisited++
        const column = j * nx + i
        const end = spanStart[column + 1]
        if (spanStart[column] === end) continue
        if(axialBounds && (spanZ[end-1]<=floor || spanZ[spanStart[column]]>=ceiling))continue
        const dx = originX + (i + 0.5) * cell - x
        const distance2=tiles ? dx*dx+dy*dy : NaN
        const approximate=distance2>=1e-300 && Number.isFinite(distance2)
        const d=approximate ? Math.sqrt(distance2) : Math.hypot(dx,dy)
        const error=approximate ? 32*Number.EPSILON*d : 0
        if(d>maxRadius+error)continue

        if (bands.length === 1) {
          // Flat and cylindrical cutting heads have one band. Avoid both binary
          // searches in this common roughing case while retaining the old loop's
          // arithmetic and strict contact policy.
          const band = bands[0]
          if (radiusAtMostDistance(band.radius,d,error,dx,dy)) continue
          const bottom = z + band.bottom + bottomOffset
          const top = z + lift + band.top
          for (let k = spanStart[column]; k < end; k += 2) {
            if (spanZ[k] < top && spanZ[k + 1] > bottom) return true
          }
          continue
        }

        if (!index.monotone) {
          // Exact fallback for lollipop, dovetail, thread and any future profile
          // whose radii narrow or whose axial bands are not ordered tip-up.
          for (const band of bands) {
            if (radiusAtMostDistance(band.radius,d,error,dx,dy)) continue
            const bottom = z + band.bottom + bottomOffset
            const top = z + lift + band.top
            for (let k = spanStart[column]; k < end; k += 2) {
              if (spanZ[k] < top && spanZ[k + 1] > bottom) return true
            }
          }
          continue
        }

        // First band with radius > d, searched up to the peak. This is the same
        // strict comparison as the scan above; plateaus and exact/ULP-neighbor
        // contacts keep their verdict.
        const { peak } = index
        if (radiusAtMostDistance(bands[peak].radius,d,error,dx,dy)) continue
        let radialLo = 0
        let radialHi = peak
        while (radialLo < radialHi) {
          const mid = (radialLo + radialHi) >>> 1
          if (radiusAtMostDistance(bands[mid].radius,d,error,dx,dy)) radialLo = mid + 1
          else radialHi = mid
        }
        // WO-1975: past the peak the head narrows again (a ball above its
        // equator); the eligible run ends at the first band there with radius <= d.
        let eligibleEnd = peak + 1
        let narrowHi = bands.length
        while (eligibleEnd < narrowHi) {
          const mid = (eligibleEnd + narrowHi) >>> 1
          if (radiusAtMostDistance(bands[mid].radius,d,error,dx,dy)) narrowHi = mid
          else eligibleEnd = mid + 1
        }

        for (let k = spanStart[column]; k < end; k += 2) {
          // Among the radially eligible run, find the first band whose top is
          // strictly above this span's bottom. If that band's bottom is below the
          // span top, it overlaps. Otherwise every later bottom is higher and no
          // band can overlap. This remains exact when bottomOffset > lift leaves
          // axial gaps between adjacent bands; the gaps are never unioned.
          let axialLo = radialLo
          let axialHi = eligibleEnd
          while (axialLo < axialHi) {
            const mid = (axialLo + axialHi) >>> 1
            const top = z + lift + bands[mid].top
            if (spanZ[k] < top) axialHi = mid
            else axialLo = mid + 1
          }
          if (axialLo === eligibleEnd) continue
          const bottom = z + bands[axialLo].bottom + bottomOffset
          if (spanZ[k + 1] > bottom) return true
        }
      }
    }
    return false
  }, windowFloor)
}

/** P1-126: float32 rounding of a stored column top - a top within this of the Chamfer's
 *  face is the face. Rounding only: no quality margin waives a wall or a floor. */
const STORED_TOP_EPS_MM = 1e-4

/** Widest the cutting head gets from its tip up to `h` above it (the profile is
 *  piecewise linear; a head that narrows again keeps its widest). */
function headRadiusUpTo(profile: ReturnType<typeof buildToolProfile>, h: number): number {
  const { vertices, cuttingMaxZ } = profile
  const top = Math.min(h, cuttingMaxZ)
  let widest = 0
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i]
    if (a.z > top + 1e-12) {
      const b = vertices[i - 1]
      if (b && a.z > b.z) widest = Math.max(widest, b.r + (a.r - b.r) * ((top - b.z) / (a.z - b.z)))
      break
    }
    widest = Math.max(widest, a.r)
  }
  return widest
}

interface ChamferHead {
  faceZ: number; levelZ: number; leftoverMm: number; profile: ReturnType<typeof buildToolProfile>
  /** LATER-78: the highest Z the job keeps in stock column `index` (+Infinity = all of it),
   *  from the earlier Pockets' cleared regions. Absent: every column is kept as left. */
  keptTop?: (index: number) => number
}

/** LATER-78: the part model of a 2D job, read per stock column (cell centre) and cached. */
function keptTopReader(stock: StockState, regions: readonly CutRegion[] | undefined): ((index: number) => number) | undefined {
  if (!regions || regions.length === 0) return undefined
  const cache = new Map<number, number>()
  const cell = stock.resolutionMm
  return index => {
    let kept = cache.get(index)
    if (kept === undefined) {
      const i = index % stock.nx, j = (index - i) / stock.nx
      kept = keptTopAt(regions, stock.bounds.minX + (i + 0.5) * cell, stock.bounds.minY + (j + 0.5) * cell)
      cache.set(index, kept)
    }
    return kept
  }
}

/** P1-126: the lowest material at or above the face within `bandRadius` of the cutting
 *  path (moves below the face, arcs followed), over the whole cut: the level a layer
 *  over the entire edge stands at. The face itself when the edge is bare anywhere. */
function chamferLevel(
  stock: StockState, moves: readonly ToolpathMove[], faceZ: number, bandRadius: number,
): number {
  const cell = stock.resolutionMm
  const { minX, minY } = stock.bounds
  const atFace = faceZ - STORED_TOP_EPS_MM
  let level = Number.POSITIVE_INFINITY
  const at = (x: number, y: number) => {
    const i0 = Math.max(0, Math.ceil((x - bandRadius - minX) / cell - 0.5))
    const i1 = Math.min(stock.nx - 1, Math.floor((x + bandRadius - minX) / cell - 0.5))
    const j0 = Math.max(0, Math.ceil((y - bandRadius - minY) / cell - 0.5))
    const j1 = Math.min(stock.ny - 1, Math.floor((y + bandRadius - minY) / cell - 0.5))
    for (let j = j0; j <= j1; j++) {
      const dy = minY + (j + 0.5) * cell - y
      for (let i = i0; i <= i1; i++) {
        if (Math.hypot(minX + (i + 0.5) * cell - x, dy) >= bandRadius) continue
        const top = stock.topZ[j * stock.nx + i]
        if (top >= atFace && top < level) level = top
      }
    }
  }
  const step = Math.max(cell / 2, 1e-3)
  for (let k = 1; k < moves.length && bandRadius > 0 && level > atFace + STORED_TOP_EPS_MM; k++) {
    const a = moves[k - 1], b = moves[k]
    if (b.type === 'rapid' || !(Math.max(a.z, b.z) < faceZ)) continue
    const arc = (b.type === 'arc_cw' || b.type === 'arc_ccw') && b.cx !== undefined && b.cy !== undefined
    if (arc) {
      const r = Math.hypot(a.x - b.cx!, a.y - b.cy!)
      const a0 = Math.atan2(a.y - b.cy!, a.x - b.cx!)
      let sweep = Math.atan2(b.y - b.cy!, b.x - b.cx!) - a0
      if (b.type === 'arc_ccw' && sweep <= 0) sweep += 2 * Math.PI
      if (b.type === 'arc_cw' && sweep >= 0) sweep -= 2 * Math.PI
      const n = Math.max(1, Math.ceil(Math.abs(sweep) * r / step))
      for (let t = 0; t <= n; t++) at(b.cx! + r * Math.cos(a0 + sweep * t / n), b.cy! + r * Math.sin(a0 + sweep * t / n))
    } else {
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step))
      for (let t = 0; t <= n; t++) at(a.x + (b.x - a.x) * t / n, a.y + (b.y - a.y) * t / n)
    }
  }
  return Number.isFinite(level) ? level : faceZ
}

/**
 * P1-126: whether the cutting head, tip at (x, y, z), comes within `allowance` of
 * stock the Chamfer must not cut. A column at distance d topping out at `top` meets
 * the head where the head, up to `top + allowance` above the tip's Z, is wider than
 * d - allowance.
 *
 * Which stock counts. Material at the face is the edge being chamfered. Stock over
 * the face is the Chamfer's to cut only when it is a layer over the WHOLE edge:
 * `head.levelZ` is the lowest material at or above the face anywhere along the cut
 * (`chamferLevel`), capped at the Chamfer's own depth (width + tip offset) over the
 * face. A leftover over the whole top raises it; anything standing higher than it
 * counts - a wall beside the cut, however low, thin or close to the edge, and an
 * uncleared strip in front of one, which stands as high as the wall and is no proof
 * the wall is waste. So does any column topping out below the face: a finished floor
 * or step beside the edge (the owner 11-25: "it can hit a wall next to it or it can hit
 * the floor below it"). The only tolerance is float rounding of the stored tops.
 *
 * LATER-78: stock an earlier Pocket set out to remove is not a wall. Where the job's
 * part model (`head.keptTop`, the earlier Pockets' cleared regions) keeps a column only
 * up to a floor, the column counts at that floor - the face or below it, so a Pocket's
 * corner leftovers over the face are cut through while the floor rule still keeps the
 * cutter off the part under them. Only waste the Chamfer's own depth (width + tip
 * offset) can take counts so: a taller leftover still stops the cut, as before.
 */
function stockHitsHeadAbove(
  stock: StockState, x: number, y: number, z: number,
  head: ChamferHead, allowance: number, slack: number, tiles?: ColumnTiles | null,
): 'wall' | 'floor' | null {
  const reach = headRadiusUpTo(head.profile, Number.POSITIVE_INFINITY) + allowance + slack
  if (!(reach > 0)) return null
  const cell = stock.resolutionMm
  const { minX, minY } = stock.bounds
  const window = (r: number) => [
    Math.max(0, Math.ceil((x - r - minX) / cell - 0.5)), Math.min(stock.nx - 1, Math.floor((x + r - minX) / cell - 0.5)),
    Math.max(0, Math.ceil((y - r - minY) / cell - 0.5)), Math.min(stock.ny - 1, Math.floor((y + r - minY) / cell - 0.5)),
  ] as const
  const atFace = head.faceZ - STORED_TOP_EPS_MM
  const above = head.faceZ + Math.min(Math.max(0, head.levelZ - head.faceZ), head.leftoverMm) + STORED_TOP_EPS_MM
  const wasteCeiling = head.faceZ + head.leftoverMm + STORED_TOP_EPS_MM
  const [i0, i1, j0, j1] = window(reach)
  const near = (dx: number, dy: number, top: number) =>
    Math.hypot(dx, dy) < headRadiusUpTo(head.profile, top + allowance - z) + allowance + slack
  // P7 (tip offset): which side was met, so the Chamfer can say it and pick a clear offset.
  let met: 'wall' | 'floor' | null = null
  scanLiveTiles(tiles, Math.max(stock.bottomZ, z - allowance), j0, j1, i0, i1, (ja, jb, ia, ib) => {
    for (let j = ja; j <= jb; j++) {
      const dy = minY + (j + 0.5) * cell - y
      for (let i = ia; i <= ib; i++) {
        columnCellsVisited++
        const index = j * stock.nx + i
        let top = stock.topZ[index]
        if (!(top > stock.bottomZ) || !(top > z - allowance)) continue
        if (top > above && head.keptTop && top <= wasteCeiling) {
          top = Math.min(top, head.keptTop(index))
          if (!(top > z - allowance)) continue
        }
        const wall = top > above
        if (!wall && !(top < atFace)) continue
        if (near(minX + (i + 0.5) * cell - x, dy, top)) { met = wall ? 'wall' : 'floor'; return true }
      }
    }
    return false
  })
  return met
}

/** Whether remaining stock (material from the column bottom to its top) lies
 *  under a disc of `radius` above zBottom. */
function stockHitsCylinder(
  stock: StockState, x: number, y: number, radius: number, zBottom: number, tiles?: ColumnTiles | null,
): boolean {
  const cell = stock.resolutionMm
  const { minX, minY } = stock.bounds
  const i0 = Math.max(0, Math.ceil((x - radius - minX) / cell - 0.5))
  const i1 = Math.min(stock.nx - 1, Math.floor((x + radius - minX) / cell - 0.5))
  const j0 = Math.max(0, Math.ceil((y - radius - minY) / cell - 0.5))
  const j1 = Math.min(stock.ny - 1, Math.floor((y + radius - minY) / cell - 0.5))
  const r2 = radius * radius
  // A top answers yes only above both the stock bottom and zBottom.
  return scanLiveTiles(tiles, Math.max(stock.bottomZ, zBottom), j0, j1, i0, i1, (ja, jb, ia, ib) => {
    for (let j = ja; j <= jb; j++) {
      const dy = minY + (j + 0.5) * cell - y
      if (dy * dy > r2) continue
      for (let i = ia; i <= ib; i++) {
        columnCellsVisited++
        const dx = minX + (i + 0.5) * cell - x
        if (dx * dx + dy * dy > r2) continue
        const top = stock.topZ[j * stock.nx + i]
        if (top > stock.bottomZ && top > zBottom) return true
      }
    }
    return false
  })
}

export type ReachComponent = ClearanceComponent | 'cutter'
export type ReachObstacle = 'part' | 'stock' | 'workholding'

export interface ReachBlocker {
  /** 'cutter' = the cutting head itself would cut into the part, or come within
   *  the allowance of the workholding. */
  readonly component: ReachComponent
  readonly obstacle: ReachObstacle
  /** P7 (Chamfer tip offset): the cutting head met stock standing beside the edge
   *  ('wall', above its top face) or a lower floor ('floor'). Absent for every other stop. */
  readonly side?: 'wall' | 'floor'
}

export interface ReachPoint {
  readonly x: number
  readonly y: number
  readonly z: number
}

export interface ReachStop {
  /** The last position that keeps the allowance, or absent when the path could
   *  not be reached from its very start. */
  readonly stoppedAt?: ReachPoint
  /** Where cutting picks up again; absent when nothing after the stop is reachable. */
  readonly resumedAt?: ReachPoint
  /** What would rub first past the stop. */
  readonly blocker: ReachBlocker
  /** Feed path length (mm) between the stop and the resume that was not cut. */
  readonly uncutMm: number
}

export interface ToolReachCheck {
  readonly operatorPlunge?: boolean
  /**
   * Spec S1: drops the visits the trim left with nothing to cut (the gate's
   * dropEmptyReachVisits). It runs inside the trim because a dropped visit's entry ramp
   * removed stock that a later kept travel was proved against: whatever it drops, every
   * kept travel is proved again on the moves that are left. Returns its input when it
   * drops nothing.
   */
  readonly dropEmptyVisits?: (moves: readonly ToolpathMove[]) => readonly ToolpathMove[]
  readonly moves: readonly ToolpathMove[]
  readonly tool: Tool
  /** Operation-resolved rate for the vertical re-entry inserted by the trim. */
  readonly plungeRate?: number
  readonly holder?: ToolHolder
  /** The part, as column spans. Absent = only the stock is checked. */
  readonly part?: SolidColumns | null
  /** Material present while this operation runs. Absent = no stock check. */
  readonly stock?: StockState
  /** WO-1575. Vises, jaws and clamps as column spans (an overhanging clamp nose
   *  is a second span over the same column). Every component of the tool - the
   *  cutter included - keeps the allowance from them. Absent or empty = none. */
  readonly workholding?: readonly SolidColumns[]
  /** Radial and axial clearance kept between neck/shank/holder and the part or
   *  stock, and between every component and the workholding. */
  readonly allowanceMm: number
  /** WO-2930: skip column tiles whose highest top cannot reach the tested band. The
   *  answer is the same either way; false runs the plain full scan. Default true. */
  readonly columnTiles?: boolean
  /** P1-126 (Chamfer): `stock` standing above this Z is not this cut's to remove, so the
   *  cutting head itself keeps the allowance from it, like the shank does. A V-bit wider
   *  than its shank would otherwise cut its cone into a wall above the chamfer face.
   *  Absent = the head is never checked against the stock (every other operation). */
  readonly cutterStockAboveZ?: number
  /** P1-126: how far below that face the Chamfer cuts (width + tip offset). The head's
   *  width at the face from there is the Chamfer's own band: stock in it is its to cut. */
  readonly cutterStockBandDepthMm?: number
  /** LATER-78: the regions earlier Pockets cleared, with their floors - the part model of
   *  a 2D job. Stock over a floor inside one is waste, not a wall (stockHitsHeadAbove). */
  readonly cutterStockCutRegions?: readonly CutRegion[]
}

/**
 * WO-1577. A non-cutting move that was raised so it passes OVER the workholding
 * instead of through it: a rapid between features, a link, or the trim's own
 * retract / re-entry between two stretches of cut.
 */
export interface RaisedTraverse {
  /** Where the raised link leaves. */
  readonly from: ReachPoint
  /** Where it lands. */
  readonly to: ReachPoint
  /** Tool tip Z the raised link travels across at, mm. */
  readonly travelZ: number
  /** Highest workholding under that link, mm - `travelZ` clears it by the allowance. */
  readonly overTopZ: number
  /** True for a link this function emitted itself (a retract / re-entry around a
   *  trimmed stretch), false for a move that was already in the program. */
  readonly link: boolean
}

export interface ToolReachResult {
  /** The original moves when nothing had to be trimmed; otherwise the trimmed path. */
  readonly moves: readonly ToolpathMove[]
  readonly trimmed: boolean
  readonly stops: readonly ReachStop[]
  /** WO-1577: every non-cutting move raised to clear the workholding. */
  readonly raised: readonly RaisedTraverse[]
  readonly shankStatus: HolderClearanceReport['shankStatus']
  readonly holderStatus: HolderClearanceReport['holderStatus']
  readonly warnings: readonly string[]
}

interface PathPosition extends ReachPoint {
  /** Index into the sampled path; the position lies on the segment ending there. */
  readonly seg: number
  /** 0..1 along that segment (1 = its end point). */
  readonly t: number
}

/**
 * The cutting head as stacked cylinders. A band is as wide as its segment's
 * widest end, so it claims the head from its bottom out to that width. For a
 * sloped segment - a V-bit's cone, the flanks of a ball or bull corner - that
 * over-claims by up to the band's height: WO-1975 found one 5 mm cone band
 * standing in for a full-radius cylinder from the tip, trimming a V-bit off every
 * slope it cleared. `maxBandHeightMm` splits sloped segments into bands no taller
 * than that, so the over-claim stays inside the gouge tolerance that lifts every
 * band's bottom. Vertical segments are exact as one band.
 */
function headBandsFor(tool: Tool, toleranceMm: number, slackMm: number, maxBandHeightMm = Infinity): HeadBand[] {
  const profile = buildToolProfile(tool)
  const bands: HeadBand[] = []
  const vertices = profile.vertices
  for (let i = 0; i < vertices.length - 1; i++) {
    const a = vertices[i]
    const b = vertices[i + 1]
    if (a.z >= profile.cuttingMaxZ - 1e-9) break
    if (!(b.z > a.z)) continue
    const top = Math.min(b.z, profile.cuttingMaxZ)
    const pieces = a.r === b.r ? 1 : Math.max(1, Math.ceil((top - a.z) / maxBandHeightMm - 1e-9))
    if (pieces === 1) {
      const radius = Math.max(a.r, b.r) - toleranceMm + slackMm
      if (radius > 0) bands.push({ bottom: a.z, top, radius })
      continue
    }
    const radiusAt = (z: number) => a.r + (b.r - a.r) * ((z - a.z) / (b.z - a.z))
    for (let p = 0; p < pieces; p++) {
      const z0 = p === 0 ? a.z : a.z + (top - a.z) * (p / pieces)
      const z1 = p === pieces - 1 ? top : a.z + (top - a.z) * ((p + 1) / pieces)
      const radius = Math.max(radiusAt(z0), radiusAt(z1)) - toleranceMm + slackMm
      if (radius > 0) bands.push({ bottom: z0, top: z1, radius })
    }
  }
  return bands
}

/** A candidate is a clearance query, never an own-bore or cutting permission.
 * The caller must supply current obstacles in the candidate's world frame.
 * Cutting engagement needs a separate removal-volume proof before using this
 * query to select a Chamfer lead. Existing reach/trim callers are unchanged. */
/** Plain dispatch provenance. The worker reconstructs removal; sampled replay
 * arrays and caller-supplied evidence labels cannot certify a whole cell. */
export interface ClearSpacePredecessor {
  readonly tool: Tool
  readonly cutter: StockStateCutter
  readonly liftMm: number
  readonly moves: readonly ToolpathMove[]
}

declare const clearSpaceStockBrand: unique symbol
export interface ClearSpaceStockEnvelope {
  readonly [clearSpaceStockBrand]: true
  readonly bounds: StockState['bounds']
  readonly resolutionMm: number
  readonly nx: number
  readonly ny: number
  readonly bottomZ: number
  /** Inspection copy, never the private proof storage. */
  readonly topZ: Float64Array
}
interface PriorCutCylinder {
  readonly arcSubset?: boolean
  readonly a: Readonly<ReachPoint>
  readonly b: Readonly<ReachPoint>
  readonly radius: number
  readonly bottomOffset: number
  readonly topOffset: number
}
type ClearSpaceStockSnapshot = Omit<StockState, 'topZ'> & {
  readonly topZ: Float64Array
  /** Whole-cell upper bound before display/replay floor padding, where a flat
   * cutter proved the exact programmed support plane. Private, never sampled. */
  readonly supportTopZ: Float64Array
  readonly priorCuts: readonly PriorCutCylinder[]
}
const clearSpaceStockSnapshots = new WeakMap<ClearSpaceStockEnvelope, ClearSpaceStockSnapshot>()
// Private snapshots cannot be mutated through the public envelope. Validate the
// full column array once; candidate chords reuse only its immutable maximum.
const clearSpaceValidatedMaxTop = new WeakMap<ClearSpaceStockEnvelope, number>()

// Private immutable predecessor geometry only. This index rejects disjoint
// candidates; every survivor still passes the unchanged exact contact proof.
const priorSpatial = new WeakMap<readonly PriorCutCylinder[], { buckets: Map<string, PriorCutCylinder[]>; broad: PriorCutCylinder[]; order: Map<PriorCutCylinder, number> }>()
function nearbyPriorCuts(cuts: readonly PriorCutCylinder[], x: number, y: number, pitch: number): readonly PriorCutCylinder[] {
  if (cuts.length < 128) return cuts
  const size = 4
  let index = priorSpatial.get(cuts)
  if (!index) {
    index = { buckets: new Map(), broad: [], order: new Map() }
    let references = 0
    cuts.forEach((cut, order) => {
      index!.order.set(cut, order)
      const scale = Math.max(1, Math.abs(cut.a.x), Math.abs(cut.a.y), Math.abs(cut.b.x), Math.abs(cut.b.y), cut.radius)
      const pad = CONTACT_BIAS_MM + 512 * Number.EPSILON * scale
      const minX = Math.floor((Math.min(cut.a.x, cut.b.x) - cut.radius - pad) / size)
      const maxX = Math.floor((Math.max(cut.a.x, cut.b.x) + cut.radius + pad) / size)
      const minY = Math.floor((Math.min(cut.a.y, cut.b.y) - cut.radius - pad) / size)
      const maxY = Math.floor((Math.max(cut.a.y, cut.b.y) + cut.radius + pad) / size)
      const count = (maxX - minX + 1) * (maxY - minY + 1)
      if (![minX, maxX, minY, maxY].every(Number.isSafeInteger) || count > 4096 || references + count > 1_000_000) { index!.broad.push(cut); return }
      references += count
      for (let iy = minY; iy <= maxY; iy++) for (let ix = minX; ix <= maxX; ix++) {
        const key = `${ix},${iy}`, bucket = index!.buckets.get(key)
        if (bucket) bucket.push(cut)
        else index!.buckets.set(key, [cut])
      }
    })
    priorSpatial.set(cuts, index)
  }
  const minX = Math.floor((x - CONTACT_BIAS_MM) / size), maxX = Math.floor((x + pitch + CONTACT_BIAS_MM) / size)
  const minY = Math.floor((y - CONTACT_BIAS_MM) / size), maxY = Math.floor((y + pitch + CONTACT_BIAS_MM) / size)
  if (![minX, maxX, minY, maxY].every(Number.isSafeInteger) || (maxX - minX + 1) * (maxY - minY + 1) > 4096) return cuts
  if (minX === maxX && minY === maxY && index.broad.length === 0) return index.buckets.get(`${minX},${minY}`) ?? []
  const candidates = new Set(index.broad)
  for (let iy = minY; iy <= maxY; iy++) for (let ix = minX; ix <= maxX; ix++) {
    for (const cut of index.buckets.get(`${ix},${iy}`) ?? []) candidates.add(cut)
  }
  return [...candidates].sort((a, b) => index!.order.get(a)! - index!.order.get(b)!)
}


// Exact predicates on the supplied finite IEEE values. A shared closed cutting
// boundary cannot be proved by adding a tolerance to a cutter radius. Rational
// clipping and squared distances retain that boundary without rounding slack.
type StockQ = { n: bigint; d: bigint }
type StockQPoint = { x: StockQ; y: StockQ }
type StockDistanceConstants = { a: StockQPoint; b: StockQPoint; edge: StockQPoint; length2: StockQ; radius2: StockQ }
type PriorContactReuse = {
  scalars: Map<number, StockQ>
  cylinders: Map<PriorCutCylinder, { bottom: StockQ; top: StockQ; distance?: StockDistanceConstants }>
  geometry?: { origin: StockQPoint; lead: StockQPoint; valid: boolean }
}
class StockExactBound extends Error {}
function stockQ(n: bigint, d = 1n): StockQ {
  // A fixed budget, not recursive refinement. Every returned operand has at
  // most8192 bits; one following product/sum has at most16385 before this
  // check. Excessive exact work retains the original collision decision.
  if (d === 0n || n.toString(2).length > 8192 || d.toString(2).length > 8192) throw new StockExactBound()
  if (d < 0n) { n = -n; d = -d }
  let a = n < 0n ? -n : n, b = d
  while (b) { const remainder = a % b; a = b; b = remainder }
  return { n: n / a, d: d / a }
}
function stockQOf(value: number): StockQ {
  if (!Number.isFinite(value)) throw new StockExactBound()
  const view = new DataView(new ArrayBuffer(8))
  view.setFloat64(0, value)
  const bits = view.getBigUint64(0), exponent = Number((bits >> 52n) & 2047n)
  let significand = bits & ((1n << 52n) - 1n)
  if (exponent) significand += 1n << 52n
  if (bits >> 63n) significand = -significand
  const power = exponent ? exponent - 1075 : -1074
  return power >= 0 ? stockQ(significand << BigInt(power)) : stockQ(significand, 1n << BigInt(-power))
}
const stockQAdd = (a: StockQ, b: StockQ) => stockQ(a.n * b.d + b.n * a.d, a.d * b.d)
const stockQSub = (a: StockQ, b: StockQ) => stockQ(a.n * b.d - b.n * a.d, a.d * b.d)
const stockQMul = (a: StockQ, b: StockQ) => stockQ(a.n * b.n, a.d * b.d)
const stockQDiv = (a: StockQ, b: StockQ) => stockQ(a.n * b.d, a.d * b.n)
const stockQCmp = (a: StockQ, b: StockQ) => a.n * b.d - b.n * a.d
const stockQPoint = (p: { x: number; y: number }): StockQPoint => ({ x: stockQOf(p.x), y: stockQOf(p.y) })
const stockQDelta = (a: StockQPoint, b: StockQPoint): StockQPoint => ({ x: stockQSub(a.x, b.x), y: stockQSub(a.y, b.y) })
const stockQDot = (a: StockQPoint, b: StockQPoint) => stockQAdd(stockQMul(a.x, b.x), stockQMul(a.y, b.y))
function stockQDistanceWithin(p: StockQPoint, a: StockQPoint, b: StockQPoint, radius: StockQ,
  prepared?: StockDistanceConstants): boolean {
  const edge = prepared?.edge ?? stockQDelta(b, a), offset = stockQDelta(p, a)
  const length2 = prepared?.length2 ?? stockQDot(edge, edge), along = stockQDot(offset, edge)
  const radius2 = prepared?.radius2 ?? stockQMul(radius, radius)
  if (length2.n === 0n || along.n <= 0n) return stockQCmp(stockQDot(offset, offset), radius2) <= 0n
  if (stockQCmp(along, length2) >= 0n) {
    const endOffset = stockQDelta(p, b)
    return stockQCmp(stockQDot(endOffset, endOffset), radius2) <= 0n
  }
  const cross = stockQSub(stockQMul(offset.x, edge.y), stockQMul(offset.y, edge.x))
  return stockQCmp(stockQMul(cross, cross), stockQMul(radius2, length2)) <= 0n
}

/** The backward half-plane is inside the authored sweep because its nearest
 * lead point is the actual cut anchor. One validated prior finite cylinder
 * must cover the ENTIRE remaining convex polygon and the whole query Z band.
 * This is a union proof for stock/cutter contact only, not a stock-top edit. */
function priorCutCoversForwardCell(
  priorCuts: readonly PriorCutCylinder[], x: number, y: number, pitch: number,
  anchor: ReachPoint, free: ReachPoint, path: readonly { x: number; y: number }[],
  low: number, high: number, actualSegments?: ChamferCutSweep['actualSegments'],
  reuse?: PriorContactReuse, wholeRegion = false,
): boolean {
  try { return priorCutCoversForwardCellExact(nearbyPriorCuts(priorCuts, x, y, pitch), x, y, pitch, anchor, free, path, low, high, actualSegments, reuse, priorCuts.length > 0, wholeRegion) }
  catch (error) {
    if (error instanceof StockExactBound) return false
    throw error
  }
}
function priorCutCoversForwardCellExact(
  priorCuts: readonly PriorCutCylinder[], x: number, y: number, pitch: number,
  anchor: ReachPoint, free: ReachPoint, path: readonly { x: number; y: number }[],
  low: number, high: number, actualSegments?: ChamferCutSweep['actualSegments'],
  reuse?: PriorContactReuse, hadPriorCuts = priorCuts.length > 0, wholeRegion = false,
): boolean {
  if (!Number.isFinite(low) || !Number.isFinite(high) || !hadPriorCuts) return false
  // Only successful conversions are retained, privately for this synchronous
  // query. Failed/never-visited arithmetic is neither swallowed nor made eager.
  const of = (value: number) => {
    const saved = reuse?.scalars.get(value)
    if (saved) return saved
    const result = stockQOf(value)
    reuse?.scalars.set(value, result)
    return result
  }
  const point = (p: { x: number; y: number }): StockQPoint => ({ x: of(p.x), y: of(p.y) })
  let geometry = reuse?.geometry
  if (!geometry) {
    const origin = point(anchor), end = point(free), lead = stockQDelta(end, origin)
    const valid = wholeRegion || !(stockQDot(lead, lead).n === 0n || !path.some((a, i) =>
      stockQDistanceWithin(origin, point(a), point(path[(i + 1) % path.length]), stockQ(0n))) &&
        !actualSegments?.some(segment => stockQDistanceWithin(origin, point(segment.from), point(segment.to), stockQ(0n))))
    geometry = { origin, lead, valid }
    if (reuse) reuse.geometry = geometry
  }
  if (!geometry.valid) return false
  const { origin, lead } = geometry
  const margin = of(CONTACT_BIAS_MM), width = stockQOf(pitch)
  // Region coordinates vary; do not retain a grid/leaf-sized scalar cache.
  const left = stockQSub(stockQOf(x), margin), bottom = stockQSub(stockQOf(y), margin)
  const right = stockQAdd(stockQAdd(stockQOf(x), width), margin)
  const top = stockQAdd(stockQAdd(stockQOf(y), width), margin)
  const rectangle = [{ x: left, y: bottom }, { x: right, y: bottom }, { x: right, y: top }, { x: left, y: top }]
  const forward = (p: StockQPoint) => stockQDot(stockQDelta(p, origin), lead)
  const polygon: StockQPoint[] = []
  for (let i = 0; i < rectangle.length; i++) {
    const a = rectangle[i], b = rectangle[(i + 1) % rectangle.length], da = forward(a), db = forward(b)
    if (wholeRegion || da.n >= 0n) polygon.push(a)
    if (!wholeRegion && (da.n >= 0n) !== (db.n >= 0n)) {
      const t = stockQDiv(da, stockQSub(da, db)), edge = stockQDelta(b, a)
      polygon.push({ x: stockQAdd(a.x, stockQMul(t, edge.x)), y: stockQAdd(a.y, stockQMul(t, edge.y)) })
    }
  }
  if (polygon.length === 0) return true
  const lowQ = of(low), highQ = of(high)
  return priorCuts.some(prior => {
    if (wholeRegion && !prior.arcSubset) return false
    // Reject only disjoint bounding boxes before rational geometry. A fixture
    // plate has thousands of predecessor segments far from this one hole.
    // Outward padding retains borderline arithmetic for the exact predicate.
    const scale = Math.max(1, Math.abs(x), Math.abs(y), Math.abs(pitch), Math.abs(prior.a.x), Math.abs(prior.a.y), Math.abs(prior.b.x), Math.abs(prior.b.y), prior.radius)
    const pad = CONTACT_BIAS_MM + 512 * Number.EPSILON * scale
    if (Math.min(prior.a.x, prior.b.x) - prior.radius - pad > x + pitch ||
        Math.max(prior.a.x, prior.b.x) + prior.radius + pad < x ||
        Math.min(prior.a.y, prior.b.y) - prior.radius - pad > y + pitch ||
        Math.max(prior.a.y, prior.b.y) + prior.radius + pad < y) return false
    if (wholeRegion) {
      const dx = prior.b.x - prior.a.x, dy = prior.b.y - prior.a.y, length2 = dx * dx + dy * dy
      const paddedRadius = prior.radius + pad
      if ([{ x, y }, { x: x + pitch, y }, { x, y: y + pitch }, { x: x + pitch, y: y + pitch }].some(p => {
        const t = length2 > 0 ? Math.max(0, Math.min(1, ((p.x - prior.a.x) * dx + (p.y - prior.a.y) * dy) / length2)) : 0
        return Math.hypot(p.x - prior.a.x - t * dx, p.y - prior.a.y - t * dy) > paddedRadius
      })) return false
    }
    // Exact sums avoid promoting rounded finite flute/floor boundaries.
    let saved = reuse?.cylinders.get(prior)
    if (!saved) {
      saved = { bottom: stockQAdd(of(Math.min(prior.a.z, prior.b.z)), of(prior.bottomOffset)),
        top: stockQAdd(of(Math.max(prior.a.z, prior.b.z)), of(prior.topOffset)) }
      reuse?.cylinders.set(prior, saved)
    }
    const cylinder = saved
    if (stockQCmp(lowQ, cylinder.bottom) < 0n || stockQCmp(highQ, cylinder.top) > 0n) return false
    const a = cylinder.distance?.a ?? point(prior.a), b = cylinder.distance?.b ?? point(prior.b), radius = of(prior.radius)
    // A finite capsule is convex, so closed-set membership of all polygon
    // vertices proves membership of every point, not just sampled contacts.
    return polygon.every(p => {
      // Prepare only when this same certificate/vertex would be visited by the
      // original ordered predicate; never precompute an unvisited later cut.
      if (reuse && !cylinder.distance) {
        const edge = stockQDelta(b, a)
        cylinder.distance = { a, b, edge, length2: stockQDot(edge, edge), radius2: stockQMul(radius, radius) }
      }
      return stockQDistanceWithin(p, a, b, radius, cylinder.distance)
    })
  })
}

// Synchronous numeric scratch only; no buffer is published or shared with a
// certificate. Flat cuts repeat the same floor across thousands of columns.
const retainedFloat32View = new DataView(new ArrayBuffer(4))
let lastRetainedInput = NaN, lastRetainedResult = NaN
/** Round toward retained material, including negative values and signed zero. */
function retainedFloat32Ceil(value: number): number {
  if (Object.is(value, lastRetainedInput)) return lastRetainedResult
  const rounded = Math.fround(value)
  let result = rounded
  if (!(rounded >= value)) {
    retainedFloat32View.setFloat32(0, rounded)
    const bits = retainedFloat32View.getUint32(0)
    retainedFloat32View.setUint32(0, rounded >= 0 ? bits + 1 : bits - 1)
    result = retainedFloat32View.getFloat32(0)
  }
  lastRetainedInput = value
  lastRetainedResult = result
  return result
}

export interface ClearSpaceReplayRegion { minX: number; minY: number; maxX: number; maxY: number }

/** Constructs the only stock accepted by the two new queries. Each lowered
 * column is wholly inside actual finite cutting volume. Unproved volume stays
 * at the loaded top. Existing center-sampled replay is deliberately untouched.
 * No certificate can be serialized, spread-cloned, or forged from a top array. */
export function createClearSpaceStockEnvelope(
  bounds: StockState['bounds'], resolutionMm: number, maxColumns: number,
  predecessors: readonly ClearSpacePredecessor[] = [],
  certifyHorizontalArcs = false,
  replayRegion?: ClearSpaceReplayRegion,
): ClearSpaceStockEnvelope {
  if (!Object.values(bounds).every(Number.isFinite) || !(bounds.maxX > bounds.minX) ||
      !(bounds.maxY > bounds.minY) || !(bounds.maxZ > bounds.minZ) ||
      !(resolutionMm > 0) || !Number.isFinite(resolutionMm) ||
      !Number.isInteger(maxColumns) || maxColumns <= 0) throw new Error('Invalid whole-cell stock bounds or grid.')
  const grid = createStockState(bounds, resolutionMm, maxColumns)
  const top = retainedFloat32Ceil(bounds.maxZ)
  if (!Number.isFinite(top)) throw new Error('Stock top cannot be conservatively represented.')
  const topZ = new Float64Array(grid.nx * grid.ny).fill(top)
  const supportTopZ = new Float64Array(grid.nx * grid.ny).fill(bounds.maxZ)
  const priorCuts: PriorCutCylinder[] = []
  const cell = grid.resolutionMm
  // Outside this optional query region material is retained unchanged. This
  // restricts removal work only, never the physical stock or collision query.
  const region = replayRegion && Object.values(replayRegion).every(Number.isFinite) &&
    replayRegion.minX <= replayRegion.maxX && replayRegion.minY <= replayRegion.maxY ? replayRegion : bounds
  const replayMinI = Math.max(0, Math.floor((region.minX - bounds.minX) / cell))
  const replayMaxI = Math.min(grid.nx - 1, Math.floor((region.maxX - bounds.minX) / cell))
  const replayMinJ = Math.max(0, Math.floor((region.minY - bounds.minY) / cell))
  const replayMaxJ = Math.min(grid.ny - 1, Math.floor((region.maxY - bounds.minY) / cell))
  const scale = Math.max(1, ...Object.values(bounds).map(Math.abs))
  const pad = CONTACT_BIAS_MM + 64 * Number.EPSILON * scale
  for (const predecessor of predecessors) {
    const { tool, cutter, liftMm, moves } = predecessor
    if (!['flat_end_mill', 'face_mill', 'ball_end_mill', 'bull_nose', 'drill', 'spot_drill', 'center_drill'].includes(tool.type) ||
        !Number.isFinite(tool.diameter) || !(tool.diameter > 0) || cutter.diameter !== tool.diameter ||
        !['flat', 'ball'].includes(cutter.kind) || !Number.isFinite(liftMm) || liftMm < 0) continue
    let profile: ReturnType<typeof buildToolProfile>
    try { profile = buildToolProfile(tool) } catch { continue }
    const height = profile.cuttingMaxZ
    // Below this bound the fixed inward/outward padding dominates arithmetic
    // uncertainty. Unreadable/extreme provenance cannot remove loaded material.
    let calculationScale = Math.max(scale, Math.abs(height), Math.abs(tool.diameter))
    for (const move of moves) calculationScale = Math.max(calculationScale, Math.abs(move.x), Math.abs(move.y), Math.abs(move.z))
    if (!Number.isFinite(calculationScale) || 64 * Number.EPSILON * calculationScale > CONTACT_BIAS_MM) continue
    if (!(height > 0) || !Number.isFinite(height) || profile.vertices.length < 2 ||
        profile.vertices.some((v, i) => !Number.isFinite(v.z) || !Number.isFinite(v.r) || v.r < 0 ||
          v.z < 0 || (i > 0 && v.z < profile.vertices[i - 1].z))) continue
    // Retain only a proven full-radius cylindrical tail of the cutting profile.
    // Its top must be an actual profile vertex; no interpolated/neck extension.
    const radius = tool.diameter / 2
    let tailIndex = profile.vertices.findIndex(v => v.z === height && v.r >= radius)
    let tailBottom: number | undefined
    if (tailIndex >= 0) {
      while (tailIndex > 0 && profile.vertices[tailIndex - 1].r >= radius) tailIndex--
      const lower = Math.max(liftMm, profile.vertices[tailIndex].z)
      if (lower < height) tailBottom = lower
    }
    // The contiguous tail of the actual cutting profile supports this entire
    // radius. Neck/shank above cuttingMaxZ is never counted as removed stock.
    const cylindricalFloor = profile.vertices[0].z === 0 && profile.vertices.every(v => v.r === radius)
      ? Math.max(0, liftMm) : undefined
    const floorOffset = (radius: number): number | undefined => {
      const required = radius + pad
      if (cylindricalFloor !== undefined) return required < tool.diameter / 2 && cylindricalFloor < height
        ? cylindricalFloor : undefined
      let lower = height
      for (let k = profile.vertices.length - 2; k >= 0; k--) {
        const a = profile.vertices[k], b = profile.vertices[k + 1]
        const hi = Math.min(height, b.z)
        if (!(hi > a.z) || a.z >= height) continue
        const rhi = a.r + (b.r - a.r) * (hi - a.z) / (b.z - a.z)
        if (hi < lower || !(rhi > required)) break
        if (a.r > required) lower = a.z
        else if (rhi > a.r) { lower = a.z + (required - a.r) * (b.z - a.z) / (b.r - a.r); break }
        else break
      }
      return lower < height ? Math.max(liftMm, lower) : undefined
    }
    // P5-6: depth passes repeat the same XY capsule. Its profile offset is
    // independent of cutting Z and the current column top; retain that exact
    // calculation within this predecessor instead of repeating four distances
    // at every depth. The height/remaining-material checks still run per cut.
    const xyKey = (a: ReachPoint, b: ReachPoint) => `${a.x},${a.y},${b.x},${b.y}`
    const repeated = new Map<string, number>()
    if (certifyHorizontalArcs) for (let i = 1; i < moves.length; i++) {
      const a = moves[i - 1], b = moves[i]
      if (b.type !== 'feed') continue
      // A ramp is replayed as individual cutter poses. Repeated endpoints
      // at different depths have the same XY footprint too.
      for (const key of [xyKey(b, b), ...(a.z === b.z ? [xyKey(a, b)] : [])]) {
        if (repeated.has(key) || repeated.size < 2048) repeated.set(key, (repeated.get(key) ?? 0) + 1)
      }
    }
    const offsets = new Map<string, Map<number, number>>()
    let cachedCells = 0
    const stamp = (a: ReachPoint, b: ReachPoint, centreDeviation = 0) => {
      // Constant-Z finite segments, or a vertical finite plunge. Ramps are
      // represented below by actual cutter poses, never by their lowest disc.
      const radius = tool.diameter / 2
      const minI = Math.max(replayMinI, Math.floor((Math.min(a.x, b.x) - radius - bounds.minX) / cell))
      const maxI = Math.min(replayMaxI, Math.floor((Math.max(a.x, b.x) + radius - bounds.minX) / cell))
      const minJ = Math.max(replayMinJ, Math.floor((Math.min(a.y, b.y) - radius - bounds.minY) / cell))
      const maxJ = Math.min(replayMaxJ, Math.floor((Math.max(a.y, b.y) + radius - bounds.minY) / cell))
      const dx = b.x - a.x, dy = b.y - a.y, length2 = dx * dx + dy * dy
      const key = certifyHorizontalArcs && centreDeviation === 0 && a.z === b.z ? xyKey(a, b) : undefined
      let reuse = key !== undefined ? offsets.get(key) : undefined
      if (!reuse && key !== undefined && (repeated.get(key) ?? 0) > 1 && cachedCells < 250000) {
        reuse = new Map()
        offsets.set(key, reuse)
      }
      // Contour stall (rc1): a floor is min(a.z, b.z) + offset + pad with offset >= liftMm, and
      // retainedFloat32Ceil is monotone, so a cell already at or below the retained lowest floor
      // can never be lowered. Skip it before any distance work; every result is unchanged.
      const lowest = Math.min(a.z, b.z) + liftMm + pad
      const lowestRetained = lowest <= bounds.minZ ? bounds.minZ : retainedFloat32Ceil(lowest)
      const cuttingTop = Math.max(a.z, b.z) + height - pad
      const cornerDistance = (x: number, y: number) => {
        const t = length2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / length2)) : 0
        const ex = x - a.x - t * dx, ey = y - a.y - t * dy
        return ex === 0 ? Math.abs(ey) : ey === 0 ? Math.abs(ex) : Math.hypot(ex, ey)
      }
      for (let j = minJ; j <= maxJ; j++) for (let i = minI; i <= maxI; i++) {
        const index = j * grid.nx + i, currentTop = topZ[index]
        if (currentTop <= bounds.minZ || currentTop <= lowestRetained || !(cuttingTop >= currentTop)) continue
        let offset = reuse?.get(index)
        if (offset === undefined) {
          const x0 = bounds.minX + i * cell - pad, x1 = Math.min(bounds.maxX, bounds.minX + (i + 1) * cell) + pad
          const y0 = bounds.minY + j * cell - pad, y1 = Math.min(bounds.maxY, bounds.minY + (j + 1) * cell) + pad
          const farthest = Math.max(cornerDistance(x0, y0), cornerDistance(x0, y1), cornerDistance(x1, y0), cornerDistance(x1, y1)) + centreDeviation
          offset = floorOffset(farthest) ?? NaN
          if (reuse && cachedCells < 250000) { reuse.set(index, offset); cachedCells++ }
        }
        if (Number.isNaN(offset)) continue
        const floor = Math.min(a.z, b.z) + offset + pad
        if (!Number.isFinite(floor)) continue
        // Exact double bottom marks emptiness only after a proved through cut.
        const retained = floor <= bounds.minZ ? bounds.minZ : retainedFloat32Ceil(floor)
        if (retained < currentTop) {
          topZ[index] = retained
          supportTopZ[index] = offset === 0 && (tool.type === 'flat_end_mill' || tool.type === 'face_mill')
            ? Math.min(a.z, b.z) : retained
        }
      }
    }
    let previous: ReachPoint | undefined
    for (const move of moves) {
      const next = { x: move.x, y: move.y, z: move.z }
      if (![next.x, next.y, next.z].every(Number.isFinite)) { previous = undefined; continue }
      const from = previous
      previous = next
      if (!from || move.type === 'rapid') continue
      let cutting = false
      try { cutting = isStockCuttingRole(effectiveMoveRole(move)) } catch { continue }
      if (!cutting) continue
      if (move.type === 'arc_cw' || move.type === 'arc_ccw') {
        // Opt-in for the new final departure proof only. Enclose the distance
        // from each chord centre to the ACTUAL circular centreline by its sag
        // plus twice the endpoint radius variation. Adding this inward budget
        // to every cell-corner distance credits a subset of actual removal;
        // an arc endpoint chord itself never grants cutting permission.
        if (!certifyHorizontalArcs || from.z !== next.z || move.cx === undefined || move.cy === undefined ||
          !Number.isFinite(move.cx) || !Number.isFinite(move.cy) || (move.arcPlane && move.arcPlane !== 'xy')) continue
        const r0 = Math.hypot(from.x - move.cx, from.y - move.cy), r1 = Math.hypot(next.x - move.cx, next.y - move.cy)
        if (!(r0 > 0 && r1 > 0)) continue
        const start = Math.atan2(from.y - move.cy, from.x - move.cx), end = Math.atan2(next.y - move.cy, next.x - move.cx)
        const tau = 2 * Math.PI
        const sweep = (((move.type === 'arc_cw' ? start - end : end - start) % tau) + tau) % tau || tau
        const points = sampleArcMovesForLinearConsumers([{ type: 'rapid', ...from }, move],
          { maxChordMm: .25, maxAngleDeg: 2, maxSegmentsPerArc: 65536 })
        const pieces = points.length - 1
        if (!(pieces > 0) || sweep / pieces > Math.PI / 2) continue
        const deviation = Math.max(r0, r1) * (1 - Math.cos(sweep / pieces / 2)) + 2 * Math.abs(r1 - r0) + 8 * pad
        // A radius R-deviation capsule around this finite chord is a proved
        // subset of the true radius-R swept removal (triangle inequality).
        // Retain that subset for partial cells, not just whole-cell stamping.
        const innerRadius = radius - deviation
        for (let i = 1; i < points.length; i++) {
          if (innerRadius > 0 && tailBottom !== undefined) priorCuts.push(Object.freeze({
            a: Object.freeze({ x: points[i - 1].x, y: points[i - 1].y, z: from.z }),
            b: Object.freeze({ x: points[i].x, y: points[i].y, z: from.z }), radius: innerRadius, arcSubset: true,
            bottomOffset: tailBottom, topOffset: height,
          }))
          stamp(points[i - 1], points[i], deviation)
        }
        continue
      }
      if (move.type !== 'feed') continue
      if (from.z === next.z || (from.x === next.x && from.y === next.y)) {
        if (tailBottom !== undefined) priorCuts.push(Object.freeze({
          a: Object.freeze({ ...from }), b: Object.freeze({ ...next }), radius,
          bottomOffset: tailBottom, topOffset: height,
        }))
        stamp(from, next)
      }
      else {
        const steps = Math.ceil(Math.hypot(next.x - from.x, next.y - from.y, next.z - from.z) / (cell / 2))
        // Bounded work; omitted poses retain material rather than bridging gaps.
        if (!Number.isSafeInteger(steps) || steps > 100000) continue
        for (let k = 0; k <= steps; k++) {
          const t = k / Math.max(1, steps)
          const p = { x: from.x + t * (next.x - from.x), y: from.y + t * (next.y - from.y), z: from.z + t * (next.z - from.z) }
          stamp(p, p)
        }
      }
    }
  }
  const snapshot: ClearSpaceStockSnapshot = { ...grid, bounds: Object.freeze({ ...bounds }), bottomZ: bounds.minZ, topZ, supportTopZ,
    priorCuts: Object.freeze(priorCuts) }
  const envelope = Object.freeze({ bounds: snapshot.bounds, resolutionMm: cell, nx: grid.nx, ny: grid.ny,
    bottomZ: bounds.minZ, get topZ() { return topZ.slice() } }) as ClearSpaceStockEnvelope
  clearSpaceStockSnapshots.set(envelope, snapshot)
  return envelope
}

/** Classify a retained lift before replacing its endpoint. One adjacent finite
 * double may come from endpoint arithmetic; it is not an XY transfer. This
 * grants no clearance: the replacement arc and exact vertical lift are proved
 * independently. Larger coordinate differences remain transfers. */
export function profileLiftCoordinatesMatch(a: Pick<ReachPoint, 'x' | 'y'>, b: Pick<ReachPoint, 'x' | 'y'>): boolean {
  const same = (x: number, y: number): boolean => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false
    if (x === y) return true
    if (Math.abs(x - y) > CONTACT_BIAS_MM / 64) return false
    if (x === 0 || y === 0) return Math.abs(x || y) === Number.MIN_VALUE
    if ((x < 0) !== (y < 0)) return false
    const view = new DataView(new ArrayBuffer(8))
    view.setFloat64(0, Math.abs(x))
    const first = view.getBigUint64(0)
    view.setFloat64(0, Math.abs(y))
    const second = view.getBigUint64(0)
    return (first > second ? first - second : second - first) === 1n
  }
  return same(a.x, b.x) && same(a.y, b.y)
}

export interface ClearSpaceCandidateSweep {
  /** Exact support plane for a vertical withdrawal. Only upward, fixed-XY
   * travel starting at/above this plane is eligible; fixtures remain solid. */
  readonly supportPlaneZ?: number
  /** Convex enclosure of XY centres, including from/to. Used for continuous
   * circular departures: a tangent triangle encloses the entire quarter arc.
   * It enlarges collision queries, never authored removal permissions. */
  readonly xyHull?: readonly { x: number; y: number }[]
  /** Same fixture clearance as the final reach trim, applied to every component. */
  readonly workholdingAllowanceMm?: number
  /** Diagnostic only; normal production callers leave this absent. */
  readonly includeFirstStockRejection?: boolean
  readonly from: ReachPoint
  readonly to: ReachPoint
  readonly tool: Tool
  readonly holder?: ToolHolder
  readonly stock?: ClearSpaceStockEnvelope
  readonly part?: SolidColumns
  readonly workholding?: readonly SolidColumns[]
  /** Availability must come from the dispatch authority, not be inferred from
   * an empty mesh list or a same-sized grid. This query cannot authenticate it. */
  readonly evidence: {
    /** current is a caller-owned current envelope, not a physical-stock certificate. */
    readonly stock: 'current' | 'retained-envelope' | 'missing' | 'stale'
    readonly frame: 'world' | 'mismatched' | 'unknown'
    readonly workholding: 'complete' | 'unreadable' | 'unknown'
  }
}

/** First broad-phase stock rejection, not an exact cutter/contact intersection.
 * Permission facts below describe the existing short-circuit path; null means
 * that permission branch was not evaluated. No extra geometry query is run. */
export interface ClearSpaceStockRejection {
  readonly column: number
  readonly cell: { ix: number; iy: number; minX: number; minY: number; maxX: number; maxY: number; pitch: number; topZ: number; bottomZ: number }
  readonly band: { component: ReachComponent; bottomOffsetMm: number; topOffsetMm: number | null;
    sweepRadiusMm: number; expandedRadiusMm: number; intendedRadiusMm: number;
    lowZ: number; highZ: number | null; highUnbounded: boolean }
  readonly permission: { cutterEligible: boolean; cutAvailable: boolean; onCutSegment: boolean | null;
    anchor: ReachPoint | null; free: ReachPoint | null; anchorHalfPlane: false | null; wholeCellContainment: false | null; forwardSubsetDomination: false | null }
  readonly exactContactSubset: 'not-computed'
}

export interface ClearSpaceCandidateReport {
  readonly firstStockRejection?: ClearSpaceStockRejection
  readonly status: 'clear' | 'collision' | 'not-checked'
  readonly blocker?: ReachBlocker
  readonly reason?: string
  readonly shankStatus: HolderClearanceReport['shankStatus']
  readonly holderStatus: HolderClearanceReport['holderStatus']
  readonly scope: 'tool-and-shank' | 'tool-shank-and-holder'
  readonly warnings: readonly string[]
}

/** A false result is a separating-axis certificate, never a cutting permission.
 * Direction construction need not be exact: separation along ANY finite axis
 * proves disjointness. Support intervals include both finite segment endpoints
 * and all square corners; radius and numerical padding enlarge possible contact.
 * The axes cover edge, endpoint and corner nearest-feature pairs, including a
 * stationary segment. Uncertain arithmetic deliberately retains possible contact. */
export function capsuleMayContactCell(
  from: { x: number; y: number }, to: { x: number; y: number }, radius: number,
  minX: number, minY: number, cell: number,
): boolean {
  const maxX = minX + cell, maxY = minY + cell
  const values = [from.x, from.y, to.x, to.y, radius, minX, minY, maxX, maxY, cell]
  if (!values.every(Number.isFinite) || radius < 0 || !(cell > 0)) return true
  const scale = values.reduce((s, value) => Math.max(s, Math.abs(value)), 1)
  const roundoff = 128 * Number.EPSILON * scale
  if (roundoff > CONTACT_BIAS_MM / 64) return true
  const dx = to.x - from.x, dy = to.y - from.y
  const padding = radius + CONTACT_BIAS_MM + roundoff
  // These are the exact first two support axes of the former eager list.
  // Evaluate them before allocating corners or constructing later directions.
  const minRelativeX = minX - from.x, maxRelativeX = maxX - from.x
  const minRelativeY = minY - from.y, maxRelativeY = maxY - from.y
  if (minRelativeX - Math.max(0, dx) > padding || Math.min(0, dx) - maxRelativeX > padding ||
      minRelativeY - Math.max(0, dy) > padding || Math.min(0, dy) - maxRelativeY > padding) return false
  const corners = [
    { x: minX - from.x, y: minY - from.y }, { x: maxX - from.x, y: minY - from.y },
    { x: maxX - from.x, y: maxY - from.y }, { x: minX - from.x, y: maxY - from.y },
  ]
  const axes = [{ x: -dy, y: dx }]
  for (const end of [from, to]) {
    axes.push({ x: end.x - Math.max(minX, Math.min(maxX, end.x)),
      y: end.y - Math.max(minY, Math.min(maxY, end.y)) })
  }
  const length2 = dx * dx + dy * dy
  for (const corner of corners) {
    const t = length2 > 0 ? Math.max(0, Math.min(1, (corner.x * dx + corner.y * dy) / length2)) : 0
    axes.push({ x: corner.x - t * dx, y: corner.y - t * dy })
  }
  for (const axis of axes) {
    const norm = Math.hypot(axis.x, axis.y)
    if (!Number.isFinite(norm) || norm <= roundoff) continue
    // Normalization keeps support arithmetic bounded; its roundoff is included
    // in the conservative padding above, never subtracted from tool radius.
    const ux = axis.x / norm, uy = axis.y / norm
    const end = dx * ux + dy * uy
    const projected = corners.map(p => p.x * ux + p.y * uy)
    if (![end, ...projected].every(Number.isFinite)) continue
    if (Math.min(...projected) - Math.max(0, end) > padding ||
        Math.min(0, end) - Math.max(...projected) > padding) return false
  }
  return true
}

/** Every column square touched by a continuous XY capsule is considered. The
 * half-diagonal inflation selects candidates; only a conservative square/capsule
 * separation certificate can discard one before its material is queried. */
function sweepColumns(
  originX: number, originY: number, cell: number, nx: number, ny: number,
  from: ReachPoint, to: ReachPoint, radius: number,
  hits: (column: number) => boolean,
  materialCanOverlap: (column: number) => boolean,
  hull?: readonly { x: number; y: number }[],
): boolean {
  if (hull) {
    const points = [from, to, ...hull]
    const pad = radius + CONTACT_BIAS_MM
    const i0 = Math.max(0, Math.floor((Math.min(...points.map(p => p.x)) - pad - originX) / cell))
    const i1 = Math.min(nx - 1, Math.floor((Math.max(...points.map(p => p.x)) + pad - originX) / cell))
    const j0 = Math.max(0, Math.floor((Math.min(...points.map(p => p.y)) - pad - originY) / cell))
    const j1 = Math.min(ny - 1, Math.floor((Math.max(...points.map(p => p.y)) + pad - originY) / cell))
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = j * nx + i
      if (materialCanOverlap(c) && hullMayContactCell(points, radius, originX + i * cell, originY + j * cell, cell) && hits(c)) return true
    }
    return false
  }
  const expanded = radius + cell * Math.SQRT1_2 + CONTACT_BIAS_MM
  const i0 = Math.max(0, Math.ceil((Math.min(from.x, to.x) - expanded - originX) / cell - 0.5))
  const i1 = Math.min(nx - 1, Math.floor((Math.max(from.x, to.x) + expanded - originX) / cell - 0.5))
  const j0 = Math.max(0, Math.ceil((Math.min(from.y, to.y) - expanded - originY) / cell - 0.5))
  const j1 = Math.min(ny - 1, Math.floor((Math.max(from.y, to.y) + expanded - originY) / cell - 0.5))
  const dx = to.x - from.x, dy = to.y - from.y
  const length2 = dx * dx + dy * dy
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const x = originX + (i + 0.5) * cell - from.x
      const y = originY + (j + 0.5) * cell - from.y
      const t = length2 > 0 ? Math.max(0, Math.min(1, (x * dx + y * dy) / length2)) : 0
      if ((x - t * dx) ** 2 + (y - t * dy) ** 2 <= expanded ** 2 &&
          materialCanOverlap(j * nx + i) &&
          capsuleMayContactCell(from, to, radius, originX + i * cell, originY + j * cell, cell) &&
          hits(j * nx + i)) return true
    }
  }
  return false
}

/** Separation along any finite axis is sufficient. Project ALL hull vertices
 * and square corners; uncertain arithmetic retains possible contact. */
function hullMayContactCell(points: readonly { x: number; y: number }[], radius: number,
  x: number, y: number, cell: number): boolean {
  const corners = [{ x, y }, { x: x + cell, y }, { x, y: y + cell }, { x: x + cell, y: y + cell }]
  const scale = Math.max(1, Math.abs(x), Math.abs(y), cell, radius, ...points.flatMap(p => [Math.abs(p.x), Math.abs(p.y)]))
  const uncertainty = 256 * Number.EPSILON * scale
  if (!Number.isFinite(scale) || uncertainty > CONTACT_BIAS_MM / 64) return true
  const axes = [{ x: 1, y: 0 }, { x: 0, y: 1 }]
  for (const a of points) {
    for (const b of points) axes.push({ x: b.y - a.y, y: a.x - b.x })
    for (const b of corners) axes.push({ x: b.x - a.x, y: b.y - a.y })
  }
  for (const axis of axes) {
    const length = Math.hypot(axis.x, axis.y)
    if (!(length > uncertainty)) continue
    const project = (p: { x: number; y: number }) => (p.x - x) * axis.x / length + (p.y - y) * axis.y / length
    const a = points.map(project), b = corners.map(project)
    const pad = radius + CONTACT_BIAS_MM + uncertainty
    if (Math.min(...a) - Math.max(...b) > pad || Math.min(...b) - Math.max(...a) > pad) return false
  }
  return true
}

// P1 D11: a whole-path proof asks once per move. Re-validating a fixture's
// 2 million columns on every one of a contour's 13,413 moves took minutes and
// tripped the 180 s stall guard. Columns are built once per dispatch and never
// edited, so one validation per columns object (same arrays, same grid) holds.
const validatedSweepColumns = new WeakMap<SolidColumns, { spanStart: Uint32Array; spanZ: Float64Array; key: string }>()

function usableSweepColumns(columns: SolidColumns): boolean {
  const key = `${columns.originX},${columns.originY},${columns.cell},${columns.nx},${columns.ny}`
  const seen = validatedSweepColumns.get(columns)
  if (seen && seen.spanStart === columns.spanStart && seen.spanZ === columns.spanZ && seen.key === key) return true
  if (!validateSweepColumns(columns)) return false
  validatedSweepColumns.set(columns, { spanStart: columns.spanStart, spanZ: columns.spanZ, key })
  return true
}

function validateSweepColumns(columns: SolidColumns): boolean {
  const { cell, nx, ny, originX, originY, spanStart, spanZ } = columns
  if (![cell, originX, originY].every(Number.isFinite) || !(cell > 0) ||
      !Number.isInteger(nx) || !Number.isInteger(ny) || nx <= 0 || ny <= 0 ||
      spanStart.length !== nx * ny + 1 || spanStart[0] !== 0 || spanStart[nx * ny] !== spanZ.length) return false
  for (let c = 0; c < nx * ny; c++) {
    const start = spanStart[c], end = spanStart[c + 1]
    if (end < start || (end - start) % 2 !== 0) return false
    for (let k = start; k < end; k += 2) {
      if (!Number.isFinite(spanZ[k]) || !Number.isFinite(spanZ[k + 1]) || spanZ[k + 1] < spanZ[k]) return false
    }
  }
  return true
}

/** Pure full-profile proof for one LINEAR segment. Each actual profile slope
 * is enclosed by <= 0.05 mm axial bands (the existing gouge tolerance). There
 * is no radius reduction, gouge allowance or engagement exception here. Z is
 * enclosed over the entire segment, so diagonal travel can over-report, never
 * miss a crossing. Empty columns at stock bottom mean through-clear stock;
 * motion past the validated grid is outside declared stock, not proof about
 * unknown fixtures. No stock is modified or replayed. */
export function checkClearSpaceCandidateSweep(input: ClearSpaceCandidateSweep): ClearSpaceCandidateReport {
  return checkCandidateSweep(input)
}

export interface ChamferCutSweep {
  /** Explicit cutter-engagement share of the operation tolerance for a flat
   * final departure (T1/E3/LK6). This is permitted cutting, NOT prior removal.
   * Fixtures, non-cutting assembly components and travel never consume it. */
  readonly departureToleranceMm?: number
  /** One fixed, executed terminal cut pose; never a preceding departure piece. */
  readonly departureAnchor?: Readonly<ReachPoint>
  /** Profile planner supplies actual sampled circular lead chords. This enables
   * the finite-segment/prior-removal union proof for off-profile endpoints. */
  readonly leadChord?: boolean
  readonly path: readonly { x: number; y: number }[]
  readonly z: number
  /** Actual cutting segments, supplied only after the cutting checks pass.
   * Linear legacy queries require an ordered OPEN run. A convex sweep may
   * supply disjoint retained runs; it uses these edges only, never joins or
   * the path's implied closure. */
  readonly actualSegments?: readonly { readonly from: Readonly<ReachPoint>; readonly to: Readonly<ReachPoint> }[]
}

/** A complete triangle footprint inside one convex protected island. Exact
 * half-planes cover every vertex and therefore every triangle, not merely a
 * matching box/name/stock. Failure retains the solid as a strict keep-out. */
export function meshInsideProtectedIsland(mesh: ClearanceMesh, loop: readonly { x: number; y: number }[]): boolean {
  const points = loop.length > 1 && loop[0].x === loop.at(-1)!.x && loop[0].y === loop.at(-1)!.y ? loop.slice(0, -1) : loop
  if (points.length < 3 || points.length > 512 || mesh.positions.length < 9 || mesh.positions.length % 3 !== 0 ||
      points.length * (points.length + mesh.positions.length / 3) > 1_000_000) return false
  try {
    const vertices = points.map(stockQPoint)
    const edges = vertices.map((a, i) => ({ a, delta: stockQDelta(vertices[(i + 1) % vertices.length], a) }))
    const side = (edge: typeof edges[number], point: ReturnType<typeof stockQPoint>) => {
      const v = stockQDelta(point, edge.a)
      return stockQSub(stockQMul(edge.delta.x, v.y), stockQMul(edge.delta.y, v.x))
    }
    let sign = 0n
    for (const edge of edges) {
      if (edge.delta.x.n === 0n && edge.delta.y.n === 0n) return false
      for (const point of vertices) {
        const cross = side(edge, point).n
        if (cross !== 0n) { const direction = cross > 0n ? 1n : -1n
          if (sign !== 0n && direction !== sign) return false
          sign = direction
        }
      }
    }
    if (sign === 0n) return false
    for (let i = 0; i < mesh.positions.length; i += 3) {
      if (![mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]].every(Number.isFinite)) return false
      const point = stockQPoint({ x: mesh.positions[i], y: mesh.positions[i + 1] })
      // World displays are stored as Float32. Their rounded vertices can lie
      // just outside the double-precision profile that produced them. This
      // associates the body only; its full actual mesh still receives the part
      // clearance proof, and explicit workholding remains a separate obstacle.
      const halfUlp = (value: number) => value === 0 ? 2 ** -150
        : 2 ** Math.max(-150, Math.floor(Math.log2(Math.abs(value))) - 24)
      const errorX = mesh.positions instanceof Float32Array ? halfUlp(mesh.positions[i]) : 0
      const errorY = mesh.positions instanceof Float32Array ? halfUlp(mesh.positions[i + 1]) : 0
      if (errorX + errorY > CORNER_FIDELITY_MM) return false
      if (edges.some(edge => {
        const cross = side(edge, point)
        if (cross.n * sign >= 0n) return false
        const absolute = (q: StockQ) => stockQ(q.n < 0n ? -q.n : q.n, q.d)
        const roundoff = stockQAdd(stockQMul(absolute(edge.delta.x), stockQOf(errorY)),
          stockQMul(absolute(edge.delta.y), stockQOf(errorX)))
        return stockQCmp(absolute(cross), roundoff) > 0n
      })) return false
    }
    return true
  } catch (error) { if (error instanceof StockExactBound) return false; throw error }
}

function exactActualCutAnchor(point: ReachPoint, segments: NonNullable<ChamferCutSweep['actualSegments']>): boolean {
  try {
    return segments.some(segment => {
      // A finite segment is contained in its exact endpoint coordinate box.
      // Reject disjoint boxes before expensive rational point predicates.
      if (point.x < Math.min(segment.from.x, segment.to.x) || point.x > Math.max(segment.from.x, segment.to.x) ||
        point.y < Math.min(segment.from.y, segment.to.y) || point.y > Math.max(segment.from.y, segment.to.y)) return false
      return stockQDistanceWithin(stockQPoint(point), stockQPoint(segment.from), stockQPoint(segment.to), stockQ(0n))
    })
  } catch (error) {
    if (error instanceof StockExactBound) return false
    throw error
  }
}

/** Cover a closed region, never sample it. Shared child endpoints partition the
 * parent exactly even when the chosen midpoint rounded. Each certificate sees
 * an outward enclosing square; no rounded half-width can leave an inward gap.
 * The fixed budget limits total leaf/certificate work. Exhaustion is UNKNOWN,
 * represented by false, and therefore retains the original stock collision. */
function coveredContactRegion(
  x: number, y: number, pitch: number,
  covered: (x: number, y: number, pitch: number) => boolean,
): boolean {
  type Region = { minX: number; minY: number; maxX: number; maxY: number; depth: number }
  const stack: Region[] = [{ minX: x, minY: y, maxX: x + pitch, maxY: y + pitch, depth: 0 }]
  let visited = 0
  while (stack.length > 0) {
    if (++visited > 256) return false
    const r = stack.pop()!
    if (![r.minX, r.minY, r.maxX, r.maxY].every(Number.isFinite) ||
        !(r.maxX > r.minX) || !(r.maxY > r.minY)) return false
    let width = Math.max(r.maxX - r.minX, r.maxY - r.minY)
    if (!Number.isFinite(width) || !(width > 0)) return false
    // Advance one representable positive double. The following endpoint tests
    // establish enclosure directly; if one ULP did not suffice, do not certify.
    const view = new DataView(new ArrayBuffer(8))
    view.setFloat64(0, width)
    view.setBigUint64(0, view.getBigUint64(0) + 1n)
    width = view.getFloat64(0)
    if (!Number.isFinite(width) || !Number.isFinite(r.minX + width) || !Number.isFinite(r.minY + width) ||
        r.minX + width < r.maxX || r.minY + width < r.maxY) return false
    if (covered(r.minX, r.minY, width)) continue
    if (r.depth >= 6) return false
    const midX = r.minX + (r.maxX - r.minX) / 2, midY = r.minY + (r.maxY - r.minY) / 2
    if (!(midX > r.minX && midX < r.maxX && midY > r.minY && midY < r.maxY)) return false
    const depth = r.depth + 1
    stack.push(
      { minX: r.minX, minY: r.minY, maxX: midX, maxY: midY, depth },
      { minX: midX, minY: r.minY, maxX: r.maxX, maxY: midY, depth },
      { minX: r.minX, minY: midY, maxX: midX, maxY: r.maxY, depth },
      { minX: midX, minY: midY, maxX: r.maxX, maxY: r.maxY, depth },
    )
  }
  return true
}

/** Only cutter engagement in the SAME programmed contour sweep is intentional.
 * This never exempts fixtures, shank or holder, and never applies on descent.
 * The occupied cell must either be entirely inside the minimum actual band
 * radius of a contour segment, or be on the anchor side where its distance to
 * that contour is <= its distance to the proposed lead. Ambiguous cells stay
 * blocked. No cell slack or gouge tolerance expands the removal permission. */
export function checkChamferEngagementSweep(
  input: ClearSpaceCandidateSweep,
  cut: ChamferCutSweep,
): ClearSpaceCandidateReport {
  return checkCandidateSweep(input, cut)
}

/** A finite revolved profile, ordered tip upward, with a positive cutting height. */
function usableToolProfile(profile: ReturnType<typeof buildToolProfile>): boolean {
  return profile.cuttingMaxZ > 0 && Number.isFinite(profile.cuttingMaxZ) &&
    profile.vertices.length >= 2 &&
    !profile.vertices.some((v, i) => i > 0 && v.z < profile.vertices[i - 1].z) &&
    !profile.vertices.some(v => !Number.isFinite(v.r) || !Number.isFinite(v.z) || v.r < 0 || v.z < 0)
}

/** The whole assembly as swept radial bands, tip upward: the cutting head in
 * <= 0.05 mm bands (the existing gouge tolerance), then the actual non-cutting
 * silhouette, then the supplied shank/holder components. The existing shank
 * bands supply their conservative upper extent, but a shoulder/taper above
 * cuttingMaxZ can be wider than the nominal shank, so the actual silhouette is
 * kept too rather than inferred from fluteLength. Silhouette bands are labelled
 * 'shank' unless `neck` is given and contains them (WO-2786 reports the neck by
 * name; the clear-space candidate keeps its original labels). */
function assemblySweepBands(
  tool: Tool,
  profile: ReturnType<typeof buildToolProfile>,
  upper: readonly RadialComponent[],
  neck?: { bottomMm: number; topMm: number },
): (RadialComponent | { kind: 'cutter'; bottomOffsetMm: number; topOffsetMm: number; diameterMm: number })[] {
  const noncuttingProfile: RadialComponent[] = []
  for (let i = 0; i < profile.vertices.length - 1; i++) {
    const a = profile.vertices[i], b = profile.vertices[i + 1]
    const bottom = Math.max(a.z, profile.cuttingMaxZ)
    if (!(b.z > bottom)) continue
    const pieces = a.r === b.r ? 1 : Math.ceil((b.z - bottom) / GOUGE_TOLERANCE_MM)
    const radiusAt = (z: number) => a.r + (b.r - a.r) * (z - a.z) / (b.z - a.z)
    for (let p = 0; p < pieces; p++) {
      const z0 = bottom + (b.z - bottom) * p / pieces
      const z1 = bottom + (b.z - bottom) * (p + 1) / pieces
      const kind = neck && z0 >= neck.bottomMm - 1e-9 && z1 <= neck.topMm + 1e-9 ? 'neck' : 'shank'
      noncuttingProfile.push({ kind, bottomOffsetMm: z0, topOffsetMm: z1,
        diameterMm: 2 * Math.max(radiusAt(z0), radiusAt(z1)) })
    }
  }
  return [
    ...headBandsFor(tool, 0, 0, GOUGE_TOLERANCE_MM).map(band => ({
      kind: 'cutter' as const, bottomOffsetMm: band.bottom,
      topOffsetMm: band.top, diameterMm: 2 * band.radius,
    })),
    ...noncuttingProfile, ...upper,
  ]
}

/** Fixture-only validation for the existing ramp/helix fallback. Stock removal
 * remains owned by that strategy; no assembly component may touch other solids. */
export function checkProfileWorkholdingSweep(input: ClearSpaceCandidateSweep): ClearSpaceCandidateReport {
  return checkCandidateSweep({ ...input, part: undefined }, undefined, true)
}

function checkCandidateSweep(
  input: ClearSpaceCandidateSweep,
  cut?: ChamferCutSweep,
  workholdingOnly = false,
): ClearSpaceCandidateReport {
  const { from, to, tool, holder, part, workholding = [], workholdingAllowanceMm = 0 } = input
  const stock = input.stock && clearSpaceStockSnapshots.get(input.stock)
  const warnings: string[] = []
  const shank = shankComponents(tool, warnings)
  const holderResult = holderComponents(tool, holder, warnings)
  const base = {
    shankStatus: shank.status, holderStatus: holderResult.status, warnings,
    scope: holderResult.status === 'checked' ? 'tool-shank-and-holder' as const : 'tool-and-shank' as const,
  }
  const unchecked = (reason: string): ClearSpaceCandidateReport => ({ status: 'not-checked', reason, ...base })
  const hull = input.xyHull ? [from, to, ...input.xyHull] : undefined
  if (hull && (hull.length > 10 || from.z !== to.z || hull.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y)))) return unchecked('Invalid flat sweep enclosure.')
  if (hull && 256 * Number.EPSILON * Math.max(1, ...hull.flatMap(p => [Math.abs(p.x), Math.abs(p.y)])) > CONTACT_BIAS_MM / 64) return unchecked('Sweep enclosure exceeds the supported coordinate precision.')
  if (input.supportPlaneZ !== undefined && (!Number.isFinite(input.supportPlaneZ) || from.x !== to.x || from.y !== to.y ||
      from.z < input.supportPlaneZ || to.z < from.z)) return unchecked('Floor support applies only to an upward vertical withdrawal.')
  if (!['current', 'retained-envelope'].includes(input.evidence.stock) || !stock) return unchecked('Worker-constructed whole-cell stock evidence is unavailable.')
  if (input.evidence.frame !== 'world') return unchecked('Candidate and obstacles are not proved in the same world frame.')
  if (input.evidence.workholding !== 'complete') return unchecked('Workholding evidence is incomplete.')
  if (!Number.isFinite(workholdingAllowanceMm) || workholdingAllowanceMm < 0) return unchecked('Workholding allowance is invalid.')
  if (![from.x, from.y, from.z, to.x, to.y, to.z].every(Number.isFinite)) return unchecked('Candidate coordinates are invalid.')
  const { bounds, nx, ny, resolutionMm: cell, bottomZ, topZ } = stock
  if (stock.schemaVersion !== 1 || stock.representation !== 'z-dexel' || !bounds ||
      ![cell, bottomZ, bounds.minX, bounds.minY, bounds.minZ, bounds.maxX, bounds.maxY, bounds.maxZ].every(Number.isFinite) ||
      !(cell > 0) || !Number.isInteger(nx) || !Number.isInteger(ny) || nx <= 0 || ny <= 0 || topZ.length !== nx * ny ||
      !(bounds.maxX > bounds.minX) || !(bounds.maxY > bounds.minY) || !(bounds.maxZ > bounds.minZ) || bottomZ !== bounds.minZ ||
      nx * cell < bounds.maxX - bounds.minX - CONTACT_BIAS_MM || ny * cell < bounds.maxY - bounds.minY - CONTACT_BIAS_MM) {
    return unchecked('Prior-stock grid does not cover its declared bounds.')
  }
  let maxTop = clearSpaceValidatedMaxTop.get(input.stock!)
  if (maxTop === undefined) {
    maxTop = -Infinity
    for (const top of topZ) {
      if (!Number.isFinite(top) || top < bottomZ - CONTACT_BIAS_MM || top > retainedFloat32Ceil(bounds.maxZ)) {
        return unchecked('Prior-stock column is invalid.')
      }
      maxTop = Math.max(maxTop, top)
    }
    clearSpaceValidatedMaxTop.set(input.stock!, maxTop)
  }
  if ((part && !usableSweepColumns(part)) || workholding.some(columns => !usableSweepColumns(columns))) {
    return unchecked('Obstacle columns are invalid.')
  }
  const profile = buildToolProfile(tool)
  // A raised monotone cutter is a subset of the same cutter at the programmed
  // floor, within that cut's axial support. This lets the existing finite XY
  // subset certificates prove 3D lead chords, without granting a vertical
  // own-bore descent or permission to touch a fixture/non-cutting component.
  const raisedLead = !!cut?.leadChord && ((from.x !== to.x || from.y !== to.y) ||
    (input.supportPlaneZ === cut.z && to.z >= from.z && from.z >= cut.z)) &&
    Math.min(from.z, to.z) >= cut.z && profile.vertices.every((v, i) => i === 0 ||
      profile.vertices[i - 1].z >= profile.cuttingMaxZ || v.r >= profile.vertices[i - 1].r)
  const varyingLead = !!cut && (from.z !== cut.z || to.z !== cut.z)
  const supportPlane = input.supportPlaneZ ?? (hull && cut && from.z === cut.z && to.z === cut.z ? cut.z : undefined)
  if (cut && (cut.path.length < 2 || cut.path.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y)) ||
      (varyingLead && !raisedLead))) return unchecked('Intended engagement must be at the programmed contour depth or a raised monotone 3D lead chord.')
  if (cut?.actualSegments) {
    const segments = cut.actualSegments
    if (segments.length === 0 || !cut.path.some(p => p.x === segments[0].from.x && p.y === segments[0].from.y) ||
        segments.some((segment, i) => [segment.from, segment.to].some(p =>
          ![p.x, p.y, p.z].every(Number.isFinite) || p.z !== cut.z) ||
          (!hull && i > 0 && (segment.from.x !== segments[i - 1].to.x || segment.from.y !== segments[i - 1].to.y ||
            segment.from.z !== segments[i - 1].to.z)))) return unchecked('Actual cutting contact provenance is invalid.')
  }
  if (shank.status !== 'checked' || warnings.length > 0 || !usableToolProfile(profile)) {
    return unchecked('Tool or assigned holder profile is invalid.')
  }
  const departureTolerance = cut?.departureToleranceMm ?? 0
  if (!Number.isFinite(departureTolerance) || departureTolerance < 0 ||
      (departureTolerance > 0 && (!hull || !cut?.leadChord || !cut.actualSegments || varyingLead ||
        !cut.departureAnchor || cut.departureAnchor.z !== cut.z || !exactActualCutAnchor(cut.departureAnchor, cut.actualSegments)))) {
    return unchecked('Final-departure tolerance needs retained flat cutting provenance.')
  }
  const components = assemblySweepBands(tool, profile, [...shank.components, ...holderResult.components])
  if (components.length === 0) return unchecked('Tool profile has no usable sweep bands.')
  const distance2 = (p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => {
    const dx = b.x - a.x, dy = b.y - a.y, length2 = dx * dx + dy * dy
    const t = length2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2)) : 0
    return (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dy) ** 2
  }
  const cutEdges = hull && cut?.actualSegments ? cut.actualSegments : cut?.path.map((a, i) => ({
    from: { ...a, z: cut.z }, to: { ...cut.path[(i + 1) % cut.path.length], z: cut.z },
  }))
  const onCutSegment = cutEdges?.some(({ from: a, to: b }) => {
    return (hull ?? [from, to]).every(p => distance2(p, a, b) <= 1e-20)
  }) ?? false
  const anchor = cut && [from, to].find(p => cutEdges!.some(({ from: a, to: b }) => distance2(p, a, b) <= 1e-20))
  const free = anchor === from ? to : from
  // Keep actual-cut authority confined to the new stock/cutter union proof.
  const unionAnchor = cut?.actualSegments
    ? [from, to].find(p => exactActualCutAnchor(p, cut.actualSegments!)) ?? anchor : anchor
  const unionFree = unionAnchor === from ? to : from
  let exactUnionAnchorProof: boolean | undefined
  const hasExactUnionAnchor = () => exactUnionAnchorProof ??= !!(cut && unionAnchor && exactActualCutAnchor(unionAnchor,
    cut.actualSegments ?? cut.path.map((p, i) => ({ from: { ...p, z: cut.z },
      to: { ...cut.path[(i + 1) % cut.path.length], z: cut.z } }))))
  // One synchronous query owns these immutable exact constants. No stock,
  // tool, result or certificate is shared/cached across queries or mutations.
  const usePriorContactReuse = true
  let priorContactReuse: PriorContactReuse | undefined
  const contactConstants = (): PriorContactReuse | undefined => usePriorContactReuse
    ? priorContactReuse ??= { scalars: new Map(), cylinders: new Map() } : undefined
  const radiusAt = (z: number) => {
    for (let i = 0; i + 1 < profile.vertices.length; i++) {
      const a = profile.vertices[i], b = profile.vertices[i + 1]
      if (z >= a.z && z <= b.z && b.z > a.z) return a.r + (b.r - a.r) * (z - a.z) / (b.z - a.z)
    }
    return 0
  }
  // Radius-independent sufficient proof for the forward part of one cell.
  // If distance(p, finite cut edge) <= distance(p, finite lead), every actual
  // cutter cross-section contacting p is also inside the authored cut sweep.
  const forwardSubsetContained = (x: number, y: number, pitch: number): boolean => {
    if (!cut || !anchor) return false
    const dx = free.x - anchor.x, dy = free.y - anchor.y
    const leadLength = Math.hypot(dx, dy)
    // This margin SHRINKS permission. Expand the tested rectangle and retain
    // a back-side strip when clipping, then require strict interior proofs.
    const margin = CONTACT_BIAS_MM
    const scale = cut.path.reduce((largest, p) => Math.max(largest, Math.abs(p.x), Math.abs(p.y)),
      Math.max(1, Math.abs(x), Math.abs(y), Math.abs(anchor.x), Math.abs(anchor.y), Math.abs(free.x), Math.abs(free.y), pitch))
    const roundoff = 128 * Number.EPSILON * scale
    if (!Number.isFinite(scale) || !(pitch > 0) || !(leadLength > margin) || roundoff > margin / 64 ||
        roundoff * (1 + scale / leadLength) > margin / 16) return false
    const nx = dx / leadLength, ny = dy / leadLength
    const rectangle = [
      { x: x - margin - anchor.x, y: y - margin - anchor.y },
      { x: x + pitch + margin - anchor.x, y: y - margin - anchor.y },
      { x: x + pitch + margin - anchor.x, y: y + pitch + margin - anchor.y },
      { x: x - margin - anchor.x, y: y + pitch + margin - anchor.y },
    ]
    const forward = (p: { x: number; y: number }) => p.x * nx + p.y * ny
    const polygon: { x: number; y: number }[] = []
    for (let i = 0; i < rectangle.length; i++) {
      const a = rectangle[i], b = rectangle[(i + 1) % rectangle.length]
      const da = forward(a), db = forward(b)
      if (da >= -margin) polygon.push(a)
      if ((da >= -margin) !== (db >= -margin)) {
        const denominator = db - da
        // Reject an ill-conditioned intersection rather than trimming away
        // an uncertain contact region. Padding remains much larger than error.
        if (Math.abs(denominator) <= margin ||
            roundoff * (1 + pitch / Math.abs(denominator)) > margin / 16) return false
        const t = (-margin - da) / denominator
        if (!(t >= 0 && t <= 1)) return false
        polygon.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) })
      }
    }
    if (polygon.length < 3) return false
    // Signed distance to the infinite lead line must have one definite sign.
    const leadSide = polygon.map(p => nx * p.y - ny * p.x)
    const sign = leadSide.every(d => d >= margin) ? 1 : leadSide.every(d => d <= -margin) ? -1 : 0
    if (!sign) return false
    const interiorEdgeContained = cut.path.some((a, i) => {
      const b = cut.path[(i + 1) % cut.path.length]
      if (distance2(anchor, a, b) > 1e-20) return false
      const ex = b.x - a.x, ey = b.y - a.y, length = Math.hypot(ex, ey)
      if (!(length > 2 * margin) || roundoff * (1 + scale / length) > margin / 16) return false
      const ux = ex / length, uy = ey / length
      return polygon.every((p, n) => {
        const px = p.x + (anchor.x - a.x), py = p.y + (anchor.y - a.y)
        const along = px * ux + py * uy
        const cutSide = ux * py - uy * px
        const leadDistance = sign * leadSide[n]
        // Vertex tests suffice: projection and both signed-distance
        // inequalities are affine over this convex polygon. Finite lead
        // distance >= line distance; finite cut distance equals line distance.
        return along >= margin && along <= length - margin &&
          leadDistance - cutSide >= margin && leadDistance + cutSide >= margin
      })
    })
    if (interiorEdgeContained) return true
    // A single ACTUAL finite endpoint must certify the entire same polygon.
    // |p-B|² - cross(n,p)² is convex (Hessian 2*n*n^T), so a strict negative
    // value at every vertex bounds the whole polygon, including its interior.
    // Shared conditioning checks bound linear arithmetic uncertainty below
    // margin. Local coordinates are <= 2*scale+margin; this squared-unit
    // allowance bounds subtraction, dot/cross and square errors conservatively.
    // It shrinks permission; it never enlarges authored removal or a radius.
    const squaredUncertainty = 64 * scale * margin + 16 * margin * margin
    const endpointContained = cut.path.some(endpoint => polygon.every((p, i) => {
      const px = p.x + (anchor.x - endpoint.x), py = p.y + (anchor.y - endpoint.y)
      const gap = leadSide[i] * leadSide[i] - (px * px + py * py)
      return Number.isFinite(gap) && gap > squaredUncertainty
    }))
    return endpointContained
  }
  const chordUnions: { anchor: ReachPoint; free: ReachPoint; reuse: PriorContactReuse }[] = []
  if (cut?.leadChord && (!varyingLead || raisedLead)) {
    const segments = cut.actualSegments ?? cut.path.map((a, i) => ({ from: { ...a, z: cut.z }, to: { ...cut.path[(i + 1) % cut.path.length], z: cut.z } }))
    for (const segment of segments) {
      const a = segment.from, b = segment.to
      const ex = b.x - a.x, ey = b.y - a.y, length = Math.hypot(ex, ey)
      const scale = Math.max(1, Math.abs(a.x), Math.abs(a.y), Math.abs(b.x), Math.abs(b.y), Math.abs(from.x), Math.abs(from.y), Math.abs(to.x), Math.abs(to.y))
      const margin = CONTACT_BIAS_MM
      if (!(length > margin) || 256 * Number.EPSILON * scale * (1 + scale / length) > margin / 64) continue
      const station = (hull ?? [from, to]).map(p => ({ along: ((p.x - a.x) * ex + (p.y - a.y) * ey) / length,
        side: ((p.y - a.y) * ex - (p.x - a.x) * ey) / length }))
      if (!station.every(p => p.along >= -margin && p.along <= length + margin)) continue
      try {
        const origin = stockQPoint(a), edge = stockQDelta(stockQPoint(b), origin)
        const length2 = stockQDot(edge, edge)
        const exact = (hull ?? [from, to]).map(p => {
          const v = stockQDelta(stockQPoint(p), origin)
          return { along: stockQDot(v, edge), side: stockQSub(stockQMul(edge.x, v.y), stockQMul(edge.y, v.x)) }
        })
        if (!exact.every(p => p.along.n >= 0n && stockQCmp(p.along, length2) <= 0n)) continue
        const sign = exact.every(p => p.side.n >= 0n) ? 1 : exact.every(p => p.side.n <= 0n) ? -1 : 0
        if (!sign || exact.every(p => p.side.n === 0n)) continue
        const lead = { x: stockQMul(edge.y, stockQ(BigInt(-sign))), y: stockQMul(edge.x, stockQ(BigInt(sign))) }
        chordUnions.push({ anchor: a, free: from, reuse: { scalars: new Map(), cylinders: new Map(), geometry: { origin, lead, valid: true } } })
      } catch (error) { if (!(error instanceof StockExactBound)) throw error }
    }
  }
  const chordAuthoredCoversCell = (x: number, y: number, pitch: number): boolean => {
    if (chordUnions.length === 0) return false
    try {
      const left = stockQSub(stockQOf(x), stockQOf(CONTACT_BIAS_MM))
      const bottom = stockQSub(stockQOf(y), stockQOf(CONTACT_BIAS_MM))
      const right = stockQAdd(stockQAdd(stockQOf(x), stockQOf(pitch)), stockQOf(CONTACT_BIAS_MM))
      const top = stockQAdd(stockQAdd(stockQOf(y), stockQOf(pitch)), stockQOf(CONTACT_BIAS_MM))
      const corners = [{ x: left, y: bottom }, { x: right, y: bottom }, { x: left, y: top }, { x: right, y: top }]
      return chordUnions.some(proof => {
        const { origin, lead } = proof.reuse.geometry!
        return corners.every(p => stockQDot(stockQDelta(p, origin), lead).n <= 0n)
      })
    } catch (error) { if (error instanceof StockExactBound) return false; throw error }
  }
  // Projecting every chord centre onto one finite authored segment moves it
  // toward all points behind that segment's line. Only the forward polygon
  // therefore needs prior-removal proof. Its partition uses exact rational
  // edge normals; no sampled contact, cell slack or invented cut anchor.
  const chordUnionCovered = (x: number, y: number, pitch: number, low: number, high: number) =>
    !!cut && chordUnions.some(proof => priorCutCoversForwardCell(stock.priorCuts, x, y, pitch,
      proof.anchor, proof.free, cut.path, low, high, cut.actualSegments, proof.reuse))
  const budgetedDepartureContact = (x: number, y: number, pitch: number, radius: number): boolean => {
    if (departureTolerance > 0 && cut?.departureAnchor) {
      // Certify the ENTIRE contact region against the allocated cut envelope.
      // Exact sums/distances never turn a numeric epsilon into cutting permission.
      const expanded = radius + departureTolerance
      if (Number.isFinite(expanded)) {
        const padded = [{ x: x - CONTACT_BIAS_MM, y: y - CONTACT_BIAS_MM },
          { x: x + pitch + CONTACT_BIAS_MM, y: y - CONTACT_BIAS_MM },
          { x: x + pitch + CONTACT_BIAS_MM, y: y + pitch + CONTACT_BIAS_MM },
          { x: x - CONTACT_BIAS_MM, y: y + pitch + CONTACT_BIAS_MM }]
        try {
          const permittedRadius = stockQAdd(stockQOf(radius), stockQOf(departureTolerance))
          const anchor = cut.departureAnchor!
          if (padded.every(p => distance2(p, anchor, anchor) <= (expanded + CONTACT_BIAS_MM) ** 2) &&
              padded.every(p => stockQDistanceWithin(stockQPoint(p), stockQPoint(anchor), stockQPoint(anchor), permittedRadius))) return true
        } catch (error) { if (!(error instanceof StockExactBound)) throw error }
      }
    }
    return false
  }
  const permittedCell = (x: number, y: number, pitch: number, radius: number): boolean => {
    if (!cut) return false
    if (onCutSegment) return true // candidate sweep is a subset of the authored cut sweep
    const corners = [{ x, y }, { x: x + pitch, y }, { x, y: y + pitch }, { x: x + pitch, y: y + pitch }]
    // On this half-plane the anchor is the nearest lead point. Since the cut
    // contains the anchor, any ACTUAL cutter contact is also inside the cut.
    if (!hull && anchor && corners.every(p => (p.x - anchor.x) * (free.x - anchor.x) +
        (p.y - anchor.y) * (free.y - anchor.y) <= 0)) return true
    if (cutEdges!.some(({ from: a, to: b }) => corners.every(p => distance2(p, a, b) <= radius * radius))) return true
    // For every center in the convex hull, this exact half-plane predicate
    // makes the retained cut anchor the nearest pose to the entire cell.
    if (hull && unionAnchor && hasExactUnionAnchor() && corners.every(p =>
        hull.every(q => (p.x - unionAnchor.x) * (q.x - unionAnchor.x) + (p.y - unionAnchor.y) * (q.y - unionAnchor.y) <= 0))) {
      try {
        const origin = stockQPoint(unionAnchor), directions = hull.map(p => stockQDelta(stockQPoint(p), origin))
        if (corners.every(p => { const offset = stockQDelta(stockQPoint(p), origin)
          return directions.every(d => stockQDot(offset, d).n <= 0n) })) return true
      } catch (error) { if (!(error instanceof StockExactBound)) throw error }
    }
    return (!hull && forwardSubsetContained(x, y, pitch)) || chordAuthoredCoversCell(x, y, pitch) ||
      budgetedDepartureContact(x, y, pitch, radius)
  }
  // Compare the axial support to the exact sum: rounding up must not grant
  // removal above the already executed cutter's physical cutting height.
  const withinExecutedCutHeight = (top: number): boolean => {
    if (!cut || !Number.isFinite(top)) return false
    try { return stockQCmp(stockQOf(top), stockQAdd(stockQOf(cut.z), stockQOf(profile.cuttingMaxZ))) <= 0 }
    catch (error) { if (error instanceof StockExactBound) return false; throw error }
  }
  for (const component of components) {
    const radius = component.diameterMm / 2
    const bandBottom = Math.min(from.z, to.z) + component.bottomOffsetMm
    // Stock alignment must not raise the physical bottom used to certify
    // prior removal (whose authored floors remain doubles). Preserve the
    // existing downward alignment/bias, including when Float32 rounds up.
    const low = Math.min(bandBottom, Math.fround(bandBottom)) - CONTACT_BIAS_MM
    const high = component.topOffsetMm === undefined ? Infinity
      : Math.max(from.z, to.z) + component.topOffsetMm + CONTACT_BIAS_MM
    const intendedRadius = Math.min(radiusAt(Math.max(0, component.bottomOffsetMm - CONTACT_BIAS_MM)),
      radiusAt(component.topOffsetMm ?? component.bottomOffsetMm))
    const stockCutterEligible = component.kind === 'cutter' && (!varyingLead || withinExecutedCutHeight(maxTop))
    const intendedCell = (originX: number, originY: number, pitch: number, width: number, c: number, partColumns?: SolidColumns) => {
      if (component.kind !== 'cutter') return false
      const x = originX + (c % width) * pitch, y = originY + Math.floor(c / width) * pitch
      if (permittedCell(x, y, pitch, intendedRadius)) return true
      // A part's coarse column is an enclosure too. Only this explicitly
      // budgeted cutter phase can refine it; fixtures/shank/holder remain strict.
      return !!partColumns && departureTolerance > 0 && coveredContactRegion(x, y, pitch, (a, b, size) =>
        !(hull ? hullMayContactCell(hull, radius, a, b, size) : capsuleMayContactCell(from, to, radius, a, b, size)) ||
        clearSpacePartLeafDisjoint(partColumns, a, b, size, low, high, supportPlane) ||
        permittedCell(a, b, size, intendedRadius))
    }
    const hitsSolid = (columns: SolidColumns, allowCut = false, allowance = 0) => sweepColumns(
      columns.originX, columns.originY, columns.cell, columns.nx, columns.ny, from, to, radius + allowance,
      c => {
        for (let k = columns.spanStart[c]; k < columns.spanStart[c + 1]; k += 2) {
          // A flat departure stays on its authored floor. Tip contact with a
          // part ending at that exact plane is support, not penetration. This
          // never permits material above the floor or any fixture contact.
          if (allowCut && supportPlane !== undefined && component.kind === 'cutter' && columns.spanZ[k + 1] <= supportPlane) continue
          if (columns.spanZ[k] <= high + allowance && columns.spanZ[k + 1] >= low - allowance &&
              !(allowCut && (!varyingLead || withinExecutedCutHeight(columns.spanZ[k + 1])) &&
                intendedCell(columns.originX, columns.originY, columns.cell, columns.nx, c, columns))) return true
        }
        return false
      },
      c => {
        // Pure Z eligibility only. Permission and diagnostic-producing hits
        // remain after spatial qualification, in their original traversal order.
        for (let k = columns.spanStart[c]; k < columns.spanStart[c + 1]; k += 2) {
          if (allowCut && supportPlane !== undefined && component.kind === 'cutter' && columns.spanZ[k + 1] <= supportPlane) continue
          if (columns.spanZ[k] <= high + allowance && columns.spanZ[k + 1] >= low - allowance) return true
        }
        return false
      },
      hull,
    )
    const priorReuse: PriorContactReuse = { scalars: new Map(), cylinders: new Map() }
    const priorRegionCovered = (x: number, y: number, pitch: number, retainedTop: number) =>
      !!hull && priorCutCoversForwardCell(stock.priorCuts, x, y, pitch, from, to, [],
        // The tip cannot meet material below its exact supported floor.
        // Broad-phase Float32 alignment remains conservative everywhere else.
        Math.max(low, bottomZ, supportPlane ?? -Infinity), Math.min(high, retainedTop), undefined, priorReuse, true)
    let obstacle: ReachObstacle | undefined
    let firstStockRejection: ClearSpaceStockRejection | undefined
    if (workholding.some(columns => hitsSolid(columns, false, workholdingAllowanceMm))) obstacle = 'workholding'
    else if (part && hitsSolid(part, true)) obstacle = 'part'
    else if (!workholdingOnly && maxTop > bottomZ && maxTop >= low && bottomZ <= high &&
      sweepColumns(bounds.minX, bounds.minY, cell, nx, ny, from, to, radius,
      c => {
        let hit = topZ[c] > bottomZ && topZ[c] >= low && bottomZ <= high &&
          !(stockCutterEligible && intendedCell(bounds.minX, bounds.minY, cell, nx, c)) &&
          !(stockCutterEligible && chordUnionCovered(bounds.minX + (c % nx) * cell, bounds.minY + Math.floor(c / nx) * cell, cell, low, high)) &&
          !(stockCutterEligible && !hull && cut && unionAnchor && priorCutCoversForwardCell(
            stock.priorCuts, bounds.minX + (c % nx) * cell, bounds.minY + Math.floor(c / nx) * cell,
            cell, unionAnchor, unionFree, cut.path, low, high, cut.actualSegments, contactConstants()))
        // Refine ONLY an otherwise rejected stock/cutter engagement. Every
        // leaf retains the original maximum band radius, full Z enclosure and
        // finite lead. True spatial overlap is not permission: each residual
        // region needs authored contact or validated prior-removal authority.
        if (hit && component.kind === 'cutter' && (hull || (stockCutterEligible && cut && (!unionAnchor || hasExactUnionAnchor())))) {
          const covered = coveredContactRegion(bounds.minX + (c % nx) * cell,
            bounds.minY + Math.floor(c / nx) * cell, cell, (x, y, width) =>
              !(hull ? hullMayContactCell(hull, radius, x, y, width) : capsuleMayContactCell(from, to, radius, x, y, width)) ||
              (stockCutterEligible && (permittedCell(x, y, width, intendedRadius) ||
              chordUnionCovered(x, y, width, low, high) ||
              (!hull && unionAnchor !== undefined && priorCutCoversForwardCell(stock.priorCuts, x, y, width,
                unionAnchor, unionFree, cut!.path, low, high, cut!.actualSegments, contactConstants())))) ||
              priorRegionCovered(x, y, width, topZ[c]))
          if (covered) hit = false
        }
        if (hit && input.includeFirstStockRejection) {
          const ix = c % nx, iy = Math.floor(c / nx)
          const x = bounds.minX + ix * cell, y = bounds.minY + iy * cell
          const cutterEligible = component.kind === 'cutter'
          // A rejected intendedCell proves these visited permission branches
          // returned false. Do not rerun them or evaluate skipped branches.
          const permissionVisited = cutterEligible && !!cut
          firstStockRejection = {
            column: c,
            cell: { ix, iy, minX: x, minY: y, maxX: x + cell, maxY: y + cell,
              pitch: cell, topZ: topZ[c], bottomZ },
            band: { component: component.kind, bottomOffsetMm: component.bottomOffsetMm,
              topOffsetMm: component.topOffsetMm ?? null, sweepRadiusMm: radius,
              expandedRadiusMm: radius + cell * Math.SQRT1_2 + CONTACT_BIAS_MM,
              intendedRadiusMm: intendedRadius, lowZ: low, highZ: Number.isFinite(high) ? high : null,
              highUnbounded: high === Infinity },
            permission: { cutterEligible, cutAvailable: !!cut,
              onCutSegment: permissionVisited ? onCutSegment : null,
              anchor: permissionVisited && anchor ? { x: anchor.x, y: anchor.y, z: anchor.z } : null,
              free: permissionVisited && anchor ? { x: free.x, y: free.y, z: free.z } : null,
              anchorHalfPlane: permissionVisited && anchor ? false : null,
              wholeCellContainment: permissionVisited ? false : null,
              forwardSubsetDomination: permissionVisited && anchor ? false : null },
            exactContactSubset: 'not-computed',
          }
        }
        return hit
      },
      c => topZ[c] > bottomZ && topZ[c] >= low && bottomZ <= high &&
        !(supportPlane !== undefined && component.kind === 'cutter' && stock.supportTopZ[c] <= supportPlane), hull)) obstacle = 'stock'
    if (obstacle) return { status: 'collision', blocker: { component: component.kind, obstacle }, ...base,
      ...(firstStockRejection ? { firstStockRejection } : {}) }
  }
  return { status: 'clear', ...base }
}

// ── WO-2786: the whole assembly against everything, for ONE proposed move ────
//
// Step 2 of outside-in roughing (proposal on wo/WO-2654, "Later increments" 2).
// A READ-ONLY candidate query: nothing in production calls it yet. It reuses
// this file's one sweep implementation (the clear-space candidate's bands and
// column sweep) and adds exactly one permission: on a CUTTING move the cutting
// head may meet stock - that is removal. Everything else that touches is a
// collision: the cutting head in the part or the workholding, or on a
// non-cutting move in stock; any neck, shank or holder contact with stock,
// part or workholding. Non-cutting contact is never removal.
//
// Geometry that is absent or unreadable is UNRESOLVED with a reason, never
// assumed clear. A missing holder or stickout is unresolved only when the
// assembly that IS known clears; a proven contact is a collision either way.
// The operator's quiet missing-holder policy (WO-1626) is untouched: this query
// raises no warning and is consulted by nothing that emits a toolpath.

export type AssemblyEnvelopeUnresolved =
  | 'coordinates-invalid'
  | 'allowance-invalid'
  | 'obstacle-invalid'
  | 'tool-profile-invalid'
  | 'holder-invalid'
  | 'holder-missing'
  | 'stickout-missing'

export interface AssemblyEnvelopeSweep {
  readonly from: ReachPoint
  readonly to: ReachPoint
  readonly tool: Tool
  readonly holder?: ToolHolder
  /** Material present now, as column spans in the move's frame. Never mutated. */
  readonly stock: SolidColumns
  /** The protected part, as column spans in the move's frame. */
  readonly part: SolidColumns
  /** Every fixture, as column spans. Empty = proven none. */
  readonly workholding: readonly SolidColumns[]
  /** True for a cutting move: the cutting head may meet stock. */
  readonly cutsStock: boolean
  /** Kept radially and axially by neck/shank/holder from part and stock, and by
   *  every component - the cutter included - from the workholding, mm. */
  readonly allowanceMm: number
  /** Kept radially and axially by the cutting head from the part (stock to leave), mm. */
  readonly partAllowanceMm: number
}

export interface AssemblyEnvelopeReport {
  readonly status: 'clear' | 'collision' | 'unresolved'
  /** Set exactly when status === 'unresolved'. */
  readonly reason?: AssemblyEnvelopeUnresolved
  /** Every forbidden contact, ordered cutter, neck, shank, holder, then part,
   *  stock, workholding. */
  readonly collisions: readonly ReachBlocker[]
  /** The cutting head meets stock on a cutting move. Never set by neck, shank or
   *  holder contact, nor on a non-cutting move (that contact is a collision). */
  readonly removesStock: boolean
  readonly shankStatus: HolderClearanceReport['shankStatus']
  readonly holderStatus: HolderClearanceReport['holderStatus']
}

// The cutting head's lowest point may rest on stock it stands on - the floor a
// cut just left, a step-up leaving it - without that being removal or a crash.
// Material must rise more than this above the tip to count. Same figure and
// reason as cam3d's TRAVERSE_INTRUSION_TOLERANCE_MM (f32 tops); it applies to
// the cutting head against stock only, never to the part, workholding or any
// non-cutting component, and it widens nothing radially.
const ENVELOPE_FLOOR_TOLERANCE_MM = 1e-3

const ENVELOPE_COMPONENT_ORDER: readonly ReachComponent[] = ['cutter', 'neck', 'shank', 'holder']
const ENVELOPE_OBSTACLE_ORDER: readonly ReachObstacle[] = ['part', 'stock', 'workholding']

/** Judge one LINEAR move of the whole tool assembly. Z is enclosed over the
 * entire segment (as in the clear-space candidate), so a diagonal move can
 * over-report, never miss; column selection is conservative by a half cell. */
export function checkAssemblyEnvelopeSweep(input: AssemblyEnvelopeSweep): AssemblyEnvelopeReport {
  const { from, to, tool, holder, stock, part, workholding, cutsStock, allowanceMm, partAllowanceMm } = input
  const warnings: string[] = []
  const shank = shankComponents(tool, warnings)
  const holderResult = holderComponents(tool, holder, warnings)
  const base = { shankStatus: shank.status, holderStatus: holderResult.status }
  const unresolved = (reason: AssemblyEnvelopeUnresolved): AssemblyEnvelopeReport =>
    ({ status: 'unresolved', reason, collisions: [], removesStock: false, ...base })
  if (![from.x, from.y, from.z, to.x, to.y, to.z].every(Number.isFinite)) return unresolved('coordinates-invalid')
  if (![allowanceMm, partAllowanceMm].every(v => Number.isFinite(v) && v >= 0)) return unresolved('allowance-invalid')
  if (![stock, part, ...workholding].every(usableSweepColumns)) return unresolved('obstacle-invalid')
  let profile: ReturnType<typeof buildToolProfile>
  try { profile = buildToolProfile(tool) } catch { return unresolved('tool-profile-invalid') }
  if (shank.status !== 'checked' || !usableToolProfile(profile)) return unresolved('tool-profile-invalid')
  const holderInvalid = holderResult.status === 'missing-profile' && warnings.length > 0

  const components = assemblySweepBands(tool, profile,
    [...shank.components, ...holderResult.components], toolNeckBand(tool))
  const found = new Set<string>()
  let removesStock = false
  const tipZ = Math.min(from.z, to.z)
  const hits = (
    columns: SolidColumns, component: (typeof components)[number], allowance: number, floorTolerant = false,
  ): boolean => {
    const bandBottom = tipZ + component.bottomOffsetMm - allowance
    const aligned = Math.min(bandBottom, Math.fround(bandBottom)) - CONTACT_BIAS_MM
    const low = floorTolerant ? Math.max(aligned, tipZ + ENVELOPE_FLOOR_TOLERANCE_MM) : aligned
    const high = component.topOffsetMm === undefined ? Infinity
      : Math.max(from.z, to.z) + component.topOffsetMm + allowance + CONTACT_BIAS_MM
    const overlaps = (c: number): boolean => {
      for (let k = columns.spanStart[c]; k < columns.spanStart[c + 1]; k += 2) {
        if (columns.spanZ[k] <= high && columns.spanZ[k + 1] >= low) return true
      }
      return false
    }
    return sweepColumns(columns.originX, columns.originY, columns.cell, columns.nx, columns.ny,
      from, to, component.diameterMm / 2 + allowance, overlaps, overlaps)
  }
  const record = (component: ReachComponent, obstacle: ReachObstacle) => found.add(`${component}:${obstacle}`)
  const has = (component: ReachComponent, obstacle: ReachObstacle) => found.has(`${component}:${obstacle}`)
  for (const component of components) {
    const cutter = component.kind === 'cutter'
    if (!has(component.kind, 'workholding') && workholding.some(columns => hits(columns, component, allowanceMm))) {
      record(component.kind, 'workholding')
    }
    if (!has(component.kind, 'part') && hits(part, component, cutter ? partAllowanceMm : allowanceMm)) {
      record(component.kind, 'part')
    }
    if (cutter && cutsStock) {
      // Permitted contact only: this is the removal the move exists for.
      if (!removesStock && hits(stock, component, 0, true)) removesStock = true
    } else if (!has(component.kind, 'stock') && hits(stock, component, cutter ? 0 : allowanceMm, cutter)) {
      record(component.kind, 'stock')
    }
  }
  const collisions: ReachBlocker[] = []
  for (const component of ENVELOPE_COMPONENT_ORDER) {
    for (const obstacle of ENVELOPE_OBSTACLE_ORDER) {
      if (has(component, obstacle)) collisions.push({ component, obstacle })
    }
  }
  if (collisions.length > 0) return { status: 'collision', collisions, removesStock, ...base }
  const reason: AssemblyEnvelopeUnresolved | undefined = holderInvalid ? 'holder-invalid'
    : holderResult.status === 'missing-profile' ? 'holder-missing'
    : holderResult.status === 'missing-stickout' ? 'stickout-missing' : undefined
  if (reason) return { status: 'unresolved', reason, collisions, removesStock, ...base }
  return { status: 'clear', collisions, removesStock, ...base }
}

/** P0-104 scorer fast path: the lowest bottom offset above the tool tip of any neck, shank or
 * holder band that checkAssemblyEnvelopeSweep sweeps for this tool and holder (Infinity when it has
 * none), or undefined when that check would answer 'unresolved' for every clear move of this tool
 * and holder (profile, shank or holder not resolved). Same preamble and bands as the check itself,
 * so a move whose obstacle span tops all stay below tipZ + this offset - allowance - CONTACT_BIAS_MM
 * meets nothing with those components. The cutting head is not covered. */
export function assemblyEnvelopeUpperFloorOffsetMm(tool: Tool, holder?: ToolHolder): number | undefined {
  const warnings: string[] = []
  const shank = shankComponents(tool, warnings)
  const holderResult = holderComponents(tool, holder, warnings)
  let profile: ReturnType<typeof buildToolProfile>
  try { profile = buildToolProfile(tool) } catch { return undefined }
  if (shank.status !== 'checked' || !usableToolProfile(profile)) return undefined
  if (holderResult.status === 'missing-profile' || holderResult.status === 'missing-stickout') return undefined
  let lowest = Infinity
  for (const band of assemblySweepBands(tool, profile, [...shank.components, ...holderResult.components], toolNeckBand(tool))) {
    if (band.kind !== 'cutter') lowest = Math.min(lowest, band.bottomOffsetMm)
  }
  return lowest
}

/** The same obstacle validation checkAssemblyEnvelopeSweep applies (P0-104 fast path). */
export function assemblySweepColumnsUsable(columns: SolidColumns): boolean {
  return usableSweepColumns(columns)
}

/**
 * Trim a computed toolpath to what the tool assembly can reach. Nothing is
 * refused: positions where the neck, shank or holder would come within the
 * allowance of the part or the stock - or where the cutter itself would cut the
 * part - are left out, the cut stops at the last clear position, backs out along
 * its own path to where it can lift straight up, and re-enters where it can come
 * straight down. A path with nothing to trim is returned as the same array.
 */
export function trimToolpathToAssemblyReach({
  moves,
  tool,
  plungeRate,
  operatorPlunge = false,
  holder,
  part,
  stock,
  workholding = [],
  allowanceMm,
  columnTiles = true,
  dropEmptyVisits,
  cutterStockAboveZ,
  cutterStockBandDepthMm = 0,
  cutterStockCutRegions,
}: ToolReachCheck): ToolReachResult {
  const warnings: string[] = []
  const shank = shankComponents(tool, warnings)
  const holderResult = holderComponents(tool, holder, warnings)
  const components = [...shank.components, ...holderResult.components]
  const base = {
    shankStatus: shank.status,
    holderStatus: holderResult.status,
    warnings,
  }
  const unchanged: ToolReachResult = { moves, trimmed: false, stops: [], raised: [], ...base }
  if (moves.length === 0 || (!part && !stock && workholding.length === 0)) return unchanged

  const allowance = Math.max(0, allowanceMm)
  // Against workholding nothing touches by design: the whole cutting head, at its
  // full profile radius, keeps the allowance like the rest of the assembly.
  const fixtureHead = workholding.length > 0 ? headBandsFor(tool, 0, 0) : []
  const gougeTolerance = part ? Math.max(GOUGE_TOLERANCE_MM, 2 * part.cell * Math.SQRT1_2) : 0
  // WO-1975: sloped head segments are split to bands no taller than the gouge
  // tolerance, so a V-bit's cone is a cone and not a full-width cylinder.
  const head = part ? headBandsFor(tool, gougeTolerance, part.cell * Math.SQRT1_2, gougeTolerance) : []
  const headIndex = indexHeadBands(head)
  const partSlack = part ? part.cell * Math.SQRT1_2 : 0
  const stockSlack = stock ? stock.resolutionMm * Math.SQRT1_2 : 0
  // WO-2930: one coarse max-top grid per obstacle grid for this trim (see ColumnTiles).
  const partTiles = columnTiles && part ? buildColumnTiles(part) : null
  const stockTiles = columnTiles && stock ? buildStockTiles(stock) : null
  const fixtureTiles = columnTiles ? workholding.map(buildColumnTiles) : []

  // A head coming straight down bores the hole its own narrower neck follows it
  // into, so a descending neck is not rubbing the stock that head just removed.
  const profile = buildToolProfile(tool)
  // P1-126: the head against stock standing above the Chamfer's top face.
  const stockAboveHead = stock && cutterStockAboveZ !== undefined && Number.isFinite(cutterStockAboveZ)
    ? {
      faceZ: cutterStockAboveZ, profile, leftoverMm: Math.max(0, cutterStockBandDepthMm),
      levelZ: chamferLevel(stock, moves, cutterStockAboveZ, headRadiusUpTo(profile, Math.max(0, cutterStockBandDepthMm))),
      keptTop: keptTopReader(stock, cutterStockCutRegions),
    } : undefined
  const boreRadius = profile.vertices.reduce(
    (widest, vertex) => vertex.z <= profile.cuttingMaxZ + 1e-9 ? Math.max(widest, vertex.r) : widest, 0)

  const blockerAt = (x: number, y: number, z: number, riseTo: number, descending: boolean): ReachBlocker | null => {
    const lift = Math.max(0, riseTo - z)
    for (const component of components) {
      const radius = component.diameterMm / 2 + allowance
      const bottom = z + component.bottomOffsetMm - allowance
      if (part) {
        const top = component.topOffsetMm === undefined
          ? Number.POSITIVE_INFINITY
          : z + lift + component.topOffsetMm + allowance
        if (partHitsCylinder(part, x, y, radius + partSlack, bottom, top, partTiles)) {
          return { component: component.kind, obstacle: 'part' }
        }
      }
      const inOwnBore = descending && radius <= boreRadius
      if (stock && !inOwnBore && stockHitsCylinder(stock, x, y, radius + stockSlack, bottom, stockTiles)) {
        return { component: component.kind, obstacle: 'stock' }
      }
    }
    if (part && head.length > 0) {
      if (partHitsHead(part, x, y, headIndex, z, lift, gougeTolerance, partTiles)) {
        return { component: 'cutter', obstacle: 'part' }
      }
    }
    const besideEdge = stockAboveHead ? stockHitsHeadAbove(stock!, x, y, z, stockAboveHead, allowance, stockSlack, stockTiles) : null
    if (besideEdge) return { component: 'cutter', obstacle: 'stock', side: besideEdge }
    for (let f = 0; f < workholding.length; f++) {
      const fixture = workholding[f]
      const tiles = fixtureTiles[f]
      const slack = fixture.cell * Math.SQRT1_2
      for (const band of fixtureHead) {
        if (partHitsCylinder(fixture, x, y, band.radius + allowance + slack,
          z + band.bottom - allowance, z + lift + band.top + allowance, tiles)) {
          return { component: 'cutter', obstacle: 'workholding' }
        }
      }
      for (const component of components) {
        const top = component.topOffsetMm === undefined
          ? Number.POSITIVE_INFINITY
          : z + lift + component.topOffsetMm + allowance
        if (partHitsCylinder(fixture, x, y, component.diameterMm / 2 + allowance + slack,
          z + component.bottomOffsetMm - allowance, top, tiles)) {
          return { component: component.kind, obstacle: 'workholding' }
        }
      }
    }
    return null
  }

  // ── WO-1577: non-cutting moves go OVER the workholding, never through it ───
  //
  // Same obstacle columns as the trim above - there is no second model. The one
  // number a raise needs is the lowest TIP z at which nothing of the assembly is
  // within the allowance of a jaw, and that number is easy because every part of
  // the tool sits at the tip or above it: for a band or component standing
  // `offset` above the tip, the tip clears a jaw topping out at `top` once it is
  // at `top + allowance - offset`. The binding term is therefore the cutting
  // head's own bottom (offset 0) whenever the head is over the jaw at all, and a
  // wide holder 40 mm up stops mattering, which is why a raise lifts by the jaw
  // and not by the widest thing on the spindle.
  const raised: RaisedTraverse[] = []

  /** Lowest tip z that keeps the whole assembly clear of workholding at (x, y). */
  const clearTipZAt = (x: number, y: number): number => {
    let need = Number.NEGATIVE_INFINITY
    for (const fixture of workholding) {
      const slack = fixture.cell * Math.SQRT1_2
      for (const band of fixtureHead) {
        const top = highestSpanTop(fixture, x, y, band.radius + allowance + slack)
        if (top > Number.NEGATIVE_INFINITY) need = Math.max(need, top + allowance - band.bottom)
      }
      for (const component of components) {
        const top = highestSpanTop(fixture, x, y, component.diameterMm / 2 + allowance + slack)
        if (top > Number.NEGATIVE_INFINITY) need = Math.max(need, top + allowance - component.bottomOffsetMm)
      }
    }
    return need > Number.NEGATIVE_INFINITY ? need + RAISE_MARGIN_MM : need
  }

  /** Sample points along an XY corridor, endpoints included. */
  const corridor = (from: ReachPoint, to: ReachPoint): { x: number; y: number }[] => {
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / REACH_STEP_MM))
    const pts: { x: number; y: number }[] = []
    for (let step = 0; step <= steps; step++) {
      const t = step / steps
      pts.push({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t })
    }
    return pts
  }

  /** The lowest tip z that clears the workholding everywhere along a corridor. */
  const clearTipZAlong = (from: ReachPoint, to: ReachPoint): number =>
    corridor(from, to).reduce((need, p) => Math.max(need, clearTipZAt(p.x, p.y)), Number.NEGATIVE_INFINITY)

  /** Widest thing on the assembly, for reporting which workholding a link passed over. */
  const assemblyRadius = Math.max(
    fixtureHead.reduce((widest, band) => Math.max(widest, band.radius), 0),
    components.reduce((widest, component) => Math.max(widest, component.diameterMm / 2), 0),
  )

  /** The highest workholding anywhere under a corridor - what a raise went over. */
  const fixtureTopAlong = (from: ReachPoint, to: ReachPoint): number => {
    let top = Number.NEGATIVE_INFINITY
    for (const p of corridor(from, to)) {
      for (const fixture of workholding) {
        top = Math.max(top, highestSpanTop(
          fixture, p.x, p.y, assemblyRadius + allowance + fixture.cell * Math.SQRT1_2))
      }
    }
    return top
  }

  /**
   * A raise is only taken when the moves it emits are themselves proven at the
   * emitted height: the straight lift where it leaves, the corridor it crosses
   * at, and the straight descent where it lands. A lift is NOT free against
   * workholding - a clamp nose is a second span over the same column - so it is
   * checked like anything else. What cannot be proven is left alone and falls
   * through to the trim below, which backs out along the path to somewhere it
   * can lift and re-enters where it can come down.
   */
  const raiseIsProven = (from: ReachPoint, to: ReachPoint, travelZ: number): boolean => {
    if (blockerAt(from.x, from.y, from.z, travelZ, false) !== null) return false
    for (const p of corridor(from, to)) {
      if (blockerAt(p.x, p.y, travelZ, travelZ, false) !== null) return false
    }
    return blockerAt(to.x, to.y, to.z, travelZ, true) === null
  }

  const isTraverse = (move: ToolpathMove): boolean => move.type === 'rapid' || move.role === 'rapid'

  const raiseTraverses = (): readonly ToolpathMove[] => {
    const lifted: ToolpathMove[] = []
    let from: ReachPoint | null = null
    for (const move of moves) {
      const to: ReachPoint = { x: move.x, y: move.y, z: move.z }
      const linear = move.type !== 'arc_cw' && move.type !== 'arc_ccw'
      if (from === null || !linear || !isTraverse(move)) {
        lifted.push(move)
        from = to
        continue
      }
      const need = clearTipZAlong(from, to)
      const travelZ = Math.max(need, from.z, to.z)
      if (!(need > Math.min(from.z, to.z)) || !raiseIsProven(from, to, travelZ)) {
        lifted.push(move)
        from = to
        continue
      }
      // Up where it stands, across over the jaw, down where it lands - each leg
      // keeping this move's own type, role and feed so a raised link is still
      // the same kind of move it was.
      if (travelZ > from.z) lifted.push({ ...move, x: from.x, y: from.y, z: travelZ })
      lifted.push({ ...move, z: travelZ })
      if (to.z < travelZ) lifted.push({ ...move })
      raised.push({ from, to, travelZ, overTopZ: fixtureTopAlong(from, to), link: false })
      from = to
    }
    return lifted
  }

  const pathMoves = workholding.length > 0 ? raiseTraverses() : moves

  // Which move of `pathMoves` each sampled point comes from (WO-3343: the arcs
  // the trim keeps are rebuilt from these, not left as their chords).
  const sampledOrigin: number[] = []
  const sampled = sampleArcMovesForLinearConsumers(pathMoves, {}, sampledOrigin)
  const pointAt = (seg: number, t: number): PathPosition => {
    const end = sampled[seg]
    if (seg === 0 || t >= 1) return { seg, t: seg === 0 ? 1 : t, x: end.x, y: end.y, z: end.z }
    const start = sampled[seg - 1]
    return {
      seg,
      t,
      x: start.x + (end.x - start.x) * t,
      y: start.y + (end.y - start.y) * t,
      z: start.z + (end.z - start.z) * t,
    }
  }

  // Feed length up to each sampled end point; rapids cut nothing.
  const segmentLength: number[] = [0]
  const feedBefore: number[] = [0]
  let topZ = sampled[0].z
  for (let seg = 1; seg < sampled.length; seg++) {
    const a = sampled[seg - 1]
    const b = sampled[seg]
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
    segmentLength.push(length)
    feedBefore.push(feedBefore[seg - 1] + (b.type === 'rapid' ? 0 : length))
    topZ = Math.max(topZ, b.z)
  }
  const feedAt = (p: PathPosition): number => p.seg === 0
    ? 0
    : feedBefore[p.seg - 1] + (sampled[p.seg].type === 'rapid' ? 0 : segmentLength[p.seg] * p.t)

  const positions: PathPosition[] = [pointAt(0, 1)]
  for (let seg = 1; seg < sampled.length; seg++) {
    const steps = Math.max(1, Math.ceil(segmentLength[seg] / REACH_STEP_MM))
    for (let step = 1; step <= steps; step++) positions.push(pointAt(seg, step / steps))
  }
  const descends = (seg: number): boolean => seg > 0 &&
    sampled[seg].x === sampled[seg - 1].x && sampled[seg].y === sampled[seg - 1].y && sampled[seg].z < sampled[seg - 1].z
  const blockers = positions.map((p) => blockerAt(p.x, p.y, p.z, p.z, descends(p.seg)))

  // WO-1577. The height this function's OWN links travel at - the retract off a
  // trimmed stretch and the re-entry into the next one. It was the path's own top,
  // which a jaw taller than the retract height stands straight through. Raised
  // here over every piece of workholding standing anywhere near the path, so the
  // link between two stops clears the jaw, and so `canComeDown` / `canLift` judge
  // the lift column over its WHOLE travel rather than only up to the old top.
  // One number for the whole path, like the top it replaces: the link between two
  // stretches is a straight line that may cross anywhere inside the path's own
  // footprint, so the only honest window is that footprint.
  let linkZ = topZ
  if (workholding.length > 0) {
    let minX = sampled[0].x, maxX = sampled[0].x, minY = sampled[0].y, maxY = sampled[0].y
    for (const point of sampled) {
      minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x)
      minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y)
    }
    for (const fixture of workholding) {
      // The cutting head's own bottom sits at the tip, so it is the binding
      // component wherever the assembly is over a jaw at all; nothing above the
      // tip can need a higher tip than that.
      const reach = assemblyRadius + allowance + fixture.cell * Math.SQRT1_2
      const top = highestSpanTopInWindow(fixture, minX - reach, minY - reach, maxX + reach, maxY + reach)
      if (top > Number.NEGATIVE_INFINITY) linkZ = Math.max(linkZ, top + allowance + RAISE_MARGIN_MM)
    }
  }

  /**
   * WO-1577. Say it. One sentence, on the console, whenever a non-cutting move
   * was moved to pass over the workholding - the operator sees a rapid at a
   * height he did not ask for and is owed the reason. It is a warning rather
   * than a refusal because nothing was refused: the program still does
   * everything it was asked to do, over the jaw instead of through it.
   */
  const announceRaises = (): void => {
    if (raised.length === 0) return
    const travelZ = raised.reduce((highest, link) => Math.max(highest, link.travelZ), Number.NEGATIVE_INFINITY)
    const overTopZ = raised.reduce((highest, link) => Math.max(highest, link.overTopZ), Number.NEGATIVE_INFINITY)
    const what = raised.length === 1 ? 'one non-cutting move was' : `${raised.length} non-cutting moves were`
    const sentence =
      `${what} raised to Z ${travelZ.toFixed(2)} to pass over the workholding, ` +
      `which tops out at Z ${overTopZ.toFixed(2)}`
    warnings.push(`${sentence}.`)
    // eslint-disable-next-line no-console
    console.info(`[workholding-clearance] ${sentence} (allowance ${allowance} mm, WO-1577).`)
  }

  if (blockers.every((blocker) => blocker === null)) {
    if (raised.length === 0) return unchanged
    announceRaises()
    return { moves: pathMoves, trimmed: true, stops: [], raised, ...base }
  }

  // Bisect along the segment between two consecutive positions whose verdicts
  // differ. Returns the clear side of the boundary.
  const refine = (clearSide: PathPosition, blockedSide: PathPosition): PathPosition => {
    const forward = blockedSide.seg > clearSide.seg ||
      (blockedSide.seg === clearSide.seg && blockedSide.t > clearSide.t)
    const later = forward ? blockedSide : clearSide
    const earlier = forward ? clearSide : blockedSide
    const seg = later.seg
    let clearT = forward ? (earlier.seg === seg ? earlier.t : 0) : later.t
    let blockedT = forward ? later.t : (earlier.seg === seg ? earlier.t : 0)
    for (let i = 0; i < STOP_BISECTIONS; i++) {
      const mid = (clearT + blockedT) / 2
      const p = pointAt(seg, mid)
      if (blockerAt(p.x, p.y, p.z, p.z, descends(seg)) === null) clearT = mid
      else blockedT = mid
    }
    return pointAt(seg, clearT)
  }

  interface Run { first: number; last: number; start: PathPosition; end: PathPosition; points: PathPosition[] }
  const runs: Run[] = []
  for (let index = 0; index < positions.length; index++) {
    if (blockers[index] !== null) continue
    let last = index
    while (last + 1 < positions.length && blockers[last + 1] === null) last++
    const start = index === 0 ? positions[0] : refine(positions[index], positions[index - 1])
    const end = last === positions.length - 1 ? positions[last] : refine(positions[last], positions[last + 1])
    const run = { first: index, last, start, end, points: [start, ...positions.slice(index, last + 1), end] }
    index = last
    // WO-3023: a stretch never stops part-way down a RAPID. A rapid descent was proven
    // through air by the operation that planned it, against the material its own later
    // cuts had already removed; when the trim stops before those cuts, the rest of that
    // proof is gone, and the truncated rapid would drive the cutter into what they no
    // longer remove (form-cylinder adaptive_3d: 12 G0s 1.08 mm into stock). The stretch
    // ends where the descent began instead; a stretch that is nothing but that descent
    // cuts nothing and is left out.
    const seg = end.seg
    if (seg > 0 && sampled[seg].type === 'rapid' && descends(seg) && end.t < 1) {
      if (start.seg === seg) continue
      const top = pointAt(seg - 1, 1)
      runs.push({ ...run, end: top, points: [...run.points.filter((p) => p.seg < seg), top] })
      continue
    }
    runs.push(run)
  }

  const canComeDown = (p: PathPosition) => blockerAt(p.x, p.y, p.z, linkZ, true) === null
  const canLift = (p: PathPosition) => blockerAt(p.x, p.y, p.z, linkZ, false) === null
  const out: ToolpathMove[] = []

  // ── P1 D10: side entry for a re-entry into standing stock (flat end mills) ───
  // A flat cutter at tip z removes everything above z within its radius, so a
  // disk at z is the whole question: a point of it meets material when the stock
  // there stands above z and no feed this path already emitted at or below z
  // passed within the radius. Arcs are not counted as cleared (conservative).
  const flatRadius = tool.type === 'flat_end_mill' && stock ? tool.diameter / 2 : 0
  const stockTop = (x: number, y: number): number => {
    if (!stock) return Number.NEGATIVE_INFINITY
    const i = Math.floor((x - stock.bounds.minX) / stock.resolutionMm)
    const j = Math.floor((y - stock.bounds.minY) / stock.resolutionMm)
    if (i < 0 || j < 0 || i >= stock.nx || j >= stock.ny) return Number.NEGATIVE_INFINITY
    const top = stock.topZ[j * stock.nx + i]
    return top > stock.bottomZ ? top : Number.NEGATIVE_INFINITY
  }
  const diskOffsets: { x: number; y: number }[] = []
  if (flatRadius > 0) {
    for (let ring = 0; ring <= 4; ring++) {
      const rr = ring === 4 ? flatRadius - 1e-3 : flatRadius * ring / 4
      const n = ring === 0 ? 1 : 8 * ring
      for (let k = 0; k < n; k++) diskOffsets.push({ x: rr * Math.cos(2 * Math.PI * k / n), y: rr * Math.sin(2 * Math.PI * k / n) })
    }
  }
  let landingWasClear=false
  const sideEntryFor = (down: ReachPoint, points: readonly PathPosition[]): ReachPoint | undefined => {
    landingWasClear=false
    if (flatRadius <= 0) return undefined
    const r = flatRadius, z = down.z, EPS = 1e-6
    const ahead = points.find((p) => Math.hypot(p.x - down.x, p.y - down.y) > 1e-3)
    if (!ahead) return undefined
    const reach = 4 * r + 2
    // This path's own feeds at or below z near the entry: what they cut is gone.
    const cuts: [ReachPoint, ReachPoint][] = []
    for (let i = 1; i < out.length; i++) {
      const a = out[i - 1], b = out[i]
      if (b.type !== 'feed' || a.z > z + EPS || b.z > z + EPS) continue
      if (Math.min(a.x, b.x) > down.x + reach + 2 * r || Math.max(a.x, b.x) < down.x - reach - 2 * r ||
        Math.min(a.y, b.y) > down.y + reach + 2 * r || Math.max(a.y, b.y) < down.y - reach - 2 * r) continue
      cuts.push([a, b])
    }
    const cleared = (x: number, y: number) => cuts.some(([a, b]) => {
      const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2)) : 0
      return Math.hypot(x - a.x - t * dx, y - a.y - t * dy) <= r - EPS
    })
    const material = (x: number, y: number) => stockTop(x, y) > z + EPS && !cleared(x, y)
    // Already entering open air or cleared stock: the plunge is not into material.
    if (!diskOffsets.some((o) => material(down.x + o.x, down.y + o.y))) {landingWasClear=true;return undefined}
    const len = Math.hypot(ahead.x - down.x, ahead.y - down.y)
    const ux = (ahead.x - down.x) / len, uy = (ahead.y - down.y) / len
    const step = Math.min(REACH_STEP_MM, r / 2)
    let best: { c: ReachPoint; t: number } | undefined
    // Back along the pass, and to either side of it - square, or leaning ahead along
    // the pass when the square side is shut by what stopped the row.
    const dirs = [{ x: -ux, y: -uy }]
    for (const lean of [0, Math.PI / 9, 2 * Math.PI / 9]) {
      const c = Math.cos(lean), s = Math.sin(lean)
      dirs.push({ x: -uy * c + ux * s, y: ux * c + uy * s }, { x: uy * c + ux * s, y: -ux * c + uy * s })
    }
    for (const d of dirs) {
      for (let t = step; t <= reach + EPS && (!best || t < best.t); t += step) {
        const c = { x: down.x + d.x * t, y: down.y + d.y * t, z }
        // The feed in from c sweeps the whole assembly along the way at z.
        if (blockerAt(c.x, c.y, z, z, false) !== null) break
        // It may meet material only where the plunge itself would have cut, plus the
        // cusps the earlier passes left beside it (a quarter radius past the plunge).
        const air = diskOffsets.every((o) => !material(c.x + o.x, c.y + o.y))
        if (!diskOffsets.every((o) => !material(c.x + o.x, c.y + o.y) ||
          Math.hypot(c.x + o.x - down.x, c.y + o.y - down.y) <= 1.25 * r + EPS)) break
        if (air) {
          if (blockerAt(c.x, c.y, z, linkZ, true) === null) best = { c, t }
          break
        }
      }
    }
    return best?.c
  }
  const template = (seg: number): ToolpathMove => {
    const { cx: _cx, cy: _cy, ...rest } = sampled[seg]
    return rest.type === 'arc_cw' || rest.type === 'arc_ccw' ? { ...rest, type: 'feed' } : rest
  }
  /**
   * Tray study 11-14 (spec LK1, H1, HT3, E1): where a trimmed re-entry's ramp starts. One
   * gap over the highest stock under the cutter anywhere along the ramp's footprint (the
   * first RAMP_FOOTPRINT_MM of the path, as zigzagEntry walks it), never above the link
   * height. The rapid down to it ends in air: nothing under the cutter disk stands within
   * the gap, and the assembly column was already proved from linkZ down to the path
   * (canComeDown). With no stock the ramp keeps starting at the link height (ST2).
   */
  /** Highest stock column top any part of which lies within `reach` of (x, y). */
  const stockTopNear = (x: number, y: number, reach: number): number => {
    if (!stock) return Number.POSITIVE_INFINITY
    const cell = stock.resolutionMm
    let top = Number.NEGATIVE_INFINITY
    const i0 = Math.max(0, Math.floor((x - reach - stock.bounds.minX) / cell))
    const i1 = Math.min(stock.nx - 1, Math.floor((x + reach - stock.bounds.minX) / cell))
    const j0 = Math.max(0, Math.floor((y - reach - stock.bounds.minY) / cell))
    const j1 = Math.min(stock.ny - 1, Math.floor((y + reach - stock.bounds.minY) / cell))
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      // Nearest point of the cell to (x, y): the cell counts if any of it is under the disk.
      const cx = Math.max(stock.bounds.minX + i * cell, Math.min(x, stock.bounds.minX + (i + 1) * cell))
      const cy = Math.max(stock.bounds.minY + j * cell, Math.min(y, stock.bounds.minY + (j + 1) * cell))
      if (Math.hypot(cx - x, cy - y) > reach) continue
      const z = stock.topZ[j * stock.nx + i]
      if (z > stock.bottomZ && z > top) top = z
    }
    return top
  }
  /** The cutter's reach for a travel proof: its radius, the L3 side gap and the cell slack. */
  const travelReach = tool.diameter / 2 + REENTRY_STOCK_GAP_MM + stockSlack
  /** The operation's own lowest sideways rapid. The trim's links never travel below it, so an
   *  operator who left Minimize Z off keeps every travel at Retract (WO-3104). */
  let opTravelFloorZ = Number.POSITIVE_INFINITY
  for (let k = 1; k < sampled.length; k++) {
    const a = sampled[k - 1], b = sampled[k]
    if (b.type === 'rapid' && (a.x !== b.x || a.y !== b.y)) opTravelFloorZ = Math.min(opTravelFloorZ, a.z, b.z)
  }
  /**
   * Tray study 11-14 (spec LK1, L5, HT2, L3, S1): the height the trim's own link from the
   * last exit to the next descent crosses at. One gap over the highest stock beside the
   * cutter's straight line (radius + side gap + cell slack), never below either end, and
   * only when the whole assembly is proved clear along that line at that height
   * (blockerAt: shank, holder and head against part, stock and workholding). The lift and
   * descent columns are the ones already proved up to linkZ. Otherwise linkZ.
   */
  const lowLinkZ = (from: ReachPoint, to: ReachPoint, floorZ: number): number => {
    // Over workholding the link keeps the raised height the console names (WO-1577).
    if (!stock || workholding.length > 0) return linkZ
    let top = Number.NEGATIVE_INFINITY
    const line = corridor(from, to)
    for (const p of line) top = Math.max(top, stockTopNear(p.x, p.y, travelReach))
    const z = Math.max(top + stockSlack + REENTRY_STOCK_GAP_MM, from.z, floorZ, clearTipZAlong(from, to), opTravelFloorZ)
    if (!Number.isFinite(z) || z >= linkZ - 1e-6) return linkZ
    for (const p of line) if (blockerAt(p.x, p.y, z, z, false) !== null) return linkZ
    return z
  }
  const reEntryRampTop = (shape: readonly ReachPoint[]): number => {
    if (!stock || shape.length === 0) return linkZ
    const reach = travelReach
    const cell = stock.resolutionMm
    let top = Number.NEGATIVE_INFINITY
    const under = (x: number, y: number): void => { top = Math.max(top, stockTopNear(x, y, reach)) }
    let walked = 0
    let pathTop = shape[0].z
    under(shape[0].x, shape[0].y)
    for (let k = 1; k < shape.length && walked < RAMP_FOOTPRINT_MM; k++) {
      const a = shape[k - 1], b = shape[k]
      const len = Math.hypot(b.x - a.x, b.y - a.y)
      const steps = Math.max(1, Math.ceil(len / Math.max(cell, 0.05)))
      for (let s = 1; s <= steps; s++) {
        const t = s / steps
        if (walked + len * t > RAMP_FOOTPRINT_MM + cell) break
        under(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
      }
      pathTop = Math.max(pathTop, b.z)
      walked += len
    }
    const start = Math.max(top + stockSlack, pathTop) + REENTRY_STOCK_GAP_MM
    return Number.isFinite(start) && start < linkZ ? start : linkZ
  }
  const feedOf = (seg: number): number | undefined => {
    for (let s = seg; s >= 0; s--) if (sampled[s].type !== 'rapid' && sampled[s].feed !== undefined) return sampled[s].feed
    return moves.find((move) => move.type !== 'rapid' && move.feed !== undefined)?.feed
  }
  // The sampled end points strictly between two positions along the path, then `to`.
  const between = (from: PathPosition, to: PathPosition): PathPosition[] => {
    const pts: PathPosition[] = []
    const lo = from.seg + (from.t >= 1 || from.seg === 0 ? 1 : 0)
    for (let seg = lo; seg < to.seg; seg++) pts.push(pointAt(seg, 1))
    return pts
  }
  // WO-3343. The reach verdicts above walk the arcs as chords; the cut that comes
  // out does not. Every chord of an arc the sampler drew belongs to an ArcSpan,
  // and the stretch emitted along it is one arc move: the original move itself
  // when the whole arc is kept, the same circle cut short where a stop falls
  // inside it. A position part-way along a chord is put on that circle at the
  // same fraction of the arc (it moves by no more than the chord's sag), so the
  // kept part of a cut arc starts and ends on the arc the operation planned.
  interface ArcSpan { move: ToolpathMove; start: ReachPoint; first: number; last: number }
  const spanOf: (ArcSpan | undefined)[] = new Array(sampled.length)
  for (let seg = 1; seg < sampled.length; seg++) {
    const move = pathMoves[sampledOrigin[seg]]
    // An arc the sampler could not walk is passed through with its own type; it
    // stays what the trim always made of it, a line to its end.
    if ((move.type !== 'arc_cw' && move.type !== 'arc_ccw') || sampled[seg].type === move.type) continue
    const previous = spanOf[seg - 1]
    if (previous && sampledOrigin[previous.first] === sampledOrigin[seg]) {
      previous.last = seg
      spanOf[seg] = previous
    } else {
      const a = sampled[seg - 1]
      spanOf[seg] = { move, start: { x: a.x, y: a.y, z: a.z }, first: seg, last: seg }
    }
  }
  /** Fraction of the way along `span` at position `p`, or undefined if `p` is off it. */
  const fractionOn = (span: ArcSpan, p: PathPosition): number | undefined => {
    if (p.seg >= span.first && p.seg <= span.last) return (p.seg - span.first + p.t) / (span.last - span.first + 1)
    return p.seg === span.first - 1 && (p.t >= 1 || p.seg === 0) ? 0 : undefined
  }
  /** Where the emitted path passes `p`: on the arc when `p` is part-way along one of its chords. */
  const at = (p: PathPosition): ReachPoint => {
    const span = spanOf[p.seg]
    const u = span && p.t > 0 && p.t < 1 ? fractionOn(span, p) : undefined
    const on = span && u !== undefined ? pointAlongArcMove(span.start, span.move, u) : null
    return on ?? { x: p.x, y: p.y, z: p.z }
  }
  /**
   * Emit the path from `from` through `pts` (consecutive positions along it, in
   * the direction travelled). Points on one arc collapse into a single arc move
   * ending at the last of them; anything else is a line to each point. A kept
   * piece of an arc shorter than MIN_KEPT_ARC_CHORD_MM end to end (and not the
   * whole arc) stays lines: an arc whose ends nearly meet reads as a full circle.
   */
  const emitAlong = (
    from: PathPosition,
    pts: readonly PathPosition[],
    line: (p: PathPosition) => ToolpathMove,
    arc: (span: ArcSpan, end: ReachPoint, reversed: boolean, whole: boolean) => ToolpathMove,
  ) => {
    let cursor = from
    for (let k = 0; k < pts.length;) {
      const p = pts[k]
      let span: ArcSpan | undefined
      let u0: number | undefined
      let u1: number | undefined
      for (const candidate of [spanOf[p.seg], spanOf[cursor.seg]]) {
        if (!candidate) continue
        u0 = fractionOn(candidate, cursor)
        u1 = fractionOn(candidate, p)
        if (u0 !== undefined && u1 !== undefined && u0 !== u1) { span = candidate; break }
      }
      if (!span || u0 === undefined || u1 === undefined) {
        out.push(line(p))
        cursor = p
        k++
        continue
      }
      let last = k
      while (last + 1 < pts.length && fractionOn(span, pts[last + 1]) !== undefined) last++
      const uEnd = fractionOn(span, pts[last]) as number
      const reversed = uEnd < u0
      const whole = reversed ? u0 === 1 && uEnd === 0 : u0 === 0 && uEnd === 1
      const a = at(cursor)
      const b = at(pts[last])
      if (whole || Math.hypot(b.x - a.x, b.y - a.y) >= MIN_KEPT_ARC_CHORD_MM) {
        out.push(arc(span, b, reversed, whole))
      } else {
        for (let i = k; i <= last; i++) out.push(line(pts[i]))
      }
      cursor = pts[last]
      k = last + 1
    }
  }
  const emitForward = (from: PathPosition, to: PathPosition) => {
    const pts = [...between(from, to), to].filter((p) => p !== from)
    emitAlong(from, pts,
      (p) => ({ ...template(p.seg), ...at(p) }),
      (span, end, _reversed, whole) => whole ? { ...span.move } : { ...span.move, ...end })
  }
  const emitBackward = (from: PathPosition, to: PathPosition, role: ToolpathMove['role']) => {
    const pts = [...between(to, from)].reverse()
    pts.push(to)
    const start = at(from)
    const kept = pts.filter((p) => {
      const q = at(p)
      return !(q.x === start.x && q.y === start.y && q.z === start.z)
    })
    emitAlong(from, kept,
      (p) => {
        const feed = feedOf(p.seg)
        return { type: 'feed', ...at(p), role, ...(feed !== undefined ? { feed } : {}) }
      },
      (span, end, reversed) => {
        const feed = feedOf(span.last)
        const forwardType = span.move.type === 'arc_cw' ? 'arc_cw' : 'arc_ccw'
        const type = reversed ? (forwardType === 'arc_cw' ? 'arc_ccw' : 'arc_cw') : forwardType
        return { type, ...end, cx: span.move.cx, cy: span.move.cy, role, ...(feed !== undefined ? { feed } : {}) }
      })
  }

  const stops: ReachStop[] = []
  const lastIndex = positions.length - 1
  // WO-1597: stretches left uncut because nothing along them could get back out.
  const trapped: Run[] = []
  // End of the last run actually cut, and the first position after it.
  let previousEnd: PathPosition | undefined
  // WO-1577: where the tool last lifted off the path, so a raised link can say
  // where it left from.
  let previousExit: PathPosition | undefined
  let gapStart = 0
  const recordGap = (gapEnd: number, resume: PathPosition | undefined) => {
    let blocker: ReachBlocker | null = null
    for (let i = gapStart; i < gapEnd && blocker === null; i++) blocker = blockers[i]
    if (blocker === null) return
    const uncut = (resume ? feedAt(resume) : feedAt(positions[lastIndex])) - (previousEnd ? feedAt(previousEnd) : 0)
    stops.push({
      ...(previousEnd ? { stoppedAt: { x: previousEnd.x, y: previousEnd.y, z: previousEnd.z } } : {}),
      ...(resume ? { resumedAt: { x: resume.x, y: resume.y, z: resume.z } } : {}),
      blocker,
      uncutMm: Math.max(0, uncut),
    })
  }

  /**
   * LK1 between trimmed runs: when the last move out is this trim's own lift to linkZ off
   * the previous exit, lower that lift to the proved low link height for the line to `to`
   * and return the height to cross at. `floorZ` is the lowest the descent needs to start.
   */
  const crossToReEntry = (to: ReachPoint, floorZ: number): number => {
    const lift = out[out.length - 1]
    if (!lift || lift.type !== 'rapid' || lift.z !== linkZ || !previousExit) return linkZ
    const leave = at(previousExit)
    if (lift.x !== leave.x || lift.y !== leave.y) return linkZ
    const z = lowLinkZ(leave, to, floorZ)
    if (z < linkZ) out[out.length - 1] = { ...lift, z }
    return z
  }
  for (const run of runs) {
    // Come straight down where the whole assembly clears, then work back along
    // the path to where this stretch starts.
    const entry = run.first === 0 ? undefined : run.points.find(canComeDown)
    if (run.first !== 0 && !entry) continue // no way down into this stretch: it stays part of the gap
    // WO-1597. Where the tool gets back out, decided BEFORE anything of this
    // stretch is cut: back out along the path to where the whole column up to
    // linkZ is proven clear, or else up the very column the plunge into this
    // stretch was proven down. When neither exists the stretch is not cut at all
    // - a retract nobody proved is never emitted - and the console says why.
    const finishes = run.last === lastIndex
    const exit = finishes ? undefined : [...run.points].reverse().find(canLift) ?? entry
    if (!finishes && !exit) {
      trapped.push(run)
      continue
    }
    if (!entry) {
      out.push(template(0))
    } else {
      recordGap(run.first, run.start)
      // WO-1577: the link from the last stop to this re-entry travels at linkZ,
      // which stands over the workholding. Recorded when a jaw is what put it
      // there, so the console can say the move was raised over the workholding.
      if (linkZ > topZ) {
        const leave = previousExit ?? positions[0]
        raised.push({
          from: { x: leave.x, y: leave.y, z: leave.z },
          to: { x: entry.x, y: entry.y, z: entry.z },
          travelZ: linkZ,
          overTopZ: fixtureTopAlong(leave, entry),
          link: true,
        })
      }
      const down = at(entry)
      // P1 D10 (Owner 11-12: "drop to the height along the side and then enter with the
      // side of the tool"): a re-entry into standing stock drops beside it instead,
      // where the cutter meets only open air or what this path already cut, then
      // feeds in sideways. Otherwise require a proved ramp or a named skip.
      const side = entry === run.start ? sideEntryFor(down, run.points) : undefined
      if(!side && !operatorPlunge && !(entry===run.start && landingWasClear)) {
        const from=run.points.indexOf(entry)
        const path=run.points.slice(from)
        // Tray study 11-14 (spec AR5, TH3): the ramp follows the path's own vertices. The
        // reach samples every REACH_STEP_MM lie on those segments, so dropping them is exact,
        // and a ramp leg no longer repeats hundreds of collinear points.
        const shape=[entry,...between(entry,run.end),run.end].filter((p,k,all)=>k===0||p.x!==all[k-1].x||p.y!==all[k-1].y||p.z!==all[k-1].z)
        const rampTop=reEntryRampTop(shape)
        const choice=entryFallback({ramp:()=>path.length>1 && path.every(canComeDown)
          ? zigzagEntry(shape.length>1?shape:path,rampTop,Math.tan(3*Math.PI/180)):null})
        // E-NOTICE covers the operator's chosen entry. This re-entry is the trim's own
        // descent, and the stop line already tells the operator about it, so only a skip is new.
        if(!choice) {
          reportEntry(m=>warnings.push(m),{chosen:'Straight descent',used:'skip',at:{x:down.x,y:down.y},reason:'a reach-trimmed re-entry lands on standing stock'})
          continue
        }
        const travelZ=crossToReEntry(down,rampTop)
        out.push({type:'rapid',role:'rapid',x:down.x,y:down.y,z:travelZ})
        if(rampTop<travelZ)out.push({type:'rapid',role:'rapid',x:down.x,y:down.y,z:rampTop})
        const feed=feedOf(run.start.seg)??plungeRate??100
        for(const p of dropCollinearPoints(choice.value))out.push({type:'feed',role:'ramp',...p,feed})
        if(entry!==run.start)emitBackward(entry,run.start,'lead_in')
        emitForward(run.start,run.end)
        if(!exit) {gapStart=positions.length;break}
        else {if(exit!==run.end)emitBackward(run.end,exit,'lead_out');out.push({type:'rapid',role:'rapid',...at(exit),z:linkZ});previousExit=exit}
        previousEnd=run.end
        gapStart=run.last+1
        continue
      }
      const drop = side ?? down
      const travelZ = side ? crossToReEntry(drop, down.z + ENTRY_CLEARANCE_MM) : linkZ
      out.push({ type: 'rapid', role: 'rapid', x: drop.x, y: drop.y, z: travelZ })
      // D12 (as F2's face side drop): the side point's whole column is proved open air
      // or this path's own cut down to the level, and its assembly clear, so the descent
      // goes on at rapid to the entry clearance and only that last step is fed.
      if (side && travelZ > down.z + ENTRY_CLEARANCE_MM + 1e-6)
        out.push({ type: 'rapid', role: 'rapid', x: drop.x, y: drop.y, z: down.z + ENTRY_CLEARANCE_MM })
      // WO-2701: this straight-down descent is a plunge, even when the
      // segment it rejoins cuts at a different feed. Back-along-path leads
      // above/below still use feedOf and retain the original segment's rate.
      const plungeFeed = plungeRate ?? resolveFeedrates(tool, undefined).plungeRate
      out.push({
        type: 'feed', role: 'plunge', x: drop.x, y: drop.y, z: down.z,
        feed: plungeFeed,
      })
      if (side) {
        const feed = feedOf(run.start.seg)
        out.push({ type: 'feed', role: 'lead_in', x: down.x, y: down.y, z: down.z, ...(feed !== undefined ? { feed } : {}) })
      }
      if (entry !== run.start) emitBackward(entry, run.start, 'lead_in')
    }
    emitForward(run.start, run.end)
    if (!exit) {
      gapStart = positions.length
      break
    }
    // Back out along the path already cut to where the assembly can lift clear.
    if (exit !== run.end) emitBackward(run.end, exit, 'lead_out')
    const up = at(exit)
    out.push({ type: 'rapid', role: 'rapid', x: up.x, y: up.y, z: linkZ })
    previousExit = exit
    previousEnd = run.end
    gapStart = run.last + 1
  }
  if (gapStart < positions.length) recordGap(positions.length, undefined)

  announceRaises()
  // WO-1597. Say it: a stretch the tool could have cut but could not get back out
  // of. It is part of a stop's uncut length already; this is the reason.
  for (const run of trapped) {
    const blocker = blockerAt(run.end.x, run.end.y, run.end.z, linkZ, false)
    const obstacle = blocker?.obstacle ?? 'workholding'
    const length = Math.max(0, feedAt(run.end) - feedAt(run.start))
    const sentence =
      `${length.toFixed(1)} mm of cutting path from X ${run.start.x.toFixed(2)} Y ${run.start.y.toFixed(2)} ` +
      `was left uncut: the tool could not lift out from anywhere along it without crossing the ${obstacle}`
    warnings.push(`${sentence}.`)
    // eslint-disable-next-line no-console
    console.info(`[workholding-clearance] ${sentence} (allowance ${allowance} mm, WO-1597).`)
  }
  let kept = reproveKeptTransfers(reproveKeptLandings(out))
  // The result is always a re-proved list: a drop is followed by a fresh proof, and a proof
  // that leaves new empty visits may be followed by one more drop, a few rounds at most.
  for (let round = 0; dropEmptyVisits && stops.length > 0 && round < 3; round++) {
    const fewer = dropEmptyVisits(kept)
    if (fewer === kept || fewer.length === kept.length) break
    kept = reproveKeptTransfers([...fewer])
  }
  return { moves: kept, trimmed: true, stops, raised, ...base }

  /**
   * A trim invalidates the stock proof of a whole transfer, including sideways links
   * and arrivals before a deleted cut. Replay only retained cutting motion, then
   * prove every travel edge before retaining it. The production flat/ball stock
   * service supplies the same sweep queries as the finish linker.
   */
  function reproveKeptTransfers(moves: ToolpathMove[]): ToolpathMove[] {
    if (!stock || (tool.type !== 'ball_end_mill' && tool.type !== 'flat_end_mill')) return moves
    const runtime = linkRuntime()
    const cutter = { kind: tool.type === 'ball_end_mill' ? 'ball' as const : 'flat' as const, diameter: tool.diameter }
    // A raw block can use the finish linker's fine analytic replay. A predecessor
    // field retains its authored columns; under-removal preserves their uncertainty.
    const raw = stock.topZ.every(z => z === Math.fround(stock.bounds.maxZ))
    const field = runtime.stock(raw ? { stockBounds: stock.bounds, proofResolutionMm: 0.05 } : { remaining: stock }, cutter)!
    const proof = underRemovingReplay(cutter, field.cell)
    const actual = { ...cutter, diameter: cutter.diameter + 2 * (field.cell > 0.05 ? field.cell * Math.SQRT1_2 : 0) }
    const result: ToolpathMove[] = []
    // Exact retained cut poses certify vertical subset arrivals even when a
    // conservative coarse replay deliberately leaves their rim cells standing.
    const occupied = new Map<string, number>()
    const poseKey = (p: ReachPoint) => `${p.x},${p.y}`
    const remember = (p: ReachPoint) => occupied.set(poseKey(p), Math.min(occupied.get(poseKey(p)) ?? Infinity, p.z))
    const cuts = (m: ToolpathMove) => m.type !== 'rapid' && !(m.role === 'link' && !m.motionRole) &&
      isStockCuttingRole(motionRoleClass(effectiveMoveRole(m), m.motionRole))
    const sweep = (a: ReachPoint, b: ReachPoint) => ({ x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z })
    const chords = (a: ToolpathMove, b: ToolpathMove) => sampleArcMovesForLinearConsumers([a, b],
      { maxChordMm: REACH_STEP_MM, maxAngleDeg: 2, maxSegmentsPerArc: 65536 })
    const push = (m: ToolpathMove) => {
      const a = result[result.length - 1]
      if (a && a.x === m.x && a.y === m.y && a.z === m.z && m.type !== 'arc_cw' && m.type !== 'arc_ccw') return
      if (a && cuts(m)) {
        remember(a); remember(m)
        const line = chords(a, m)
        const arc = m.type === 'arc_cw' || m.type === 'arc_ccw'
        const replayCutter = arc ? { ...proof.cutter, diameter: Math.max(0.001, proof.cutter.diameter - 0.002) } : proof.cutter
        for (let k = 1; k < line.length; k++) runtime.remove(field,
          sweep({ ...line[k - 1], z: line[k - 1].z + proof.lift }, { ...line[k], z: line[k].z + proof.lift }), replayCutter)
      }
      result.push(m)
    }
    const clear = (a: ToolpathMove, b: ToolpathMove): boolean => {
      // A lift is a subset of the cutter pose just occupied; it earns no removal.
      if (a.x === b.x && a.y === b.y && (b.z >= a.z || (occupied.get(poseKey(b)) ?? Infinity) <= b.z) && b.type !== 'arc_cw' && b.type !== 'arc_ccw') return true
      const line = chords(a, b)
      const envelope = b.type === 'arc_cw' || b.type === 'arc_ccw' ? { ...actual, diameter: actual.diameter + 0.002 } : actual
      return line.slice(1).every((p, k) => runtime.clear(field, sweep(line[k], p), envelope))
    }
    const assemblyClear = (a: ReachPoint, b: ReachPoint): boolean => {
      const line = corridor(a, b)
      return line.every((p, k) => {
        const z = a.z + (b.z - a.z) * k / Math.max(1, line.length - 1)
        return blockerAt(p.x, p.y, z, a.x === b.x && a.y === b.y ? Math.max(a.z, b.z) : z, b.z < a.z) === null
      })
    }
    const rapid = (p: ReachPoint): ToolpathMove => ({ type: 'rapid', role: 'rapid', x: p.x, y: p.y, z: p.z })
    const routeTo = (from: ToolpathMove, to: ToolpathMove): ToolpathMove[] | null => {
      const z = Math.max(linkZ, from.z, to.z)
      const route = [rapid({ ...from, z }), rapid({ ...to, z }), rapid(to)]
      let a = from
      for (const b of route) {
        if (!clear(a, b) || !assemblyClear(a, b)) return null
        a = b
      }
      return route
    }
    for (let i = 0; i < moves.length;) {
      if (!result.length) { push(moves[i++]); continue }
      const from = result[result.length - 1]
      // Existing automatic ramps can contain long zigzags wholly in air. Removing
      // that proved-air prefix pays for a fresh safe entry where trimming removed
      // its clearance. No material-removing part of the ramp is skipped.
      if (moves[i].role === 'ramp' && moves[i - 1]?.role !== 'ramp') {
        let a = from, last = -1
        for (let k = i; k < moves.length && moves[k].role === 'ramp'; k++) {
          const b = moves[k]
          if (!clear(a, b)) break
          const pad = field.cell + 0.01
          const pose = { ...b, z: b.z - pad }
          if (runtime.intrusion(field, sweep(pose, pose), { ...actual, diameter: actual.diameter + 2 * pad }).intrusionMm <= 0) last = k
          a = b
        }
        if (last > i + 2) {
          const route = routeTo(from, moves[last])
          if (route) { for (const m of route) push(m); i = last + 1; continue }
        }
      }
      if (cuts(moves[i])) { push(moves[i++]); continue }
      const begin = i
      while (i < moves.length && !cuts(moves[i])) i++
      let a = from
      const original = moves.slice(begin, i)
      const prior = moves[begin - 1]
      const sameStart = prior.x === from.x && prior.y === from.y && prior.z === from.z
      if (original.every(b => { const ok = clear(a, b) && (sameStart || assemblyClear(a, b)); a = b; return ok })) {
        for (const m of original) push(m)
        continue
      }
      const land = original[original.length - 1]
      const route = routeTo(from, land)
      if (route) { for (const m of route) push(m); continue }
      // Entry ladder: a nearby retained cutter pose is a proved void. A side
      // feed of at most 10% of the diameter keeps the existing bounded side-entry
      // policy without borrowing any removal from trimmed or future cuts.
      if (!operatorPlunge) {
        const sidePoses: { point: ToolpathMove; distance: number }[] = []
        for (const [key, z] of occupied) {
          if (z > land.z) continue
          const [x, y] = key.split(',').map(Number)
          const distance = Math.hypot(x - land.x, y - land.y)
          if (distance > 1e-6 && distance <= tool.diameter * ENTRY_SIDE_ENGAGEMENT)
            sidePoses.push({ point: rapid({ x, y, z: land.z }), distance })
        }
        sidePoses.sort((a, b) => a.distance - b.distance)
        let entered = false
        for (const { point } of sidePoses) {
          if (!assemblyClear(point, land)) continue
          const approach = routeTo(from, point)
          if (!approach) continue
          for (const m of approach) push(m)
          push({ type: 'feed', role: 'lead_in', x: land.x, y: land.y, z: land.z,
            feed: moves[i]?.feed ?? resolveFeedrates(tool, undefined).leadInRate, preserveLinkGeometry: true })
          entered = true
          break
        }
        if (entered) continue
      }
      // Keep the actual arrival and every cutting vertex. Enter by the existing
      // path-following ramp, never by relabeling the contacted travel as a cut.
      const shape: ReachPoint[] = [{ x: land.x, y: land.y, z: land.z }]
      let walked = 0
      for (let k = i; k < moves.length && cuts(moves[k]) && walked <= RAMP_FOOTPRINT_MM; k++) {
        const p = shape[shape.length - 1]
        const line = chords({ type: 'feed', ...p }, moves[k])
        for (const b of line.slice(1)) {
          walked += Math.hypot(b.x - shape[shape.length - 1].x, b.y - shape[shape.length - 1].y)
          shape.push({ x: b.x, y: b.y, z: b.z })
        }
      }
      const hit = runtime.intrusion(field, sweep(land, land), actual)
      const rampTop = Math.min(linkZ, land.z + Math.max(0, hit.intrusionMm) + REENTRY_STOCK_GAP_MM + field.cell)
      const start = rapid({ ...land, z: rampTop })
      const approach = routeTo(from, start)
      const ramp = operatorPlunge ? null : zigzagEntry(shape, rampTop, Math.tan(3 * Math.PI / 180))
      if (approach && operatorPlunge && assemblyClear(start, land)) {
        for (const m of approach) push(m)
        push({ type: 'feed', role: 'plunge', x: land.x, y: land.y, z: land.z,
          feed: plungeRate ?? resolveFeedrates(tool, undefined).plungeRate })
        continue
      }
      if (!approach || !ramp || ramp.some((p, k) => !assemblyClear(k ? ramp[k - 1] : start, p))) {
        // Match the trim's entry ladder: an unreachable tiny remnant stays
        // uncut with a notice; it cannot invalidate the rest of the operation.
        let uncutMm = 0, p: ReachPoint = land
        while (i < moves.length && cuts(moves[i])) {
          uncutMm += Math.hypot(moves[i].x - p.x, moves[i].y - p.y, moves[i].z - p.z)
          p = moves[i++]
        }
        stops.push({ stoppedAt: { x: from.x, y: from.y, z: from.z },
          blocker: { component: 'cutter', obstacle: 'stock' }, uncutMm })
        reportEntry(m => warnings.push(m), { chosen: operatorPlunge ? 'Plunge' : 'Straight descent', used: 'skip',
          at: { x: land.x, y: land.y }, reason: 'the retained stretch has no stock-clear entry' })
        if (i === moves.length) {
          const lift = routeTo(from, rapid({ ...from, z: Math.max(linkZ, from.z) }))
          if (lift) for (const m of lift) push(m)
        }
        continue
      }
      for (const m of approach) push(m)
      const feed = moves[i]?.feed ?? plungeRate ?? resolveFeedrates(tool, undefined).rampRate
      for (const p of dropCollinearPoints(ramp)) push({ type: 'feed', role: 'ramp', x: p.x, y: p.y, z: p.z, feed })
    }
    return result
  }

  /**
   * Tray study 11-14 (spec E2, HT3, L3, S1; Architect ruling c). The operation proved each
   * of its landings against the stock its own earlier cuts removed, the ones this trim has
   * just taken out included. A kept vertical descent (G0 or fed link) whose cutter now ends
   * in stock that stands above it, the op's stock less what the kept cuts before it remove,
   * is replaced by the trim's own re-entry: down to one gap over the stock, then the 3 degree
   * ramp over the path that follows.
   *
   * G14: every cutter shape, through the tool's real profile (buildToolProfile, the source
   * the trim's own contact checks use). At distance d from the axis the cutter's bottom is
   * `bottom(d)` over its tip; an undercut head (lollipop, dovetail, disc, thread mill) is
   * also bounded above at `top(d)`, and a kept cut only lowers material whose top it
   * reaches (material standing over the head stays standing, conservatively).
   */
  function reproveKeptLandings(moves: ToolpathMove[]): ToolpathMove[] {
    if (!stock || tool.type === 'probe') return moves
    let profile: ReturnType<typeof buildToolProfile>
    try { profile = buildToolProfile(tool) } catch { return moves }
    // The cutting radius. Not the profile's widest cutting-region vertex: a 3 mm flat on a
    // 6 mm shank has its shank step at the flute top, inside that region.
    const r = tool.diameter / 2
    if (!(r > 0)) return moves
    // The profile draws arcs as chords, which sit inside the true corner (up to 0.08 mm high
    // on a 25 mm ball). Ball, lollipop and bull corners use their exact circle; every other
    // shape's profile is straight segments, exact as drawn.
    const lut = buildRadialLUT(profile)
    const kind = toolTypeMeta(tool.type).profileKind
    const corner = kind === 'bull' ? Math.min(tool.cornerRadius ?? 0, r) : kind === 'ball' || kind === 'lollipop' ? r : 0
    const bottom = (d: number): number => {
      if (corner > 0 && d > r - corner) {
        const e = Math.min(corner, d - (r - corner))
        return corner - Math.sqrt(Math.max(0, corner * corner - e * e))
      }
      return corner > 0 ? 0 : evalRadialLUT(lut, d)
    }
    // Infinity at every radius for a profile that is not an undercut at this cutting radius.
    const solid = undercutSolidFor(profile, r)
    const top_ = (d: number) => solid === null ? Number.POSITIVE_INFINITY : undercutBodyTopAtRadius(solid, d)
    const LANDING_EPS = 0.05, BUCKET = 5
    const offsets: { x: number; y: number; lift: number }[] = []
    // Same disk sampling as #1182 (unchanged for ball and flat); the lift is the real bottom.
    for (let ring = 0; ring <= 4; ring++) {
      const rr = ring === 4 ? r - 1e-3 : r * ring / 4, n = ring === 0 ? 1 : 8 * ring
      for (let k = 0; k < n; k++) offsets.push({ x: rr * Math.cos(2 * Math.PI * k / n), y: rr * Math.sin(2 * Math.PI * k / n),
        lift: bottom(rr) })
    }
    const res: ToolpathMove[] = []
    const buckets = new Map<string, number[]>()
    const key = (i: number, j: number) => `${i},${j}`
    const index = (n: number) => {
      const a = res[n - 1], b = res[n]
      if (!a || b.type !== 'feed') return
      for (let i = Math.floor((Math.min(a.x, b.x) - r) / BUCKET); i <= Math.floor((Math.max(a.x, b.x) + r) / BUCKET); i++)
        for (let j = Math.floor((Math.min(a.y, b.y) - r) / BUCKET); j <= Math.floor((Math.max(a.y, b.y) + r) / BUCKET); j++) {
          const list = buckets.get(key(i, j)); if (list) list.push(n); else buckets.set(key(i, j), [n])
        }
    }
    const push = (m: ToolpathMove) => { res.push(m); index(res.length - 1) }
    // Height of standing material at (x, y): the op's stock, lowered by every kept feed so far.
    const materialAt = (x: number, y: number, floor: number): number => {
      let top = stockTop(x, y)
      if (!(top > floor)) return top
      for (const n of buckets.get(key(Math.floor(x / BUCKET), Math.floor(y / BUCKET))) ?? []) {
        const a = res[n - 1], b = res[n]
        const len = Math.hypot(b.x - a.x, b.y - a.y), steps = Math.max(1, Math.ceil(len / 0.25))
        for (let s = 0; s <= steps; s++) {
          const t = s / steps, qx = a.x + (b.x - a.x) * t, qy = a.y + (b.y - a.y) * t
          const d = Math.hypot(x - qx, y - qy)
          if (d >= r) continue
          const tipZ = a.z + (b.z - a.z) * t
          // The head reaches this column's top only if the top is not over the head.
          if (top > tipZ + top_(d) + 1e-9) continue
          top = Math.min(top, tipZ + bottom(d))
          if (!(top > floor)) return top
        }
      }
      return top
    }
    const isDescent = (a: ToolpathMove, b: ToolpathMove) => a.x === b.x && a.y === b.y && b.z < a.z &&
      (b.type === 'rapid' || (b.type === 'feed' && b.role === 'link'))
    for (let i = 0; i < moves.length; i++) {
      const travel = res[res.length - 1]
      if (!travel || travel.type !== 'rapid' || !isDescent(travel, moves[i])) { push(moves[i]); continue }
      let j = i
      while (j + 1 < moves.length && isDescent(moves[j], moves[j + 1])) j++
      const land = moves[j], next = moves[j + 1]
      if (!next || next.type !== 'feed' || (next.role !== 'lead_in' && next.role !== 'cut') ||
        offsets.every((o) => !(materialAt(land.x + o.x, land.y + o.y, land.z + o.lift + LANDING_EPS) > land.z + o.lift + LANDING_EPS))) {
        for (let k = i; k <= j; k++) push(moves[k])
        i = j
        continue
      }
      // The ramp follows the path that comes next, over its own vertices (spec AR5).
      const shape: ReachPoint[] = [{ x: land.x, y: land.y, z: land.z }]
      let walked = 0
      for (let k = j + 1; k < moves.length && moves[k].type === 'feed' && walked <= RAMP_FOOTPRINT_MM; k++) {
        const p = shape[shape.length - 1]
        walked += Math.hypot(moves[k].x - p.x, moves[k].y - p.y)
        shape.push({ x: moves[k].x, y: moves[k].y, z: moves[k].z })
      }
      // P1-132: the entry is set by standing stock, independently of the
      // preceding travel height. Capping it by a low flight made Minimize Z
      // select a different cutting ramp. Rise at this same XY when necessary.
      const rampTop = reEntryRampTop(shape)
      const ramp = rampTop > land.z ? zigzagEntry(shape, rampTop, Math.tan(3 * Math.PI / 180)) : null
      if (!ramp || ramp.some((p) => blockerAt(p.x, p.y, p.z, p.z, true) !== null)) {
        for (let k = i; k <= j; k++) push(moves[k])
        i = j
        continue
      }
      if (rampTop !== travel.z) push({ type: 'rapid', role: 'rapid', x: land.x, y: land.y, z: rampTop })
      const feed = next.feed ?? plungeRate ?? resolveFeedrates(tool, undefined).plungeRate
      for (const p of ramp) {
        const last = res[res.length - 1]
        if (last.x !== p.x || last.y !== p.y || last.z !== p.z) push({ type: 'feed', role: 'ramp', x: p.x, y: p.y, z: p.z, feed })
      }
      i = j
    }
    return res
  }
}
