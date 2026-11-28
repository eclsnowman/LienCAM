import type { StockVolume } from '../../lib/geometry/stockShape';
import type { PredecessorStockReplay } from '../rough/replayStock';
import { adaptive3dSetting, ADAPTIVE_3D_ACTIVE } from '../../kernel/ops/adaptive/mode';
import { motionRoleClass } from '../../lib/heights/moveRoles';
import { SIDE_ENTRY_ENGAGEMENT_CAP, SIDE_ENTRY_MAX_TRANSIENT_OVER_CAP_MM } from '../../kernel/ops/adaptive/policy';
export { SIDE_ENTRY_ENGAGEMENT_CAP } from '../../kernel/ops/adaptive/policy';
import { DroppedAdaptiveRegions, adaptiveDropReason } from '../rough/droppedRegions';
import { snapshotReturnStock, type AdaptiveReturnTiming } from '../../lib/cam/adaptiveClearing2d/engine/repositionTime';
// cam3d L4: AdaptiveRoughStrategy -- per-Z-level 3D adaptive rougher.
//
// Recipe (stage A2), built on the stage-A1 region core (src/cam3d/rough):
//   1. Build a full-box stock ZDexelField and, aligned to its grid, a part
//      top-surface heightfield (buildPartHeightField).
//   2. Plan even top-down Z levels (planLevels) from the stock top to a floor.
//   3. Discover bulk planes and exposed floor skins on a private replay, decompose
//      it into bounded components, and run the READ-ONLY 2D adaptive engine.
//   4. Link adjacent components by positive-area XY overlap and emit one
//      independent branch through depth before relocating to a sibling branch.
//      Every emitted move still updates and validates against the real live
//      stock field.
//
// LAYERING: consumes the L2 GeometryKernel surface (via buildPartHeightField),
// the L3 stock/geom2d services, and the 2D engine READ-ONLY. It never mutates
// or imports the 2D engine's internals beyond its documented entry points
// (processFeature + ensureEngineClipperReady).
//
// RADIAL STOCK-TO-LEAVE OWNERSHIP (interface fact, proven by Gate A no-gouge):
// the radial finish skin is applied EXACTLY ONCE, by cutRegionAt (it grows the
// part section outward by radialStockToLeave before the stock/part difference).
// processFeature is therefore called with stockToLeave: 0. processFeature still
// insets the region inward by (toolRadius + tolerance/2) -- toolRadius keeps the
// tool CENTRE inside the wall (a separate concern from finish stock), and the
// tolerance/2 is the engine's own arc-fit margin. Passing our radialStockToLeave
// to processFeature as well would inset by it a SECOND time (double skin); the
// no-gouge gate confirms exactly-once application.
//
// DETERMINISM (D-006): exact overlap dependencies, stable nearest tie-breaks,
// processFeature, and emit are deterministic; no RNG/time.

import type { CutterSpec, GeometryKernel, MeshHandle, PartMesh } from '../kernel/types';
import type {
  AdaptiveRoughDiagnostics,
  AdaptiveRoughRegionBounds,
  OperationDiagnostics,
} from '../../types';
import { area, boolean, ensureGeom2dReady, offset, type Ring } from '../geom2d';
import { ZDexelField, remainingAbove, type Box3, type GridFrame } from '../stock';
import type { ToolpathIR, IrMove } from '../ir/types';
import { LOAD_FEED_FLOOR, LOAD_FEED_TIP_RUN_MM } from '../worker/loadFeed3d';
import type { AdaptiveMillingDirection } from '../../lib/cam/types';
import { createProgressHeartbeat, type Cam3dProgressCallback, type Cam3dProgressTiming } from '../progress';
import {
  buildPartHeightField,
  frameOf,
  planLevels,
  findCriticalDepths,
  cutRegionAt,
  decomposeToComponents,
  measurePathEngagement,
  slotCrossSectionMm2,
  type RegionComponent,
} from '../rough';
import { planFloorLevels, floorRegionAt } from '../rough/floorLevels';
import { measurePathLoad, isBulkLoadStep } from '../rough/pathEngagement';
import { LOAD_STEP_MM } from '../../kernel/proof/loadSteps';
import { PART_CONTACT_RADIAL_SLACK_MM, PART_SAFETY_DEPTH_MM } from '../../kernel/proof/partSafetyPolicy';
import { featureFromComponent } from '../rough/feature';
import { planWithProgress } from '../rough/plannerProgress';
import { buildSideEntrySeed } from '../rough/sideSeed';
import {
  ExactAdaptiveLevelPlanCache,
  type AdaptiveLevelPlanRequest,
  type AdaptivePlannerPool,
} from '../rough/adaptivePlanCache';
import { ADAPTIVE_MOTION_SWITCHES } from '../../lib/cam/operationManifest';
import { reprovePublishedReturns } from '../rough/publishedReturns';
import { emitLevelPasses, type EmitContext } from '../rough/emit';
import { entriesWithoutHelixRoom } from '../rough/entryRegions';
import { modelPartSection, partSectionNeedsModelLocation, pointInRing } from '../rough/cutRegion';
import {
  directionForClockwisePlanner,
  type SpindleRotation,
} from '../rough/millingDirection';
import { smoothAdaptiveIr } from '../rough/smoothPath';
import { levelJobsAtOnce, levelBounds, limitedRunner, packPath, runLinkProofJob, prepareLinkProofPrefix, snapshotField, type LinkProofJob, type LinkProofResult } from '../rough/levelLinkProof';
import { planWallCleanup, simplifyClosedRings } from '../rough/wallCleanup';
import { orderAdaptiveComponents } from '../rough/orderComponents';
import {
  scheduleAdaptiveDepthBranches,
  scheduleAdaptiveDepthBranchesWithTerraces,
  type AdaptiveTerraceCandidate,
  type AdaptiveDepthComponentPlan,
} from '../rough/scheduleComponents';
import { terraceIntervals } from '../rough/terraceSchedule';
import {
  measureTerraceRemoval,
  terraceRemovalIsProductive,
} from '../rough/terraceMaterial';
import { replayMovesIntoStock, type ToolTipPosition } from '../rough/replayStock';
import {
  enforceTraverseSafety,
  linkProofMoveCuts,
  mergeWorstIntrusion,
  type WorstIntrusion,
} from '../rough/traverseSafety';
import {
  processFeature,
  ensureEngineClipperReady,
  type AdaptivePass,
  type FeatureResult,
  type ProcessParams,
} from '../rough/engineEntry';

declare module '../../types' {
  interface AdaptiveRoughDiagnostics {
    /** Candidate regions erased by the cutter-radius offset. */
    cutterErasedRegions?: number;
    /** Exact operation-local XY planner cache accounting. */
    plannerCacheHits?: number;
    plannerCacheMisses?: number;
    plannerUniquePlans?: number;
    /** Actual geometry-dependent component execution order. */
    componentSchedule?: Array<{
      order: number;
      levelIndex: number;
      componentIndex: number;
      z: number;
    }>;
    terraceCandidates?: number;
    terraceEmitted?: number;
    terraceSkipped?: number;
    terraceConservativeFallbacks?: number;
    terraceRemovedVolumeMm3?: number;
    terraceChangedAreaMm2?: number;
  }
}

/** Observation of final production motion on its exact initial stock grid. */
let publishedStockObserver: ((stock: ZDexelField, cutter: CutterSpec, moves: IrMove[]) => void) | null = null;
export function setPublishedStockObserver(observer: typeof publishedStockObserver): void {
  publishedStockObserver = observer;
}

export interface AdaptiveRoughInput {
  /** Serializable target-machine limits and resolved execution feeds (WO-3471). */
  returnTiming?: AdaptiveReturnTiming;
  /** Mesh handle previously uploaded to the SAME kernel. */
  mesh: MeshHandle;
  /** Closed finished solid; exempt only from the radial side annulus. */
  partMesh?: PartMesh;
  /** Cutter: flat or ball (removeSweep/engagementAt support these only). */
  cutter: CutterSpec;
  /** Stock box to build the ZDexelField from. */
  stockBounds: Box3;
  /** Requested stock/part grid cell size, mm. */
  cellSize: number;
  /** Max axial depth of cut per level, mm (deep default OK: engagement is
   *  bounded by the 2D engine in plan view, not by the stepdown). */
  maxStepdown: number;
  /**
   * Clear the curved-wall terrace halfway between consecutive full levels.
   * Default false. False/undefined preserves the existing level plan and IR
   * byte-for-byte. A midpoint is omitted when no retained part section exists
   * there, avoiding the full-area extra level this option is meant to prevent.
   */
  intermediateStepdown?: boolean;
  /** Stepover as a FRACTION 0..1 of tool DIAMETER (kept a fraction end-to-end). */
  stepover: number;
  /** Physical milling direction for a clockwise spindle. Defaults to climb. */
  millingDirection?: AdaptiveMillingDirection;
  /** Physical spindle rotation. Production callers must resolve this from tool hand. */
  spindleRotation?: SpindleRotation;
  /** Tangent radius for entering retained-wall cleanup contours, mm. */
  wallLeadInRadius?: number;
  /** Tangent radius for leaving retained-wall cleanup contours, mm. */
  wallLeadOutRadius?: number;
  /** Stay-down loopback fillet radius as a percent of tool radius. */
  loopbackFilletPct?: number;
  /** Follow a shared wall at depth instead of retracting between nearby passes. */
  integralWallFollow?: boolean;
  /** Maximum wall-follow route length divided by straight-line distance. */
  integralWallFollowLengthFactor?: number;
  /** Chordal tolerance, mm. */
  tolerance: number;
  /** Entry helix diameter, mm. */
  helixDiameter: number;
  /** Entry helix descent angle from horizontal, degrees. Defaults to 10. */
  helixAngleDeg?: number;
  /** Radial finish stock left on part walls, mm (applied once, in cutRegionAt). */
  radialStockToLeave?: number;
  /** Axial finish stock left on the floor, mm (raises the computed floor). */
  axialStockToLeave?: number;
  /** Keep the reference-tool rest operation on its existing depth recipe. */
  localFloorLayers?: boolean;
  heights: { clearanceZ: number; retractZ: number; feedZ: number };
  /** Highest material this operation can meet, proven by resolved real stock. */
  materialTopZ: number;
  /**
   * WO-096 (fix round). The caller ASSERTS that `stockBounds` is the real,
   * complete stock this operation will meet -- resolved from an actual stock
   * object that contains this part -- and not a box derived from the part's own
   * AABB or from some other stock that happens to be nearby.
   *
   * DEFAULT FALSE, and that default is load-bearing: only the caller knows where
   * the box came from, so absent an assertion the ZDexelField is treated as
   * possibly incomplete and every below-clearance link is routed over the
   * clearance plane. A tall box is NOT evidence -- a mismatched but taller stock
   * would otherwise authorize low links against a field that models the wrong
   * material. Inference here was the second safety hole this WO had to close.
   */
  stockBoundsAreRealStock?: boolean;
  /** Full selected stock envelope, independent of the scoped cutting field. */
  realStockBounds?: Box3;
  /** Optional floor override; default computed from the part heightfield. */
  floorZ?: number;
  /** Optional clip region for the whole job (geom2d convention). */
  boundary?: readonly Ring[];
  /**
   * Corner-reach (Stage C-2), mm the cut region is dilated OUTWARD past the
   * stock edge (in cutRegionAt) before the engine insets by toolRadius. Set by
   * the caller ONLY in the full-clear branch (field == stock); 0/undefined in
   * part-bounds / fallback mode (dilating there would gouge uncleared stock).
   */
  reachStockEdgeBy?: number;
  /**
   * WO-277: start from the field a PREVIOUS rough left behind instead of a full
   * stock box, so this operation only works the material that one could not
   * reach. Absent -> a full box from stockBounds, byte-identical to before.
   *
   * The field is CLONED before the carve (a run that throws must leave the
   * caller's field exactly as it found it) and is REFUSED unless it provably
   * describes the same situation as this request -- see retainedStockMismatches.
   */
  initialStockVolume?: StockVolume;
  startFromStock?: ZDexelField;
  /** Exact accepted predecessor cuts for the publication proof, separate from the planning grid. */
  predecessorReplay?: PredecessorStockReplay;
  /** Store-derived outside-in entry for a proven full-stock clearing region. */
  sideEntry?: boolean;
}

/** The frame grown by enough whole cells on every side to hold `margin` mm plus one cell (0: unchanged). */
function padFrameBeyondStock(frame: GridFrame, margin: number): GridFrame {
  if (!(margin > 0)) return frame;
  const pad = Math.ceil(margin / frame.cell) + 1;
  return {
    originX: frame.originX - pad * frame.cell,
    originY: frame.originY - pad * frame.cell,
    nx: frame.nx + 2 * pad,
    ny: frame.ny + 2 * pad,
    cell: frame.cell,
  };
}

// Pack v4 R2 (Architect 11-19 #1412), opt-in: after each level's bulk, the hot stretches of that level's contact
// contours are peeled at the level height in one connected pass, before the cleanup ring.
const PEEL_LEVEL = adaptive3dSetting('PEEL') === 'level';
// Pack v4 R3 (Fable LOAD-SPIKE-DESIGN 11-18): wall cleanup peels a tall corner column in stepdown slices first.
// R2 replaces R3: with the level peel on, the rings at the end are not peeled again (X part: an R3 slice entry read 17.4).
const PEEL_CORNERS = adaptive3dSetting('PEEL') === 'corner';
/**
 * WO-2169: take the load-search wobble out of the long straight passes a full-clear
 * rough runs along the stock edge. The planner steers every step to hold its load
 * inside a +-5% band, so a pass nothing bounds wanders a few hundredths of a
 * millimetre side to side (stepped-boss: centre y -0.743, -0.830, -0.776 along one
 * edge). Around the part the region boundary clamped those runs straight and links
 * split them; in full-clear one pass rides each stock edge for its whole length and
 * every wobble is a direction flip (86% of the flips WO-2145 added turn < 5 deg).
 *
 * Within one run of same-Z cut feeds (never a wall-cleanup move), a stretch at least
 * `minChord` long whose points all lie within `band` of the chord joining its ends,
 * on BOTH sides of it, is replaced by that chord. Only a wobble qualifies: a real
 * curve bows to one side, and a curve round a part island is never that straight
 * over a whole cutter diameter; its points stay for the arc fit. Kept moves are the
 * planner's own objects; only the points between are dropped. The search for the
 * far end carries on past a stretch that leaves the band (a wobble comes back) and
 * gives up after STRAIGHTEN_MISSES misses in a row.
 */
const STRAIGHTEN_MISSES = 24;
/** WO-2169: the straightening share; the remainder bounds tangent fillets at chord endpoints. */
const STRAIGHTEN_SHARE = 0.9;

function straightenPassWobble(
  moves: readonly IrMove[],
  band: number,
  keep: ReadonlySet<IrMove>,
  minChord: number,
  chords?: Set<IrMove>,
): IrMove[] {
  const straightenable = (move: IrMove, prev: IrMove): boolean =>
    move.t === 'feed' && motionRoleClass(move.role, move.motionRole) === 'cut' && !keep.has(move)
    && Math.abs(move.z - prev.z) <= 1e-9 && move.f === prev.f;
  const out: IrMove[] = [];
  let i = 0;
  while (i < moves.length) {
    out.push(moves[i]);
    // A run: moves[i] is its start point, moves[i+1..end] straightenable feeds.
    let end = i;
    while (end + 1 < moves.length && straightenable(moves[end + 1], moves[end])) end++;
    let a = i;
    while (a < end) {
      const p = moves[a];
      let best = -1;
      let misses = 0;
      for (let b = a + 2; b <= end && misses < STRAIGHTEN_MISSES; b++) {
        const q = moves[b];
        const len = Math.hypot(q.x - p.x, q.y - p.y);
        if (!(len > 1e-9)) break;
        let above = false;
        let below = false;
        let inside = true;
        for (let k = a + 1; k < b; k++) {
          const dev = ((q.x - p.x) * (moves[k].y - p.y) - (q.y - p.y) * (moves[k].x - p.x)) / len;
          const along = ((q.x - p.x) * (moves[k].x - p.x) + (q.y - p.y) * (moves[k].y - p.y)) / len;
          if (Math.abs(dev) > band || along < -band || along > len + band) { inside = false; break; }
          if (dev > 1e-9) above = true;
          else if (dev < -1e-9) below = true;
        }
        if (!inside) { misses++; continue; }
        misses = 0;
        if (above && below && len >= minChord) best = b;
      }
      const next = best > 0 ? best : a + 1;
      if (best > 0) chords?.add(moves[next]);
      out.push(moves[next]);
      a = next;
    }
    i = end + 1;
  }
  return out;
}

type LapPt = { x: number; y: number };

/** Even-odd membership of a point in engine loops ({x,y}[][]). */
function insideLoops(loops: readonly (readonly LapPt[])[], x: number, y: number): boolean {
  let inside = false;
  for (const loop of loops) {
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const a = loop[i], b = loop[j];
      if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
  }
  return inside;
}

/** True when a cutter disk of `reach` at (x, y) touches no material of `section`. */
function diskInAir(section: readonly Ring[], x: number, y: number, reach: number): boolean {
  let inside = false;
  for (const ring of section) {
    if (pointInRing(ring, x, y)) inside = !inside;
    const n = ring.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const ax = ring[2 * j], ay = ring[2 * j + 1];
      const dx = ring[2 * i] - ax, dy = ring[2 * i + 1] - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
      if (Math.hypot(x - (ax + t * dx), y - (ay + t * dy)) <= reach) return false;
    }
  }
  return !inside;
}

/** Points every `spacing` mm along a -> b, both ends included. */
function chordSamples(a: LapPt, b: LapPt, spacing: number): LapPt[] {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / spacing));
  const out: LapPt[] = [];
  for (let k = 0; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  return out;
}

/** Distance from a point to the nearest edge of engine loops. */
function distanceToLoops(loops: readonly (readonly LapPt[])[], x: number, y: number): number {
  let best = Infinity;
  for (const loop of loops) {
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const a = loop[j], dx = loop[i].x - a.x, dy = loop[i].y - a.y;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2)) : 0;
      best = Math.min(best, Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy)));
    }
  }
  return best;
}

/**
 * WO-2169: a full-clear rough of a part that fills its own box stock ends a level with
 * the wall lap round the part island, and where the part wall IS the stock edge most of
 * that lap runs in air. On the feature-block pocket levels the planner lifts from the
 * pocket corner to the block's outside corner (S), rides up the outside of the block to
 * the pocket mouth, laps the pocket walls, then rides ~160 mm of air round the other
 * three sides back to S: a retract a level the around-part route never made, and air
 * cut at feed.
 *
 * "Air" is judged against the stock at the START of the level, which includes the part:
 * a cutter disk (radius + tolerance) there touches nothing, before or after any pass.
 * The lap's leading air stretch is dropped and the link reaches the lap where it first
 * meets stock at depth - straight, or through one waypoint M midway between the two
 * ends of the lap's air - when every point of that route lies in the planner's own
 * tool-centre region (cutRegion, which already holds the cutter off the part; the
 * emitter still pecks any link the live stock says would plough). The lap still ends
 * at S, where the planner ended it: its trailing air stretch is kept unless a shorter
 * route back to S through the same air exists (M, then the dropped leading stretch
 * backwards), ridden as a keep-down loopback. Anything else is returned unchanged.
 */
function enterWallLapAtDepth(
  passes: readonly AdaptivePass[],
  cutRegion: readonly (readonly LapPt[])[],
  stockSection: readonly Ring[],
  toolRadius: number,
  tolerance: number,
): readonly AdaptivePass[] {
  const li = passes.length - 1;
  if (li < 1) return passes;
  const lap = passes[li];
  const link = passes[li - 1];
  if (lap.type !== 'cut' || link.type !== 'link' || link.jumpType !== 2) return passes;
  const pts = lap.points;
  if (pts.length < 3) return passes;
  const land = link.points[1];
  if (Math.hypot(pts[0].x - land.x, pts[0].y - land.y) > tolerance) return passes;
  const reach = toolRadius + tolerance;
  const spacing = Math.max(tolerance, toolRadius / 4);
  const inAir = (a: LapPt, b: LapPt) =>
    chordSamples(a, b, spacing).every((q) => diskInAir(stockSection, q.x, q.y, reach));
  const inRegion = (a: LapPt, b: LapPt) => chordSamples(a, b, spacing).every((q) =>
    insideLoops(cutRegion, q.x, q.y) || distanceToLoops(cutRegion, q.x, q.y) <= tolerance);
  const length = (route: readonly LapPt[]) =>
    route.reduce((sum, q, k) => (k === 0 ? 0 : sum + Math.hypot(q.x - route[k - 1].x, q.y - route[k - 1].y)), 0);
  const end = pts.length - 1;
  // f: the last point of the lap's leading air stretch; g: the first of its trailing one.
  let f = 0;
  while (f < end && inAir(pts[f], pts[f + 1])) f++;
  if (f === 0 || f === end) return passes;
  let g = end;
  while (g - 1 > f && inAir(pts[g - 1], pts[g])) g--;
  const from = link.points[0];
  const to = pts[f];
  const mid = { x: (pts[f].x + pts[g].x) / 2, y: (pts[f].y + pts[g].y) / 2 };
  let entry: LapPt[];
  if (inRegion(from, to)) entry = [from, to];
  else if (g < end && inRegion(from, mid) && inRegion(mid, to)) entry = [from, mid, to];
  else return passes;
  const out = passes.slice(0, li - 1);
  // This is the wall lap's engaged entry advance, not its return. Preserve
  // the original live-stock peck gate; the separate trailing air loopback
  // below remains non-cutting and never inherits this provenance.
  for (let k = 1; k < entry.length; k++) out.push({ type: 'link', points: [entry[k - 1], entry[k]], jumpType: 1, cuttingAdvance: true });
  const closed = Math.hypot(pts[0].x - pts[end].x, pts[0].y - pts[end].y) <= tolerance;
  if (closed && g < end && inAir(pts[g], mid) && inRegion(pts[g], mid)) {
    // Back to S through the same air: M, the nearest leading-air point M reaches, then
    // the leading stretch backwards.
    let k = 0;
    while (k < f && !(inAir(mid, pts[k]) && inRegion(mid, pts[k]))) k++;
    const back = [pts[g], mid, ...pts.slice(0, k + 1).reverse()];
    if ((k < f || (inAir(mid, pts[f]) && inRegion(mid, pts[f]))) && length(back) < length(pts.slice(g))) {
      out.push({ type: 'cut', points: pts.slice(f, g + 1) });
      out.push({ type: 'loopback', points: back.slice(1) });
      return out;
    }
  }
  out.push({ type: 'cut', points: pts.slice(f) });
  return out;
}

