import { forwardEntryNotices } from '../../kernel/notices/entryReport';
import type { RasterLinkContext } from '../../lib/cam/operationManifest';
// cam3d integration (L6 bridge): the parallel_3d operation adapter.
//
// This module OWNS the cam3d-side orchestration of a parallel (raster) 3D
// finishing pass, dependency-injected so it is headless-testable without the
// zustand store or IndexedDB. The store (browser) fetches the source bytes and
// resolves heights/boundary, then hands them here; everything cam3d-specific
// (CutterSpec build, PathBuildHeights + zSeed mapping, the client call, IR ->
// ToolpathMove[] conversion) lives in this one place.
//
// Layering: an L6 bridge may import src/types, the cam3d client, cam3d/input,
// geom2d, and src/mesh's leaf domain modules (pure functions over typed
// arrays - no store, no IndexedDB, no kernel). It never reaches into
// strategy/kernel internals.
//
// Determinism (D-006): the returned moves are byte-identical for identical
// inputs. `computeTimeMs` is wall-clock and intentionally NOT part of the
// determinism contract (it is diagnostic only, exactly like the store's other
// compute paths).

import type { Parallel3dParams } from '../../kernel/parameterTypes';
export type { Parallel3dParams } from '../../kernel/parameterTypes';
export { DEFAULT_PARALLEL3D_PARAMS } from '../../kernel/parameterDefaults';
export { readParallel3dParams } from '../../kernel/schema';

import type { CutterSpec, PartMesh } from '../kernel/types';
import type { PathBuildHeights } from '../pathbuild';
import type { Ring } from '../geom2d';
import { area as ringArea, boolean as ringBoolean, ensureGeom2dReady, offset as ringOffset } from '../geom2d';
import type { Cam3dClient } from '../worker/client';
import { irToToolpathMoves } from '../ir/toToolpathMoves';
import { importStlToPartMesh, importStepToPartMesh } from '../input';
import { resolveEditedStlBytes } from '../../mesh/edit';
import type { MeshEditRecord } from '../../mesh/edit';
import type { Cam3dFaceScope, FeedrateOverride, ToolpathMove, Tool } from '../../types';
import { resolveFeedrates } from '../../lib/cam/feedrates';
import { toolToCutterSpec } from './cutterSpec';
import { DEFAULT_STEEP_SHALLOW3D_PARAMS } from '../../kernel/parameterDefaults';
import { outlineFromAbove } from '../../lib/geometry/outlineFromAbove';

/**
 * F18 (Architect 11-12, spec T4): a raster holds its scallop only on slopes up
 * to the steep/shallow split. Returns the plan-view box of cut samples whose
 * path climbs more steeply than that, along a pass or across to the
 * neighbouring pass, or undefined when there are none.
 */
export function parallelSteepRegion(
  moves: readonly ToolpathMove[],
  angleDeg: number,
  stepover: number,
  limitDeg: number,
): { minX: number; minY: number; maxX: number; maxY: number; samples: number } | undefined {
  const a = (angleDeg * Math.PI) / 180;
  const ux = Math.cos(a), uy = Math.sin(a);
  const steep = Math.tan((limitDeg * Math.PI) / 180);
  const rows = new Map<number, Array<{ t: number; z: number; x: number; y: number }>>();
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, samples: 0 };
  const mark = (p: { x: number; y: number }) => {
    box.minX = Math.min(box.minX, p.x); box.minY = Math.min(box.minY, p.y);
    box.maxX = Math.max(box.maxX, p.x); box.maxY = Math.max(box.maxY, p.y); box.samples++;
  };
  for (let i = 1; i < moves.length; i++) {
    const p = moves[i - 1], q = moves[i];
    if (q.role !== 'cut' || q.type === 'rapid') continue;
    const run = Math.hypot(q.x - p.x, q.y - p.y);
    if (run > 1e-9 && Math.abs(q.z - p.z) > steep * run) mark(q);
    const v = Math.round((-q.x * uy + q.y * ux) / (stepover / 4));
    const row = rows.get(v) ?? [];
    row.push({ t: q.x * ux + q.y * uy, z: q.z, x: q.x, y: q.y });
    rows.set(v, row);
  }
  const keys = [...rows.keys()].sort((p, q) => p - q);
  for (const row of rows.values()) row.sort((p, q) => p.t - q.t);
  for (let k = 1; k < keys.length; k++) {
    const dv = ((keys[k] - keys[k - 1]) * stepover) / 4;
    if (dv > 1.5 * stepover) continue;
    const below = rows.get(keys[k - 1])!;
    for (const p of rows.get(keys[k])!) {
      let lo = 0, hi = below.length - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (below[mid].t <= p.t) lo = mid; else hi = mid; }
      const n = Math.abs(below[lo].t - p.t) <= Math.abs(below[hi].t - p.t) ? below[lo] : below[hi];
      if (Math.abs(n.t - p.t) <= stepover && Math.abs(n.z - p.z) > steep * dv) mark(p);
    }
  }
  return box.samples > 0 ? box : undefined;
}

// ---------------------------------------------------------------------------
// WO-1271: the stock-edge overrun.
//
// The strategy clips its scanlines to a containment region and samples the
// tool CENTRE from end to end of each clipped span. A pass that stops with
// its axis on the containment edge therefore leaves one tool radius of
// material outside the cut; for a FLAT cutter on a surface that slopes down
// toward the edge, every point within one radius of the edge is left at the
// height of the higher material inside the footprint (a wedge R wide, up to
// R * slope tall), and the between-pass scallops cut that wedge into the comb
// of fins Operator saw on the shakedown wave. A ball cutter leaves the crescent he
// reasoned about. Same cause either way: the centre is clipped, the edge is
// not.
//
// The cure is the ADR-0015 s2 outward-overrun convention, already carried by
// 2D Face (passExtension, auto tool radius) and Adaptive Rough 3D
// (stockEdgeOvershoot, auto tool radius): let the centre travel one radius
// past the edge so the cutter's trailing rim clears it. WHERE that is right:
//
//   stock outline (useStockBoundary)   every edge is the stock edge; nothing
//                                      beyond it but air. Overrun.
//   part bounds (default)              the mesh AABB. Beyond it is either the
//                                      stock edge or a margin of unroughed
//                                      stock. There is no way to finish a part
//                                      edge without the cutter passing beyond
//                                      it, and the RIM already engages one
//                                      radius of that margin at model height
//                                      on every pass end today; overrun makes
//                                      it two. A finish assumes roughing. Overrun.
//   face scope (WO-1223)               the region is a SELECTION edge, inset
//                                      by the radius so the pass cuts nothing
//                                      outside the chosen faces. That edge is
//                                      a wall in the ADR-0015 sense. NEVER.
//   walls inside the region            ridden over by construction: Z comes
//                                      from a drop against the whole mesh, so
//                                      a raster cannot cut into a model wall.
//
// What the model cannot see is a clamp or fixture standing beside the stock;
// the two sibling implementations accept the same blind spot at the same
// radius, and the operator is told in the help text.
// ---------------------------------------------------------------------------

/**
 * The overrun stops this far short of the requested distance. At EXACTLY one
 * radius the cutter footprint is tangent to the edge and the drop cutter may
 * register a miss (no triangle under the disk), which would put the last
 * sample of every pass on the miss-hold rule instead of on the surface. A
 * hundredth of a millimetre keeps a sliver of part under the footprint so the
 * final sample is a real surface height. Do not "clean this up" to zero.
 */
export const STOCK_EDGE_OVERRUN_TANGENT_MARGIN_MM = 0.01;

/** Round joins on the outward offset are polygonal to this many mm of the true arc. */
const STOCK_EDGE_OVERRUN_ARC_TOLERANCE_MM = 0.01;

export interface StockEdgeOverrunInput {
  /** mm. AUTO (undefined) is this. */
  cutterRadius: number;
  /** The operator's setting: undefined = auto (tool radius), 0 = none. */
  stockEdgeOvershoot?: number;
  /** BRep face ids the pass is aimed at; a non-empty scope disables the overrun. */
  faceScope?: readonly number[];
  /** The containment region when one was resolved (stock footprint), else undefined. */
  boundary?: readonly Ring[];
  /** The caller's vouch for `boundary` (see ComputeParallel3dArgs.boundaryKind). */
  boundaryKind?: 'stock' | 'selection';
  /** The part xy-bounds rectangle the strategy would contain to when `boundary` is absent. */
  xyBounds: { minX: number; minY: number; maxX: number; maxY: number };
}

export interface StockEdgeOverrunDecision {
  /** mm the tool centre may travel past the containment edge (0 = none). */
  overrunMm: number;
  /** The tool-centre region for the strategy; absent when overrunMm is 0. */
  rings?: Ring[];
  /** Why, in one line, for the console and the IR consumer. */
  reason: string;
  /** True when a caller handed over a boundary without saying what it is (ADR-0003: said out loud). */
  unvouched?: boolean;
}

/** The strategy's own containment rectangle for the xy-bounds fallback (same vertex order). */
export function xyBoundsRing(b: { minX: number; minY: number; maxX: number; maxY: number }): Ring {
  return new Float64Array([b.minX, b.minY, b.maxX, b.minY, b.maxX, b.maxY, b.minX, b.maxY]);
}

/**
 * Decide the stock-edge overrun and build the tool-centre region: the
 * containment region offset OUTWARD by the overrun with round joins, so at a
 * convex corner the centre stays within one radius of the apex and the
 * footprint always keeps a sliver of part under it. Deterministic.
 */