function fail(msg: string): never {
  throw new Error(`adaptiveRough: ${msg}`);
}

function boundedWallContactFrame(
  stockFrame: GridFrame,
  requestedCell: number,
  maxCells = 750_000,
): GridFrame {
  const width = stockFrame.nx * stockFrame.cell;
  const height = stockFrame.ny * stockFrame.cell;
  const cell = Math.min(
    stockFrame.cell,
    Math.max(requestedCell, Math.sqrt((width * height) / maxCells)),
  );
  return {
    originX: stockFrame.originX,
    originY: stockFrame.originY,
    nx: Math.max(1, Math.ceil(width / cell - 1e-9)),
    ny: Math.max(1, Math.ceil(height / cell - 1e-9)),
    cell,
  };
}

const LEVELS_INDEPENDENT = adaptive3dSetting('LEVELS') === 'independent';
// Pack v4 (parallel planning, opt-in VITE_ADAPTIVE_3D_LEVELS=predicted): a level's request reads the stock above it
// only to price and prove its own returns. That stock is predicted up front (every upper level lowers the part of its
// region the cutter can reach, less a margin, to its own depth), so every level's request exists before any level is
// planned and all of them go to the planner workers at once. The prediction is the request, on every route, so the
// result does not depend on timing or on how many workers there are. Emit, the level replay and every published-path
// proof still read the real carved stock.
const LEVELS_PREDICTED = adaptive3dSetting('LEVELS') === 'predicted';
// Pack v4 (opt-in VITE_ADAPTIVE_3D_LINK_PROOF=levels): the published path's link proof one depth level at a time, on
// the planner workers where there are any (levelLinkProof.ts). Same split and same result with or without workers.
const LINK_PROOF_BY_LEVEL = adaptive3dSetting('LINK_PROOF') === 'levels';
// Pack v4 reorder, step 1 (TAIL=one-proof, the graded default stack since 11-19, kernel/ops/adaptive/mode.ts): the
// published path gets ONE travel proof, the full-envelope link proof, which plans and proves every link and descent
// again on the final geometry. The WO-407 traverse re-proof that ran just before it (same moves, same stock, a weaker
// proof) is skipped. The retained-model gate stays. Locked by publishedTravelProof.later30.test.ts: a fitted path
// that leaves stock under its rapids ships none of them through it, and does without this proof.
const ONE_PUBLISHED_PROOF = adaptive3dSetting('TAIL') === 'one-proof';
/**
 * Append one list to another without spreading it into a call. `target.push(...items)` passes every item as an
 * argument, and a level of the tray at 25% stepover has more moves than a browser worker's stack can take
 * ("Maximum call stack size exceeded" after planning; the 40% path stayed under the limit).
 */
function appendAll<T>(target: T[], items: readonly T[]): void {
  for (let k = 0; k < items.length; k++) target.push(items[k]);
}
/** Lower every column whose centre lies inside the rings (even-odd) to z. */
function lowerColumnsInside(field: ZDexelField, rings: readonly Ring[], z: number): void {
  const xs: number[] = [];
  for (let j = 0; j < field.ny; j++) {
    const y = field.centerY(j);
    xs.length = 0;
    for (const ring of rings) {
      const n = ring.length / 2;
      for (let k = 0; k < n; k++) {
        const k1 = (k + 1) % n, x0 = ring[2 * k], y0 = ring[2 * k + 1], x1 = ring[2 * k1], y1 = ring[2 * k1 + 1];
        if ((y0 <= y) !== (y1 <= y)) xs.push(x0 + (y - y0) * (x1 - x0) / (y1 - y0));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil((xs[k] - field.originX) / field.cell - 0.5));
      const i1 = Math.min(field.nx - 1, Math.floor((xs[k + 1] - field.originX) / field.cell - 0.5));
      for (let i = i0; i <= i1; i++) {
        const c = j * field.nx + i;
        if (field.top[c] > z) field.top[c] = Math.max(z, field.bottom[c]);
      }
    }
  }
}
const SPECULATE_LARGE = adaptive3dSetting('SPECULATE') === '1';

class RetainedModelCollisionError extends Error {
  planningProbeDiameter?: number;
  readonly witness: readonly IrMove[];
  constructor(message: string, witness: readonly IrMove[] = []) {
    super(`adaptiveRough: ${message}`);
    this.witness = witness;
    this.name = 'RetainedModelCollisionError';
  }
}

/**
 * Final retained-model safety gate. Planning uses an outward-conservative
 * sampled section, but no generated path is publishable until the geometry
 * kernel independently proves that a conservative cutter envelope can occupy
 * every emitted segment without intersecting the selected mesh.
 */
async function assertMovesClearRetainedModel(
  kernel: GeometryKernel,
  mesh: MeshHandle,
  cutter: CutterSpec,
  moves: readonly IrMove[],
  zSeed: number,
  maxRetainedZ: number,
  tolerance: number,
  signal?: AbortSignal,
  onTick?: () => void,
  retainedSkin?: { radialMm: number; axialMm: number; stockTopZ: number },
): Promise<void> {
  if (moves.length === 0) return;
  // The nominal-part proof remains independent. This second envelope protects
  // the requested skin through fitting as well as through dense planning.
  const protectedCutter: CutterSpec = retainedSkin
    ? { ...cutter, diameter: cutter.diameter + 2 * (retainedSkin.radialMm - PART_CONTACT_RADIAL_SLACK_MM) } : cutter;
  const retainedHeight = (height: number): number => retainedSkin && height > zSeed
    ? Math.min(height + retainedSkin.axialMm, retainedSkin.stockTopZ) : height;
  if (retainedSkin) maxRetainedZ = retainedHeight(maxRetainedZ);
  // Neighboring samples are at most `maxChord` apart in 3D. The union of the
  // cutter discs at those samples covers the true swept capsule except for a
  // sliver along its sides whose depth is the chord's sagitta on the cutter
  // circle, maxChord^2 / (8 R) (a fin between two samples is under both discs,
  // because maxChord << R). Padding the validation cutter by that sagitta is
  // therefore an exact cover of the unsampled path.
  //
  // WO-402c: until 2026-08-19 the pad was maxChord / 2 = min(0.025, tol/2, ..)
  // - for the common tol 0.05 EQUAL to the planner's finish stock (tol/2), so
  // a wall-riding move (a helix entry sitting on the finish-stock line) was a
  // coin flip against the retained model: two equal margins, one numeric
  // touch. The pad now stays strictly below the finish stock for every
  // tolerance (sagitta of a 0.05 chord on a 4.76 mm radius: 0.00007 mm).
  const maxChord = Math.max(
    0.005,
    Math.min(0.05, tolerance, cutter.diameter / 128),
  );
  const sampleGapPad = (maxChord * maxChord) / (8 * (protectedCutter.diameter / 2));
  const validationCutter: CutterSpec = {
    ...protectedCutter,
    diameter: protectedCutter.diameter + 2 * sampleGapPad,
  };
  const cutterHandle = kernel.makeCutter(validationCutter);
  try {
    const chunkCapacity = 32_768;
    let sampleXy: number[] = [];
    let sampleZ: number[] = [];
    let sourceMove: number[] = [];
    // Keep the strict nominal collision proof. Only the added skin query uses
    // the existing T3 reader's unchanged radial-contact/depth contract.
    const numericalSlack = retainedSkin ? PART_SAFETY_DEPTH_MM : 1e-4;

    // Endpoint preflight is intentionally separate from the denser continuous
    // sweep. It catches the common sampled-boundary failure quickly enough to
    // trigger a conservative replan without first walking the entire path.
    const endpointXy = Float64Array.from(moves.flatMap((move) => [move.x, move.y]));
    const physicalCutterHandle = kernel.makeCutter(protectedCutter);
    let endpointSafeZ: Float64Array;
    try {
      endpointSafeZ = await kernel.dropPoints(
        mesh,
        physicalCutterHandle,
        endpointXy,
        zSeed,
        signal !== undefined ? { signal } : undefined,
      );
    } finally {
      kernel.releaseCutter(physicalCutterHandle);
    }
    endpointSafeZ = endpointSafeZ.map(retainedHeight);
    {
      // Evidence for the bench: how many endpoints the gate refuses and by how much, before it throws on the first.
      let refused = 0, deepest = 0, firstIndex = -1;
      const depths: number[] = [];
      for (let moveIndex = 0; moveIndex < moves.length; moveIndex++) {
        const move = moves[moveIndex];
        if (move.z + numericalSlack >= maxRetainedZ) continue;
        const short = endpointSafeZ[moveIndex] - move.z;
        if (short > numericalSlack) { refused++; depths.push(short); if (short > deepest) deepest = short; if (firstIndex < 0) firstIndex = moveIndex; }
      }
      depths.sort((x, y) => x - y);
      console.log('ADAPTIVE_STAGE ' + JSON.stringify({ event: 'gate-census', moves: moves.length, refusedEndpoints: refused, firstIndex,
        deepestMm: deepest, medianMm: depths[depths.length >> 1] ?? 0, over005: depths.filter(d => d > 0.05).length, over05: depths.filter(d => d > 0.5).length }));
    }
    for (let moveIndex = 0; moveIndex < moves.length; moveIndex++) {
      const move = moves[moveIndex];
      if (move.z + numericalSlack >= maxRetainedZ) continue;
      if (move.z + numericalSlack < endpointSafeZ[moveIndex]) {
        throw new RetainedModelCollisionError(
          `retained-model collision on move ${moveIndex}: commanded tool tip `
          + `(${move.x.toFixed(4)}, ${move.y.toFixed(4)}, ${move.z.toFixed(4)}) `
          + `requires Z >= ${endpointSafeZ[moveIndex].toFixed(4)} for the conservative cutter envelope`,
          moves.slice(Math.max(0, moveIndex - 1), moveIndex + 1),
        );
      }
    }

    const flush = async (): Promise<void> => {
      if (sampleZ.length === 0) return;
      const safeTipZ = await kernel.dropPoints(
        mesh,
        cutterHandle,
        Float64Array.from(sampleXy),
        zSeed,
        signal !== undefined ? { signal } : undefined,
      );
      for (let index = 0; index < sampleZ.length; index++) {
        if (sampleZ[index] + numericalSlack < retainedHeight(safeTipZ[index])) {
          const x = sampleXy[index * 2];
          const y = sampleXy[index * 2 + 1];
          throw new RetainedModelCollisionError(
            `retained-model collision refused on move ${sourceMove[index]}: commanded tool tip `
            + `(${x.toFixed(4)}, ${y.toFixed(4)}, ${sampleZ[index].toFixed(4)}) `
            + `requires Z >= ${retainedHeight(safeTipZ[index]).toFixed(4)} for the conservative cutter envelope`,
            moves.slice(Math.max(0, sourceMove[index] - 1), sourceMove[index] + 1),
          );
        }
      }
      sampleXy = [];
      sampleZ = [];
      sourceMove = [];
    };

    const pushSample = (x: number, y: number, z: number, moveIndex: number): void => {
      // A cutter whose tip is at or above the mesh's highest point cannot
      // intersect it. Avoid sending long clearance and approach motion to the
      // geometry kernel; this is an exact bound, not a relaxed collision test.
      if (z + numericalSlack >= maxRetainedZ) return;
      sampleXy.push(x, y);
      sampleZ.push(z);
      sourceMove.push(moveIndex);
    };

    pushSample(moves[0].x, moves[0].y, moves[0].z, 0);
    for (let moveIndex = 1; moveIndex < moves.length; moveIndex++) {
      throwIfAborted(signal);
      onTick?.();
      const start = moves[moveIndex - 1];
      const end = moves[moveIndex];
      let planarLength = Math.hypot(end.x - start.x, end.y - start.y);
      let startAngle = 0;
      let sweep = 0;
      let centerX = 0;
      let centerY = 0;
      let radius = 0;
      const isArc = end.t === 'arc' && end.i !== undefined && end.j !== undefined;
      if (isArc) {
        centerX = start.x + end.i!;
        centerY = start.y + end.j!;
        radius = Math.hypot(start.x - centerX, start.y - centerY);
        startAngle = Math.atan2(start.y - centerY, start.x - centerX);
        const endAngle = Math.atan2(end.y - centerY, end.x - centerX);
        sweep = endAngle - startAngle;
        if (end.cw) {
          while (sweep >= 0) sweep -= Math.PI * 2;
        } else {
          while (sweep <= 0) sweep += Math.PI * 2;
        }
        planarLength = Math.abs(sweep) * radius;
      }
      const dz = end.z - start.z;
      const steps = Math.max(1, Math.ceil(Math.hypot(planarLength, dz) / maxChord));
      for (let step = 1; step <= steps; step++) {
        const t = step / steps;
        const x = isArc ? centerX + radius * Math.cos(startAngle + sweep * t) : start.x + (end.x - start.x) * t;
        const y = isArc ? centerY + radius * Math.sin(startAngle + sweep * t) : start.y + (end.y - start.y) * t;
        pushSample(x, y, start.z + dz * t, moveIndex);
        if (sampleZ.length >= chunkCapacity) await flush();
      }
    }
    await flush();
  } finally {
    kernel.releaseCutter(cutterHandle);
  }
}

function abortError(): Error {
  const err = new Error('adaptiveRough: operation aborted');
  err.name = 'AbortError';
  return err;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal !== undefined && signal.aborted) throw abortError();
}

function cutterIdOf(spec: CutterSpec): string {
  switch (spec.kind) {
    case 'flat':
    case 'ball':
      return `${spec.kind}-d${spec.diameter}`;
    case 'bull':
      return `bull-d${spec.diameter}-cr${spec.cornerRadius}`;
    case 'vbit':
      return `vbit-d${spec.diameter}-a${spec.angleFromAxisDeg}`;
  }
}

/**
 * Refuse caller stock proof when the sampled part extends outside the field.
 * This is a coverage decision, so a distance tolerance cannot establish it.
 */
export function fieldContradictsStockTop(part: ZDexelField, stockTopZ: number): boolean {
  if (part.coverageMaxTopZ !== undefined) {
    return Number.isFinite(part.coverageMaxTopZ) && stockTopZ < part.coverageMaxTopZ;
  }
  let partTopMax = Number.NEGATIVE_INFINITY;
  for (let c = 0; c < part.top.length; c++) {
    if (part.top[c] > part.bottom[c] && part.top[c] > partTopMax) partTopMax = part.top[c];
  }
  return Number.isFinite(partTopMax) && stockTopZ < partTopMax;
}

/**
 * WO-277 safety line. A retained carved field may be used as the starting stock
 * ONLY when it provably describes the SAME situation as the request being
 * planned. Starting from a carved field means BELIEVING material is already
 * gone; if that belief is wrong the rougher plans a cut through solid metal at
 * cutting feed. So a mismatch REFUSES: no resampling, no re-gridding, no
 * best-effort near-match, and above all no quiet fallback to a full box -- a
 * quiet fallback is how a caller never learns its sequencing is wrong.
 *
 * What is provable HERE is the grid the field stands on and its floor. Its Z TOP
 * is not: a carved field's tops are legitimately lower than the box it came from,
 * so "same stock top" can only be proven from the REQUEST that built it, which is
 * the worker's own record (dispatcher.retainCarvedStock) and is checked there.
 * The two checks are independent on purpose -- a direct caller of this strategy
 * still cannot slip a foreign grid past this one.
 *
 * Returns one human-readable phrase per difference, or [] when the field matches.
 */
export function retainedStockMismatches(
  field: ZDexelField,
  stockBounds: Box3,
  cellSize: number,
): string[] {
  const diffs: string[] = [];
  if (field.requestedCellSize !== cellSize) {
    diffs.push(
      `requested cell size ${cellSize} mm, field was built with ${field.requestedCellSize} mm`,
    );
  }
  if (field.originX !== stockBounds.minX || field.originY !== stockBounds.minY) {
    diffs.push(
      `stock min corner (${stockBounds.minX}, ${stockBounds.minY}) mm, ` +
        `field origin (${field.originX}, ${field.originY}) mm`,
    );
  }
  // ZDexelField.fromBox's own grid formula, evaluated with the field's EFFECTIVE
  // (post-coarsening) cell: together with the requested-cell-size check above it
  // proves the field stands on exactly the grid this request would have built.
  const expectedNx = Math.max(1, Math.ceil((stockBounds.maxX - stockBounds.minX) / field.cell - 1e-9));
  const expectedNy = Math.max(1, Math.ceil((stockBounds.maxY - stockBounds.minY) / field.cell - 1e-9));
  if (field.nx !== expectedNx || field.ny !== expectedNy) {
    diffs.push(
      `stock xy extent needs a ${expectedNx} x ${expectedNy} grid at ${field.cell} mm cells, ` +
        `field is ${field.nx} x ${field.ny}`,
    );
  }
  // The floor is uniform in a box field and removeSweep only ever lowers tops,
  // so one column proves the whole field's bottom plane.
  if (field.bottom.length > 0 && field.bottom[0] !== Math.fround(stockBounds.minZ)) {
    diffs.push(`stock bottom ${stockBounds.minZ} mm, field bottom ${field.bottom[0]} mm`);
  }
  return diffs;
}

/** Validate a retained field against this request, then hand back a private copy. */
function startingStockFromRetained(
  field: ZDexelField,
  stockBounds: Box3,
  cellSize: number,
): ZDexelField {
  const diffs = retainedStockMismatches(field, stockBounds, cellSize);
  if (diffs.length > 0) {
    fail(
      `refusing to start from the retained stock field -- it describes a ` +
        `different situation (${diffs.join('; ')}). A field that does not match ` +
        `this request would report material as already removed and the cut ` +
        `would run through solid stock at feed.`,
    );
  }
  // CLONE: the carve below mutates the field it is given, and an aborted or
  // refused run must leave the caller's retained field exactly as it found it.
  return field.clone();
}

function componentBounds(boundary: Ring): AdaptiveRoughRegionBounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < boundary.length; i += 2) {
    const x = boundary[i];
    const y = boundary[i + 1];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

function incrementReason(counts: Record<string, number>, reason: string): void {
  counts[reason] = (counts[reason] ?? 0) + 1;
}

function formatReasonCounts(counts: Record<string, number>): string {
  return Object.entries(counts)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([reason, count]) => `${reason}: ${count}`)
    .join(', ');
}

// Historical name: since WO-1252 this transient allowance separates a report
// from a refusal in BOTH entry modes. It bounds a DIFFERENT quantity in each -
// the whole-path over-cap sum for side entry (main's landed condition, untouched),
// one unbroken over-cap stretch for interior entry - and the refusal rows below
// say why. The value lives in kernel/ops/adaptive/policy.ts, shared with the acceptance ruler.

/** The planner's offset erased the region: nothing to cut, or narrower than the tool plus stock. */
function cutterErased(reason: string | undefined): boolean {
  const r = reason?.trim();
  return r === 'no-cut-region' || r === 'region-narrower-than-tool';
}

/** The path turns back out of a sharp inside tip: at least this turn, degrees (as the load pass). */
const TIP_TURN_DEG = 90;

/** XY direction of an IR move where it starts (`at: 0`) or ends (`at: 1`), from the point before it. */
function irDirection(prev: IrMove, m: IrMove, at: 0 | 1): { x: number; y: number } | null {
  if (m.t === 'arc' && m.i !== undefined && m.j !== undefined) {
    const cx = prev.x + m.i, cy = prev.y + m.j;
    const px = at === 0 ? prev.x : m.x, py = at === 0 ? prev.y : m.y;
    const rx = px - cx, ry = py - cy, l = Math.hypot(rx, ry);
    if (l < 1e-12) return null;
    return m.cw === true ? { x: ry / l, y: -rx / l } : { x: -ry / l, y: rx / l };
  }
  const dx = m.x - prev.x, dy = m.y - prev.y, l = Math.hypot(dx, dy);
  return l < 1e-12 ? null : { x: dx / l, y: dy / l };
}

/**
 * Owner 11-13 (sharp inside tips): a cutter riding into a corner sharper than it can turn in is
 * buried over the last millimetre whatever the path shape, and the ruling is to slow the feed to
 * fit over the last LOAD_FEED_TIP_RUN_MM into it (the shared load pass does). Such a ride is
 * then not a sustained over-engagement, so the over-cap length the gate counts leaves it out.
 * Over-cap window starts are grouped into stretches of consecutive moves at one Z; a stretch
 * is a tip when it is at most LOAD_FEED_TIP_RUN_MM long and the cut turns back by
 * TIP_TURN_DEG or more within the gate window after it, without leaving the cut. Returns the
 * length (mm) of over-cap path that is such tips.
 */
function overCapTipLengthMm(moves: readonly IrMove[], hits: ReadonlyArray<{ moveIndex: number; lengthMm: number; z: number }>, windowMm: number): number {
  const cutting = (k: number) => k > 0 && k < moves.length && moves[k].t !== 'rapid'
    && !['rapid', 'link', 'plunge', 'ramp', 'lead_in', 'lead_out'].includes(String(moves[k].role));
  const cos = Math.cos(TIP_TURN_DEG * Math.PI / 180) + 1e-9;
  const turnsBack = (last: number): boolean => {
    let path = 0;
    for (let k = last; cutting(k) && cutting(k + 1) && path <= windowMm + 1e-9; k++) {
      path += Math.hypot(moves[k].x - moves[k - 1].x, moves[k].y - moves[k - 1].y);
      const u = irDirection(moves[k - 1], moves[k], 1), v = irDirection(moves[k], moves[k + 1], 0);
      if (u && v && u.x * v.x + u.y * v.y <= cos) return true;
    }
    return false;
  };
  let exempt = 0;
  for (let a = 0; a < hits.length;) {
    let b = a, len = hits[a].lengthMm;
    while (b + 1 < hits.length && Math.abs(hits[b + 1].z - hits[a].z) < 1e-6
      && hits[b + 1].moveIndex - hits[b].moveIndex <= 1 && hits[b + 1].moveIndex >= hits[b].moveIndex) {
      b++; len += hits[b].lengthMm;
    }
    if (len <= LOAD_FEED_TIP_RUN_MM + 1e-9 && turnsBack(hits[b].moveIndex)) exempt += len;
    a = b + 1;
  }
  return exempt;
}