export async function resolveStockEdgeOverrun(
  input: StockEdgeOverrunInput,
): Promise<StockEdgeOverrunDecision> {
  const requested = input.stockEdgeOvershoot ?? input.cutterRadius;
  if (input.faceScope !== undefined && input.faceScope.length > 0) {
    return { overrunMm: 0, reason: 'face-scoped pass: the selection edge is a wall, region stays inset' };
  }
  if (input.boundary !== undefined && input.boundaryKind !== 'stock') {
    // A composer (steep/shallow) hands over a selection region it already
    // inset, with the scope consumed; only its vouch can tell that edge from
    // a stock outline. No vouch -> no overrun: forgetting costs a fin, never
    // a gouge (the (A)-vs-(B) decision on WO-1271).
    return input.boundaryKind === 'selection'
      ? { overrunMm: 0, reason: 'selection region: its edge is a wall, region stays inset' }
      : {
          overrunMm: 0,
          unvouched: true,
          reason: 'the caller did not say whether this boundary is a stock outline; no overrun applied',
        };
  }
  const overrunMm = requested - STOCK_EDGE_OVERRUN_TANGENT_MARGIN_MM;
  if (!(overrunMm > 0)) {
    return {
      overrunMm: 0,
      reason: input.stockEdgeOvershoot === 0
        ? 'stock-edge overrun set to 0: the cutter stops with its axis on the edge'
        : `stock-edge overrun ${requested.toFixed(3)} mm is inside the tangent margin; none applied`,
    };
  }
  await ensureGeom2dReady();
  const region: readonly Ring[] = input.boundary ?? [xyBoundsRing(input.xyBounds)];
  const rings = ringOffset(region, overrunMm, {
    joinType: 'round',
    arcTolerance: STOCK_EDGE_OVERRUN_ARC_TOLERANCE_MM,
  });
  if (rings.length === 0) {
    // An outward offset cannot annihilate a region; if it did, the containment
    // was not a region. Named, never silent (ADR-0003).
    throw new Error('Parallel 3D: the containment region could not be offset outward for the stock-edge overrun.');
  }
  return {
    overrunMm,
    rings,
    reason: `${input.stockEdgeOvershoot === undefined ? 'auto (tool radius)' : 'set'} ` +
      `${requested.toFixed(3)} mm past the ${input.boundary !== undefined ? 'stock outline' : 'part bounds'}`,
  };
}

// ---------------------------------------------------------------------------
// WO-1223: aiming a finishing pass at CHOSEN FACES.
//
// The wire was already laid: a STEP import carries one BRep face id per
// triangle on PartMesh.faceIds (cam3d/input/step.ts), and every finishing
// strategy already takes a CONTAINMENT REGION (`boundary`, geom2d rings) that
// its scanlines / z-levels are clipped to. This block connects the two: it
// turns "these face ids" into the containment region the five finish
// strategies already honour. No strategy or kernel change, no second mesh.
//
// CONTAINMENT, NOT CROPPING. The mesh handed to the planner is the WHOLE part,
// unchanged, so every drop-cutter probe still sees the real surface and the
// pass rides over unselected geometry instead of gouging into a hole where
// triangles were deleted. What the region controls is where the tool may be
// DOWN, i.e. where it may cut.
//
// THE REGION IS INSET BY THE CUTTER RADIUS. A containment ring that bounds the
// tool CENTRE still lets a 3 mm ball touch material 1.5 mm outside the chosen
// faces, and the promise here is that a face-scoped pass cuts ZERO length
// outside its selection. Insetting by the radius puts the whole cutter inside
// the selection instead of just its axis. The cost is the outermost radius of
// each chosen face going unmachined by THIS pass, which is the standard
// "tool contained by boundary" trade and the only one that can keep the
// promise.
//
// OCCLUDERS ARE SUBTRACTED. A drop cutter contacts the TOPMOST surface under
// it, so being inside a chosen face's footprint is not on its own enough: a
// boss standing on a chosen floor would be cut by a pass aimed at the floor.
// Anything unselected that reaches above the lowest chosen surface therefore
// has its footprint removed from the region. The rule is deliberately
// conservative (one global z comparison, not a per-pair one): it can only ever
// remove region, never add it, so it cannot break the zero-cut promise.
// ---------------------------------------------------------------------------

/** Below this a projected triangle is a vertical face seen edge-on, not a region. */
const MIN_PROJECTED_TRIANGLE_AREA_MM2 = 1e-9;

/**
 * Round joins on the inward offset are polygonal to this many mm of the true
 * arc (geom2d OffsetOptions.arcTolerance). Pinned here rather than left to the
 * package default so the clearance below is provably larger than it.
 */
const FACE_SCOPE_ARC_TOLERANCE_MM = 0.01;

/**
 * Extra mm the containment region is inset BEYOND the cutter radius.
 *
 * Inset by exactly the radius leaves the cutter TANGENT to whatever stands on
 * the chosen face -- the wall of a boss rooted in a selected floor, the rim of
 * a selected pocket floor. Tangent is not a cut, but it is a rub, it is where
 * the arc approximation above (and clipper's 1e-6 mm coordinate grid) can put
 * the tool a hair on the wrong side, and it is measurably not "zero length
 * outside the selection". Five times the arc tolerance buys the margin at a
 * cost of 0.05 mm of reach into each chosen face's own edge.
 */
const FACE_SCOPE_EDGE_CLEARANCE_MM = 0.05;

/** Ring sets are unioned in batches so a 100k-triangle STEP is one bounded pass, not one giant call. */
const RING_UNION_BATCH = 4_000;

/** Thrown when a face scope cannot produce a machinable region. Named, never silent (ADR-0003). */
export class FaceScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FaceScopeError';
  }
}

/**
 * Read a face scope out of an untyped `op.params` record. Accepts the stored
 * `{ faceIds: number[] }` shape and a bare `number[]`; anything else, and any
 * non-integer / negative member, is dropped. Returns undefined for "whole
 * part" so the caller's default path stays literally unchanged.
 */
export function readFaceScope(params: Record<string, unknown>): number[] | undefined {
  const raw = params.faceScope;
  const list = Array.isArray(raw)
    ? raw
    : raw !== null && typeof raw === 'object' && Array.isArray((raw as Cam3dFaceScope).faceIds)
      ? (raw as Cam3dFaceScope).faceIds
      : undefined;
  if (list === undefined) return undefined;
  const ids = [...new Set(
    list.filter((v): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0),
  )].sort((a, b) => a - b);
  return ids.length > 0 ? ids : undefined;
}

/**
 * WO-1223: the face scope a FORM may show and save while it is pointed at one
 * particular solid.
 *
 * A face id is an index into ONE part's BRep. It means nothing against another
 * part, and a mesh has no BRep for it to mean anything against at all -- so a
 * scope picked on solid A that survives a switch to solid B does not select
 * "nothing", it selects whatever faces B happens to number 3 and 8, which is a
 * different pass on different metal.
 *
 * This is the one place that rule is written down: a scope is live only while
 * the form still points at the solid its faces were picked on, and only while
 * that solid is a STEP part. Every other answer is the whole part -- for the
 * READING and for the SAVE in the same breath, so the two can never disagree
 * and no stale id can be written behind a form that says "All faces".
 */
export function faceScopeForSource(
  pick: { partId?: string; faceIds?: readonly number[] },
  source: { id?: string; format?: string },
): number[] {
  if (!source.id || source.format !== 'step') return [];
  if (!pick.partId || pick.partId !== source.id) return [];
  return [...new Set(pick.faceIds ?? [])].sort((a, b) => a - b);
}

/** Cutter radius in mm for any supported profile (all four are round in plan). */
export function cutterRadius(cutter: CutterSpec): number {
  return cutter.diameter / 2;
}

/** One triangle's XY projection as a geom2d OUTER ring, or null if it is edge-on. */
function projectedTriangleRing(
  positions: Float32Array,
  a: number,
  b: number,
  c: number,
): Ring | null {
  const ax = positions[a * 3], ay = positions[a * 3 + 1];
  const bx = positions[b * 3], by = positions[b * 3 + 1];
  const cx = positions[c * 3], cy = positions[c * 3 + 1];
  const twiceArea = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
  if (Math.abs(twiceArea) / 2 < MIN_PROJECTED_TRIANGLE_AREA_MM2) return null;
  // Orientation is semantic in geom2d: force CCW so every triangle ADDS region.
  return twiceArea > 0
    ? new Float64Array([ax, ay, bx, by, cx, cy])
    : new Float64Array([ax, ay, cx, cy, bx, by]);
}

/** Union a ring list in bounded batches (see RING_UNION_BATCH). Empty in -> empty out. */
function unionRings(rings: readonly Ring[]): Ring[] {
  if (rings.length === 0) return [];
  let accumulated: Ring[] = [];
  for (let i = 0; i < rings.length; i += RING_UNION_BATCH) {
    const batch = rings.slice(i, i + RING_UNION_BATCH);
    // geom2d's NonZero fill merges overlapping outers WITHIN one operand, so a
    // batch unioned against its own first ring is exactly that batch's union.
    const merged = ringBoolean(batch, [batch[0]], 'union');
    accumulated = accumulated.length === 0
      ? merged
      : merged.length === 0
        ? accumulated
        : ringBoolean(accumulated, merged, 'union');
  }
  return accumulated;
}

export interface FaceScopeBoundaryInput {
  /** The whole part, unchanged. Its `faceIds` are what the scope names. */
  partMesh: PartMesh;
  /** BRep face ids the pass is aimed at. undefined/empty = whole part. */
  faceScope?: readonly number[];
  /** The containment the caller already resolved (stock footprint); intersected with the scope. */
  boundary?: readonly Ring[];
  /** mm. The region is inset by this so the WHOLE cutter stays inside the selection. */
  cutterRadius: number;
  /** Operation name used in console lines and refusals ("Parallel 3D"). */
  operationLabel: string;
  /** WO-1540: receives the operator notice when the scope cannot be honoured. */
  onNotice?: (message: string) => void;
}

/**
 * Turn a face scope into the containment region the finish strategies take.
 *
 * Returns `input.boundary` UNCHANGED (same reference) whenever there is no
 * scope to apply -- that is the whole-part path, and it must stay identical.
 * Throws a named FaceScopeError when a scope was asked for and cannot be
 * honoured; it never falls back to machining the whole part behind the
 * operator's back (ADR-0003).
 */