/**
 * Refuse a clean completion when most genuinely machinable regions produced no
 * path. Candidates erased by the cutter-radius offset are excluded before they
 * reach this accounting; a remaining skip is therefore an engine refusal, not
 * normal filtering of a sub-tool-width remnant.
 */
export function adaptiveRoughCompletionError(
  diagnostics: AdaptiveRoughDiagnostics,
  opts?: {
    /** WO-277: this run started from a previous rough's retained field. */
    startedFromRetainedStock?: boolean;
  },
): string | undefined {
  // WO-277. Both verdicts below read "the tool could not work what was there" as
  // evidence the OPERATION is wrong. That inference holds for a rough starting
  // from a full block: material the tool cannot fit means the job was set up with
  // the wrong tool. It is exactly backwards for a rest pass: a rough that starts
  // from the field a previous one left is asked to cut only the remainder, and
  // remainder the tool cannot fit is the expected, correct residue -- it is what
  // the NEXT, smaller tool is for. Taken literally the guard would make "the
  // previous rough left nothing this tool can reach" an error, which is the one
  // outcome this order must be able to report. The regions are still counted and
  // still travel to the caller in diagnostics.issues; only the refusal is lifted.
  if (opts?.startedFromRetainedStock === true) return undefined;
  const cutterErasedRegions = diagnostics.cutterErasedRegions ?? 0;
  if (diagnostics.plannedRegions === 0 && cutterErasedRegions > 0) {
    return (
      `${cutterErasedRegions} adaptive region${cutterErasedRegions === 1 ? '' : 's'} ` +
      'could not fit the selected tool; refusing a clean completion'
    );
  }
  if (
    diagnostics.plannedRegions === 0 ||
    diagnostics.skippedRegions <= diagnostics.machinedRegions
  ) {
    return undefined;
  }
  const reasons = formatReasonCounts(diagnostics.reasonCounts);
  return (
    `${diagnostics.skippedRegions} of ${diagnostics.plannedRegions} machinable adaptive ` +
    `regions produced no toolpath${reasons ? ` (${reasons})` : ''}; ` +
    'refusing a clean completion'
  );
}

/**
 * WO-3027 switch (WO-3019 item 6, Mission Control card B). OFF: the wall cleanup
 * rings are the cell-edge trace of the wall-contact field, a 0.06 mm X/Y
 * staircase on a round wall. ON: each ring's crossings are located on the model
 * with the same probe the field was built with (modelPartSection, as the
 * terrace section does), then simplified within a tenth of the tolerance, so a
 * round wall is finished as a smooth ring of fewer, longer moves. Default OFF
 * until the operator approves the before/after; turning it on is this one line.
 */
export const ADAPTIVE_WALL_FINISH_POLICY: { smoothWallRings: boolean } = {
  smoothWallRings: false,
};

/**
 * Per-Z-level 3D adaptive rougher. Returns one deterministic ToolpathIR program;
 * throws (AbortError) rather than returning a partial IR if cancelled (ADR-0003).
 */
interface AdaptiveRoughOpts {
  signal?: AbortSignal;
  onProgress?: Cam3dProgressCallback;
  /**
   * Hand the carved stock field to the caller once, after the carve loop.
   * Auxiliary to the IR; this callback never affects the returned path.
   */
  onCarvedStock?: (stock: ZDexelField) => void;
  /** Structured skipped/partial-region diagnostics for the operation UI. */
  onDiagnostics?: (diagnostics: OperationDiagnostics) => void;
  /** Opt-in Proof load replay for diagnostics; never changes the emitted path. */
  diagnostics?: { sharedStepLoad?: boolean };
  /** WO-1540: plain-language notices for the app console (what was left out or exceeded). */
  onNotice?: (message: string) => void;
  /**
   * WO-2096: plan independent Z levels in parallel. Only exact matches of the
   * requests the level loop builds are taken from it, so the path is the same
   * with or without a pool.
   */
  plannerPool?: AdaptivePlannerPool;
  /** WO-3027: overrides ADAPTIVE_WALL_FINISH_POLICY.smoothWallRings for this call. */
  smoothWallRings?: boolean;
}

interface InternalAdaptiveRoughOpts extends AdaptiveRoughOpts {
  /** Bounded refinement of a level that failed live-stock engagement.
   * The authored stepover remains the maximum; no validation cap changes. */
  engagementRefinement?: { attempts: number; stepovers: ReadonlyMap<number, number> };
  retainedSafetyProbeDiameter?: number;
  progressRuntime?: AdaptiveProgressRuntime;
  progressAttempt?: number;
  /** Test-only byte-identity oracle. Production always enables the exact cache. */
  disableExactPlanCache?: boolean;
}

interface AdaptiveProgressRuntime {
  readonly startedAt: number;
  phase: string;
  phaseStartedAt: number;
  lastFraction: number;
  readonly phaseTimes: Map<string, number>;
}

function longestProgressPhase(runtime: AdaptiveProgressRuntime): Cam3dProgressTiming | undefined {
  let longest: Cam3dProgressTiming | undefined;
  for (const [phase, elapsedMs] of runtime.phaseTimes) {
    if (!longest || elapsedMs > longest.elapsedMs) longest = { phase, elapsedMs };
  }
  return longest;
}