export async function resolveFaceScopedBoundary(
  input: FaceScopeBoundaryInput,
): Promise<readonly Ring[] | undefined> {
  const scope = input.faceScope;
  if (scope === undefined || scope.length === 0) return input.boundary;

  const { partMesh, operationLabel } = input;
  const faceIds = partMesh.faceIds;
  if (faceIds === undefined) {
    // Every STL is this case: a triangle soup has no BRep faces to aim at.
    // One console line, no UI notice (COHESION-STANDARD s13) -- the form's
    // control is already disabled for such a source.
    console.warn(
      `[${operationLabel}] this ${partMesh.source.toUpperCase()} part carries no BRep face ids, ` +
        'so a face selection cannot be honoured; machining the whole part.',
    );
    input.onNotice?.(
      `this ${partMesh.source.toUpperCase()} part carries no face ids, so the face selection could not be ` +
        'honoured and the whole part was machined.',
    );
    return input.boundary;
  }

  const wanted = new Set(scope);
  const selected: Ring[] = [];
  const triCount = partMesh.indices.length / 3;
  let selectedTriangles = 0;
  let selectedMinZ = Infinity;
  for (let t = 0; t < triCount; t++) {
    if (!wanted.has(faceIds[t])) continue;
    selectedTriangles++;
    const a = partMesh.indices[t * 3], b = partMesh.indices[t * 3 + 1], c = partMesh.indices[t * 3 + 2];
    for (const v of [a, b, c]) selectedMinZ = Math.min(selectedMinZ, partMesh.positions[v * 3 + 2]);
    const ring = projectedTriangleRing(partMesh.positions, a, b, c);
    if (ring !== null) selected.push(ring);
  }
  if (selectedTriangles === 0) {
    throw new FaceScopeError(
      `${operationLabel} is aimed at face${scope.length === 1 ? '' : 's'} ${scope.join(', ')}, but this ` +
        'part has no geometry on them. Re-pick the faces (the part may have been re-imported or edited).',
    );
  }

  await ensureGeom2dReady();
  let region = unionRings(selected);
  if (region.length === 0) {
    throw new FaceScopeError(
      `${operationLabel} is aimed at face${scope.length === 1 ? '' : 's'} ${scope.join(', ')}, which are ` +
        'vertical (they have no footprint seen from the tool). A 3-axis finish cannot be aimed at them alone.',
    );
  }

  // Subtract the footprint of everything unselected that stands above the
  // lowest chosen surface -- see OCCLUDERS ARE SUBTRACTED above.
  const occluders: Ring[] = [];
  for (let t = 0; t < triCount; t++) {
    if (wanted.has(faceIds[t])) continue;
    const a = partMesh.indices[t * 3], b = partMesh.indices[t * 3 + 1], c = partMesh.indices[t * 3 + 2];
    const maxZ = Math.max(
      partMesh.positions[a * 3 + 2], partMesh.positions[b * 3 + 2], partMesh.positions[c * 3 + 2],
    );
    if (maxZ <= selectedMinZ) continue;
    const ring = projectedTriangleRing(partMesh.positions, a, b, c);
    if (ring !== null) occluders.push(ring);
  }
  if (occluders.length > 0) {
    const occluding = unionRings(occluders);
    if (occluding.length > 0) region = ringBoolean(region, occluding, 'difference');
  }

  const inset = input.cutterRadius + FACE_SCOPE_EDGE_CLEARANCE_MM;
  if (region.length > 0) {
    region = ringOffset(region, -inset, { arcTolerance: FACE_SCOPE_ARC_TOLERANCE_MM });
  }
  if (region.length === 0 || Math.abs(region.reduce((s, r) => s + ringArea(r), 0)) < MIN_PROJECTED_TRIANGLE_AREA_MM2) {
    throw new FaceScopeError(
      `${operationLabel} is aimed at face${scope.length === 1 ? '' : 's'} ${scope.join(', ')}, but nothing ` +
        `is left to cut once the ${(input.cutterRadius * 2).toFixed(3)} mm cutter is kept fully inside ` +
        'them (and clear of anything standing above them). Pick a larger face set or a smaller tool.',
    );
  }

  if (input.boundary !== undefined) {
    region = ringBoolean(region, input.boundary, 'intersect');
    if (region.length === 0) {
      throw new FaceScopeError(
        `${operationLabel} is aimed at face${scope.length === 1 ? '' : 's'} ${scope.join(', ')}, but none of ` +
          'them lies inside the stock footprint this operation is clipped to.',
      );
    }
  }
  return region;
}

/** The height planes the adapter needs, in the SAME frame as the part mesh z. */
export interface ResolvedParallel3dHeights {
  /** Authored safe traverse level; the traverse plane is never below this. */
  clearanceZ: number;
  /** Safe retract/link plane above Feed Height. */
  retractZ: number;
  /** Lowest rapid-descent endpoint; ramp/plunge motion starts here. */
  feedZ: number;
  /** Model top (highest surface z). Informational for M1. */
  topZ: number;
  /** Model bottom (lowest surface z). Bounds the drop floor. */
  bottomZ: number;
  /**
   * WO-127. PROVEN top of the in-process stock, in the same frame as the part
   * mesh z. Supply it ONLY when the caller actually knows where the material
   * ends; every rapid is then floored on it rather than on the part.
   *
   * Leave it undefined when the stock is unknown. It is deliberately NOT
   * defaulted to `topZ`: "the part top" is the exact assumption that put a
   * RAPID at Z 7.650 through Operator's 14 mm part (WO-096), and this adapter warns
   * rather than repeat it. The store does not pass it yet -- see the fallback
   * warning in computeParallel3dMoves.
   */
  stockTopZ?: number;
}

/**
 * WO-1678: no tool-reach input. The finish returns every move it plans; the
 * store trims the result to what the tool assembly reaches at its one seam
 * (trimToToolReachInPartFrame), the same trim and words as every other strategy.
 */
export interface ComputeParallel3dArgs {
  /** Preserve the composing operation's backend policy. */
  contactFamily?: 'steep_shallow_3d';
  linking?: RasterLinkContext;
  linkingReady?: Promise<RasterLinkContext|undefined>;
  /** Already-acquired part mesh (see acquirePartMesh); the store owns byte fetch. */
  partMesh: PartMesh;
  tool: Tool;
  /**
   * Presence marks the app operation boundary, including an explicit undefined
   * value for "no override". Lower-layer geometry gates that omit the property
   * intentionally inspect raw role-only IR conversion.
   */
  feedrateOverride?: FeedrateOverride;
  params: Parallel3dParams;
  resolvedHeights: ResolvedParallel3dHeights;
  /** Stock outline rings (geom2d convention: outers CCW, holes CW); undefined -> part xy-bounds. */
  boundary?: readonly Ring[];
  /**
   * WO-1271. What `boundary` IS, vouched by the caller: 'stock' = the proven
   * stock outline (nothing beyond it but air; the stock-edge overrun applies),
   * 'selection' = a face-scope region already inset by the radius (its edge
   * is a wall; never overrun). A caller-provided boundary with NO vouch gets
   * no overrun and one console line saying so -- the safe failure. Forgetting
   * this field can cost a fin; it can never cost a gouge. Ignored when
   * `boundary` is undefined (part bounds, the adapter's own authority).
   */
  boundaryKind?: 'stock' | 'selection';
  /**
   * WO-1223. BRep face ids this pass is aimed at (Cam3dFaceScope). Absent or
   * empty = the whole part, byte-identical to the pre-WO-1223 output.
   */
  faceScope?: readonly number[];
  /**
   * Spec F2: where the previous enabled operation in this setup left the tool
   * (part frame). The raster starts at its nearer end. Absent = scanline order.
   */
  startNearXY?: { x: number; y: number };
  client: Cam3dClient;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  /** BETA-PLAN S8a: the operation id. Its Generate after a feed-only edit reuses the worker's kept
   *  raster passes and redoes only the links and feeds (identical to a cold Generate). */
  pathStageSlot?: string;
}

/**
 * F1a: the part's outline from above, outer loops only, counter-clockwise (the
 * strategy's ring convention). A through-hole is NOT in the shadow, so a miss
 * inside one of these rings is a hole through the part.
 */
export function partOutlineRings(mesh: PartMesh): Ring[] {
  const outline = outlineFromAbove(mesh.positions, mesh.indices ?? null);
  const rings: Ring[] = [];
  for (const loop of outline.loops) {
    if (loop.type !== 'contour' || loop.points.length < 3) continue;
    const ring = new Float64Array(loop.points.length * 2);
    let twiceArea = 0;
    for (let i = 0; i < loop.points.length; i++) {
      const a = loop.points[i];
      const b = loop.points[(i + 1) % loop.points.length];
      ring[2 * i] = a.x;
      ring[2 * i + 1] = a.y;
      twiceArea += a.x * b.y - b.x * a.y;
    }
    if (twiceArea < 0) {
      const flipped = new Float64Array(ring.length);
      for (let i = 0; i < loop.points.length; i++) {
        flipped[2 * i] = ring[2 * (loop.points.length - 1 - i)];
        flipped[2 * i + 1] = ring[2 * (loop.points.length - 1 - i) + 1];
      }
      rings.push(flipped);
    } else rings.push(ring);
  }
  return rings;
}

/** xy-bounds fallback (used when no stock boundary is given), from the mesh AABB. */
function xyBoundsFromMesh(mesh: PartMesh): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  return {
    minX: mesh.bounds.min[0],
    minY: mesh.bounds.min[1],
    maxX: mesh.bounds.max[0],
    maxY: mesh.bounds.max[1],
  };
}

/**
 * WO-3254: the separate cutting runs in a finished move list -- maximal
 * sequences of `cut` moves; any other move (a link, a lift, a lead-in) ends
 * one. A surface spiral that is one continuous run counts 1. The store reads
 * this on the FINAL path, after the reach trim and the prior-stock link pass,
 * so the operator is told when either split the spiral rather than having
 * continuity claimed for a path that no longer has it.
 */
export function countCuttingRuns(moves: readonly ToolpathMove[]): number {
  let runs = 0;
  let inRun = false;
  for (const m of moves) {
    const cutting = m.role === 'cut';
    if (cutting && !inRun) runs++;
    inRun = cutting;
  }
  return runs;
}

/** WO-3254: the operator's words when a spiral is not one continuous run. */
export function surfaceSpiralRunsNotice(runs: number, stage: 'plan' | 'final'): string | undefined {
  if (runs <= 1) return undefined;
  return stage === 'plan'
    ? `Surface spiral: the cutter leaves the part surface inside the region, so the spiral is cut as ${runs} ` +
        'separate runs, not one continuous run.'
    : `Surface spiral: the tool-reach trim or the earlier operations split the final spiral into ${runs} ` +
        'separate cutting runs; it is not one continuous run.';
}

/**
 * Compute the parallel_3d toolpath moves through the cam3d worker.
 *
 * zSeed policy: the kernel's drop FLOOR must sit AT or BELOW the lowest surface
 * (kernel/types.ts GridSpec doc — every drop result is raised to be >= zSeed,
 * and a miss returns zSeed itself). We take the lower of the model's minimum
 * surface z and the resolved bottom plane, so a miss can never read as material
 * above the true floor and a pass can never be seeded above a real surface.
 */