export async function adaptiveRough(
  kernel: GeometryKernel,
  input: AdaptiveRoughInput,
  opts?: AdaptiveRoughOpts,
): Promise<ToolpathIR> {
  const internalOpts = opts as InternalAdaptiveRoughOpts | undefined;
  const signal = opts?.signal;
  throwIfAborted(signal); // pre-aborted: reject before any work (ADR-0003)

  // One tracker survives safety refinement retries. Percent is monotonic across
  // the whole request; retry 1 owns the reserved 94-99% band instead of
  // restarting at zero. Named phases and measured timings travel separately so
  // the UI can say what is running and which completed phase cost the most.
  const progressAttempt = internalOpts?.progressAttempt ?? 0;
  const attemptStartedAt = performance.now();
  // Evidence line per stage of the serial tail after planning (the bench and tests read these).
  const tailMark = (stage: string): void => console.log('ADAPTIVE_STAGE ' + JSON.stringify({ event: 'tail', stage,
    attempt: progressAttempt + 1, attemptMs: performance.now() - attemptStartedAt }));
  const progressRuntime = internalOpts?.progressRuntime ?? {
    startedAt: performance.now(),
    phase: '',
    phaseStartedAt: performance.now(),
    lastFraction: 0,
    phaseTimes: new Map<string, number>(),
  };
  let lastReport: [number, string, number, string?] | undefined;
  const reportProgress = (
    localFraction: number,
    phase: string,
    phaseFraction: number,
    step?: string,
  ): void => {
    if (!opts?.onProgress) return;
    lastReport = [localFraction, phase, phaseFraction, step];
    const now = performance.now();
    let completedPhase: Cam3dProgressTiming | undefined;
    if (progressRuntime.phase !== phase) {
      if (progressRuntime.phase) {
        const elapsedMs = now - progressRuntime.phaseStartedAt;
        progressRuntime.phaseTimes.set(
          progressRuntime.phase,
          (progressRuntime.phaseTimes.get(progressRuntime.phase) ?? 0) + elapsedMs,
        );
        completedPhase = { phase: progressRuntime.phase, elapsedMs };
      }
      progressRuntime.phase = phase;
      progressRuntime.phaseStartedAt = now;
    }
    const boundedLocal = Math.max(0, Math.min(1, localFraction));
    const mapped = progressAttempt === 0
      ? boundedLocal * 0.94
      : progressAttempt === 1
        ? 0.94 + boundedLocal * 0.05
        : 0.99;
    const fraction = Math.max(progressRuntime.lastFraction, Math.min(mapped, 0.99));
    progressRuntime.lastFraction = fraction;
    opts.onProgress(fraction, {
      phase,
      ...(step ? { step } : {}),
      phaseFraction: Math.max(0, Math.min(1, phaseFraction)),
      elapsedMs: now - progressRuntime.startedAt,
      phaseElapsedMs: now - progressRuntime.phaseStartedAt,
      attempt: progressAttempt + 1,
      ...(completedPhase ? { completedPhase } : {}),
      ...(longestProgressPhase(progressRuntime)
        ? { longestPhase: longestProgressPhase(progressRuntime)! }
        : {}),
    });
  };
  const progressHeartbeat = createProgressHeartbeat(() => {
    if (lastReport !== undefined) reportProgress(...lastReport);
  });
  reportProgress(0.005, 'Initializing geometry', 0);

  const { cutter, stockBounds, cellSize, maxStepdown, stepover, tolerance, helixDiameter } = input;
  const helixAngleDeg = input.helixAngleDeg ?? 10;
  // --- (a) validate scalars fail-loud ------------------------------------
  if (cutter.kind !== 'flat' && cutter.kind !== 'ball') {
    fail(`cutter must be flat or ball for the z-dexel rougher, got ${cutter.kind}`);
  }
  if (!(cutter.diameter > 0) || !Number.isFinite(cutter.diameter)) {
    fail(`invalid cutter diameter ${cutter.diameter}`);
  }
  if (!(cellSize > 0) || !Number.isFinite(cellSize)) fail(`invalid cellSize ${cellSize}`);
  if (!(maxStepdown > 0) || !Number.isFinite(maxStepdown)) fail(`invalid maxStepdown ${maxStepdown}`);
  if (!(stepover > 0) || !(stepover <= 1)) fail(`stepover must be in (0, 1], got ${stepover}`);
  // Q10 (Owner 11-13: "25% is the default, never a cap"). The engagement gate below
  // holds a path to what the operator asked for: a stepover above the 75% gate
  // raises the gate to it, so any authored engagement up to a full slot is allowed.
  const engagementCap = Math.max(SIDE_ENTRY_ENGAGEMENT_CAP, stepover);
  if (!(tolerance > 0) || !Number.isFinite(tolerance)) fail(`invalid tolerance ${tolerance}`);
  if (!(helixDiameter > 0) || !Number.isFinite(helixDiameter)) fail(`invalid helixDiameter ${helixDiameter}`);
  if (!Number.isFinite(helixAngleDeg) || helixAngleDeg < 0.5 || helixAngleDeg > 30) {
    fail(`helixAngleDeg must be in [0.5, 30], got ${helixAngleDeg}`);
  }
  const radialStockToLeave = input.radialStockToLeave ?? 0;
  const axialStockToLeave = input.axialStockToLeave ?? 0;
  const wallLeadInRadius = input.wallLeadInRadius ?? 0;
  const wallLeadOutRadius = input.wallLeadOutRadius ?? 0;
  const wantsSingleWallPass = wallLeadInRadius === 0 && wallLeadOutRadius === 0;
  const loopbackFilletPct = input.loopbackFilletPct ?? 25;
  const integralWallFollow = input.integralWallFollow ?? true;
  const integralWallFollowLengthFactor = input.integralWallFollowLengthFactor ?? 2;
  if (!(radialStockToLeave >= 0) || !Number.isFinite(radialStockToLeave)) {
    fail(`invalid radialStockToLeave ${radialStockToLeave}`);
  }
  if (!(axialStockToLeave >= 0) || !Number.isFinite(axialStockToLeave)) {
    fail(`invalid axialStockToLeave ${axialStockToLeave}`);
  }
  const { clearanceZ, retractZ, feedZ } = input.heights;
  if (!Number.isFinite(clearanceZ) || !Number.isFinite(retractZ) || !Number.isFinite(feedZ)) {
    fail(`non-finite heights clearanceZ=${clearanceZ} retractZ=${retractZ} feedZ=${feedZ}`);
  }
  if (!(wallLeadInRadius >= 0) || !Number.isFinite(wallLeadInRadius)) {
    fail(`invalid wallLeadInRadius ${wallLeadInRadius}`);
  }
  if (!(wallLeadOutRadius >= 0) || !Number.isFinite(wallLeadOutRadius)) {
    fail(`invalid wallLeadOutRadius ${wallLeadOutRadius}`);
  }
  if (!Number.isFinite(loopbackFilletPct) || loopbackFilletPct < 5 || loopbackFilletPct > 100) {
    fail(`loopbackFilletPct must be in [5, 100], got ${loopbackFilletPct}`);
  }
  if (!Number.isFinite(integralWallFollowLengthFactor) || integralWallFollowLengthFactor <= 0) {
    fail(`invalid integralWallFollowLengthFactor ${integralWallFollowLengthFactor}`);
  }
  if (clearanceZ < retractZ || retractZ < feedZ) {
    fail(`heights must satisfy clearanceZ >= retractZ >= feedZ; got ${clearanceZ}, ${retractZ}, ${feedZ}`);
  }
  if (!Number.isFinite(input.materialTopZ)) fail('materialTopZ is not proven and finite');
  if (!(clearanceZ > input.materialTopZ)) {
    fail(`clearanceZ ${clearanceZ} is not strictly above proven material top ${input.materialTopZ}`);
  }
  // WO-096: a traverse plane LEVEL with the material is not a traverse plane --
  // it is a scrape along the top of the block. Both safe planes must sit strictly
  // above the stock top, and the op layer owes us that standoff.
  if (!(retractZ > stockBounds.maxZ)) {
    fail(
      `retractZ ${retractZ} is not strictly above the stock top ${stockBounds.maxZ}; ` +
        `a traverse at or below the top of material is a collision, not a link.`,
    );
  }

  // Both wasm engines must be ready: geom2d (offset/boolean in cutRegionAt) AND
  // the 2D adaptive engine's own clipper (processFeature). They are SEPARATE.
  await ensureGeom2dReady();
  await ensureEngineClipperReady();
  reportProgress(0.02, 'Initializing geometry', 1);

  // --- (b) stock + frame -------------------------------------------------
  // WO-277: the ONE input this order changes. A rough starts from a full stock
  // box, or -- when the caller hands over the field a previous rough left behind
  // -- from THAT field, so this operation only works the material the last one
  // could not reach. Everything downstream (levels, engagement, links, floor) is
  // untouched: it reads whichever field it is handed.
  const stock =
    input.startFromStock !== undefined
      ? startingStockFromRetained(input.startFromStock, stockBounds, cellSize)
      : ZDexelField.fromStock(stockBounds, cellSize, input.initialStockVolume);
  const frame = frameOf(stock);
  // Bulk topology and physical emitted stock are deliberately separate. Wall
  // cleanup must be visible to entry/link decisions and the final simulation,
  // but feeding its sub-cell contour back into coarse bulk decomposition can
  // fragment the next level into artificial slivers.
  const displayStock = stock.clone();
  const initialDisplayStock = displayStock.clone();
  const stockTopZ = stockBounds.maxZ;
  const real=input.realStockBounds;
  const returnProofBounds=real&&(real.minX<stockBounds.minX||real.minY<stockBounds.minY
    ||real.maxX>stockBounds.maxX||real.maxY>stockBounds.maxY)
    ?{minX:stockBounds.minX,minY:stockBounds.minY,maxX:stockBounds.maxX,maxY:stockBounds.maxY,materialTopZ:real.maxZ}:undefined;


  // --- (c) part heightfield aligned to the stock grid --------------------
  reportProgress(0.02, 'Sampling model surface', 0);
  const part = await buildPartHeightField(kernel, input.mesh, frame, {
    zSeed: stockBounds.minZ - 1, // below stock bottom: misses read as empty
    ...(signal !== undefined ? { signal } : {}),
    onProgress: (fraction) => reportProgress(
      0.02 + 0.08 * fraction,
      'Sampling model surface',
      fraction,
    ),
  });
  throwIfAborted(signal);
  // Full-stock cleanup around a prismatic part is the common case where a
  // point/tolerance probe predictably aliases a vertical wall, fails the exact
  // gate after an expensive plan, and then succeeds with the cell-diagonal
  // probe on a second identical plan. Detect that bounded case from the sampled
  // field: only a small number of distinct horizontal top planes means the
  // intervening changes are vertical walls. Curved/sloped fields have many
  // distinct heights and retain the fine tolerance probe to avoid propagating
  // a coarse lateral margin down the surface.
  const planarTopTolerance = Math.max(tolerance, frame.cell * 0.02);
  const planarTops: number[] = [];
  for (let column = 0; column < part.top.length && planarTops.length <= 8; column++) {
    if (!(part.top[column] > part.bottom[column])) continue;
    const top = part.top[column];
    if (!planarTops.some((value) => Math.abs(value - top) <= planarTopTolerance)) {
      planarTops.push(top);
    }
  }
  // The eager cell-diagonal margin is for genuinely coarse prismatic fields.
  // Applying it to normal-resolution pockets visibly changes the cut boundary
  // and can push their accepted corner transient outside the engagement bar.
  const proactivePrismaticSafety = frame.cell >= cutter.diameter / 3
    && planarTops.length <= 8;
  // WO-096: can this stock field PROVE what stands above the tool? Two things
  // must hold, and NEITHER is inferable from the other:
  //
  //  1. the CALLER asserts the box is the real stock containing this part
  //     (input.stockBoundsAreRealStock -- default false; see its doc comment for
  //     why a tall box is not evidence);
  //  2. the assertion must not CONTRADICT the field we just built. If the part
  //     stands above the box top, there is material this field does not contain
  //     and the assertion is provably wrong about its own geometry -- so it is
  //     refused. (Box top EQUAL to the part top is not a contradiction: that is
  //     the block-shaped fixture where the stock IS the part, and the field is
  //     complete. It was the old code's habit of reading a TALL box as evidence
  //     of real stock -- with no assertion behind it -- that had to go.)
  //
  // Fail either and the field cannot clear a low link, so enforceTraverseSafety
  // routes them all over the clearance plane and every descent finishes at feed
  // (named limitation, safe default; see traverseSafety.ts).
  const stockProven =
    input.stockBoundsAreRealStock === true && !fieldContradictsStockTop(part, stockTopZ);

  // --- (d) floor Z -------------------------------------------------------
  let floorZ: number;
  if (input.floorZ !== undefined) {
    if (!Number.isFinite(input.floorZ)) fail(`non-finite floorZ ${input.floorZ}`);
    floorZ = input.floorZ;
  } else {
    let minTop = Infinity;
    for (let c = 0; c < part.top.length; c++) {
      // "No part here" (empty column, top <= bottom) contributes the stock
      // bottom: the whole column is stock to remove down to the floor.
      const hasPart = part.top[c] > part.bottom[c];
      const t = hasPart
        ? Math.min(Math.max(part.top[c], stockBounds.minZ), stockTopZ)
        : stockBounds.minZ;
      if (t < minTop) minTop = t;
    }
    floorZ = (Number.isFinite(minTop) ? minTop : stockBounds.minZ) + axialStockToLeave;
  }
  if (floorZ >= stockTopZ) {
    fail(`computed floorZ ${floorZ} is not below stockTopZ ${stockTopZ} (nothing to rough)`);
  }

  const toolRadius = cutter.diameter / 2;

  // reachStockEdgeBy is the pre-inset stock expansion. processFeature removes
  // one tool radius from it to produce the cutter-centre envelope, so 2R is
  // required to let a fully-clear cutter start R outside the real stock and
  // feed inward. The exterior seed still comes from the real stock footprint,
  // so this envelope enables entry/repositioning without treating air as stock.
  const rawReachStockEdgeBy = input.reachStockEdgeBy ?? 0;
  if (!(rawReachStockEdgeBy >= 0) || !Number.isFinite(rawReachStockEdgeBy)) {
    fail(`invalid reachStockEdgeBy ${rawReachStockEdgeBy}`);
  }
  // WO-402b: side entry declares everything past the real stock footprint as
  // cleared air (buildSideEntrySeed), so the stock edge is NOT a wall for it and
  // the cutter centre must be allowed to stand on that edge: the envelope is at
  // least one tool radius (the store's explicit-overshoot-0 value). With a
  // smaller envelope the planner clips every outside-in pass that comes within
  // R of the stock edge as if it were a model wall, the corridor left for the
  // cutter centre is a fraction of a millimetre, and an 11 mm ring with a
  // 9.52 mm cutter is taken as a slot (99% engagement, 1221 mm over cap;
  // measured 51% / 0 mm over with the envelope).
  const minReachStockEdgeBy = input.sideEntry ? toolRadius : 0;
  const reachStockEdgeBy = Math.min(Math.max(rawReachStockEdgeBy, minReachStockEdgeBy), toolRadius * 2);

  // --- (e) levels --------------------------------------------------------
  // A horizontal face is only cleared by a pass at its own Z. Pin every face
  // the selected tool can stand on so an even stepdown ladder cannot skip it.
  // GridResolutionError deliberately propagates when the sampled field cannot
  // distinguish such a face from a sample of a curve.
  const criticalDepths = findCriticalDepths(part, {
    stockTopZ,
    floorZ,
    axialStockToLeave,
    minFlatArea: Math.PI * toolRadius * toolRadius,
  });
  const localFloorLayers = ADAPTIVE_3D_ACTIVE && input.localFloorLayers !== false;
  const depthPlan = localFloorLayers
    ? planFloorLevels(stockTopZ, floorZ, maxStepdown, criticalDepths)
    : planLevels(stockTopZ, floorZ, maxStepdown, criticalDepths).map(z => ({ z, floorOnly: false }));
  const levels = depthPlan.map(level => level.z);
  const physicalLevels = [...levels].sort((a, b) => b - a);
  const fullLevels = depthPlan.filter(level => !level.floorOnly).map(level => level.z);
  // Only full-area planes anchor intermediate wall terraces. A local floor
  // skim does not establish a cleared plane over the rest of the stock.
  const intermediateIntervals = input.intermediateStepdown === true
    ? terraceIntervals(stockTopZ, fullLevels).map(interval => ({ ...interval,
      lowerLevelIndex: levels.indexOf(interval.lowerZ),
    }))
    : [];
  const intermediateLevels = new Map(
    intermediateIntervals.map(interval => [interval.z, interval.upperZ]),
  );
  const intermediateByLowerLevel = new Map(
    intermediateIntervals.map(interval => [interval.lowerLevelIndex, interval]),
  );
  const floorFaces = new Map<number, Ring[]>();
  const floorRegions = new Map<number, Ring[]>();
  const floorClearance = 2 * toolRadius + radialStockToLeave + tolerance + part.cell * Math.SQRT2 / 2;
  const floorRegion = (li: number): Ring[] | undefined => {
    if (!depthPlan[li].floorOnly) return undefined;
    let region = floorRegions.get(li);
    if (region === undefined) {
      const zi = physicalLevels.indexOf(levels[li]);
      const faces = floorRegionAt(part, levels[li], zi ? physicalLevels[zi - 1] : stockTopZ,
        axialStockToLeave, 0);
      floorFaces.set(li, faces);
      // processFeature insets its input by R. Preserve another R of actual
      // cutter-centre clearance beyond the model floor after that inset.
      region = faces.length ? offset(faces, floorClearance, { joinType: 'round' }) : [];
      // A local stock edge may open into cleared space inside the field. It
      // grants no additional overshoot beyond the original global envelope.
      const envelope: Ring[] = [new Float64Array([
        stockBounds.minX, stockBounds.minY, stockBounds.maxX, stockBounds.minY,
        stockBounds.maxX, stockBounds.maxY, stockBounds.minX, stockBounds.maxY,
      ])];
      region = boolean(region, reachStockEdgeBy > 0
        ? offset(envelope, reachStockEdgeBy, { joinType: 'round' }) : envelope, 'intersect');
      floorRegions.set(li, region);
    }
    return region;
  };

  // A negative retained-section ring is the outer wall of a pocket: material
  // lies outside it, so the cutter cannot continuously ride around that wall.
  // Keep the dedicated wall emitter for that topology. Positive retained rings
  // are islands/bosses the cutter can circle, where one adaptive owner removes
  // the duplicate wall lap that fixed the dome and stepped-boss paths.
  // A sloped wall also carries axial skin. Selecting it only when the depth
  // plan contains a local floor let bulk taper sections remove that skin.
  const bulkBossSkin = !levels.some(z =>
    remainingAbove(part, z).some(ring => area(ring) < 0));
  const addedBulkAxialSkin = bulkBossSkin && axialStockToLeave > 0
    && !(localFloorLayers && depthPlan.some(level => level.floorOnly));
  // Pocket outer walls keep their established two-owner geometry contract.
  const cutAxialStock = (bulkBossSkin || (localFloorLayers && depthPlan.some(level => level.floorOnly)))
    ? axialStockToLeave : 0;
  const hasPocketOuterWall = levels.some((z) =>
    remainingAbove(part, z - cutAxialStock).some((ring) => area(ring) < 0));
  const singleWallPass = wantsSingleWallPass && !hasPocketOuterWall;

  // Stock decides what remains; this immutable model field decides where the
  // retained wall is. The model-located dome/boss path uses a finer frame and
  // lets the exact collision gate escalate its initial physical-tolerance
  // probe. A pocket keeps the established cell-diagonal field: its outer wall
  // already has a dedicated cutter-contact pass and making the adaptive region
  // independently finer changes that proven two-owner contract.
  // Pack v4 (Owner 11-17): plan with the correct probe the first time. A pocket-wall part used to
  // start at the cell diagonal alone; the safety gate then refused the plan and the WHOLE operation
  // was planned again at the cell diagonal plus two tolerances, the probe that passes (tray: 18,607 of
  // 308,999 endpoints refused on the first plan, every Generate; the discarded plan cost as much as the
  // kept one). Starting there publishes the same path those parts already got, without the discarded
  // plan. The gate itself is unchanged and still re-plans when it refuses.
  const retainedBaseFrame = hasPocketOuterWall
    ? frame
    : boundedWallContactFrame(frame, Math.max(tolerance, cutter.diameter / 192));
  // Retained-stock roughing must first try the cell-diagonal probe: the extra
  // two-tolerance margin can squeeze a reachable leftover's helix out of the
  // planning region and silently leave full-depth stock. The published-motion
  // collision gate still refines this probe if that particular path needs it.
  const retainedSafetyProbeDiameter = internalOpts?.retainedSafetyProbeDiameter
    ?? (hasPocketOuterWall
      ? frame.cell * Math.SQRT2 + (ADAPTIVE_3D_ACTIVE && input.startFromStock === undefined ? 2 * tolerance : 0)
      : proactivePrismaticSafety
        ? frame.cell * Math.SQRT2
        : Math.max(tolerance * 2, 1e-4));
  // WO-2145: with the reach envelope the cutter centre goes past the stock edge,
  // so the model field must see past it too. Sampled only over the stock, a part
  // that touches the stock edge (a part in its own box stock always does) had its
  // section cut off AT the edge, without the probe's outward margin, and the wall
  // pass there rode exactly one tool radius off the part - a touch the
  // retained-model gate rightly refused. A few cells of margin outside the stock
  // let the section close around the part where it really is.
  const retainedGeometryFrame = padFrameBeyondStock(
    retainedBaseFrame,
    reachStockEdgeBy > 0 ? retainedSafetyProbeDiameter : 0,
  );
  reportProgress(0.10, 'Building retained-model safety field', 0);
  const retainedSafetyPart = await buildPartHeightField(kernel, input.mesh, retainedGeometryFrame, {
    zSeed: stockBounds.minZ - 1,
    probe: {
      kind: 'flat',
      diameter: retainedSafetyProbeDiameter,
    },
    ...(signal !== undefined ? { signal } : {}),
    onProgress: (fraction) => reportProgress(
      0.10 + 0.08 * fraction,
      'Building retained-model safety field',
      fraction,
    ),
  });
  throwIfAborted(signal);

  // Geometry retains the requested axial skin even where a local cutter
  // overhangs a higher face. Keep the raw model field for independent proofs.
  const retainedCutPart = cutAxialStock > 0 ? retainedSafetyPart.clone() : retainedSafetyPart;
  if (cutAxialStock > 0) {
    for (let c = 0; c < retainedCutPart.top.length; c++) {
      if (retainedCutPart.top[c] > retainedCutPart.bottom[c]) retainedCutPart.top[c] += cutAxialStock;
    }
  }

  // Direct cutter-contact field for the immutable wall cleanup. It is not fed
  // to the adaptive planner (so it cannot multiply pass complexity); it only
  // supplies the final cutter-center wall contour at each level.
  const wallContactFrame = boundedWallContactFrame(
    frame,
    Math.max(tolerance, cutter.diameter / 192),
  );
  reportProgress(0.18, 'Building wall-contact field', 0);
  const wallContactProbe: CutterSpec = {
    ...cutter,
    diameter: cutter.diameter + wallContactFrame.cell * Math.SQRT2 + tolerance,
  };
  const wallContactPart = singleWallPass ? undefined : await buildPartHeightField(kernel, input.mesh, wallContactFrame, {
    zSeed: stockBounds.minZ - 1,
    probe: wallContactProbe,
    ...(signal !== undefined ? { signal } : {}),
    onProgress: (fraction) => reportProgress(
      0.18 + 0.08 * fraction,
      'Building wall-contact field',
      fraction,
    ),
  });
  throwIfAborted(signal);

  reportProgress(0.28, 'Planning adaptive toolpath', 0, `${levels.length} Z levels`);

  // --- (f) roughing pass params for the 2D engine ------------------------
  const arcTol = hasPocketOuterWall
    ? Math.max(tolerance * 0.25, 0.01)
    : Math.max(tolerance * 0.125, 0.0025);
  const selectedMillingDirection = input.millingDirection ?? 'climb';
  // Direct strategy fixtures predate tool handedness and model a standard RH/CW cutter.
  // The production operation and worker boundaries require an explicit resolved value.
  const spindleRotation = input.spindleRotation ?? 'cw';
  const millingDirection = directionForClockwisePlanner(
    selectedMillingDirection,
    spindleRotation,
  );
  const procParams: ProcessParams = {
    toolRadius,
    stepOver: stepover, // FRACTION of diameter, end-to-end (see feature.ts)
    tolerance,
    helixDiameter,
    stockToLeave: 0, // radial skin owned by cutRegionAt -- do NOT double-apply
    arcTol,
    millingDirection,
    loopbackFilletPct,
    // Match the adaptive engine's production default: route between passes through
    // proven-cleared space instead of retracting and re-entering whenever possible.
    integralWallFollow,
    integralWallFollowLengthFactor,
    // Give the final wall band one owner. With no authored wall leads, the
    // adaptive planner clears that band once at the model-located boundary.
    // Explicit wall leads still use the dedicated 3D cleanup emitter.
    wallCleanupAsWeGo: singleWallPass,
    wallFinish: singleWallPass,
    boundedPathCleanup: !hasPocketOuterWall,
    singleWallPass,
    // WO-400: every accepted lift landing also carries a fitting helix, so the
    // emitter can descend safely when the live carved stock disagrees with the
    // planner's polygon model of the landing shaft.
    liftFallbackHelix: true,
  };

  const returnContextForDepth = (z: number, field: ZDexelField): Partial<ProcessParams> => {
    // Pack v4 experiment (opt-in, VITE_ADAPTIVE_3D_LEVELS=independent, meant with TRANSIT=final): no stock snapshot in the
    // planner request. The snapshot only serves the planner's own stay-down pricing and arrival proofs, which the final
    // linker redoes; without it a level's request depends on nothing an upper level carves, so levels can plan in parallel.
    if (LEVELS_INDEPENDENT) return {};
    if(!input.returnTiming)return {returnStockProof:{
      rough3d:{z,toolRadius,cutter,stockProven,materialTopZ:input.materialTopZ,stock:snapshotReturnStock(field),returnProofBounds},
      ctx:{heights:{clearanceZ,retractZ,feedZ,topZ:input.materialTopZ,bottomZ:z},helixAngleDeg,millingDirection},
    }}
    return { repositionTime: {
          rapidRate: input.returnTiming.rapidRate,
          motion: input.returnTiming.motion,
          maxVelocityMmMin: input.returnTiming.maxVelocityMmMin,
          rough3d: { z, toolRadius, cutter, stockProven, materialTopZ:input.materialTopZ, stock:snapshotReturnStock(field),returnProofBounds },
          ctx: {
            heights: { clearanceZ, retractZ, feedZ, topZ: input.materialTopZ, bottomZ: z },
            floorHopMm: input.returnTiming.floorHopMm,
            feeds: input.returnTiming.feeds,
            stepdown: maxStepdown, helixAngleDeg, millingDirection,
          },
    } }
  };

  // --- (g) per-level clear + rest ----------------------------------------
  const moves: IrMove[] = [];
  const narrowEntries = new Set<AdaptivePass>();
  const droppedRegions = new DroppedAdaptiveRegions();
  let emittingComponents: RegionComponent[] = [];
  const emitCtx: EmitContext = {
    linkMotion: input.returnTiming ? {
      ...input.returnTiming, feedRate: input.returnTiming.feeds.feedRate,
      plungeRate: input.returnTiming.feeds.plungeRate,
    } : undefined,
    floorHopMm: input.returnTiming?.floorHopMm,
    returnProofBounds,
    entriesWithoutHelixRoom: narrowEntries,
    onUnenterableEntry: (_entry, z) => {
      for (const component of emittingComponents) droppedRegions.add(component, z, adaptiveDropReason('no-helix-fit'));
    },
    cursor: { x: NaN, y: NaN, z: clearanceZ },
    helixAngleDeg,
    toolRadius,
    stock: displayStock,
    cutter,
    stockProven,
    millingDirection,
  };
  const heights = { clearanceZ, retractZ, feedZ };
  // Persistent tool-tip position for the removeSweep replay (rest-between-levels).
  let lastTip: ToolTipPosition | null = null;
  // WO-096 traverse-safety accounting, surfaced on ir.meta.params.
  let traverseChecked = 0;
  let traverseRerouted = 0;
  let traverseReroutedHitMaterial = 0;
  let traverseReroutedUnprovable = 0;
  let traverseDescentsChecked = 0;
  let traverseDescentsFedDown = 0;
  // WO-1270: low links the guard raised to material + LOW_TRAVEL_HEADROOM_MM
  // (clear, but by less than the rule), and the smallest air any low lateral
  // traverse actually keeps over the stock model. Both surface on
  // ir.meta.params so the headroom is visible on the path, not only in the
  // source constant.
  let traverseLiftedForHeadroom = 0;
  let minLowTravelGapMm = Number.POSITIVE_INFINITY;
  let wallCleanupContours = 0;
  // WO-1253: wall-contour length left standing because contouring it would have
  // cut over the sustained engagement cap (a slot narrower than the cutter plus
  // its cap, a corner the bulk pass could never bite). Reported, never ploughed.
  let wallRimOverloadMm = 0;
  let wallRimOverloadSpans = 0;
  let terraceEmitted = 0;
  let terraceSkipped = 0;
  let terraceConservativeFallbacks = 0;
  let terraceRemovedVolumeMm3 = 0;
  let terraceChangedAreaMm2 = 0;
  const wallCleanupMoves = new Set<IrMove>();
  const seamTimeBudget = { savedMs: 0 };
  const steeringFits = new Map<string, number>();
  let previousCleanupPrefix: ReturnType<typeof prepareLinkProofPrefix>;
  const cleanupPrefixFits = new WeakMap<IrMove, { length: number; last: IrMove; moves: IrMove[]; precedingFixed: boolean; hadChords: boolean }>();
  let cleanupProofSnapshots: { initial: ReturnType<typeof snapshotField>; retained: ReturnType<typeof snapshotField> } | undefined;
  let worstTraverse: WorstIntrusion = { worstIntrusionMm: Number.NEGATIVE_INFINITY };
  const roughDiagnostics: AdaptiveRoughDiagnostics = {
    effectiveCellSize: stock.effectiveCellSize,
    toolDiameter: cutter.diameter,
    helixDiameter,
    levelCount: levels.length,
    plannedRegions: 0,
    machinedRegions: 0,
    skippedRegions: 0,
    partialRegions: 0,
    cutterErasedRegions: 0,
    reasonCounts: {},
    issues: [],
  };
  const levelPlanCache = new ExactAdaptiveLevelPlanCache(
    internalOpts?.disableExactPlanCache !== true,
    true, // Operation-owned request snapshots are immutable after construction.
  );

  interface PlannedDepthComponent extends AdaptiveDepthComponentPlan {
    readonly stockSection?: Ring[];
    readonly cleanupRings: Ring[];
    /** R2: the part's contact contours at this level, any profile; their hot stretches are peeled with the level. */
    readonly peelRings: Ring[];
  }

  const recordPlannerDrop = (component: RegionComponent, z: number, result: FeatureResult): void => {
    const reason = result.stats.aborted?.trim();
    if (cutterErased(reason)) return;
    if (reason || result.passes.length === 0) {
      droppedRegions.add(component, z, adaptiveDropReason(reason || 'zero-passes'));
    } else if (result.residual.length > 0) {
      // Disconnected leftovers can be declined before abort accounting. Only
      // report material that still holds the cutter in XY, not sub-tool slivers.
      const residual = result.residual.map(loop => Float64Array.from(loop.flatMap(p => [p.x, p.y])));
      if (offset(residual, -(toolRadius + tolerance / 2), { joinType: 'round' }).length > 0) {
        droppedRegions.add(component, z, adaptiveDropReason('residual'));
      }
    }
  };

  const componentRings = (component: RegionComponent): Ring[] =>
    [component.boundary, ...component.holes];
  const ringDistanceSquared = (ring: Ring, component: RegionComponent): number => {
    let best = Infinity;
    for (const boundary of componentRings(component)) {
      const count = boundary.length / 2;
      for (let i = 0; i < ring.length; i += 2) {
        const px = ring[i];
        const py = ring[i + 1];
        for (let j = 0; j < count; j++) {
          const k = (j + 1) % count;
          const ax = boundary[j * 2];
          const ay = boundary[j * 2 + 1];
          const dx = boundary[k * 2] - ax;
          const dy = boundary[k * 2 + 1] - ay;
          const lengthSquared = dx * dx + dy * dy;
          const t = lengthSquared > 0
            ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared))
            : 0;
          best = Math.min(best, (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2);
        }
      }
    }
    return best;
  };
  const smoothWallRings = opts?.smoothWallRings ?? ADAPTIVE_WALL_FINISH_POLICY.smoothWallRings;
  let wallRingsFromModel = 0;
  let wallRingsTraced = 0;
  // WO-3027: the traced rings' crossings located on the model with the field's
  // own probe, so each ring loses the cell staircase. Undefined keeps the traced
  // rings: a level whose located topology differs from the trace, or that did
  // not converge.
  const modelLocatedWallRings = async (
    z: number,
    traced: readonly Ring[],
    keep: (ring: Ring) => boolean,
  ): Promise<Ring[] | undefined> => {
    let located: Ring[];
    try {
      located = await modelPartSection(kernel, input.mesh, wallContactPart!, wallContactProbe, z - cutAxialStock,
        Math.max(tolerance * 0.05, 1e-4), signal);
    } catch (error) {
      throwIfAborted(signal);
      if (error instanceof Error && /did not converge/.test(error.message)) return undefined;
      throw error;
    }
    // The field's probe is wider than the cutter by the cell diagonal plus the
    // tolerance; the diagonal only covered sampling the wall on cells. With the
    // crossings located on the model it is not needed, so give it back: the
    // ring keeps the tolerance / 2 margin, the traced staircase's own closest
    // approach. Eroding a dilation can only keep it at or beyond that margin.
    located = offset(located.filter(keep), -wallContactFrame.cell * Math.SQRT2 / 2, { joinType: 'round' })
      .filter(keep);
    const signs = (rings: readonly Ring[]): string =>
      rings.map(ring => (area(ring) > 0 ? '+' : '-')).sort().join('');
    if (located.length !== traced.length || signs(located) !== signs(traced)) return undefined;
    return simplifyClosedRings(located, Math.max(tolerance * 0.1, 1e-4));
  };
  const contactContoursAt = async (z: number, verticalOnly: boolean): Promise<Ring[]> => {
    // The adaptive planner now owns this band at its final offset. A second
    // independent model-contact lap would duplicate that cutting responsibility.
    if (!wallContactPart) return [];
    if (input.boundary !== undefined && input.boundary.length > 0) return [];
    let contours = remainingAbove(wallContactPart, z - cutAxialStock);
    if (verticalOnly) {
      const aboveContours = remainingAbove(wallContactPart, z - cutAxialStock + wallContactFrame.cell * 2);
      const contactArea = contours.reduce((sum, ring) => sum + Math.abs(area(ring)), 0);
      const aboveArea = aboveContours.reduce((sum, ring) => sum + Math.abs(area(ring)), 0);
      const verticalProfile = contours.length === aboveContours.length
        && Math.abs(contactArea - aboveArea) <= wallContactFrame.cell * wallContactFrame.cell * 0.1;
      if (!verticalProfile) return [];
    }
    if (contours.length === 0) return [];
    // WO-401: the wall-contact field is the part DILATED by the probe, clipped
    // to its frame. Where the dilated part reaches the frame edge (a part that
    // fills its stock, or stands on the stock edge) the ring runs ALONG that
    // edge - a clip artifact, not a wall the field proved: riding it puts the
    // cutter centre on the stock outline, half the cutter in the part (C3:
    // 'finish' at (0,0,13) on a 90x60 block, refused by the exact gate). Such
    // a ring is dropped whole and named; the bulk passes still clear the level.
    const fx0 = wallContactFrame.originX;
    const fy0 = wallContactFrame.originY;
    const fx1 = fx0 + wallContactFrame.nx * wallContactFrame.cell;
    const fy1 = fy0 + wallContactFrame.ny * wallContactFrame.cell;
    const edgeTol = wallContactFrame.cell * 1.5;
    const touchesFrameEdge = (ring: Ring): boolean => {
      for (let k = 0; k < ring.length; k += 2) {
        const x = ring[k];
        const y = ring[k + 1];
        if (x - fx0 <= edgeTol || fx1 - x <= edgeTol || y - fy0 <= edgeTol || fy1 - y <= edgeTol) return true;
      }
      return false;
    };
    const frameContours = contours.filter(touchesFrameEdge);
    const kept = contours.filter((ring) => !touchesFrameEdge(ring));
    if (kept.length !== contours.length) {
      // eslint-disable-next-line no-console
      console.warn(`[wall-cleanup] ${contours.length - kept.length} contour(s) at z=${z.toFixed(3)} run along the field boundary (part fills the stock there); not a proven wall, skipped (WO-401)`);
    }
    contours = kept;
    if (contours.length === 0) return [];
    if (smoothWallRings) {
      const located = await modelLocatedWallRings(z, contours, (ring) => !touchesFrameEdge(ring));
      if (located) {
        contours = located;
        wallRingsFromModel += located.length;
      } else {
        wallRingsTraced += contours.length;
      }
    }
    if (radialStockToLeave > 0) {
      // Retain enclosing frame rings while offsetting: a hole alone is interpreted as an outer,
      // which grows the pocket instead of preserving its radial allowance. Never emit the frame.
      contours = ADAPTIVE_3D_ACTIVE
        ? offset([...frameContours, ...contours], radialStockToLeave, { joinType: 'round' })
          .filter((ring) => !touchesFrameEdge(ring))
        : offset(contours, radialStockToLeave, { joinType: 'round' });
    }
    return contours;
  };
  const wallContoursAt = (z: number): Promise<Ring[]> => contactContoursAt(z, true);
  const terraceContoursAt = async (z: number): Promise<Ring[]> => {
    if (input.boundary !== undefined && input.boundary.length > 0) return [];
    const exactPartSection = !hasPocketOuterWall && partSectionNeedsModelLocation(retainedSafetyPart, z - cutAxialStock)
      ? await modelPartSection(kernel, input.mesh, retainedSafetyPart,
        { kind: 'flat', diameter: retainedSafetyProbeDiameter }, z - cutAxialStock, tolerance * 0.05, signal)
      : remainingAbove(retainedCutPart, z);
    if (exactPartSection.length === 0) return [];
    return offset(exactPartSection, toolRadius + radialStockToLeave, { joinType: 'round' });
  };

  // Discover the same stock-aware regions as the historical top-down planner on
  // a private replay field. Actual emission uses the untouched real field below
  // and may then follow independent geometry branches through depth.
  const planningStock = stock.clone();
  const planningEmitCtx: EmitContext = {
    ...emitCtx,
    onUnenterableEntry: undefined,
    cursor: { ...emitCtx.cursor },
    stock: planningStock,
  };
  let planningTip: ToolTipPosition | null = null;
  const plannedComponents: PlannedDepthComponent[] = [];
  const plannedTerraces: AdaptiveTerraceCandidate[] = [];

  // The model-located part section at a level reads only the immutable model
  // and retained-safety field, so it is computed once per level even when the
  // speculative pass below asks for it first (WO-2096).
  const levelPartSections = new Map<number, Promise<Ring[] | undefined>>();
  const levelPartSection = (li: number): Promise<Ring[] | undefined> => {
    let section = levelPartSections.get(li);
    if (section === undefined) {
      const z = levels[li];
      section = !hasPocketOuterWall && partSectionNeedsModelLocation(retainedSafetyPart, z - cutAxialStock)
        ? modelPartSection(kernel, input.mesh, retainedSafetyPart,
          { kind: 'flat', diameter: retainedSafetyProbeDiameter }, z - cutAxialStock, tolerance * 0.05, signal)
        : Promise.resolve(undefined);
      levelPartSections.set(li, section);
    }
    return section;
  };

  // The planner requests of one level, read from `field`. Undefined when the
  // level has nothing to cut.
  const levelRequestsFrom = async (field: ZDexelField, li: number): Promise<{
    comps: RegionComponent[];
    plannerRequests: AdaptiveLevelPlanRequest[];
    stockSecForEmit: Ring[] | undefined;
  } | undefined> => {
    const z = levels[li];
    const exactPartSection = await levelPartSection(li);
    const localFloor = floorRegion(li);
    let region = await cutRegionAt(field, retainedCutPart, z, {
      radialStockToLeave,
      // A local stock edge is already-cleared space, not a model wall. Let
      // the centre stand R beyond it after the engine removes its own R.
      reachStockEdgeBy: localFloor === undefined ? reachStockEdgeBy : 2 * toolRadius,
      partSection: exactPartSection,
    });
    if (localFloor !== undefined) {
      // Clearance must surround removable stock, not retained model columns.
      // A floor already at Z contributes no material and cannot mint a pass.
      const standing = await cutRegionAt(field, retainedCutPart, z, {
        radialStockToLeave, partSection: exactPartSection,
      });
      const material = boolean(standing, floorFaces.get(li)!, 'intersect');
      if (material.length === 0) return undefined;
      region = boolean(region, localFloor, 'intersect');
      region = boolean(region, offset(material, floorClearance, { joinType: 'round' }), 'intersect');
    }
    if (region.length === 0) return undefined;
    if (input.boundary !== undefined && input.boundary.length > 0) {
      region = boolean(region, input.boundary, 'intersect');
      if (region.length === 0) return undefined;
    }

    // OPT-IN outside-in seed: built ONCE per level from the stock section, then
    // shared by every component at this level. Dormant (undefined) unless
    // input.sideEntry is truthy -- then the call below is exactly as today.
    let clearedSeed: ReturnType<typeof buildSideEntrySeed> | undefined;
    // The SAME stock section feeds both the seed build and the side-entry emit
    // (the lead-in descends in air outside this footprint). Lifted so it is
    // computed once. Undefined unless sideEntry is on -> emit call byte-identical.
    let stockSecForEmit: Ring[] | undefined;
    if (input.sideEntry) {
      const stockSec = remainingAbove(field, z);
      if (stockSec.length) {
        stockSecForEmit = stockSec;
        // WO-2145: the part is never air, even where it stands past the stock edge.
        const partSec = exactPartSection ?? remainingAbove(retainedCutPart, z);
        clearedSeed = buildSideEntrySeed(stockSec, toolRadius, radialStockToLeave > 0 && partSec.length > 0
          ? offset(partSec, radialStockToLeave, { joinType: 'round' })
          : partSec);
      }
    }

    let comps = decomposeToComponents(region);
    // WO-2145: in full-clear the region reaches past the stock into air. Where the
    // part fills the stock up to its edge (a box part in its own box stock), that
    // leaves components of pure air round the part, with no stock in them at all.
    // There is nothing to cut there; planned, each one found no start point and the
    // rough refused. Only components that hold material are regions.
    if (stockSecForEmit !== undefined) {
      const stockSec = stockSecForEmit;
      comps = comps.filter((comp) => boolean(componentRings(comp), stockSec, 'intersect')
        .reduce((sum, ring) => sum + area(ring), 0) > tolerance * tolerance);
      if (comps.length === 0) return undefined;
    }
    // WO-2168: a component with holes is the stock ring round part islands only
    // where its outer ring really reaches past the stock (by the reach envelope).
    // A pocket with an island in a part-box stock (WO-2145's full-clear route) has
    // the MODEL's pocket wall as its outer ring, wholly inside the stock: that wall
    // keeps its cleanup pass, or ~850 mm3 of wall stock is left for the finisher
    // (benchmark engagement-pocket). The footprint is grown by half the reach so a
    // vertex on the stock edge never decides it; a user boundary keeps the old rule.
    let stockFootprint: Ring[] | undefined;
    const outerRingIsStockEdge = (comp: RegionComponent): boolean => {
      if (input.boundary !== undefined && input.boundary.length > 0) return true;
      if (stockFootprint === undefined) {
        const outers = (stockSecForEmit ?? remainingAbove(field, z)).filter((ring) => area(ring) > 0);
        stockFootprint = outers.length > 0 && reachStockEdgeBy > 0
          ? offset(outers, reachStockEdgeBy / 2, { joinType: 'round' })
          : outers;
      }
      const footprint = stockFootprint;
      for (let i = 0; i + 1 < comp.boundary.length; i += 2) {
        const x = comp.boundary[i], y = comp.boundary[i + 1];
        if (!footprint.some((ring) => area(ring) > 0 && pointInRing(ring, x, y))) return true;
      }
      return false;
    };
    // One snapshot of the stock above serves every component of the level.
    const returnContext = returnContextForDepth(z, field);
    const plannerRequests: AdaptiveLevelPlanRequest[] = comps.map((comp) => ({
      feature: featureFromComponent(comp),
      params: {
        ...procParams,
        stepOver: internalOpts?.engagementRefinement?.stepovers.get(z) ?? procParams.stepOver,
        ...returnContext,
        // The 3D rougher's emitter descends only through a shaft the LIVE
        // carved stock proves clear (zero tolerance), so a planner allowance
        // for a partly uncut landing can never be honoured here: the planner
        // must route every uncut landing (proven shaft + lead, else helix,
        // else report the region) -- WO-395 / WO-400. The 2D engine keeps its
        // own default; this is the 3D contract only.
        landingUncutCap: 0,
        ...(clearedSeed ? { clearedSeed } : {}),
        // In full-stock edge-reach mode (which side entry implies, see
        // minReachStockEdgeBy), a component with holes is the open exterior
        // stock ring around retained part islands. Its positive-area boundary
        // is a stock edge, not a model wall; cleaning that artificial outer
        // wall creates corner landings where no interior helix can fit, and
        // rode the stock edge at full width to take whatever the passes left
        // (WO-402b, ring 11: 90.8 mm at 99%). Keep every CW island cleanup
        // contour (the real part walls) intact. WO-2168: only when that outer
        // ring is the stock edge, never a model pocket wall.
        ...((reachStockEdgeBy > 0 || clearedSeed) && comp.holes.length > 0 && outerRingIsStockEdge(comp)
          ? { skipOuterBoundaryCleanup: true }
          : {}),
      },
    }));
    return { comps, plannerRequests, stockSecForEmit };
  };

  // Speculate across levels, including a private stock-prediction replay for
  // stock-dependent return pricing. The exact cache remains the authority:
  // every consumed request is reconstructed from the real planning replay.
  const plannerPool = levels.length === 1 || (opts?.onProgress && typeof BroadcastChannel !== 'function')
    ? undefined : opts?.plannerPool;
  const pooledPlans = new Map<string, Promise<FeatureResult>>();
  const plannerCoverage = new Map<string, number>();
  const levelCoverage = new Map<number, number>();
  let activePlanner: { key: string; report: (fraction: number) => void } | undefined;
  let planningLevelIndex = 0;
  let planningLevelKeys: string[] = [];
  let lastParallelReportAt = -Infinity;
  const reportParallelActivity = () => {
    if (activePlanner) {
      activePlanner.report(plannerCoverage.get(activePlanner.key) ?? 0);
      return;
    }
    const now = performance.now();
    if (now - lastParallelReportAt < 1_000) return;
    lastParallelReportAt = now;
    const observed = planningLevelKeys.length === 0 ? 0
      : planningLevelKeys.reduce((sum, key) => sum + (plannerCoverage.get(key) ?? 0), 0) / planningLevelKeys.length;
    const coverage = Math.max(levelCoverage.get(planningLevelIndex) ?? 0, observed);
    levelCoverage.set(planningLevelIndex, coverage);
    const fraction = (planningLevelIndex + coverage) / levels.length;
    reportProgress(0.28 + 0.50 * fraction, 'Planning adaptive toolpath', fraction,
      `Z level ${planningLevelIndex + 1}/${levels.length} - ${Math.round(coverage * 100)}% cleared; parallel planners working`);
  };
  const planningBatch = plannerPool !== undefined ? new AbortController() : undefined;
  const cancelPlans = () => planningBatch?.abort();
  signal?.addEventListener('abort', cancelPlans, { once: true });
  const enqueuePooledPlan = (request: AdaptiveLevelPlanRequest, key: string): void => {
    if (plannerPool === undefined || planningBatch === undefined || pooledPlans.has(key)) return;
    const cached = levelPlanCache.cachedComponent(key);
    if (cached !== undefined) {
      pooledPlans.set(key, Promise.resolve(cached));
      return;
    }
    const plan = opts?.onProgress
      ? planWithProgress(plannerPool, request, planningBatch.signal, fraction => {
          plannerCoverage.set(key, Math.max(plannerCoverage.get(key) ?? 0, fraction));
          reportParallelActivity();
        })
      : plannerPool.plan(request, planningBatch.signal);
    plan.catch(() => undefined); // cancellation/failure of an unused guess is not an operation error
    pooledPlans.set(key, plan);
  };
  // A tray-sized all-depth seed queue duplicates full-stock snapshots and their
  // exact keys before consuming a single level. Chromium exhausted its renderer
  // heap on that route (S4 profile). Large stocks dispatch only the current
  // level's required components; small stock predictions keep their old behavior.
  // VITE_ADAPTIVE_3D_SPECULATE=1 (evidence): predict lower levels on large stocks too, now that the keys are compressed,
  // to measure whether it survives in memory and how often a predicted plan matches what the level really asks for.
  const speculateAcrossDepths = SPECULATE_LARGE || stock.nx * stock.ny * levels.length <= 1_000_000;
  let predictedMatches = 0, predictedMisses = 0;
  console.log('ADAPTIVE_STAGE ' + JSON.stringify({ event: 'pool', speculateAcrossDepths, columns: stock.nx * stock.ny, levels: levels.length }));
  const seedLevels = new Map<number, Awaited<ReturnType<typeof levelRequestsFrom>>>();
  const predictedLevels = new Map<number, Awaited<ReturnType<typeof levelRequestsFrom>>>();
  try {
  if (LEVELS_PREDICTED) {
    const started = performance.now();
    const predicted = planningStock.clone();
    // What a level is sure to have removed: its region opened by the cutter (so no corner the cutter cannot reach
    // counts), held back from every wall by a grid cell and the tolerance. Less cleared than reality, never more.
    const margin = predicted.cell * Math.SQRT2 + 2 * tolerance;
    const queued: Array<{ request: AdaptiveLevelPlanRequest; size: number }> = [];
    for (let li = 0; li < levels.length; li++) {
      throwIfAborted(signal);
      const level = await levelRequestsFrom(predicted, li);
      predictedLevels.set(li, level);
      if (level === undefined) continue;
      for (const request of level.plannerRequests) {
        queued.push({ request, size: request.feature.boundary.length + (request.feature.holes ?? []).reduce((sum, hole) => sum + hole.length, 0) });
      }
      const regions = level.comps.flatMap(componentRings);
      const inset = regions.length > 0 ? offset(regions, -(toolRadius + margin), { joinType: 'round' }) : [];
      // A narrow region can erode completely. It predicts no removal; the real level still plans it.
      const reached = inset.length > 0 ? offset(inset, toolRadius, { joinType: 'round' }) : [];
      if (reached.length > 0) lowerColumnsInside(predicted, reached, levels[li]);
    }
    // Longest first: the wall time of the planning stage is then close to the longest single request.
    queued.sort((a, b) => b.size - a.size);
    if (plannerPool !== undefined && planningBatch !== undefined) reportParallelActivity();
    for (const { request } of queued) enqueuePooledPlan(request, levelPlanCache.requestKey(request));
    // Evidence mark: when the last pooled plan came back (against 'plans-in', when the level loop had consumed them).
    void Promise.allSettled([...pooledPlans.values()]).then(() => console.log('ADAPTIVE_STAGE ' + JSON.stringify({
      event: 'tail', stage: 'pool-drained', attemptMs: performance.now() - attemptStartedAt })));
    console.log('ADAPTIVE_STAGE ' + JSON.stringify({ event: 'predicted-levels', requests: queued.length,
      pooled: plannerPool !== undefined && planningBatch !== undefined, ms: Math.round(performance.now() - started) }));
  }
  if (!LEVELS_PREDICTED && speculateAcrossDepths && levelPlanCache.uniquePlans === 0 && plannerPool !== undefined && planningBatch !== undefined && levels.length > 1
      && (input.returnTiming === undefined || levels.length > 2)) {
    reportParallelActivity(); // the actual launch, before the first pass observation
    for (let li = 0; li < levels.length; li++) {
      throwIfAborted(signal);
      const level = await levelRequestsFrom(planningStock, li);
      seedLevels.set(li, level);
      for (const request of level?.plannerRequests ?? []) {
        const key = levelPlanCache.requestKey(request);
        if (li === 0) planningLevelKeys.push(key);
        enqueuePooledPlan(request, key);
      }
    }
  }
  // Pricing can depend on the stock above this level. Use the provisional
  // passes only to PREDICT that stock on a separate replay, then prefetch plans
  // priced against those snapshots. No provisional move or stock is published.
  // The real top-down loop below still constructs every request from its own
  // stock and accepts a prefetched result only under the complete exact key.
  // A wrong prediction therefore costs work; it cannot change a path.
  if (plannerPool !== undefined && planningBatch !== undefined
      && input.returnTiming !== undefined && seedLevels.size > 0) {
    const predictedStock = stock.clone();
    const predictedEntries = new Set<AdaptivePass>();
    const predictedCtx: EmitContext = {
      ...planningEmitCtx, stock: predictedStock,
      entriesWithoutHelixRoom: predictedEntries,
      cursor: { ...planningEmitCtx.cursor },
    };
    let predictedTip: ToolTipPosition | null = null;
    try {
      for (let li = 0; li < levels.length; li++) {
        throwIfAborted(signal);
        const predictedLevel = await levelRequestsFrom(predictedStock, li);
        for (const request of predictedLevel?.plannerRequests ?? []) {
          const key = levelPlanCache.requestKey(request);
          enqueuePooledPlan(request, key);
        }
        const seed = seedLevels.get(li);
        if (!seed) continue;
        const results = await Promise.all(seed.plannerRequests.map(request =>
          pooledPlans.get(levelPlanCache.requestKey(request))!));
        const components = results.flatMap((result, ci) => {
          for (const entry of entriesWithoutHelixRoom(result)) predictedEntries.add(entry);
          if (result.passes.length === 0 || cutterErased(result.stats.aborted)) return [];
          return [{ originalIndex: ci, passes: reachStockEdgeBy > 0 && seed.stockSecForEmit !== undefined
            ? enterWallLapAtDepth(result.passes, result.cutRegion, seed.stockSecForEmit, toolRadius, tolerance)
            : result.passes }];
        });
        if (components.length === 0) continue;
        const ordered = orderAdaptiveComponents(components, predictedCtx.cursor);
        const passes = ordered.flatMap(component => component.passes);
        const emitted = emitLevelPasses(passes, levels[li], heights, predictedCtx, seed.stockSecForEmit);
        const safe = enforceTraverseSafety(emitted, {
          stock: predictedStock, cutter, clearanceZ,
          materialTopZ: input.materialTopZ, stockProven, initialTip: predictedTip,
        });
        predictedTip = safe.lastTip;
      }
    } catch (error) {
      throwIfAborted(signal);
      // Unavailable workers or an unusable provisional path only disable the
      // prediction. Live requests below retain the normal serial fallback.
      console.warn(`[adaptive-planner-pool] stock prediction unavailable: ${String(error)}`);
    }
  }
  const planRequest = async (
    { feature, params }: AdaptiveLevelPlanRequest,
    requestKey: string,
  ): Promise<FeatureResult> => {
    const pooled = pooledPlans.get(requestKey);
    if (pooled !== undefined) {
      try {
        return await pooled;
      } catch (error) {
        throwIfAborted(signal);
        // eslint-disable-next-line no-console
        console.warn(`[adaptive-planner-pool] planning in-line instead: ${String(error)}`);
      }
    }
    return processFeature(feature, params, fraction => activePlanner?.report(fraction));
  };

  for (let li = 0; li < levels.length; li++) {
    throwIfAborted(signal);
    planningLevelIndex = li;
    if (li > 0) planningLevelKeys = [];
    const z = levels[li];

    const level = LEVELS_PREDICTED ? predictedLevels.get(li) : await levelRequestsFrom(planningStock, li);
    if (level === undefined) {
      const levelFraction = (li + 1) / levels.length;
      reportProgress(0.28 + 0.50 * levelFraction, 'Planning adaptive toolpath', levelFraction,
        `Z level ${li + 1}/${levels.length}`);
      continue;
    }
    const { comps, plannerRequests, stockSecForEmit } = level;
    if (plannerPool !== undefined && planningBatch !== undefined) {
      planningLevelKeys = plannerRequests.map(levelPlanCache.requestKey);
      // All components read this same pre-level field, so these requests are
      // independent even when the following level depends on their removal.
      // Never take a plan priced against a different stock snapshot.
      for (let ci = 0; ci < plannerRequests.length; ci++) {
        const key = planningLevelKeys[ci];
        if (pooledPlans.has(key)) predictedMatches++; else predictedMisses++;
        enqueuePooledPlan(plannerRequests[ci], key);
      }
    }
    const plannedLevel = await levelPlanCache.getOrPlanEach(plannerRequests, async (request, key) => {
      const componentIndex = plannerRequests.indexOf(request);
      let coverage = 0;
      let lastReportedAt = -Infinity;
      const report = (fraction: number) => {
        coverage = Math.max(coverage, fraction);
        const now = performance.now();
        if (now - lastReportedAt < 1_000) return;
        lastReportedAt = now;
        const withinLevel = Math.max(levelCoverage.get(li) ?? 0,
          (componentIndex + coverage) / plannerRequests.length);
        levelCoverage.set(li, withinLevel);
        const phaseFraction = (li + withinLevel) / levels.length;
        reportProgress(0.28 + 0.50 * phaseFraction, 'Planning adaptive toolpath', phaseFraction,
          `Z level ${li + 1}/${levels.length} - component ${componentIndex + 1}/${plannerRequests.length}, ${Math.round(coverage * 100)}% cleared`);
      };
      activePlanner = { key, report };
      report(plannerCoverage.get(key) ?? 0);
      try {
        const result = await planRequest(request, key);
        plannerCoverage.set(key, 1);
        return result;
      } finally {
        activePlanner = undefined;
      }
    });
    const componentPlans: PlannedDepthComponent[] = [];
    for (let ci = 0; ci < comps.length; ci++) {
      const comp = comps[ci];
      const res = plannedLevel.results[ci];
      for (const entry of entriesWithoutHelixRoom(res)) narrowEntries.add(entry);
      const passCount = res.passes.length;
      const abortedReason = res.stats.aborted?.trim();

      // processFeature applies the cutter-radius offset that decides whether a
      // polygon component is physically machinable. If that offset erases the
      // component, it was a sub-tool-width candidate, not a planned region that
      // the strategy skipped. Counting these corner/sliver remnants produced
      // WO-097's misleading 3/47 and 8/48 summaries.
      if (cutterErased(abortedReason)) {
        roughDiagnostics.cutterErasedRegions =
          (roughDiagnostics.cutterErasedRegions ?? 0) + 1;
        continue;
      }

      recordPlannerDrop(comp, z, res);

      roughDiagnostics.plannedRegions++;
      if (passCount > 0) {
        roughDiagnostics.machinedRegions++;
        componentPlans.push({
          originalIndex: ci,
          passes: reachStockEdgeBy > 0 && stockSecForEmit !== undefined
            ? enterWallLapAtDepth(res.passes, res.cutRegion, stockSecForEmit, toolRadius, tolerance)
            : res.passes,
          levelIndex: li,
          floorOnly: depthPlan[li].floorOnly,
          z,
          component: comp,
          stockSection: stockSecForEmit,
          cleanupRings: [],
          peelRings: [],
        });
        if (abortedReason) {
          roughDiagnostics.partialRegions++;
          incrementReason(roughDiagnostics.reasonCounts, abortedReason);
          roughDiagnostics.issues.push({
            kind: 'partial',
            z,
            levelIndex: li,
            componentIndex: ci,
            bounds: componentBounds(comp.boundary),
            reason: abortedReason,
            passCount,
          });
        }
      } else {
        const reason = abortedReason || 'zero-passes';
        roughDiagnostics.skippedRegions++;
        incrementReason(roughDiagnostics.reasonCounts, reason);
        roughDiagnostics.issues.push({
          kind: 'skipped',
          z,
          levelIndex: li,
          componentIndex: ci,
          bounds: componentBounds(comp.boundary),
          reason,
          passCount,
        });
      }
    }
    if (componentPlans.length === 0) {
      const levelFraction = (li + 1) / levels.length;
      reportProgress(0.28 + 0.50 * levelFraction, 'Planning adaptive toolpath', levelFraction,
        `Z level ${li + 1}/${levels.length}${plannedLevel.reused ? ' - reused XY plan' : ''}`);
      continue;
    }

    const orderedPlanning = orderAdaptiveComponents(componentPlans, planningEmitCtx.cursor);
    const planningPasses: AdaptivePass[] = [];
    for (const plan of orderedPlanning) appendAll(planningPasses, plan.passes);
    const planningMoves = emitLevelPasses(
      planningPasses,
      z,
      heights,
      planningEmitCtx,
      stockSecForEmit,
    );
    const planningSafe = enforceTraverseSafety(planningMoves, {
      proofPurpose:'planning',
      stock: planningStock,
      cutter,
      clearanceZ,
      materialTopZ: input.materialTopZ,
      stockProven,
      initialTip: planningTip,
    });
    planningTip = planningSafe.lastTip;

    // Discover the material exposed by this exact lower full plane. These are
    // dependency footprints only: actual eligibility re-reads displayStock
    // after every preceding bulk/cleanup move, so rest stock remains truth.
    const terraceInterval = intermediateByLowerLevel.get(li);
    if (terraceInterval !== undefined) {
      const terracePartSection = !hasPocketOuterWall
        && partSectionNeedsModelLocation(retainedSafetyPart, terraceInterval.z - cutAxialStock)
        ? await modelPartSection(
            kernel,
            input.mesh,
            retainedSafetyPart,
            { kind: 'flat', diameter: retainedSafetyProbeDiameter },
            terraceInterval.z - cutAxialStock,
            tolerance * 0.05,
            signal,
          )
        : undefined;
      let terraceRegion = await cutRegionAt(planningStock, retainedCutPart, terraceInterval.z, {
        radialStockToLeave,
        reachStockEdgeBy,
        ...(terracePartSection !== undefined ? { partSection: terracePartSection } : {}),
      });
      if (input.boundary !== undefined && input.boundary.length > 0) {
        terraceRegion = boolean(terraceRegion, input.boundary, 'intersect');
      }
      for (const component of decomposeToComponents(terraceRegion)) {
        plannedTerraces.push({
          id: plannedTerraces.length,
          z: terraceInterval.z,
          upperZ: terraceInterval.upperZ,
          lowerLevelIndex: li,
          component,
        });
      }
    }

    const cleanupContours = depthPlan[li].floorOnly
      ? await contactContoursAt(z, false) : await wallContoursAt(z);
    for (const contour of cleanupContours) {
      if (depthPlan[li].floorOnly) {
        // Each local component clips this immutable contour to its own floor.
        // No whole-pocket wall lap is reintroduced by a floor pin.
        for (const plan of componentPlans) plan.cleanupRings.push(contour);
        continue;
      }
      let owner = 0;
      let bestDistance = Infinity;
      for (let pi = 0; pi < componentPlans.length; pi++) {
        const distance = ringDistanceSquared(contour, componentPlans[pi].component);
        if (distance < bestDistance) {
          owner = pi;
          bestDistance = distance;
        }
      }
      componentPlans[owner].cleanupRings.push(contour);
    }
    if (PEEL_LEVEL && !depthPlan[li].floorOnly) {
      for (const contour of await contactContoursAt(z, false)) {
        let owner = 0;
        let bestDistance = Infinity;
        for (let pi = 0; pi < componentPlans.length; pi++) {
          const distance = ringDistanceSquared(contour, componentPlans[pi].component);
          if (distance < bestDistance) {
            owner = pi;
            bestDistance = distance;
          }
        }
        componentPlans[owner].peelRings.push(contour);
      }
    }
    plannedComponents.push(...componentPlans);

    const levelFraction = (li + 1) / levels.length;
    reportProgress(0.28 + 0.50 * levelFraction, 'Planning adaptive toolpath', levelFraction,
      `Z level ${li + 1}/${levels.length}${plannedLevel.reused ? ' - reused XY plan' : ''}`);
  }

  // Outstanding plans stop here, before scheduling and emission.
  } finally {
    activePlanner = undefined;
    planningBatch?.abort();
    signal?.removeEventListener('abort', cancelPlans);
  }
  const scheduledEvents = input.intermediateStepdown === true
    ? scheduleAdaptiveDepthBranchesWithTerraces(plannedComponents, plannedTerraces, emitCtx.cursor)
    : scheduleAdaptiveDepthBranches(plannedComponents, emitCtx.cursor)
        .map(plan => ({ kind: 'bulk' as const, plan }));
  const scheduledComponents = scheduledEvents
    .filter((event): event is { kind: 'bulk'; plan: PlannedDepthComponent } => event.kind === 'bulk')
    .map(event => event.plan);
  roughDiagnostics.componentSchedule = scheduledComponents.map((plan, order) => ({
    order,
    levelIndex: plan.levelIndex,
    componentIndex: plan.originalIndex,
    z: plan.z,
  }));
  // Option off keeps the historical diagnostics object byte-identical.
  if (input.intermediateStepdown === true) {
    roughDiagnostics.terraceCandidates = plannedTerraces.length;
  }
  const phaseBlocks: Array<{ kind: 'bulk' | 'terrace'; start: number; end: number }> = [];
  // Evidence marks (pack v4): where the time before 'planned' goes - waiting for plans, publishing them, fitting.
  console.log('ADAPTIVE_STAGE ' + JSON.stringify({ event: 'tail', stage: 'plans-in', attemptMs: performance.now() - attemptStartedAt }));

  for (let si = 0; si < scheduledEvents.length; si++) {
    throwIfAborted(signal);
    const event = scheduledEvents[si];
    if (event.kind === 'terrace') {
      const { candidate } = event;
      if (event.conservativeFallback) terraceConservativeFallbacks++;
      const exactPartSection = !hasPocketOuterWall
        && partSectionNeedsModelLocation(retainedSafetyPart, candidate.z - cutAxialStock)
        ? await modelPartSection(
            kernel,
            input.mesh,
            retainedSafetyPart,
            { kind: 'flat', diameter: retainedSafetyProbeDiameter },
            candidate.z - cutAxialStock,
            tolerance * 0.05,
            signal,
          )
        : undefined;
      let liveRegion = await cutRegionAt(displayStock, retainedCutPart, candidate.z, {
        radialStockToLeave,
        reachStockEdgeBy,
        ...(exactPartSection !== undefined ? { partSection: exactPartSection } : {}),
      });
      liveRegion = boolean(liveRegion, componentRings(candidate.component), 'intersect');
      if (input.boundary !== undefined && input.boundary.length > 0) {
        liveRegion = boolean(liveRegion, input.boundary, 'intersect');
      }

      let terraceMoves: IrMove[] = [];
      let terraceOverloads: ReturnType<typeof planWallCleanup>['rimOverloads'] = [];
      if (liveRegion.length > 0 && (input.boundary === undefined || input.boundary.length === 0)) {
        const contours = await terraceContoursAt(candidate.z);
        const peers = plannedTerraces.filter(peer => Math.abs(peer.z - candidate.z) <= 1e-8);
        const ownedContours = contours.filter(ring => {
          let owner = peers[0];
          let best = Infinity;
          for (const peer of peers) {
            const distance = ringDistanceSquared(ring, peer.component);
            if (distance < best - 1e-12 || (Math.abs(distance - best) <= 1e-12 && peer.id < owner.id)) {
              owner = peer;
              best = distance;
            }
          }
          return owner.id === candidate.id;
        });
        if (ownedContours.length > 0) {
          const terrace = planWallCleanup(
            ownedContours,
            displayStock,
            cutter,
            candidate.z,
            lastTip,
            frame.cell * Math.SQRT2 + tolerance,
            millingDirection,
            wallLeadInRadius,
            wallLeadOutRadius,
            Math.max(0.005, Math.min(0.05, tolerance)),
            {
              onDrop: reason => droppedRegions.add(candidate.component, candidate.z, adaptiveDropReason(reason)),
              stockBounds: { ...stockBounds, maxZ: candidate.upperZ },
              cellSize,
              capFraction: engagementCap,
              // T2 (D3 P06): a straight wall lead wider than the normal cut at the feed floor becomes an arc.
              leadWidthCapMm: (stepover * cutter.diameter) / LOAD_FEED_FLOOR,
              seamLoadLimitMm2: stepover * slotCrossSectionMm2(cutter, maxStepdown),
              seamMotion: emitCtx.linkMotion ? { rapidRate: emitCtx.linkMotion.rapidRate,
                feedRate: emitCtx.linkMotion.feedRate * LOAD_FEED_FLOOR } : undefined,
              ...(PEEL_CORNERS ? { peelStepMm: maxStepdown, peelLimitMm2: engagementCap * slotCrossSectionMm2(cutter, maxStepdown) } : {}),
            },
          );
          terraceMoves = terrace.moves;
          terraceOverloads = terrace.rimOverloads;
        }
      }

      // A no-section cap, or a boundary-clipped interval that cannot legally be
      // represented as a closed wall ring, is cleared as its local live residual
      // component. The lower full cut has already exposed this material.
      if (terraceMoves.length === 0 && liveRegion.length > 0) {
        const terracePlans = decomposeToComponents(liveRegion).flatMap((component, originalIndex) => {
          const result = processFeature(featureFromComponent(component), {
            ...procParams,
            ...returnContextForDepth(candidate.z,displayStock),
            landingUncutCap: 0,
          }, fraction => {
            reportProgress(progressRuntime.lastFraction, 'Clearing intermediate terrace', fraction,
              `Z ${candidate.z.toFixed(3)} - component ${originalIndex + 1}, ${Math.round(fraction * 100)}% cleared`);
          });
          for (const entry of entriesWithoutHelixRoom(result)) narrowEntries.add(entry);
          recordPlannerDrop(component, candidate.z, result);
          return result.passes.length > 0
            ? [{ originalIndex, passes: result.passes, component }]
            : [];
        });
        emittingComponents = terracePlans.map(plan => plan.component);
        const ordered = orderAdaptiveComponents(terracePlans, emitCtx.cursor);
        const tempCtx: EmitContext = { ...emitCtx, cursor: { ...emitCtx.cursor } };
        terraceMoves = emitLevelPasses(
          ordered.flatMap(plan => plan.passes),
          candidate.z,
          heights,
          tempCtx,
        ).map(move => (
          move.z === candidate.z && (['cut', 'stepover'].includes(motionRoleClass(move.role, move.motionRole) ?? ''))
            ? (move.role === 'link' ? { ...move, motionRole: 'finish' as const } : { ...move, role: 'finish' as const })
            : move
        ));
      }

      const removal = measureTerraceRemoval(displayStock, cutter, terraceMoves, lastTip);
      const productive = terraceRemovalIsProductive(removal, tolerance, candidate.upperZ - candidate.z);
      // Evidence (pack v4 step E): every terrace candidate, its band and what it removes.
      console.log('ADAPTIVE_STAGE ' + JSON.stringify({ event: 'terrace', z: candidate.z, upperZ: candidate.upperZ, moves: terraceMoves.length,
        removedMm3: +removal.removedVolumeMm3.toFixed(1), crossMm2: +removal.freshCrossSectionMm2.toFixed(3), travelMm: +removal.finishTravelMm.toFixed(1), productive }));
      if (!productive) {
        terraceSkipped++;
        if (liveRegion.length > 0) droppedRegions.add(candidate.component, candidate.z, adaptiveDropReason('terrace-unproductive'));
        continue;
      }
      const blockStart = moves.length;
      const terraceSafe = enforceTraverseSafety(terraceMoves, {
        stock: displayStock,
        cutter,
        clearanceZ,
        materialTopZ: input.materialTopZ,
        stockProven,
        initialTip: lastTip,
      });
      lastTip = terraceSafe.lastTip;
      if (lastTip) Object.assign(emitCtx.cursor, lastTip);
      traverseChecked += terraceSafe.report.checked;
      traverseRerouted += terraceSafe.report.rerouted;
      traverseReroutedHitMaterial += terraceSafe.report.reroutedHitMaterial;
      traverseReroutedUnprovable += terraceSafe.report.reroutedUnprovable;
      traverseDescentsChecked += terraceSafe.report.descentsChecked;
      traverseDescentsFedDown += terraceSafe.report.descentsFedDown;
      traverseLiftedForHeadroom += terraceSafe.report.liftedForHeadroom;
      minLowTravelGapMm = Math.min(minLowTravelGapMm, terraceSafe.report.minLowTravelGapMm);
      worstTraverse = mergeWorstIntrusion(worstTraverse, terraceSafe.report);
      appendAll(moves, terraceSafe.moves);
      phaseBlocks.push({ kind: 'terrace', start: blockStart, end: moves.length });
      terraceEmitted++;
      terraceRemovedVolumeMm3 += removal.removedVolumeMm3;
      terraceChangedAreaMm2 += removal.changedAreaMm2;
      for (const overload of terraceOverloads) {
        wallRimOverloadMm += overload.lengthMm;
        wallRimOverloadSpans++;
      }
      continue;
    }

    const plan = event.plan;
    const blockStart = moves.length;
    emittingComponents = [plan.component];
    const componentMoves = emitLevelPasses(
      [...plan.passes],
      plan.z,
      heights,
      emitCtx,
      plan.stockSection,
    );
    const safe = enforceTraverseSafety(componentMoves, {
      // The emitted-stock field is the physical authority here. Unlike the
      // bulk planning field it includes every prior wall cleanup and entry, so
      // a following stepdown can prove that its pocket corridor is already
      // clear instead of being rerouted over Clearance Height.
      stock: displayStock,
      cutter,
      clearanceZ,
      materialTopZ: input.materialTopZ,
      stockProven,
      initialTip: lastTip,
    });
    lastTip = safe.lastTip;
    traverseChecked += safe.report.checked;
    traverseRerouted += safe.report.rerouted;
    traverseReroutedHitMaterial += safe.report.reroutedHitMaterial;
    traverseReroutedUnprovable += safe.report.reroutedUnprovable;
    traverseDescentsChecked += safe.report.descentsChecked;
    traverseDescentsFedDown += safe.report.descentsFedDown;
    traverseLiftedForHeadroom += safe.report.liftedForHeadroom;
    minLowTravelGapMm = Math.min(minLowTravelGapMm, safe.report.minLowTravelGapMm);
    worstTraverse = mergeWorstIntrusion(worstTraverse, safe.report);
    appendAll(moves, safe.moves);

    let peelMoved = false;
    if (plan.peelRings.length > 0) {
      // R2: clear each tall corner at this level's height, before the ring and the levels below meet it.
      const levelPeel = planWallCleanup(
        plan.peelRings,
        displayStock,
        cutter,
        plan.z,
        lastTip,
        frame.cell * Math.SQRT2 + tolerance,
        millingDirection,
        0,
        0,
        Math.max(0.005, Math.min(0.05, tolerance)),
        {
          stockBounds,
          cellSize,
          capFraction: engagementCap,
          onDrop: reason => droppedRegions.add(plan.component, plan.z, adaptiveDropReason(reason)),
          peelStepMm: maxStepdown,
          peelLimitMm2: engagementCap * slotCrossSectionMm2(cutter, maxStepdown),
          peelOnly: true,
          leadWidthCapMm: (stepover * cutter.diameter) / LOAD_FEED_FLOOR,
          seamLoadLimitMm2: stepover * slotCrossSectionMm2(cutter, maxStepdown),
        },
      );
      const peelSafe = enforceTraverseSafety(levelPeel.moves, {
        stock: displayStock,
        cutter,
        clearanceZ,
        materialTopZ: input.materialTopZ,
        stockProven,
        initialTip: lastTip,
      });
      lastTip = peelSafe.lastTip;
      if (lastTip) Object.assign(emitCtx.cursor, lastTip);
      traverseChecked += peelSafe.report.checked;
      traverseRerouted += peelSafe.report.rerouted;
      traverseReroutedHitMaterial += peelSafe.report.reroutedHitMaterial;
      traverseReroutedUnprovable += peelSafe.report.reroutedUnprovable;
      traverseDescentsChecked += peelSafe.report.descentsChecked;
      traverseDescentsFedDown += peelSafe.report.descentsFedDown;
      traverseLiftedForHeadroom += peelSafe.report.liftedForHeadroom;
      minLowTravelGapMm = Math.min(minLowTravelGapMm, peelSafe.report.minLowTravelGapMm);
      worstTraverse = mergeWorstIntrusion(worstTraverse, peelSafe.report);
      for (const move of peelSafe.moves) wallCleanupMoves.add(move);
      appendAll(moves, peelSafe.moves);
      peelMoved = peelSafe.moves.length > 0;
    }
    if (plan.cleanupRings.length > 0) {
      // Board #28: after a level peel the cutter stands at the peel's end, often across the pocket from where the bulk
      // ended. The ring's seam is where it also leaves, so it is picked beside the next cut's entry instead.
      const nextEvent = scheduledEvents[si + 1];
      const firstPass = nextEvent?.kind === 'bulk' ? nextEvent.plan.passes[0] : undefined;
      const nextEntry = firstPass === undefined ? undefined
        : firstPass.type === 'entry' ? firstPass.point
        : firstPass.points[0];
      // Replay the fixed prefix as cut history; only plan the proposed suffix.
      // A small heading shortlist in wallCleanup bounds the number of suffix proofs.
      const publicationPreviews = new Map<string, IrMove[]>();
      let proveSuffix: ReturnType<typeof prepareLinkProofPrefix>;
      let prepared = false;
      let prefix: { moves: IrMove[]; packed: ReturnType<typeof packPath> } | undefined;
      const previewCleanup = (path: IrMove[], following?: IrMove[]): IrMove[] => {
        const localStock = displayStock.clone();
        const proofInput = { cutter, clearanceZ, materialTopZ: input.materialTopZ, stockProven, onTick: progressHeartbeat };
        const current = enforceTraverseSafety(path, { ...proofInput, stock: localStock, initialTip: lastTip });
        let tail = following;
        const next = scheduledEvents[si + 1];
        if (!tail && next?.kind === 'bulk') {
          const entry = emitLevelPasses(next.plan.passes.slice(0, 2), next.plan.z, heights,
            { ...emitCtx, stock: localStock.clone(), cursor: { ...(current.lastTip ?? emitCtx.cursor) },
              pricing: true, onUnenterableEntry: undefined }, next.plan.stockSection);
          const first = entry.findIndex(linkProofMoveCuts);
          tail = first >= 0 ? entry.slice(0, first + 1) : [];
        }
        const after = tail?.length ? enforceTraverseSafety(tail, { ...proofInput, stock: localStock,
          initialTip: current.lastTip }).moves : [];
        const fitted = smoothAdaptiveIr([...current.moves, ...after], tolerance).moves;
        if (!next && !following && fitted.length) {
          const end = fitted.at(-1)!;
          fitted.push({ ...end, z: clearanceZ, t: 'rapid', role: 'rapid' });
        }
        const key = JSON.stringify(fitted);
        const cached = publicationPreviews.get(key);
        if (cached) return cached;
        if (!prefix) { const fittedPrefix = fitCleanupPrefix(moves); prefix = { moves: fittedPrefix, packed: packPath(fittedPrefix) }; }
        cleanupProofSnapshots ??= { initial: snapshotField(initialDisplayStock), retained: snapshotField(retainedSafetyPart) };
        const { initial, retained } = cleanupProofSnapshots;
        const machine = emitCtx.linkMotion ?? { rapidRate: 1000, feedRate: 1000, plungeRate: 300 };
        const job = initial && retained ? { moves: fitted, prefix: prefix.packed,
          stock: initial, retainedPart: retained, cutter, clearanceZ, materialTopZ: input.materialTopZ,
          stockProven, initialTip: null, motion: machine, finishedPart: input.partMesh,
          predecessorReplay: input.predecessorReplay, stockBounds: input.realStockBounds ?? stockBounds } : undefined;
        if (job && !prepared) { proveSuffix = prepareLinkProofPrefix(job, { onTick: progressHeartbeat }, previousCleanupPrefix); previousCleanupPrefix = proveSuffix; prepared = true; }
        const proved = job ? (proveSuffix?.(fitted) ?? runLinkProofJob(job, { onTick: progressHeartbeat })).moves
          : enforceTraverseSafety([...prefix.moves, ...fitted], { ...proofInput, stock: initialDisplayStock.clone(),
            initialTip: null, sharedLinking: { adaptive3d: true, motion: machine, finishedPart: input.partMesh,
              retainedPart: retainedSafetyPart, predecessorReplay: input.predecessorReplay, stockBounds: input.realStockBounds ?? stockBounds } }).moves;
        const published = initial && retained ? prefix.moves.concat(proved) : proved;
        if (publicationPreviews.size === 4) publicationPreviews.delete(publicationPreviews.keys().next().value!);
        publicationPreviews.set(key, published);
        return published;
      };
      const cleanup = planWallCleanup(
        plan.cleanupRings,
        displayStock,
        cutter,
        plan.z,
        lastTip,
        frame.cell * Math.SQRT2 + tolerance,
        millingDirection,
        wallLeadInRadius,
        wallLeadOutRadius,
        Math.max(0.005, Math.min(0.05, tolerance)),
        // WO-1253. The cleanup contour is a FINISHING pass over a rim, and it only
        // stays one where a rim is what stands in front of it. Where the bulk pass
        // could not reach -- the engagementPocket's 6 mm neck against a 4 mm cutter
        // -- the contour met virgin material and ran 10.2 mm at 101.7% of a full
        // slot. Hand the planner the same ruler the published-path gate below uses
        // so it drops what it cannot take instead of ploughing it.
        {
          stockBounds,
          cellSize,
          capFraction: engagementCap,
          onDrop: reason => droppedRegions.add(plan.component, plan.z, adaptiveDropReason(reason)),
          ...(depthPlan[plan.levelIndex].floorOnly ? {
            // Wall cleanup already uses cutter centres; only the 2D engine
            // needs the extra R that compensates its internal inset.
            localRegion: boolean(componentRings(plan.component), offset(floorFaces.get(plan.levelIndex)!,
              floorClearance - toolRadius, { joinType: 'round' }), 'intersect'),
          } : {}),
          // T2 (D3 P06): a straight wall lead wider than the normal cut at the feed floor becomes an arc.
          leadWidthCapMm: depthPlan[plan.levelIndex].floorOnly
            ? Math.min((stepover * cutter.diameter) / LOAD_FEED_FLOOR,
              engagementCap * slotCrossSectionMm2(cutter, maxStepdown) / Math.max(maxStepdown, stockTopZ - plan.z))
            : (stepover * cutter.diameter) / LOAD_FEED_FLOOR,
          // Seam reach: a nearer seam whose straight lead meets no more than the normal cut wins over the lowest rim.
          seamLoadLimitMm2: stepover * slotCrossSectionMm2(cutter, maxStepdown),
          toleranceMm: tolerance,
          returnTiming: input.returnTiming,
          seamTimeBudget, steeringFits,
          ...(stockProven && input.intermediateStepdown !== true ? { previewCleanup } : {}),
          seamMotion: emitCtx.linkMotion ? { rapidRate: emitCtx.linkMotion.rapidRate,
            feedRate: emitCtx.linkMotion.feedRate * LOAD_FEED_FLOOR } : undefined,
          ...(PEEL_CORNERS && !depthPlan[plan.levelIndex].floorOnly ? { peelStepMm: maxStepdown, peelLimitMm2: engagementCap * slotCrossSectionMm2(cutter, maxStepdown) } : {}),
          ...(nextEntry ? { orderToward: { x: nextEntry.x, y: nextEntry.y } } : {}),
          ...(peelMoved && nextEntry !== undefined ? { exitToward: { x: nextEntry.x, y: nextEntry.y } } : {}),
        },
      );
      const cleanupSafe = enforceTraverseSafety(cleanup.moves, {
        stock: displayStock,
        cutter,
        clearanceZ,
        materialTopZ: input.materialTopZ,
        stockProven,
        initialTip: lastTip,
      });
      lastTip = cleanupSafe.lastTip;
      if (lastTip) Object.assign(emitCtx.cursor, lastTip);
      traverseChecked += cleanupSafe.report.checked;
      traverseRerouted += cleanupSafe.report.rerouted;
      traverseReroutedHitMaterial += cleanupSafe.report.reroutedHitMaterial;
      traverseReroutedUnprovable += cleanupSafe.report.reroutedUnprovable;
      traverseDescentsChecked += cleanupSafe.report.descentsChecked;
      traverseDescentsFedDown += cleanupSafe.report.descentsFedDown;
      traverseLiftedForHeadroom += cleanupSafe.report.liftedForHeadroom;
      minLowTravelGapMm = Math.min(minLowTravelGapMm, cleanupSafe.report.minLowTravelGapMm);
      worstTraverse = mergeWorstIntrusion(worstTraverse, cleanupSafe.report);
      for (const move of cleanupSafe.moves) wallCleanupMoves.add(move);
      appendAll(moves, cleanupSafe.moves);
      wallCleanupContours += cleanup.contourCount;
      for (const overload of cleanup.rimOverloads) {
        wallRimOverloadMm += overload.lengthMm;
        wallRimOverloadSpans += 1;
        // eslint-disable-next-line no-console
        console.warn(
          `[wall-rim-overload] ${overload.lengthMm.toFixed(2)} mm of wall contour at `
          + `z=${overload.z.toFixed(3)} near (${overload.x.toFixed(2)}, ${overload.y.toFixed(2)}) `
          + `would sustain ${(overload.peakFraction * 100).toFixed(0)}% of a full slot -- left `
          + `standing for a finishing pass with a tool that fits (WO-1253)`,
        );
      }
    }
    phaseBlocks.push({ kind: 'bulk', start: blockStart, end: moves.length });

    const scheduleFraction = scheduledEvents.length > 0
      ? (si + 1) / scheduledEvents.length
      : 1;
    reportProgress(
      0.72 + 0.06 * scheduleFraction,
      'Emitting stock-aware component schedule',
      scheduleFraction,
      `Node ${si + 1}/${scheduledEvents.length} at Z ${plan.z.toFixed(3)}`,
    );
  }

  if (input.intermediateStepdown === true) {
    roughDiagnostics.terraceEmitted = terraceEmitted;
    roughDiagnostics.terraceSkipped = terraceSkipped;
    roughDiagnostics.terraceConservativeFallbacks = terraceConservativeFallbacks;
    roughDiagnostics.terraceRemovedVolumeMm3 = terraceRemovedVolumeMm3;
    roughDiagnostics.terraceChangedAreaMm2 = terraceChangedAreaMm2;
  }

  roughDiagnostics.plannerCacheHits = levelPlanCache.hits;
  roughDiagnostics.plannerCacheMisses = levelPlanCache.misses;
  roughDiagnostics.plannerUniquePlans = levelPlanCache.uniquePlans;

  const completionError = adaptiveRoughCompletionError(roughDiagnostics, {
    startedFromRetainedStock: input.startFromStock !== undefined,
  });
  if (completionError !== undefined) fail(completionError);

  // Plan/replay against the dense conservative polyline, then compress once.
  // The exact retained-model gate below validates every resulting arc/chord;
  // a fit that bows toward the part is rejected, never published.
  console.log('ADAPTIVE_STAGE ' + JSON.stringify({ event: 'tail', stage: 'published', attemptMs: performance.now() - attemptStartedAt, dense: moves.length }));
  reportProgress(0.80, 'Smoothing toolpath', 0);
  // WO-2169: a full-clear rough straightens its edge-riding passes first (see
  // straightenPassWobble) within STRAIGHTEN_SHARE of the tolerance. Each chord is
  // passed to the fit as a fixed line (the curves either side join it on its
  // heading), so a chord is never bent again and every point stays inside the
  // authored tolerance: the band on a chord, the fit's own share elsewhere. The band
  // no longer shrinks with the fit share (FIT=half left 1/2 and let a 0.05-0.1 mm
  // edge wobble through as S-bends of r 100-1000 mm arcs). The result goes through
  // the same retained-model gate; the raw planner path stays the fallback.
  // The fitter splits at rapids. Cache only completed immutable runs, preserving
  // the same fit boundaries as the final publication pass.
  function fitCleanupPrefix(block: IrMove[]): IrMove[] {
    const out: IrMove[] = [];
    let start = 0;
    // Once a chord changes the replayed prefix, later blocks retain their dense
    // departure heading for return reproof. Cache reuse includes this state.
    let precedingFixed = false;
    for (let end = 1; end <= block.length; end++) {
      if (end < block.length && !(block[end].t === 'rapid' && block[end - 1].t !== 'rapid')) continue;
      const first = block[start], last = block[end - 1];
      const cached = cleanupPrefixFits.get(first);
      const fitted: { moves: IrMove[]; hadChords: boolean } = cached?.length === end - start && cached.last === last && cached.precedingFixed === precedingFixed ? cached
        : smoothForPublish(block.slice(start, end), false, precedingFixed);
      cleanupPrefixFits.set(first, { length: end - start, last, moves: fitted.moves, precedingFixed, hadChords: fitted.hadChords });
      precedingFixed ||= fitted.hadChords;
      appendAll(out, fitted.moves);
      start = end;
    }
    return out;
  }
  function smoothForPublish(block: IrMove[], capture = true, precedingFixed = false) {
    // Evidence hook (pack v4): the dense block exactly as the fit receives it, for off-line fit comparisons.
    const fitCapture = capture ? (globalThis as { __adaptiveFitCapture?: (capture: unknown) => void }).__adaptiveFitCapture : undefined;
    if (!(reachStockEdgeBy > 0)) { fitCapture?.({ moves: block, tolerance, straightened: false }); return { ...smoothAdaptiveIr(block, tolerance), hadChords: false }; }
    const chords = new Set<IrMove>();
    const straightened = straightenPassWobble(block, tolerance * STRAIGHTEN_SHARE, wallCleanupMoves, cutter.diameter, chords);
    fitCapture?.({ moves: straightened, raw: block.length, tolerance, straightened: true });
    const hadChords = chords.size > 0;
    const fitted = smoothAdaptiveIr(straightened, tolerance, undefined, chords, tolerance * (1 - STRAIGHTEN_SHARE), precedingFixed || hadChords);
    return { ...fitted, removedPoints: block.length - fitted.moves.length, hadChords };
  };
  // Smooth each bulk phase independently and keep measured terrace phases raw.
  // No fit may bridge a bulk/terrace boundary or two bulk components separated
  // by a terrace revisit.
  let smoothed = input.intermediateStepdown === true
    ? (() => {
        const phaseMoves: IrMove[] = [];
        let removedPoints = 0;
        let arcCount = 0;
        for (const block of phaseBlocks) {
          const blockMoves = moves.slice(block.start, block.end);
          if (block.kind === 'terrace') {
            appendAll(phaseMoves, blockMoves);
            continue;
          }
          const bulk = smoothForPublish(blockMoves);
          appendAll(phaseMoves, bulk.moves);
          removedPoints += bulk.removedPoints;
          arcCount += bulk.arcCount;
        }
        return {
          moves: phaseMoves,
          removedPoints,
          arcCount,
        };
      })()
    : (() => {
        const fitted = fitCleanupPrefix(moves);
        return { moves: fitted, removedPoints: moves.length - fitted.length, arcCount: fitted.filter(m => m.t === 'arc').length };
      })();
  let publishMoves = smoothed.moves;
  let smoothingSafetyFallback = false;
  let wallCleanupSafetyFallback = false;
  let stockReplayMoves: readonly IrMove[] | undefined;
  const validateMoves = async (candidate: readonly IrMove[]): Promise<void> => {
    try { await assertMovesClearRetainedModel(
      kernel,
      input.mesh,
      cutter,
      candidate,
      Math.min(stockBounds.minZ, floorZ) - cutter.diameter - 1,
      part.coverageMaxTopZ
        ?? part.top.reduce((highest, z) => Math.max(highest, z), Number.NEGATIVE_INFINITY),
      tolerance,
      signal,
      progressHeartbeat,
    );
      // Local floors and pocket outer walls keep their existing validation
      // contract. Prove the new bulk-boss envelope independently
      // through every publication boundary on the route changed here.
      if (addedBulkAxialSkin) await assertMovesClearRetainedModel(
        kernel, input.mesh, cutter, candidate,
        Math.min(stockBounds.minZ, floorZ) - cutter.diameter - 1,
        part.coverageMaxTopZ
          ?? part.top.reduce((highest, z) => Math.max(highest, z), Number.NEGATIVE_INFINITY),
        tolerance, signal, progressHeartbeat,
        { radialMm: radialStockToLeave, axialMm: axialStockToLeave, stockTopZ },
      );
    } catch (error) {
      if (error instanceof RetainedModelCollisionError) error.planningProbeDiameter = retainedSafetyProbeDiameter;
      throw error;
    }
  };

  console.log('ADAPTIVE_STAGE ' + JSON.stringify({ event: 'planned', attempt: progressAttempt + 1,
    probeMm: retainedSafetyProbeDiameter, attemptMs: performance.now() - attemptStartedAt, moves: publishMoves.length,
    predictedMatches, predictedMisses }));
  reportProgress(0.84, 'Validating retained-model clearance', 0);
  try {
    await validateMoves(publishMoves);
  } catch (error) {
    let validationError: unknown = error;
    // A visual smoothing fit is optional; retained-model safety is not. If a
    // fitted arc bows toward an immutable wall or a changing 3D silhouette,
    // keep the original planner path and prove that exact path instead. This
    // prevents a smoothing error from triggering the coarse planning fallback
    // and propagating an oversized boundary through all lower levels.
    if (error instanceof RetainedModelCollisionError && publishMoves !== moves) {
      try {
        await validateMoves(moves);
        publishMoves = moves;
        smoothingSafetyFallback = true;
        validationError = undefined;
      } catch (rawError) {
        validationError = rawError;
      }
    }
    // A sampled wall-contact contour is also optional. Its own motion must
    // clear the immutable model independently; if it does not, remove only
    // that cleanup layer and retain the already-proven bulk path. Never widen
    // the part boundary or allow an inaccurate cleanup to seed lower levels.
    // WO-401: removing the cleanup layer must not leave a DIAGONAL between the
    // last bulk move at depth and whatever followed the layer (C3: (17.9, 21.1,
    // z7) straight to the next region's clearance rapid at (32.8, 23.2, z26),
    // sampled by the gate 0.8 mm into the island top). Where a block was
    // removed, a vertical rapid to the following rapid's height is stitched
    // in; if what follows is not a rapid at or above the tool, the layer
    // cannot be dropped safely and this fallback is skipped.
    const dropWallCleanup = (): IrMove[] | null => {
      const out: IrMove[] = [];
      let gap = false;
      for (const move of moves) {
        if (wallCleanupMoves.has(move)) { gap = true; continue; }
        if (gap && out.length > 0) {
          const prev = out[out.length - 1];
          const sameXy = Math.abs(prev.x - move.x) <= 1e-9 && Math.abs(prev.y - move.y) <= 1e-9;
          if (!sameXy) {
            if (move.t !== 'rapid' || move.z + 1e-9 < prev.z) return null;
            if (move.z > prev.z + 1e-9) out.push({ t: 'rapid', role: 'rapid', x: prev.x, y: prev.y, z: move.z });
          }
        }
        gap = false;
        out.push(move);
      }
      return out;
    };
    const bulkOnlyOrNull = validationError instanceof RetainedModelCollisionError && wallCleanupMoves.size > 0
      ? dropWallCleanup()
      : null;
    if (bulkOnlyOrNull !== null) {
      const bulkOnly = bulkOnlyOrNull;
      const smoothBulk = smoothForPublish(bulkOnly);
      try {
        await validateMoves(smoothBulk.moves);
        smoothed = smoothBulk;
        publishMoves = smoothBulk.moves;
        wallCleanupContours = 0;
        wallCleanupSafetyFallback = true;
        stockReplayMoves = bulkOnly;
        validationError = undefined;
      } catch {
        try {
          await validateMoves(bulkOnly);
          smoothed = { moves: bulkOnly, removedPoints: 0, arcCount: 0 };
          publishMoves = bulkOnly;
          smoothingSafetyFallback = true;
          wallCleanupContours = 0;
          wallCleanupSafetyFallback = true;
          stockReplayMoves = bulkOnly;
          validationError = undefined;
        } catch (bulkError) {
          validationError = bulkError;
        }
      }
    }
    if (validationError instanceof RetainedModelCollisionError) {
      // Preserve the witness that required more model margin, rather than
      // presenting the second plan as if the first boundary had been proved.
      console.warn(`[adaptive-model-refine] ${validationError.message}`);
      // Evidence line for the bench (how often the safety gate re-plans, and what each plan costs).
      console.log('ADAPTIVE_STAGE ' + JSON.stringify({ event: 'safety-retry', attempt: progressAttempt + 1,
        probeMm: retainedSafetyProbeDiameter, attemptMs: performance.now() - attemptStartedAt, witnessMoves: validationError.witness.length }));
      const fullProbe = retainedGeometryFrame.cell * Math.SQRT2 + 2 * tolerance;
      const nextProbe = retainedSafetyProbeDiameter < fullProbe - 1e-9
        ? fullProbe
        : undefined;
      if (nextProbe === undefined) throw validationError;
      reportProgress(0.94, 'Refining retained-model safety', 0,
        `retry ${progressAttempt + 2}`);
      const retryOpts: InternalAdaptiveRoughOpts = {
        ...opts,
        retainedSafetyProbeDiameter: nextProbe,
        progressRuntime,
        progressAttempt: progressAttempt + 1,
      };
      return adaptiveRough(kernel, input, retryOpts);
    }
    if (validationError !== undefined) throw validationError;
  }

  console.log('ADAPTIVE_STAGE ' + JSON.stringify({ event: 'validated', attempt: progressAttempt + 1,
    probeMm: retainedSafetyProbeDiameter, attemptMs: performance.now() - attemptStartedAt }));
  // Final retract: leave the tool at the clearance plane, as every 2D op and
  // every 3D finish (pathbuild, waterline) already does. Without it the path
  // ends at its last cut and the post stops the spindle (tool change, program
  // end) with the tool still at depth. The lift runs straight up the tool's own
  // axis, through the column the cutter already occupies, so it removes no
  // stock and meets nothing the cutter was not already clear of. It is added
  // before the WO-407 re-proof below, so the published-path guard sees it too.
  const finalMove = publishMoves[publishMoves.length - 1];
  if (finalMove !== undefined && finalMove.z < clearanceZ) {
    publishMoves = [...publishMoves, { t: 'rapid', role: 'rapid', x: finalMove.x, y: finalMove.y, z: clearanceZ }];
    smoothed = { ...smoothed, moves: publishMoves };
  }

  // WO-407: the traverse-safety verdict travels with the path that is
  // PUBLISHED. enforceTraverseSafety proved every low link and descent on the
  // dense planner polyline; smoothAdaptiveIr then fits lines/arcs up to
  // tolerance/2 off that polyline (FIT=half, the graded default; tolerance/4
  // only without it), so a shaft proven clear over the polyline's
  // cut can sit over a sub-tolerance sliver the fitted path leaves standing
  // (proofChannel.wo200: the descent at (27.009, 48.133) 16.05 -> 12.05 read
  // 3.95 mm once the arc replay was honest). Run the same guard once more over
  // the published moves on a stock replayed from those same moves (arcs
  // walked): an offending link is rerouted over clearance, an offending
  // descent is fed down from where the field stops vouching, everything else
  // is byte-identical. Whatever it changed is proven against the retained
  // model again before it can ship.
  if (publishMoves.length > 0 && !ONE_PUBLISHED_PROOF) {
    reportProgress(0.95, 'Re-proving traverses on the published path', 0);
    // Evidence hook (tests only): the exact inputs of this re-proof, to time and rebuild it offline.
    (globalThis as { __adaptiveReproofCapture?: (capture: unknown) => void }).__adaptiveReproofCapture?.({
      moves: publishMoves, stock: initialDisplayStock, cutter, clearanceZ, materialTopZ: input.materialTopZ, stockProven });
    tailMark('reproof-published:start');
    const republished = enforceTraverseSafety(publishMoves, {
      onTick: progressHeartbeat,
      stock: initialDisplayStock.clone(),
      cutter,
      clearanceZ,
      materialTopZ: input.materialTopZ,
      stockProven,
      initialTip: null,
    });
    // Only what the re-proof CHANGED is added to the counters (a reroute, a
    // descent fed down, a link lifted for headroom, the worst intrusion it
    // saw); its checks are the same links and descents the level guard already
    // counted once. The smallest air is merged as a minimum: the conservative
    // figure across every judgement, the published path's included.
    traverseRerouted += republished.report.rerouted;
    traverseReroutedHitMaterial += republished.report.reroutedHitMaterial;
    traverseReroutedUnprovable += republished.report.reroutedUnprovable;
    traverseDescentsFedDown += republished.report.descentsFedDown;
    traverseLiftedForHeadroom += republished.report.liftedForHeadroom;
    minLowTravelGapMm = Math.min(minLowTravelGapMm, republished.report.minLowTravelGapMm);
    worstTraverse = mergeWorstIntrusion(worstTraverse, republished.report);
    // WO-1270 (audit fix round): the guard has THREE ways to change the stream
    // now -- a reroute, a fed-down descent, and a headroom lift -- and every
    // one of them is a correction the published path has to keep. The lift is
    // exactly the window the smoothing pass can put a link into (a sub-tolerance
    // sliver under a link the level pass proved with the full headroom), so
    // dropping it here would ship the un-lifted path the console just said was
    // lifted.
    if (
      republished.report.rerouted > 0
      || republished.report.descentsFedDown > 0
      || republished.report.liftedForHeadroom > 0
    ) {
      // eslint-disable-next-line no-console
      console.warn(
        `[traverse-reproof] published path: ${republished.report.rerouted} link(s) rerouted, `
        + `${republished.report.descentsFedDown} descent(s) fed down, `
        + `${republished.report.liftedForHeadroom} link(s) lifted for headroom`
        + (republished.report.worstWitness !== undefined
          ? `; worst ${republished.report.worstIntrusionMm.toFixed(3)} mm at ${republished.report.worstWitness}`
          : '')
        + ' (WO-407)',
      );
      await validateMoves(republished.moves);
      smoothed = { ...smoothed, moves: republished.moves };
      publishMoves = republished.moves;
    }
  }

  if (ADAPTIVE_MOTION_SWITCHES.keepDownLinksSmooth && emitCtx.linkMotion && publishMoves.length > 0) {
    // All producers, including cleanup and level changes, share one final
    // connection contract. Contacting cuts and the original entry tail are retained.
    tailMark('reprove-returns:start');
    publishMoves = reprovePublishedReturns({ onTick: progressHeartbeat, moves: publishMoves, stock: initialDisplayStock,
      cutter, machine: emitCtx.linkMotion, clearanceZ, coverage: returnProofBounds });
    tailMark('final-return-proof:start');
    const finalReturnProof = enforceTraverseSafety(publishMoves, { onTick: progressHeartbeat, stock: initialDisplayStock.clone(),
      cutter, clearanceZ, materialTopZ: input.materialTopZ, stockProven, initialTip: null });
    traverseRerouted += finalReturnProof.report.rerouted;
    traverseReroutedHitMaterial += finalReturnProof.report.reroutedHitMaterial;
    traverseReroutedUnprovable += finalReturnProof.report.reroutedUnprovable;
    traverseDescentsFedDown += finalReturnProof.report.descentsFedDown;
    traverseLiftedForHeadroom += finalReturnProof.report.liftedForHeadroom;
    minLowTravelGapMm = Math.min(minLowTravelGapMm, finalReturnProof.report.minLowTravelGapMm);
    worstTraverse = mergeWorstIntrusion(worstTraverse, finalReturnProof.report);
    publishMoves = finalReturnProof.moves;
    await validateMoves(publishMoves);
    smoothed = { ...smoothed, moves: publishMoves };
  }

  // Owner 11-04 / 11-07 / C10a: the published cutter, feed Links AND rapids
  // share one full-envelope proof. Keep the retained-model gate on every rewrite.
  if(publishMoves.length>0) {
    tailMark('third-proof:start');
    (globalThis as { __adaptiveThirdProofCapture?: (capture: unknown) => void }).__adaptiveThirdProofCapture?.({
      moves: publishMoves, stock: initialDisplayStock, cutter, clearanceZ, materialTopZ: input.materialTopZ, stockProven,
      motion: emitCtx.linkMotion ?? { rapidRate: 1000, feedRate: 1000, plungeRate: 300 }, finishedPart: input.partMesh,
      retainedPart: retainedSafetyPart, predecessorReplay: input.predecessorReplay, stockBounds: input.realStockBounds ?? stockBounds });
    const linkMotion=emitCtx.linkMotion??{rapidRate:1000,feedRate:1000,plungeRate:300};
    const linkStockBounds=input.realStockBounds??stockBounds;
    const retainedSnapshot=LINK_PROOF_BY_LEVEL?snapshotField(retainedSafetyPart):undefined;
    const proofs:LinkProofResult[]=[];
    if(LINK_PROOF_BY_LEVEL&&retainedSnapshot!==undefined&&snapshotField(initialDisplayStock)!==undefined) {
      const bounds=levelBounds(publishMoves);
      const startStock=snapshotField(initialDisplayStock)!;
      const pending:Promise<LinkProofResult>[]=[];
      const atMost=limitedRunner(levelJobsAtOnce(publishMoves.length));
      let done=0;
      reportProgress(0.955,'Proving links on the published path',0);
      for(let k=0;k+1<bounds.length;k++) {
        throwIfAborted(signal);
        const job:LinkProofJob={moves:publishMoves.slice(bounds[k],bounds[k+1]),...(bounds[k]>0?{prefix:packPath(publishMoves,bounds[k])}:{}),stock:startStock,retainedPart:retainedSnapshot,cutter,clearanceZ,
          materialTopZ:input.materialTopZ,stockProven,initialTip:null,motion:linkMotion,
          ...(input.partMesh?{finishedPart:{positions:input.partMesh.positions,indices:input.partMesh.indices}}:{}),
          predecessorReplay:input.predecessorReplay,stockBounds:linkStockBounds};
        const settle=(result:LinkProofResult)=>{reportProgress(0.955,'Proving links on the published path',++done/(bounds.length-1));return result;};
        const inline=()=>runLinkProofJob(job,{onTick:progressHeartbeat,
          onProgress:fraction=>reportProgress(0.955,'Proving links on the published path',(done+fraction)/(bounds.length-1))});
        const prove=plannerPool?.proveLinks?.bind(plannerPool);
        pending.push(prove!==undefined
          ? atMost(()=>prove(job,signal)).catch(error=>{throwIfAborted(signal);console.warn(`[adaptive-planner-pool] proving a level in-line instead: ${String(error)}`);return inline();}).then(settle)
          : Promise.resolve(settle(inline())));
      }
      proofs.push(...await Promise.all(pending));
      console.log('ADAPTIVE_STAGE '+JSON.stringify({event:'link-proof-levels',levels:bounds.length-1,pooled:plannerPool?.proveLinks!==undefined}));
    } else {
      const whole=enforceTraverseSafety(publishMoves,{onTick:progressHeartbeat,stock:initialDisplayStock.clone(),cutter,
        clearanceZ,materialTopZ:input.materialTopZ,stockProven,initialTip:null,
        // The longest stage after planning (tray: 80 s on one core): report as it walks, so the stall
        // watchdog sees a live worker and a real stall still shows.
        onProgress:fraction=>reportProgress(0.955,'Proving links on the published path',fraction),
        sharedLinking:{adaptive3d:true,motion:linkMotion,finishedPart:input.partMesh,retainedPart:retainedSafetyPart,predecessorReplay:input.predecessorReplay,stockBounds:linkStockBounds}});
      proofs.push({moves:whole.moves,report:whole.report});
    }
    publishMoves=proofs.length===1?proofs[0].moves:proofs.flatMap(proof=>proof.moves);
    for(const proof of proofs) {
      traverseRerouted+=proof.report.rerouted;
      traverseReroutedHitMaterial+=proof.report.reroutedHitMaterial;
      traverseReroutedUnprovable+=proof.report.reroutedUnprovable;
      traverseDescentsFedDown+=proof.report.descentsFedDown;
      traverseLiftedForHeadroom+=proof.report.liftedForHeadroom;
      minLowTravelGapMm=Math.min(minLowTravelGapMm,proof.report.minLowTravelGapMm);
      worstTraverse=mergeWorstIntrusion(worstTraverse,proof.report);
    }
    await validateMoves(publishMoves);
    smoothed={...smoothed,moves:publishMoves};
  }

  if (publishMoves.length > 0) {
    tailMark('entry-engagement:start');
    reportProgress(0.96, 'Checking entry engagement', 0);
    const overCapRuns: Array<{ role: string; z: number; x0: number; y0: number; x1: number; y1: number; len: number; max: number }> = [];
    const overCapHits: Array<{ moveIndex: number; lengthMm: number; z: number }> = [];
    // Replay the final path in its real order. Only full bulk planes establish
    // axial slab depths; local floor and midpoint Z values cannot thin them. The
    // terrace moves were measured against live stock before acceptance and are
    // replayed here without being counted a second time.
    const fullLevelSlabDepths = new Map<number, number>();
    const bulkPlanes = new Set(fullLevels);
    let above = stockTopZ;
    for (const z of physicalLevels) {
      fullLevelSlabDepths.set(z, above - z);
      if (bulkPlanes.has(z)) above = z;
    }
    const engagement = measurePathEngagement(
      publishMoves,
      stockBounds,
      cellSize,
      cutter,
      // WO-1233: measure what is actually published after smoothing/safety
      // repair, for either entry mode.
      {
        sampling: 'spatial',
        capFraction: engagementCap,
        ...(input.intermediateStepdown === true || depthPlan.some(level => level.floorOnly)
          ? { slabDepthsByZ: fullLevelSlabDepths }
          : {}),
        // WO-3333: a wall-cleanup contour skimming a rim the upper levels left
        // standing is charged against the rim's own height, not the 1.5 mm slab
        // under it. The Tray's default rough refused on exactly that: a 0.5 mm rim
        // 17.5 mm tall (8% of the cutter) read 96-133% of a slot. A full-width
        // column still reads a full slot; a move with nothing above its slab reads
        // what it always did. Only this gate measures this way -- the planner
        // guards keep their numbers, so no emitted path moves.
        layeredColumns: true,
        // WO-1252. The replay's default starting field is an UNCUT BOX, and for a
        // rest job that is a fiction: the operation runs on what the previous
        // rough left, so charging it for material already gone reads 101% of a
        // full slot -- above the physical maximum, which is the measurement
        // announcing it is not a load figure. Measured on restFromRetainedStock
        // .wo277: 585.7mm of a 726.3mm path over the cap, in one unbroken
        // 124.8mm ride, against 2.5mm / 0.8mm from the field it actually starts
        // on. Now that the interior row REFUSES on this number (below), a
        // diagnostic would kill jobs that are fine.
        //
        // WO-1619 (SH-5): BOTH entry modes now. WO-1252 left side entry on the
        // uncut-box replay, and every second Adaptive 3D after a stock-boundary
        // rough refused on it: the 0.5 mm skin the rough left on the part top read
        // 104.6% of a full slot because the replay charged the path for all the
        // stock around the part that was already gone. The software can cut that
        // skin (rule 11). For every job that is not a rest job `initialDisplayStock`
        // IS `ZDexelField.fromBox(stockBounds, cellSize)`, so no other job moves.
        //
        // `initialDisplayStock` is the starting field cloned at line ~762 before
        // anything carves it; measurePathEngagement clones again for its replay.
        startingStock: initialDisplayStock,
        // Every over-cap window, grouped into runs, so a refusal can be read
        // without re-running the job (WO-409: the planner's own 2D measure and
        // this one must be compared window by window, not by the peak alone).
        // WO-1252: collected for BOTH entry modes. Interior entry can now
        // refuse, and a refusal that names a peak and no locations is one the
        // user cannot act on.
        onOverCap: (h) => {
          overCapHits.push({ moveIndex: h.moveIndex, lengthMm: h.lengthMm, z: h.z });
          const last = overCapRuns[overCapRuns.length - 1];
          if (last && last.role === h.role && Math.abs(last.z - h.z) < 1e-6
            && Math.hypot(last.x1 - h.x, last.y1 - h.y) <= 3) {
            last.x1 = h.x; last.y1 = h.y; last.len += h.lengthMm; last.max = Math.max(last.max, h.fraction);
          } else {
            overCapRuns.push({ role: h.role, z: h.z, x0: h.x, y0: h.y, x1: h.x, y1: h.y, len: h.lengthMm, max: h.fraction });
          }
        },
      },
    );
    // WO-1252, the engagement contract, as TWO refusal rows plus a report row.
    // They are read in this order and each states its own precondition; there is
    // no single condition doing two jobs.
    if (engagement.peakFraction > engagementCap) {
      const entryMode = input.sideEntry ? 'side-entry' : 'interior-entry';
      const lengthDigits = input.sideEntry ? 0 : 1;
      const message =
        `${entryMode} path exceeded the sustained engagement cap: peak ` +
        `${(engagement.peakFraction * 100).toFixed(1)}% of a full slot; ` +
        `${engagement.overCapLengthMm.toFixed(lengthDigits)}mm of ` +
        `${engagement.cuttingLengthMm.toFixed(lengthDigits)}mm cutting path over the ` +
        `${(engagementCap * 100).toFixed(0)}% cap` +
        (engagement.peakAt
          ? ` (worst near X${engagement.peakAt.x.toFixed(1)} Y${engagement.peakAt.y.toFixed(1)} Z${engagement.peakAt.z.toFixed(1)})`
          : '');
      // A refusal the operator cannot act on is half a defect: name WHERE before
      // throwing, capped at 40 runs. Same line either mode has always printed.
      const warnOverCapRuns = (): void => {
        for (const r of overCapRuns.slice(0, 40)) {
          // eslint-disable-next-line no-console
          console.warn(`[${entryMode}] over-cap run: ${r.len.toFixed(1)} mm at up to ${(r.max * 100).toFixed(0)}% role ${r.role} z ${r.z.toFixed(2)} from (${r.x0.toFixed(2)}, ${r.y0.toFixed(2)}) to (${r.x1.toFixed(2)}, ${r.y1.toFixed(2)})`);
        }
      };

      // ROW 2a - SIDE ENTRY. Byte-identical to main: the quantity is the
      // WHOLE-PATH SUM (overCapLengthMm), not the longest run. This row has been
      // landed since WO-131 and is not this order's to move; loosening it to the
      // run would silently let through side-entry jobs that refuse today.
      // Sharp inside tips are fed to fit (Owner 11-13), not a sustained over-engagement.
      const tipMm = overCapTipLengthMm(publishMoves, overCapHits, SIDE_ENTRY_MAX_TRANSIENT_OVER_CAP_MM);
      if (input.sideEntry && engagement.overCapLengthMm - tipMm > SIDE_ENTRY_MAX_TRANSIENT_OVER_CAP_MM) {
        warnOverCapRuns();
        fail(message);
      }

      // ROW 2b - INTERIOR ENTRY. The refusal this order exists to add. The
      // quantity is the longest UNBROKEN over-cap stretch, because that is what
      // endangers a cutter: one long buried ride, not four disjoint corner bites.
      // Measured on this branch, all interior, against the same 2 mm allowance
      // and each from the field its job actually starts on:
      //   10 mm ring, no bounded corridor   sum 331.7 mm   longest run 19.4 mm
      //   roughGateA A.5, real slotting     sum  29.6 mm   longest run 12.5 mm
      //   wo277/wo279, a valid rest job     sum   2.5 mm   longest run  0.8 mm
      // The sum refuses all three; the run refuses the two that are
      // cutter-breaking. The rest job's few millimetres are disjoint corner
      // nibbles across two levels -- the small cutter taking what the big one
      // could not reach, which is what rest machining IS -- and the cutter leaves
      // the material between every pair, so no number of them is a sustained
      // load. That is also what the message has always claimed to measure ("the
      // SUSTAINED engagement cap") and what the constant is named for (a
      // TRANSIENT allowance bounds how long ONE exceedance lasts). The cap (0.75)
      // and the allowance (2 mm) are untouched; only the quantity moved.
      if (!input.sideEntry && engagement.longestOverCapRunMm > SIDE_ENTRY_MAX_TRANSIENT_OVER_CAP_MM) {
        // Re-seamed returns no longer shave the stock before the next cut.
        // If that exposes an over-loaded cutting entry, refine only its depth
        // level under the same physical replay and unchanged 75% / 2 mm gate.
        // Never reintroduce the contacting return or relax the engagement cap.
        const attempts=internalOpts?.engagementRefinement?.attempts ?? 0;
        if (attempts<2) {
          const stepovers=new Map(internalOpts?.engagementRefinement?.stepovers);
          const depths=overCapRuns.filter(run=>run.len>SIDE_ENTRY_MAX_TRANSIENT_OVER_CAP_MM).map(run=>run.z);
          if(!depths.length && engagement.peakAt)depths.push(engagement.peakAt.z);
          for(const depth of depths) stepovers.set(depth,(stepovers.get(depth)??procParams.stepOver)/2);
          if(depths.length) {
            const retryOpts: InternalAdaptiveRoughOpts={
              ...internalOpts,engagementRefinement:{attempts:attempts+1,stepovers},
              progressRuntime,progressAttempt:progressAttempt+1,
            };
            return adaptiveRough(kernel,input,retryOpts);
          }
        }
        warnOverCapRuns();
        fail(message);
      }

      // ROW 1 - report, path still emitted. Interior only, exactly the jobs
      // WO-1233 built it for: side entry within its allowance has always been
      // silent here and this order changes nothing a side-entry job sees. The
      // tail moved with the measurement above - the interior replay now starts
      // from this operation's own stock, so calling it a diagnostic from an uncut
      // box would misdescribe the number the reader is looking at (WO-1252).
      if (!input.sideEntry) {
        // eslint-disable-next-line no-console
        console.warn(`[adaptive-rough] ${message}; replayed from this operation's starting stock`);
        opts?.onNotice?.(`${message}; the path was still generated.`);
      }
    }
  }

  // P1-8 / Owner 2026-11-19: read the published path under Proof's shared
  // short step. Report overloads; planning and the existing gate stay as on main.
  // This replay owns its stock and cannot change the emitted moves. Normal
  // Generate skips it; evidence callers explicitly request this diagnostic.
  if (opts?.diagnostics?.sharedStepLoad === true && publishMoves.length > 0) {
    try {
      const limitMm2 = engagementCap * slotCrossSectionMm2(cutter, maxStepdown);
      let ordinal = 0, bulkSteps = 0;
      const overloads: string[] = [];
      const load = measurePathLoad(publishMoves, stockBounds, cellSize, cutter, {
        startingStock: initialDisplayStock,
        onStep: step => {
          ordinal++;
          if (!isBulkLoadStep(step, publishMoves)) return;
          bulkSteps++;
          if (step.areaMm2 > limitMm2) overloads.push(
            `#${ordinal} moves ${step.start.move}-${step.end.move} +${(step.areaMm2 - limitMm2).toFixed(6)} mm2`);
        },
      });
      console.warn(`[adaptive-load] ${overloads.length}/${bulkSteps} bulk steps above ${limitMm2.toFixed(6)} mm2; `
        + `${LOAD_STEP_MM} mm steps, stock cell ${load.cellMm} mm; `
        + (overloads.length ? overloads.join('; ') + '; ' : '') + 'path published');
    } catch (error) {
      // A measurement failure cannot add a Generate refusal (Owner 2026-11-19).
      console.warn(`[adaptive-load] shared-step replay unavailable: ${error instanceof Error ? error.message : String(error)}; path published`);
    }
  }

  opts?.onDiagnostics?.({ adaptiveRough: roughDiagnostics });

  // Chunk C3: the fully-carved stock field is otherwise discarded on return.
  // Hand it over exactly once (auxiliary to the IR) so the worker can mesh it
  // for the viewport carved-stock preview. Its z-dexel walls are cell-
  // staircased (true tri-dexel wall fidelity deferred, D-003).
  let publishedStock = displayStock;
  if (wallCleanupSafetyFallback) {
    // The rejected cleanup was already replayed into displayStock while it was
    // being evaluated. Rebuild from the operation's real input stock so the
    // simulation can never show removal that the published path will not make.
    publishedStock = initialDisplayStock.clone();
    replayMovesIntoStock(publishedStock, cutter, stockReplayMoves ?? publishMoves, null);
  }
  if (wallCleanupSafetyFallback) {
    for (const plan of scheduledComponents) {
      if (plan.cleanupRings.length > 0 || plan.peelRings.length > 0) {
        droppedRegions.add(plan.component, plan.z, adaptiveDropReason('wall-safety'));
      }
    }
  }
  droppedRegions.report(publishedStock, opts?.onNotice ?? console.warn);
  tailMark('finalize-stock:start');
  reportProgress(0.98, 'Finalizing carved stock', 0);
  opts?.onCarvedStock?.(publishedStock);
  if (opts?.onProgress) {
    const now = performance.now();
    if (progressRuntime.phase) {
      progressRuntime.phaseTimes.set(
        progressRuntime.phase,
        (progressRuntime.phaseTimes.get(progressRuntime.phase) ?? 0)
          + (now - progressRuntime.phaseStartedAt),
      );
    }
    progressRuntime.lastFraction = 1;
    opts.onProgress(1, {
      phase: 'Complete',
      phaseFraction: 1,
      elapsedMs: now - progressRuntime.startedAt,
      phaseElapsedMs: 0,
      attempt: progressAttempt + 1,
      ...(longestProgressPhase(progressRuntime)
        ? { longestPhase: longestProgressPhase(progressRuntime)! }
        : {}),
    });
  }

  publishedStockObserver?.(initialDisplayStock.clone(), cutter, publishMoves);
  return {
    moves: publishMoves,
    meta: {
      strategyId: 'adaptive_rough_zlevel',
      cutterId: cutterIdOf(cutter),
      params: {
        stepover,
        millingDirection: selectedMillingDirection,
        spindleRotation,
        wallLeadInRadius,
        wallLeadOutRadius,
        loopbackFilletPct,
        integralWallFollow,
        integralWallFollowLengthFactor,
        outsideEntry: input.sideEntry === true,
        outsideEntryCount: publishMoves.filter((move) => move.role === 'lead_in').length,
        maxStepdown,
        tolerance,
        helixDiameter,
        helixAngleDeg,
        radialStockToLeave,
        axialStockToLeave,
        // WO-316: the EFFECTIVE reach after the toolRadius clamp, not the raw
        // input -- so a caller can see whether its request was honoured as-is
        // or bounded.
        reachStockEdgeBy,
        cellSize,
        floorZ,
        levelCount: levels.length,
        ...(smoothWallRings ? { wallRingsFromModel, wallRingsTraced } : {}),
        ...(input.intermediateStepdown === true
          ? {
              intermediateStepdown: true,
              fullLevelCount: fullLevels.length,
              intermediateLevelCount: intermediateLevels.size,
              intermediateCandidateCount: plannedTerraces.length,
              intermediateEmittedCount: terraceEmitted,
              intermediateSkippedCount: terraceSkipped,
              intermediateConservativeFallbackCount: terraceConservativeFallbacks,
              intermediateRemovedVolumeMm3: terraceRemovedVolumeMm3,
              intermediateChangedAreaMm2: terraceChangedAreaMm2,
            }
          : {}),
        plannerCacheHits: levelPlanCache.hits,
        plannerCacheMisses: levelPlanCache.misses,
        plannerUniquePlans: levelPlanCache.uniquePlans,
        retainedWallProbeDiameter: retainedSafetyProbeDiameter ?? 0,
        smoothingRemovedPoints: smoothed.removedPoints,
        smoothingArcCount: smoothed.arcCount,
        smoothingSafetyFallback,
        wallCleanupSafetyFallback,
        wallContactCellSize: wallContactFrame.cell,
        wallCleanupContours,
        // WO-1253: wall left standing rather than ploughed, so a caller can show the
        // operator what this operation deliberately did not cut. Absent when nothing
        // was surrendered, so a clean job's params are unchanged.
        ...(wallRimOverloadSpans > 0
          ? { wallRimOverloadMm, wallRimOverloadSpans }
          : {}),
        // WO-096: the traverse-safety verdict travels with the path it describes.
        stockProven,
        // WO-277: so does the provenance of the stock it was planned against --
        // present only for a rest pass, so a from-the-box path is unchanged.
        ...(input.startFromStock !== undefined ? { startedFromRetainedStock: true } : {}),
        traverseChecked,
        traverseRerouted,
        traverseReroutedHitMaterial,
        traverseReroutedUnprovable,
        traverseDescentsChecked,
        traverseDescentsFedDown,
        // WO-1270: the headroom rule, visible on the path it governed.
        traverseLiftedForHeadroom,
        ...(Number.isFinite(minLowTravelGapMm) ? { minLowTravelGapMm } : {}),
        ...(Number.isFinite(worstTraverse.worstIntrusionMm)
          ? { worstTraverseIntrusionMm: worstTraverse.worstIntrusionMm }
          : {}),
        ...(worstTraverse.worstWitness !== undefined
          ? { worstTraverseWitness: worstTraverse.worstWitness }
          : {}),
      },
    },
  };
}