export async function computeParallel3dMoves(
  args: ComputeParallel3dArgs,
): Promise<{
  moves: ToolpathMove[];
  computeTimeMs: number;
  /** WO-1540: what this generation substituted or left out, in plain words, for the app console. */
  notices?: string[];
  /** WO-3254: the cutting runs the surface spiral planned (absent for the raster). */
  surfaceSpiralRuns?: number;
}> {
  const cutter: CutterSpec = toolToCutterSpec(args.tool);
  const notices: string[] = [];
  const onNotice = (message: string) => { notices.push(message); };
  // WO-3254: one optional pattern on the same operation. Missing = the raster,
  // and every raster input below is built exactly as before.
  const spiral = args.params.pathPattern === 'spiral';
  if (spiral && args.faceScope !== undefined && args.faceScope.length > 0 && args.partMesh.faceIds === undefined) {
    // The raster machines the whole part and says so; a spiral does not
    // substitute a different region for the faces that were chosen (rule 11).
    throw new Error(
      `Surface spiral: this ${args.partMesh.source.toUpperCase()} part carries no face ids, so the chosen ` +
        'faces cannot be found on it. Nothing was generated.',
    );
  }

  const stockTopZ = args.resolvedHeights.stockTopZ;
  if (stockTopZ === undefined) {
    // ADR-0003: a fallback is LOUD, never silent. Without a proven material top
    // the traverse plane is only as safe as the authored clearance, and the
    // resolver that produces it floors on the PART (topZ), so an authored
    // clearance below the stock top yields rapids inside uncleared stock. Named
    // limitation, not a guess -- WO-127.
    console.warn(
      '[parallel3d] no proven stock top: traverse safety falls back to the authored ' +
        `clearance z=${args.resolvedHeights.clearanceZ} (part top z=${args.resolvedHeights.topZ}). ` +
        'Rapids are NOT proven clear of uncleared stock above the part.',
    );
    onNotice(
      `no stock top was proven, so rapids use the authored clearance height (z=${args.resolvedHeights.clearanceZ}) ` +
        'and are not proven clear of uncut stock above the part.',
    );
  }
  const heights: PathBuildHeights = {
    clearanceZ: args.resolvedHeights.clearanceZ,
    retractZ: args.resolvedHeights.retractZ,
    feedZ: args.resolvedHeights.feedZ,
    ...(stockTopZ !== undefined ? { materialTopZ: stockTopZ } : {}),
  };
  const zSeed = Math.min(args.partMesh.bounds.min[2], args.resolvedHeights.bottomZ);
  const boundary = await resolveFaceScopedBoundary({
    partMesh: args.partMesh,
    faceScope: args.faceScope,
    boundary: args.boundary,
    cutterRadius: cutterRadius(cutter),
    operationLabel: 'Parallel 3D',
    onNotice,
  });
  // WO-1271: the tool-centre region. `boundary` here is the face-scoped
  // region when a scope was given (and the decision then refuses), else the
  // caller's stock footprint or nothing (part bounds).
  const overrun = await resolveStockEdgeOverrun({
    cutterRadius: cutterRadius(cutter),
    // WO-3254: a spiral keeps the tool centre on the boundary unless the
    // operator set an overrun (strict boundary is the spiral's AUTO).
    stockEdgeOvershoot: spiral && args.params.stockEdgeOvershoot === undefined ? 0 : args.params.stockEdgeOvershoot,
    faceScope: args.faceScope,
    boundary,
    boundaryKind: args.boundaryKind,
    xyBounds: xyBoundsFromMesh(args.partMesh),
  });
  if (overrun.unvouched) {
    // ADR-0003: a capability withheld for want of information is said out loud.
    console.warn(`[parallel3d] stock-edge overrun: ${overrun.reason}.`);
    onNotice(
      'the stock-edge overrun was not applied because the boundary was not confirmed as the stock outline, ' +
        'so a fin may be left at the edge.',
    );
  }

  const drape = !spiral && args.contactFamily === undefined && args.params.finishDepth !== undefined &&
    !(args.faceScope !== undefined && args.faceScope.length > 0);
  const t0 = performance.now();
  const ir = await args.client.generateParallelFinish(
    {
      ...(args.contactFamily ? { contactFamily: args.contactFamily } : {}),
      partMesh: args.partMesh,
      cutter,
      stepover: args.params.stepover,
      angleDeg: args.params.angleDeg,
      tolerance: args.params.tolerance,
      surfaceStockToLeave: args.params.surfaceStockToLeave ?? 0,
      ...(args.params.maxSlopeDeg !== undefined
        ? { maxSlopeDeg: args.params.maxSlopeDeg }
        : {}),
      ...(args.params.finishDepth !== undefined
        ? { minFinishZ: args.resolvedHeights.topZ - args.params.finishDepth }
        : {}),
      // F1a (Fable's knob-finish brief, WHY C1): inside the region, a place with
      // nothing under the cutter is the finish floor, so a row drapes down a
      // wall, along the floor and up the next wall instead of ending on the wall.
      // Not for a face scope (its promise is no cut outside the chosen faces),
      // not for the spiral (its own run rule), and not for Steep and Shallow's
      // shallow raster (that composer owns its own region split). Only with a
      // finish depth: that is the floor the operator named. Without one the
      // only floor is the op bottom, which on a part inside its stock is the
      // stock bottom, and a drape there would plough the whole margin (the
      // WO-1279 refusal); those rows keep the WO-1279 split.
      ...(drape
        ? {
          missFloorZ: Math.max(args.resolvedHeights.topZ - args.params.finishDepth!, args.resolvedHeights.bottomZ),
          // Islands and voids: a miss inside the part's outline is a hole, never floor.
          partOutline: partOutlineRings(args.partMesh),
        }
        : {}),
      linking: args.linking,
      heights,
      zSeed,
      ...(boundary !== undefined
        ? { boundary }
        : { xyBounds: xyBoundsFromMesh(args.partMesh) }),
      ...(overrun.rings !== undefined ? { overrunBoundary: overrun.rings } : {}),
      ...(spiral ? { pathPattern: 'spiral' as const } : {}),
      ...(!spiral && args.startNearXY !== undefined ? { startNearXY: args.startNearXY } : {}),
      ...(!spiral && args.params.direction === 'conventional' ? { direction: 'conventional' as const } : {}),
      // Spec T5: an absent saved choice follows the zigzag default (ADR-0040).
      ...(!spiral && (args.params.direction ?? 'zigzag') === 'zigzag' ? { zigzag: true as const } : {}),
      ...(!spiral && args.pathStageSlot !== undefined ? { pathStageSlot: args.pathStageSlot } : {}),
    },
    { signal: args.signal, onProgress: args.onProgress,linkingReady:args.linkingReady },
  );
  const computeTimeMs = performance.now() - t0;
  forwardEntryNotices(ir.meta.params, onNotice);
  let surfaceSpiralRuns: number | undefined;
  if (spiral) {
    const planned = ir.meta.params ?? {};
    const pitch = planned.pitch;
    if (typeof pitch === 'number' && pitch < args.params.stepover) {
      onNotice(
        `Surface spiral: the stepover ${args.params.stepover} mm is more than half the tool radius, so the laps ` +
          `were planned ${pitch} mm apart.`,
      );
    }
    surfaceSpiralRuns = typeof planned.runCount === 'number' ? planned.runCount : undefined;
    const areas = typeof planned.areaCount === 'number' ? planned.areaCount : 1;
    const islands = typeof planned.islandCount === 'number' ? planned.islandCount : 0;
    const skipped = typeof planned.skippedAreaCount === 'number' ? planned.skippedAreaCount : 0;
    if (areas > 1) onNotice(`Surface spiral: ${areas} separate areas, cut as ${areas} spirals.`);
    if (islands > 0) onNotice(`Surface spiral: ${islands} islands, cut as ${surfaceSpiralRuns} separate offset-ring runs.`);
    if (skipped > 0) onNotice(`Surface spiral: ${skipped} areas or rings too small for the tool were skipped.`);
    const split = areas > 1 || islands > 0 || surfaceSpiralRuns === undefined
      ? undefined : surfaceSpiralRunsNotice(surfaceSpiralRuns, 'plan');
    if (split !== undefined) onNotice(split);
  }

  const resolvedFeeds = Object.prototype.hasOwnProperty.call(args, 'feedrateOverride')
    ? resolveFeedrates(args.tool, args.feedrateOverride)
    : undefined;
  const moves = irToToolpathMoves(ir, resolvedFeeds);
  // F18 (Architect 11-12): ONE console line naming the region a steep finish owns.
  // Parallel itself only; Steep and Shallow already splits its raster by slope.
  if (!spiral && args.contactFamily === undefined && !(args.params.maxSlopeDeg !== undefined && args.params.maxSlopeDeg > 0)) {
    const limit = DEFAULT_STEEP_SHALLOW3D_PARAMS.thresholdDeg;
    const region = parallelSteepRegion(moves, args.params.angleDeg ?? 0, args.params.stepover, limit);
    if (region !== undefined) {
      const f = (v: number) => v.toFixed(1);
      onNotice(
        `Parallel: surfaces steeper than ${limit}° between X ${f(region.minX)} and ${f(region.maxX)}, ` +
          `Y ${f(region.minY)} and ${f(region.maxY)} keep a wider stepover than set; ` +
          'finish them with Steep and Shallow or Waterline.',
      );
    }
  }
  if (moves.length === 0) {
    // ADR-0003: an empty result is a loud failure, never a silently-empty op.
    throw new Error(
      'parallel_3d produced no toolpath moves. The pass region may not intersect the ' +
        'part surface, or the stepover/boundary may exclude the whole part.',
    );
  }

  return {
    moves,
    computeTimeMs,
    ...(notices.length > 0 ? { notices } : {}),
    ...(surfaceSpiralRuns !== undefined ? { surfaceSpiralRuns } : {}),
  };
}

/**
 * Acquire a PartMesh from file bytes at CAM tolerance (D-007 policy lives in
 * the importers: STEP deflection = camTolerance/4). Kept OUT of the compute
 * adapter so the store can pass raw bytes+format and this owns the tolerance
 * policy; the later full-fixture gate calls it directly too.
 *
 * WO-1845 / ADR-0051 R1: THE toolpath route through an STL's edit journal.
 * `meshEdits` is the row's journal; the bytes are parsed, the journal is
 * replayed over them and the RESULT is what the importer sees, so the part the
 * cutter is driven around is the part the operator edited. With no journal
 * `resolveEditedStlBytes` hands back the very ArrayBuffer it was given, so an
 * unedited STL takes exactly today's path - same object, same importer, same
 * mesh. (Layering: src/mesh is a leaf domain module - typed arrays and pure
 * functions, no store, no IndexedDB, no kernel - the same class of dependency
 * as src/types, which this bridge already imports.)
 */
export async function acquirePartMesh(
  source: { format: 'stl' | 'step'; bytes: ArrayBuffer; meshEdits?: readonly MeshEditRecord[] },
  camTolerance: number,
): Promise<PartMesh> {
  if (source.format === 'stl') {
    const r = await importStlToPartMesh(resolveEditedStlBytes(source.bytes, source.meshEdits));
    return r.mesh;
  }
  const r = await importStepToPartMesh(source.bytes, { camTolerance });
  return r.mesh;
}
