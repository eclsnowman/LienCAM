import { adaptive3dSetting } from '../../kernel/ops/adaptive/mode';
import { returnSideGapMm, splitReturnGap } from '../../lib/cam/adaptiveClearing2d/engine/boundaryReturn';
// cam3d rough: map ONE Z-level's AdaptivePass stream onto ToolpathIR moves.
//
// The 3D rougher differs from the 2D engine's own emit (engine/emit.ts) in one
// structural way: the 2D engine computes the plan-view path ONCE and its emit
// re-bores that same path at every depth level. We instead recompute a fresh
// cut region PER LEVEL (rest-between-levels), so this emitter is called once per
// level with THAT level's passes at THAT level's single cutting depth `z`.
// There is no internal depth loop here.
//
// PASS -> IR MAPPING (roles are load-bearing: feedrate-by-role is resolved by a
// later op-layer chunk, so f is left UNDEFINED here but the role MUST be right
// -- feedback_ac_feedrate_by_role):
//   entry (helix)  -> first: feedZ; later: remaining-stock top -> z       role 'ramp'
//   entry (plunge) -> first: feedZ; later: remaining-stock top -> z       role 'plunge'
//   entry (side)   -> rapid over and down at the fully-clear pt, then feed laterally
//                     to the bounded engage pt with role 'lead_in'
//   cut            -> feed polyline at z                                 role 'cut'
//   wallfollow     -> feed polyline at z                                 role 'cut'
//   finish         -> feed polyline at z                                 role 'finish'
//   link jumpType 1-> keep-down stepover feed prev-end -> points[1] at z role 'stepover'
//   link jumpType 2-> stock-proven low link or guarded clearance reroute role 'rapid'/'ramp'/'plunge'
//                     (helixDescent -> helix ramp; else straight plunge when the live
//                     stock proves the shaft clear; else the planner's fallbackHelix;
//                     else refuse loudly -- WO-400)
//   loopback       -> proved non-cutting travel; no contacting cutting fallback
//                     (WO-462: NOT role 'rapid' -- a feed move with a rapid role has no
//                      resolvable rate and the IR boundary refuses it, rightly)
//
// LINKING BETWEEN REGIONS/LEVELS: Feed Height owns the first material entry.
// Later entries use the carved-stock field to approach just above remaining
// material, while the downstream traverse guard proves each low corridor and
// reroutes an unproven one over Clearance Height. The cursor is carried across
// level calls through EmitContext.cursor.
//
// DETERMINISM (D-006): the helix uses a deterministic angle and fixed samples
// per turn, so identical inputs give a byte-identical move list.

import type { AdaptivePass, EnginePt as Pt } from './engineEntry';
import { MIN_DESCENT_HELIX_RADIUS } from '../../lib/cam/adaptiveClearing2d/engine/processFeature';
import { entryFallback, entrySkipMessage, zigzagEntry } from '../../kernel/notices/entryReport';
import { ENTRY_CLEARANCE_MM, resolveFloorHopMm } from '../../lib/cam/moves';
import { formatStraightPlungeRefusal, NonCuttingReturnRefusal, type PlungeRefusalWhere } from './entryRefusal';
import type { CutterSpec } from '../kernel/types';
import type { IrMove, IrMoveRole } from '../ir/types';
import { area, type Ring } from '../geom2d';
import { engagementAt, maxTraverseIntrusion, plungeUncutFraction, sweepProfile, type ZDexelField } from '../stock';
import { cutterDiskIntersectsRegion } from './cutRegion';
import { replayMovesIntoStock, type ToolTipPosition } from './replayStock';
import { LOW_TRAVEL_HEADROOM_MM, TRAVERSE_INTRUSION_TOLERANCE_MM } from './traverseSafety';
import type { AdaptiveMillingDirection } from '../../lib/cam/types';
import { emittedLinkTimeMs, planNonCuttingLink, ADAPTIVE_MOTION_SWITCHES, type LinkMotionFacts } from '../../lib/cam/operationManifest';
import { planFrontierReturn, returnEdgeIsCovered, type ReturnProofBounds } from './returnLink';
import { SIDE_RESEED_CLEAR_UNCUT_MAX } from '../../lib/cam/adaptiveClearing2d/engine/entryPolicy';

/** Fixed helix sampling: 24 straight segments per revolution (D-006 determinism). */
// Pack v4, opt-in until graded on the tray: a side re-entry proven clear at depth crosses at depth (see emitSideEntry).
const SIDE_REENTRY_STAY_DOWN = adaptive3dSetting('SIDE_REENTRY') === 'staydown';
const HELIX_SEGMENTS_PER_TURN = 24;
/** Back-compatible angle for callers and saved operations that omit it. */
const DEFAULT_HELIX_ANGLE_DEG = 10;
/** Ride the tool-centre circle this far inside the nominal radius (matches engine emit). */
const HELIX_EDGE_BACKOFF = 0.01;
/** Safety cap so a tiny radius / big depth cannot explode the helix point count. */
const MAX_HELIX_POINTS = 5000;
/**
 * Small positive air gap above the highest remaining material under an entry
 * sweep: where a FEED ramp or plunge begins. A feed hand-off standoff, like
 * DESCENT_STANDOFF_MM -- NOT the height a rapid travels at. Lateral travel below
 * the clearance plane keeps LOW_TRAVEL_HEADROOM_MM (WO-1270), and this constant
 * must never set that height again.
 */
const STOCK_AWARE_RAMP_CLEARANCE_MM = 0.05;

/**
 * WO-3028 switch (WO-3019 items 4-5, Mission Control card A). OFF: a later
 * helix or plunge entry starts above the highest column whose CELL the cutter
 * disk overlaps anywhere on the helix ring (WO-1178's hover reading). On a
 * square stock that reading catches the uncut corner cells left at the stock
 * top beside the ring, so the box's level-3 helixes start at Z45.05 although
 * the material under the tool was cleared to Z39: 35.6 of each 53.6 mm ramp
 * feeds through air. ON:
 *  - the ramp starts above the material the cutter really meets sweeping the
 *    ring, read the way the field carves and the traverse guard proves (a
 *    column counts when its centre is under the cutter disk). The rapid down to
 *    that height is still proven downstream (enforceTraverseSafety
 *    descendSafely), so a rapid never occupies material;
 *  - a helix or plunge entry whose descent meets nothing and whose passes, up to
 *    the next entry, remove nothing from the live stock is dropped with them
 *    (the cylinder's 16 empty end visits).
 * Side (outside-in) entries are not touched. ON since WO-3050 (the operator approved the
 * before/after 2026-10-21 4:51 PM CT); turning it back off is this one line.
 */
export const ADAPTIVE_ENTRY_POLICY: { entriesAtMaterial: boolean } = {
  entriesAtMaterial: true,
};
/** WO-3028: removed volume at or below this (mm^3) is "the pass removes nothing". */
const EMPTY_VISIT_VOLUME_MM3 = 1e-3;
/**
 * WO-3328: the planner's own bound on a re-seed roll-in's clear disk (the share of the
 * cutter disk at C its cleared belief may leave uncut). The emitter holds the motion it
 * actually emitted to the same bound when no stock section or live stock can prove C.
 */
// The engine seam supplies the exact planner policy value; no local copy.
/** WO-3328: sample grid of the swept-disk proof -- this many cells per cutter radius. */
const SWEPT_PROOF_CELLS_PER_RADIUS = 10;

/** Exact distance between the segment a-b and the axis-aligned square [x0,x1]x[y0,y1]:
 *  0 when they meet; otherwise the nearest pair is a vertex of one against the other. */
function segmentToSquareDistance(
  a: Pt, b: Pt, x0: number, y0: number, x1: number, y1: number,
): number {
  const pointToSegment = (px: number, py: number): number => {
    const ex = b.x - a.x, ey = b.y - a.y;
    const l2 = ex * ex + ey * ey;
    let t = l2 > 0 ? ((px - a.x) * ex + (py - a.y) * ey) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return Math.hypot(px - (a.x + ex * t), py - (a.y + ey * t));
  };
  const pointToSquare = (px: number, py: number): number => {
    const dx = px < x0 ? x0 - px : px > x1 ? px - x1 : 0;
    const dy = py < y0 ? y0 - py : py > y1 ? py - y1 : 0;
    return Math.hypot(dx, dy);
  };
  // An endpoint inside the square, or the segment crossing a square edge, means contact.
  if (pointToSquare(a.x, a.y) === 0 || pointToSquare(b.x, b.y) === 0) return 0;
  const crosses = (px: number, py: number, qx: number, qy: number): boolean => {
    const d1 = (b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x);
    const d2 = (b.x - a.x) * (qy - a.y) - (b.y - a.y) * (qx - a.x);
    const d3 = (qx - px) * (a.y - py) - (qy - py) * (a.x - px);
    const d4 = (qx - px) * (b.y - py) - (qy - py) * (b.x - px);
    return d1 * d2 < 0 && d3 * d4 < 0;
  };
  if (crosses(x0, y0, x1, y0) || crosses(x1, y0, x1, y1) || crosses(x1, y1, x0, y1) || crosses(x0, y1, x0, y0)) return 0;
  return Math.min(
    pointToSegment(x0, y0), pointToSegment(x1, y0), pointToSegment(x1, y1), pointToSegment(x0, y1),
    pointToSquare(a.x, a.y), pointToSquare(b.x, b.y),
  );
}

/**
 * WO-1178: highest tool-tip contact Z under the horizontal tool-centre segment a-b, judging
 * every column by the SQUARE its material occupies. A column counts when the cutter disk
 * strictly overlaps that square; the cutter then touches the column's top at
 * `top - height(r)` where r is the nearest distance (the conservative choice for a ball).
 * Undefined when no column lies under the sweep.
 */
function highestCellContactAlong(
  field: ZDexelField,
  cutter: CutterSpec,
  a: Pt,
  b: Pt,
): number | undefined {
  const prof = sweepProfile(cutter);
  const R = prof.radius;
  const { nx, ny, cell, originX, originY, top, bottom } = field;
  const half = cell / 2;
  const lo = (v: number, origin: number): number => Math.max(0, Math.floor((v - origin) / cell) - 1);
  const hi = (v: number, origin: number, n: number): number => Math.min(n - 1, Math.ceil((v - origin) / cell) + 1);
  const i0 = lo(Math.min(a.x, b.x) - R, originX), i1 = hi(Math.max(a.x, b.x) + R, originX, nx);
  const j0 = lo(Math.min(a.y, b.y) - R, originY), j1 = hi(Math.max(a.y, b.y) + R, originY, ny);
  let highest = Number.NEGATIVE_INFINITY;
  for (let j = j0; j <= j1; j++) {
    const cy = originY + (j + 0.5) * cell;
    for (let i = i0; i <= i1; i++) {
      const c = j * nx + i;
      if (!(top[c] > bottom[c])) continue; // empty column
      const cx = originX + (i + 0.5) * cell;
      const d = segmentToSquareDistance(a, b, cx - half, cy - half, cx + half, cy + half);
      if (!(d < R)) continue;
      const heightAboveTip = prof.kind === 'ball' ? R - Math.sqrt(Math.max(0, R * R - d * d)) : 0;
      const contactTipZ = top[c] - heightAboveTip;
      if (contactTipZ > highest) highest = contactTipZ;
    }
  }
  return Number.isFinite(highest) ? highest : undefined;
}
/**
 * A straight plunge may proceed when at most this fraction of the CUTTER FACE
 * still stands above the plunge floor (Operator ruling 2026-08-19: measure a sliver as a
 * share of the cutter face, not by its height, so a rounding-sized skin at the
 * disk edge never blocks a sensible move; 5% as the starting point, tune
 * later). Never less than ONE grid cell, because on a coarse field a single
 * cell can be a large share of a small cutter's face. FreeCAD's Adaptive, the
 * reference engine, does not check the re-plunge at all and trusts the walker's
 * bounded bite (a few percent of the face); our planner's own 5% cap was set
 * just above that bite. Above the allowance the planner's fallback helix (or a
 * loud refusal) takes over.
 */
const DEFAULT_PLUNGE_UNCUT_ALLOWANCE = 0.05;
/**
 * WO-409 part 2: a keep-down link (jumpType 1, role 'stepover') is a feed move at
 * depth that the planner believes runs through cleared stock. Its belief is a
 * polygon model; the live carved field is the authority here (as for landings,
 * WO-400). Where the link would remove more than this fraction of a full slot -
 * fresh volume per mm over the slot cross-section at the standing depth - it is
 * taken as PECKED BITES instead: advance at most KEEP_DOWN_BITE_MM, retreat
 * through the groove just cut, advance to the next bite, the last bite running
 * on to the link end. Every 2 mm window of the published path then holds at most
 * one bite of fresh material, so the side-entry gate's 75% cap is met by
 * construction, on the same line the planner chose. Measured on Full_Suite "3D
 * Rough 2": the lobe-neck nibble (0.5 mm arcs joined by 0.9 mm keep-down links
 * that ploughed 75-81%, 1.3 mm per level, four levels) was the last refusal.
 */
const KEEP_DOWN_PECK_FRACTION = 0.5;
const KEEP_DOWN_BITE_MM = 0.75;
const EPS = 1e-9;

export interface EmitHeights {
  /** Safe traverse level: rapid-overs between regions/levels run at this z. */
  clearanceZ: number;
  /** Lift-and-replunge level for jumpType-2 links (above the level's uncut stock). */
  retractZ: number;
  /** Lowest legal rapid-descent endpoint; entry motion below it is feed motion. */
  feedZ: number;
}

/** Observation only: actual fed returns against production stock, independent of IR role. */
export interface NonCuttingReturnObservation {
  stock: ZDexelField; cutter: CutterSpec; from: {x:number;y:number;z:number}; moves: IrMove[]
}
let nonCuttingReturnObserver: ((event: NonCuttingReturnObservation) => void) | null = null;
export function setNonCuttingReturnObserver(observer: typeof nonCuttingReturnObserver): void {
  nonCuttingReturnObserver = observer;
}

export interface EmitContext {
  /** Target-machine facts used by the shared stock-proved link planner. */
  linkMotion?: LinkMotionFacts;
  returnProofBounds?: ReturnProofBounds;
  /** Candidate timing is not execution evidence. */
  pricing?: true;
  /** Existing operation linking height, shared with the 2D emitter. */
  floorHopMm?: number;
  /** Direction transformed to the engine's clockwise-spindle convention. */
  millingDirection?: AdaptiveMillingDirection;
  /** Helix descent angle from horizontal, degrees. Defaults to 10. */
  helixAngleDeg?: number;
  /**
   * Below this entry-helix radius (mm) a "helix" degenerates into a wobbling
   * plunge, so it is emitted as a straight plunge instead. Default
   * MIN_DESCENT_HELIX_RADIUS (0.2), the planner's own floor - one source.
   */
  minHelixRadius?: number;
  /** Cutter radius used to prove a side-entry descent's swept disk is clear. */
  toolRadius?: number;
  /**
   * Live carved stock at the start of this level. When both this and `cutter`
   * are present, later entries rapid through the proven-clear shaft and ramp
   * only through the material that still remains above this level.
   */
  stock?: ZDexelField;
  cutter?: CutterSpec;
  /** False disables low re-entry even when a field is present. */
  stockProven?: boolean;
  /**
   * Straight-plunge allowance: the share of the cutter face that may still
   * stand above the plunge floor. Default DEFAULT_PLUNGE_UNCUT_ALLOWANCE (5%),
   * never less than one field cell.
   */
  plungeUncutAllowance?: number;
  /**
   * Running tool position carried across level calls. Mutated in place as moves
   * are emitted so the caller can pass the SAME object to the next level's emit
   * (the next level's first entry retracts from wherever this level ended).
   * Initialize to { x: NaN, y: NaN, z: clearanceZ } before the first level so
   * the first entry emits its rapid-over as the toolpath's first move.
   */
  cursor: { x: number; y: number; z: number };
  /** Entries whose complete tool-centre region cannot fit the unchanged helix floor.
   * Only a failed live-stock descent proof can skip one; valid shafts still enter. */
  entriesWithoutHelixRoom?: ReadonlySet<AdaptivePass>;
  onUnenterableEntry?: (entry: Extract<AdaptivePass, { type: 'entry' }>, z: number) => void;
  /** WO-3028: overrides ADAPTIVE_ENTRY_POLICY.entriesAtMaterial for this call. */
  entriesAtMaterial?: boolean;
}

/**
 * Map one level's ordered AdaptivePass stream to IR moves at cutting depth `z`.
 * Appends to and returns a fresh IrMove[]; advances ctx.cursor in place. Feeds
 * (f) are intentionally left undefined -- roles carry the intent and the op
 * layer resolves feedrate-by-role later.
 */
export function emitLevelPasses(
  passes: readonly AdaptivePass[],
  z: number,
  heights: EmitHeights,
  ctx: EmitContext,
  // Optional stock cross-section at this z (geom2d Ring[], outers +area). A
  // 'side' entry needs either this 2D fallback or the stronger live 3D stock
  // proof carried by ctx. Absent for the interior-helix path (byte-identical).
  stockSection?: readonly Ring[],
): IrMove[] {
  const { clearanceZ, retractZ, feedZ } = heights;
  if (![clearanceZ, retractZ, feedZ, z].every(Number.isFinite)) {
    throw new Error('emitLevelPasses: clearanceZ, retractZ, feedZ, and cutting z must be finite.');
  }
  if (clearanceZ < retractZ || retractZ < feedZ || feedZ < z) {
    throw new Error(
      `emitLevelPasses: heights must satisfy clearanceZ >= retractZ >= feedZ >= cutting z; ` +
        `got ${clearanceZ}, ${retractZ}, ${feedZ}, ${z}.`,
    );
  }
  const minHelixR = ctx.minHelixRadius ?? MIN_DESCENT_HELIX_RADIUS;
  const helixDirection = ctx.millingDirection === 'conventional' ? -1 : 1;
  const helixAngleDeg = ctx.helixAngleDeg ?? DEFAULT_HELIX_ANGLE_DEG;
  if (!Number.isFinite(helixAngleDeg) || helixAngleDeg < 0.5 || helixAngleDeg > 30) {
    throw new Error(`emitLevelPasses: helixAngleDeg must be in [0.5, 30], got ${helixAngleDeg}.`);
  }
  const helixRampTan = Math.tan((helixAngleDeg * Math.PI) / 180);
  const cur = ctx.cursor;
  const moves: IrMove[] = [];
  const resumedLeads = new Map<number,number>();
  // WO-3328: every tool-centre segment this call has already run AT the cutting depth
  // (x0, y0, x1, y1; a point is a zero-length segment). A cutter at depth z empties its
  // whole column above z, so these are the physical proof of a re-seed roll-in's clear
  // point when neither a stock section nor the live stock can give one.
  const sweptAtZ: number[] = [];
  const canUseStockAwareEntry =
    ctx.stockProven === true && ctx.stock !== undefined && ctx.cutter !== undefined;
  // Same-level re-entries may legitimately descend inside the ORIGINAL stock
  // after earlier passes have cleared that location. Replay emitted cutting
  // moves into a private clone so each side-entry proof sees the stock that
  // physically exists at that exact point in the operation.
  const entryProofStock = canUseStockAwareEntry ? ctx.stock!.clone() : undefined;
  let entryProofTip: ToolTipPosition | null = Number.isFinite(cur.x)
    ? { x: cur.x, y: cur.y, z: cur.z }
    : null;

  /**
   * Highest tool-tip contact Z under a cutter-center polyline. This is the
   * remaining-stock authority for entry length only; it never defines a part
   * wall or changes the XY cutting boundary.
   */
  const highestContactAlong = (points: readonly Pt[], targetZ: number): number | undefined => {
    const proofStock = entryProofStock ?? ctx.stock;
    if (ctx.stockProven !== true || !proofStock || !ctx.cutter || points.length === 0) {
      return undefined;
    }
    // WO-1178: judge every column by its CELL, not its centre. maxTraverseIntrusion tests a
    // column only when its centre lies within the cutter radius of the tool-centre segment,
    // so a column whose centre stands just past the radius is skipped even though the cell
    // it stands for (the square the dexel's material really occupies) reaches under the
    // cutter. A hover height read that way can pass an island corner by microns under the
    // real cutter: restWiring.wo279's control op planned a rapid at contact + 0.05 that
    // grazed the island corner 1.497 mm from a 1.5 mm cutter, the exact retained-model gate
    // refused it, and the whole operation ended in error. Here a column counts when the
    // cutter disk OVERLAPS its square, strictly: a cutter that exactly fits a one-tool slot
    // touches the walls' cells without overlapping them. Where the carving's own
    // centre-sampled removal left a rim column standing that the cutter's disk does overlap
    // (the two corner cells at the end of an exact-fit slot), that column counts too: the
    // field's material is the field's word, and the hover reads it conservatively rather
    // than relying on the exact gate to catch the difference afterwards.
    let highest = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      const contact = highestCellContactAlong(proofStock, ctx.cutter, a, b);
      if (contact !== undefined) highest = Math.max(highest, contact);
    }
    return Number.isFinite(highest) ? highest : targetZ;
  };

  const entriesAtMaterial = (ctx.entriesAtMaterial ?? ADAPTIVE_ENTRY_POLICY.entriesAtMaterial)
    && canUseStockAwareEntry;

  /**
   * WO-3028: highest tool-tip contact Z of the material the cutter really meets
   * sweeping the closed polyline at `targetZ` -- a column counts when its centre
   * lies under the cutter disk, the same reading the field's removal, the
   * traverse guard and the stick's replay use (maxTraverseIntrusion). `targetZ`
   * when nothing stands above it.
   */
  const highestSweptContactAlong = (points: readonly Pt[], targetZ: number): number => {
    const proofStock = entryProofStock!;
    let highest = targetZ;
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      const hit = maxTraverseIntrusion(proofStock, { x0: a.x, y0: a.y, z0: targetZ, x1: b.x, y1: b.y, z1: targetZ }, ctx.cutter!);
      if (hit.columnsTested > 0 && Number.isFinite(hit.contactTipZ)) highest = Math.max(highest, hit.contactTipZ);
    }
    return highest;
  };

  /** Sample points of the helix ring (or the single plunge point) at `center`. */
  const entryRing = (center: Pt, radius: number): Pt[] => {
    const r = Math.max(radius - HELIX_EDGE_BACKOFF, radius * 0.5);
    const points: Pt[] = [];
    const samples = radius > 0 ? HELIX_SEGMENTS_PER_TURN : 1;
    for (let k = 0; k < samples; k++) {
      const fi = (2 * Math.PI * k) / samples;
      points.push({ x: center.x + r * Math.cos(fi), y: center.y + r * Math.sin(fi) });
    }
    return points;
  };

  /**
   * WO-3028: true when the region entry at passes[at] would visit nothing -- its
   * descent meets no material above the level and every pass up to the next
   * entry removes nothing from the live stock. Read-only; judged against the
   * stock as it stands when the entry is reached.
   */
  const entryVisitsNothing = (at: number): boolean => {
    const entry = passes[at] as Extract<AdaptivePass, { type: 'entry' }>;
    const proofStock = entryProofStock!;
    const cutter = ctx.cutter!;
    const helixRadius = entry.mode === 'helix' && entry.radius >= minHelixR ? entry.radius : 0;
    if (highestSweptContactAlong(entryRing(entry.point, helixRadius), z) > z + EPS) return false;
    let px = entry.point.x;
    let py = entry.point.y;
    let removed = 0;
    const along = (pts: readonly Pt[]): void => {
      for (const p of pts) {
        const L = Math.hypot(p.x - px, p.y - py);
        if (L > 1e-9) removed += engagementAt(proofStock, { x0: px, y0: py, z0: z, x1: p.x, y1: p.y, z1: z }, cutter) * L;
        px = p.x;
        py = p.y;
      }
    };
    for (let k = at + 1; k < passes.length; k++) {
      const pass = passes[k];
      if (pass.type === 'entry') break;
      if (pass.type === 'link') {
        const b = pass.points[1];
        if (pass.jumpType === 1) along([b]);
        else {
          // A lifted link lands by its own descent: that descent must meet nothing too.
          const landing = pass.helixDescent && pass.helixDescent.radius >= minHelixR
            ? entryRing(pass.helixDescent.center, pass.helixDescent.radius) : entryRing(b, 0);
          if (highestSweptContactAlong(landing, z) > z + EPS) return false;
          px = b.x;
          py = b.y;
        }
      } else along(pass.points);
      if (removed > EMPTY_VISIT_VOLUME_MM3) return false;
    }
    return removed <= EMPTY_VISIT_VOLUME_MM3;
  };

  const stockAwareRampStart = (
    center: Pt,
    radius: number,
    targetZ: number,
    firstEntry: boolean,
  ): number => {
    // WO-3083: the first entry starts ENTRY_CLEARANCE_MM above the stock it meets (the one
    // entry rule, src/lib/cam/moves) instead of at Feed Height; once the tool has a real
    // position, the carved stock is the re-entry authority at its own small clearance.
    const points = entryRing(center, radius);
    const contact = entriesAtMaterial
      ? highestSweptContactAlong(points, targetZ)
      : highestContactAlong(points, targetZ);
    if (contact === undefined) return feedZ;
    const clearance = firstEntry ? ENTRY_CLEARANCE_MM : STOCK_AWARE_RAMP_CLEARANCE_MM;
    return Math.max(targetZ, feedZ > contact ? Math.min(feedZ, contact + clearance) : contact + clearance);
  };

  /**
   * Lowest stock-proven height for moving from the carried tool position to a
   * new entry point. This is deliberately separate from the entry descent:
   * first move over the already-carved component at the current/local height,
   * then descend at the entry. Combining XY travel with the descent makes the
   * traverse guard judge the whole connector at the deeper Z and needlessly
   * reroute a same-pocket stepdown over Clearance Height.
   *
   * WO-1270: the connector is a RAPID across whatever the field says stands under
   * it, so it keeps LOW_TRAVEL_HEADROOM_MM of air (the one number that rules low
   * travel; the traverse-safety pass enforces it and would lift anything lower).
   * Only the clearance plane caps it: a corridor can prove material right up to
   * the feed height, and a connector clamped to the feed height would then be
   * lifted again downstream, spending a move to reach the height it should have
   * been authored at.
   */
  const stockAwareConnectorHeight = (target: Pt, targetZ: number): number => {
    if (!canUseStockAwareEntry || !Number.isFinite(cur.x) || !Number.isFinite(cur.y)) {
      return clearanceZ;
    }
    const contact = highestContactAlong([
      { x: cur.x, y: cur.y },
      target,
    ], targetZ);
    if (contact === undefined) return clearanceZ;
    return Math.max(targetZ, Math.min(clearanceZ, contact + LOW_TRAVEL_HEADROOM_MM));
  };

  /** Move laterally at a proven local height, never diagonally down into an entry. */
  const moveToEntryAt = (target: Pt, minimumZ: number): void => {
    const approachZ = Math.max(minimumZ, stockAwareConnectorHeight(target, z));
    retractTo(approachZ);
    push('rapid', target.x, target.y, cur.z, 'rapid');
  };

  const plungeAllowance = ctx.plungeUncutAllowance ?? DEFAULT_PLUNGE_UNCUT_ALLOWANCE;
  if (!Number.isFinite(plungeAllowance) || plungeAllowance < 0 || plungeAllowance > 1) {
    throw new Error(`emitLevelPasses: plungeUncutAllowance must be in [0, 1], got ${plungeAllowance}.`);
  }
  /**
   * What a straight plunge at `center` would meet, read from the live proof stock
   * (this level's emitted moves replayed on top of the field the level started
   * with). Undefined when there is no live stock to ask -- the descent is then
   * the planner's word alone. `allowed` applies the cutter-face allowance: at
   * most `plungeAllowance` of the face, and never less than one cell, may still
   * stand above the floor.
   */
  const straightDescentVerdict = (
    center: Pt,
    targetZ: number,
  ): { allowed: boolean; fraction: number; uncutColumns: number; columns: number; contact: number } | undefined => {
    if (!canUseStockAwareEntry) return undefined;
    const proofStock = entryProofStock ?? ctx.stock!;
    const read = plungeUncutFraction(proofStock, center.x, center.y, targetZ, ctx.cutter!);
    const allowed = read.uncutColumns <= 1 || read.fraction <= plungeAllowance;
    return {
      allowed,
      fraction: read.fraction,
      uncutColumns: read.uncutColumns,
      columns: read.columns,
      contact: read.highestContactTipZ,
    };
  };
  const straightDescentIsClear = (center: Pt, targetZ: number): boolean => {
    const verdict = straightDescentVerdict(center, targetZ);
    return verdict !== undefined && verdict.uncutColumns === 0;
  };
  const assertStraightDescentIsClear = (center: Pt, targetZ: number, where: PlungeRefusalWhere): void => {
    const verdict = straightDescentVerdict(center, targetZ);
    if (verdict !== undefined && !verdict.allowed) {
      throw new Error(formatStraightPlungeRefusal({
        x: center.x,
        y: center.y,
        fromZ: verdict.contact,
        toZ: targetZ,
        fraction: verdict.fraction,
        uncutColumns: verdict.uncutColumns,
        columns: verdict.columns,
        allowance: plungeAllowance,
        where,
      }));
    }
  };

  let emittingReturn = false;
  let returnOpenedEntry = false;
  const push = (t: 'rapid' | 'feed', x: number, y: number, zz: number, role: IrMoveRole, f?: number, preserveLinkGeometry?: true): void => {
    // Zero-length suppression (matches pathbuild): a move that does not change
    // position emits nothing, so byte-identical inputs stay byte-identical.
    if (cur.x === x && cur.y === y && cur.z === zz) return;
    // WO-3472: classify against the same live replay used for entry proof.
    // A zero-volume sweep leaves that replay identical; real bites keep Stepover.
    // Do not infer air from the planner's connection name or a clearance tolerance.
    const priorRole = role;
    if ((role === 'stepover' || (emittingReturn && role === 'cut')) && entryProofStock && ctx.cutter && Number.isFinite(cur.x)
      && engagementAt(entryProofStock, {
        x0: cur.x, y0: cur.y, z0: cur.z, x1: x, y1: y, z1: zz,
      }, ctx.cutter) === 0) role = 'link';
    const move: IrMove = { t, x, y, z: zz, role, ...(f!==undefined?{f}:{}), ...(preserveLinkGeometry?{preserveLinkGeometry}:{}) };
    if (role === 'link' && priorRole === 'cut') move.motionRole = 'cut';
    moves.push(move);
    if (Math.abs(zz - z) <= EPS) {
      const fromDepth = Number.isFinite(cur.x) && Number.isFinite(cur.y) && Math.abs(cur.z - z) <= EPS;
      sweptAtZ.push(fromDepth ? cur.x : x, fromDepth ? cur.y : y, x, y);
    }
    if (entryProofStock && ctx.cutter) {
      entryProofTip = replayMovesIntoStock(entryProofStock, ctx.cutter, [move], entryProofTip);
    }
    cur.x = x;
    cur.y = y;
    cur.z = zz;
  };

  /** A jumpType-1 link: plain keep-down feed, or pecked bites when the live stock
   *  says it would plough (see KEEP_DOWN_PECK_FRACTION). */
  const emitKeepDownLink = (b: Pt): void => {
    const ax = cur.x;
    const ay = cur.y;
    const L = Math.hypot(b.x - ax, b.y - ay);
    if (!canUseStockAwareEntry || !(L > 1e-6) || !Number.isFinite(ax)) {
      push('feed', b.x, b.y, z, 'stepover');
      return;
    }
    const proofStock = entryProofStock!;
    const cutter = ctx.cutter!;
    const freshPerMm = engagementAt(proofStock, { x0: ax, y0: ay, z0: z, x1: b.x, y1: b.y, z1: z }, cutter);
    const standing = plungeUncutFraction(proofStock, b.x, b.y, z, cutter).highestContactTipZ;
    const depth = Number.isFinite(standing) ? standing - z : 0;
    const fraction = depth > 1e-6 ? freshPerMm / (cutter.diameter * depth) : 0;
    if (!(fraction > KEEP_DOWN_PECK_FRACTION)) {
      push('feed', b.x, b.y, z, 'stepover');
      return;
    }
    const n = Math.ceil(L / KEEP_DOWN_BITE_MM);
    const ux = (b.x - ax) / L;
    const uy = (b.y - ay) / L;
    for (let k = 1; k < n; k++) {
      push('feed', ax + ux * KEEP_DOWN_BITE_MM * k, ay + uy * KEEP_DOWN_BITE_MM * k, z, 'stepover');
      push('feed', ax, ay, z, 'stepover');
    }
    push('feed', b.x, b.y, z, 'stepover');
    // eslint-disable-next-line no-console
    console.warn(
      `[keep-down] link (${ax.toFixed(2)}, ${ay.toFixed(2)}) -> (${b.x.toFixed(2)}, ${b.y.toFixed(2)}) at z=${z.toFixed(2)} ` +
      `would plough ${(fraction * 100).toFixed(0)}% of a full slot by the live stock -- taken in ${n} pecked bite(s) of <= ${KEEP_DOWN_BITE_MM} mm (WO-409)`,
    );
  };

  /** Retract the tool straight up to `level` if it currently sits below it. */
  const retractTo = (level: number): void => {
    if (Number.isFinite(cur.z) && cur.z < level - EPS && Number.isFinite(cur.x)) {
      push('rapid', cur.x, cur.y, level, 'rapid');
    }
  };

  /**
   * Dense-polyline helix ramp descending from `zStart` down to `zEnd`, centred
   * at `c`, opening radius `radius`. The caller positions at the spiral start
   * on Feed Height; this helper emits only feed moves below that boundary.
   */
  const helixSweep = (radius: number, zStart: number, zEnd: number): number => {
    const r = Math.max(radius - HELIX_EDGE_BACKOFF, radius * 0.5);
    const depthPerTurn = 2 * Math.PI * r * helixRampTan;
    return depthPerTurn > EPS ? ((zStart - zEnd) / depthPerTurn) * 2 * Math.PI : 2 * Math.PI;
  };
  /**
   * Spec E3 (tangent entries): the at-depth turn of a helix ends where the cut
   * leaves the opened disk. The helix keeps its length and pitch; only its start
   * bearing turns so that its last point sits on the bearing of `exit` (the first
   * point the tool feeds to after the ramp). No exit, or an exit at the centre:
   * the historical start bearing 0.
   */
  const helixStartAngle = (c: Pt, radius: number, zStart: number, zEnd: number, exit?: Pt): number => {
    if (!exit || !(zStart > zEnd + EPS) || Math.hypot(exit.x - c.x, exit.y - c.y) < 1e-6) return 0;
    const end = Math.atan2(exit.y - c.y, exit.x - c.x);
    return end - helixDirection * (helixSweep(radius, zStart, zEnd) + 2 * Math.PI);
  };
  const helixStartPoint = (c: Pt, radius: number, angle: number): Pt => {
    const r = Math.max(radius - HELIX_EDGE_BACKOFF, radius * 0.5);
    return angle === 0 ? { x: c.x + r, y: c.y } : { x: c.x + r * Math.cos(angle), y: c.y + r * Math.sin(angle) };
  };
  const emitHelix = (c: Pt, radius: number, zStart: number, zEnd: number, role: IrMoveRole, startAngle = 0): void => {
    const r = Math.max(radius - HELIX_EDGE_BACKOFF, radius * 0.5);
    const totalDepth = zStart - zEnd;
    const totalAngle = helixSweep(radius, zStart, zEnd);
    const angStep = (2 * Math.PI) / HELIX_SEGMENTS_PER_TURN;
    const nSeg = Math.max(HELIX_SEGMENTS_PER_TURN, Math.ceil(totalAngle / angStep - EPS));
    const cleanupSegs = HELIX_SEGMENTS_PER_TURN;
    if (nSeg + cleanupSegs > MAX_HELIX_POINTS) {
      throw new Error(
        `emitLevelPasses: helix requires ${nSeg + cleanupSegs} points, above the ` +
          `${MAX_HELIX_POINTS}-point safety limit; ` +
          `increase the helix angle or diameter, or reduce the descent depth.`,
      );
    }

    // Spiral down; k = nSeg lands exactly on (zEnd, angle totalAngle).
    for (let k = 1; k <= nSeg; k++) {
      const fi = startAngle + helixDirection * (totalAngle * k) / nSeg;
      const x = c.x + r * Math.cos(fi);
      const y = c.y + r * Math.sin(fi);
      const zz = zStart - (totalDepth * k) / nSeg;
      push('feed', x, y, zz, role);
    }
    // A descending helix reaches zEnd at only ONE angular point; everything
    // else inside its footprint is still a spiral ramp standing up to one
    // turn's depth proud of the level floor. MANDATORY, not an option:
    //
    //  - the 2D planner has no Z. It credits the whole opened disk (radius
    //    r + toolRadius, since r <= toolRadius puts the cutter over the
    //    centre) into `cleared`, and later offers points inside it -- the
    //    helix centre included -- as proven-clear descent shafts. That claim
    //    is only true once the disk is physically AT zEnd, so the at-depth
    //    turn is what makes the planner's model honest. Without it the live
    //    stock replay rightly refuses the descent (the uploaded tall-stock
    //    bore refused a plunge at its own helix centre, 12.813 -> 12.000);
    //  - the leftover ramp would otherwise survive into the next level and
    //    double that level's local depth of cut;
    //  - the next lateral move would flatten the sloped floor as an axial
    //    cut, which reads as excessive radial engagement.
    //
    // One full turn at zEnd sweeps the complete opened disk, so all three go
    // away together.
    for (let k = 1; k <= cleanupSegs; k++) {
      const fi = startAngle + helixDirection * (totalAngle + (2 * Math.PI * k) / cleanupSegs);
      push('feed', c.x + r * Math.cos(fi), c.y + r * Math.sin(fi), zEnd, role);
    }
  };

  const emitPolyline = (pts: readonly Pt[], role: IrMoveRole, t: 'rapid' | 'feed'): void => {
    for (const p of pts) push(t, p.x, p.y, z, role);
  };

  const emitFrontierReturn = (end: Pt): boolean => {
    if (!ctx.linkMotion || !entryProofStock || !ctx.cutter || !canUseStockAwareEntry
      || !Number.isFinite(cur.x) || Math.abs(cur.z-z)>EPS) return false;
    const to={...end,z};
    if(maxTraverseIntrusion(entryProofStock,{x0:end.x,y0:end.y,z0:z,x1:end.x,y1:end.y,z1:z},{...ctx.cutter,diameter:ctx.cutter.diameter+2*entryProofStock.cell*Math.SQRT1_2})
      .intrusionMm>TRAVERSE_INTRUSION_TOLERANCE_MM) return false;
    const hop=Math.min(Math.max(resolveFloorHopMm(ctx),LOW_TRAVEL_HEADROOM_MM),clearanceZ-z);
    const gap=returnSideGapMm(ctx);
    const hit=maxTraverseIntrusion(entryProofStock,{x0:cur.x,y0:cur.y,z0:z,x1:end.x,y1:end.y,z1:z},
      {...ctx.cutter,diameter:ctx.cutter.diameter+2*(gap+entryProofStock.cell*Math.SQRT1_2)});
    const flightZ=Math.min(clearanceZ,Math.max(z+hop,Math.max(Number.isFinite(hit.contactTipZ)?hit.contactTipZ+LOW_TRAVEL_HEADROOM_MM:z+hop,
      !returnEdgeIsCovered({...cur},{...end,z},ctx.cutter.diameter/2+gap+entryProofStock.cell*Math.SQRT1_2,ctx.returnProofBounds)
        ?ctx.returnProofBounds!.materialTopZ+LOW_TRAVEL_HEADROOM_MM:-Infinity)));
    const route=planFrontierReturn({from:{...cur},to,stock:entryProofStock,cutter:ctx.cutter,
      hop,gap,clearanceZ,retractZ:flightZ,machine:ctx.linkMotion,coverage:ctx.returnProofBounds,smooth:ADAPTIVE_MOTION_SWITCHES.keepDownLinksSmooth});
    if(!route)return false;
    for(const move of route)push(move.t==='rapid'?'rapid':'feed',move.x,move.y,move.z,move.role!,move.f,true);
    return true;
  };

  // One existing WO-400 fitting entry, shared by planned lifts and returns
  // whose polygon-clear landing the live stock cannot certify.
  const emitHelixLanding = (b: Pt,helix:{center:Pt;radius:number}): void => {
  const r = Math.max(
    helix.radius - HELIX_EDGE_BACKOFF,
    helix.radius * 0.5,
  );
  const rampStartZ = stockAwareRampStart(
    helix.center,
    helix.radius,
    z,
    false,
  );
  const startAngle = helixStartAngle(helix.center, helix.radius, rampStartZ, z, b);
  const entryPoint = startAngle === 0 ? { x: helix.center.x + r, y: helix.center.y }
    : helixStartPoint(helix.center, helix.radius, startAngle);
  if (canUseStockAwareEntry) {
    moveToEntryAt(entryPoint, rampStartZ);
  } else {
    retractTo(retractZ);
    push('rapid', entryPoint.x, entryPoint.y, retractZ, 'rapid');
  }
  push('rapid', entryPoint.x, entryPoint.y, rampStartZ, 'rapid');
  if (rampStartZ > z + EPS) {
    emitHelix(helix.center, helix.radius, rampStartZ, z, 'ramp', startAngle);
  } else {
    push('rapid', entryPoint.x, entryPoint.y, z, 'rapid');
  }
  // Short at-depth lead from the helix bottom to the pass start, inside
  // (or, from a corner bisector, at most 0.42 radius past) the disk the
  // helix just opened -- bounded by the planner's construction.
  push('feed', b.x, b.y, z, 'ramp');
  };

  /** Promote only a live-stock-proven, full-width clear return. The shared floor-hop
   * geometry retains every boundary vertex. A contacting return must route clear or
   * be refused; the traverse guard independently verifies every emitted rapid. */
  const emitClearReturn = (pts: readonly Pt[]): boolean => {
    if (!canUseStockAwareEntry || !entryProofStock || !ctx.cutter || pts.length < 2
      || Math.abs(cur.z-z)>EPS || Math.hypot(cur.x-pts[0].x,cur.y-pts[0].y)>1e-6) return false;
    const configuredHop = resolveFloorHopMm(ctx);
    const contacting=pts.some((point,i)=>i>0 && (!returnEdgeIsCovered({...pts[i-1],z},{...point,z},ctx.cutter!.diameter/2,ctx.returnProofBounds) || maxTraverseIntrusion(entryProofStock,
      {x0:pts[i-1].x,y0:pts[i-1].y,z0:z,x1:point.x,y1:point.y,z1:z},ctx.cutter!).intrusionMm>TRAVERSE_INTRUSION_TOLERANCE_MM));
    // Explicit zero preserves a genuinely clear fed return. It never grants
    // permission to consume stock on a loopback.
    if (configuredHop === 0 && !contacting) {
      if(!ctx.linkMotion)return false;
      // A separately assembled return need not have traversed the upstream
      // timing ladder. Preserve the approved zero-hop feed only when its full
      // emitted price meets the same flight comparison. Keep these proved
      // vertices through fitting, just like the raised return.
      const end=pts[pts.length-1],gap=returnSideGapMm(ctx);
      const hit=maxTraverseIntrusion(entryProofStock,{x0:cur.x,y0:cur.y,z0:z,x1:end.x,y1:end.y,z1:z},
        {...ctx.cutter,diameter:ctx.cutter.diameter+2*(gap+entryProofStock.cell*Math.SQRT1_2)});
      const flightZ=Math.min(clearanceZ,Math.max(z+LOW_TRAVEL_HEADROOM_MM,
        Math.max(Number.isFinite(hit.contactTipZ)?hit.contactTipZ+LOW_TRAVEL_HEADROOM_MM:z+LOW_TRAVEL_HEADROOM_MM,
          !returnEdgeIsCovered({...cur},{...end,z},ctx.cutter.diameter/2+gap+entryProofStock.cell*Math.SQRT1_2,ctx.returnProofBounds)
            ?ctx.returnProofBounds!.materialTopZ+LOW_TRAVEL_HEADROOM_MM:-Infinity)));
      const flight: IrMove[]=[{...cur,z:flightZ,t:'rapid',role:'rapid'},
        {...end,z:flightZ,t:'rapid',role:'rapid'},{...end,z,t:'rapid',role:'rapid'}];
      const fed: IrMove[]=pts.slice(1).map(p=>({...p,z,t:'feed',role:'link'}));
      // Link classification requires exact zero removal, not merely the
      // traverse intrusion tolerance. Prove against the frozen prefix.
      const zeroRemoval=fed.every((move,i)=>{
        const a=i?fed[i-1]:cur;
        return engagementAt(entryProofStock,{x0:a.x,y0:a.y,z0:a.z,x1:move.x,y1:move.y,z1:move.z},ctx.cutter!)===0;
      });
      if(zeroRemoval && emittedLinkTimeMs({...cur},fed,ctx.linkMotion)<=emittedLinkTimeMs({...cur},flight,ctx.linkMotion)*1.1) {
        for(const move of fed)push('feed',move.x,move.y,move.z,'link',undefined,true);
        return true;
      }
    }
    if (ctx.linkMotion && emitFrontierReturn(pts[pts.length-1])) return true;
    const hop = Math.max(0, Math.min(Math.max(configuredHop, LOW_TRAVEL_HEADROOM_MM), clearanceZ-z));
    const endPose=pts[pts.length-1];
    if(!returnEdgeIsCovered({...endPose,z},{...endPose,z},ctx.cutter.diameter/2,ctx.returnProofBounds) || maxTraverseIntrusion(entryProofStock,{x0:endPose.x,y0:endPose.y,z0:z,x1:endPose.x,y1:endPose.y,z1:z},{...ctx.cutter,diameter:ctx.cutter.diameter+2*entryProofStock.cell*Math.SQRT1_2})
      .intrusionMm>TRAVERSE_INTRUSION_TOLERANCE_MM)throw new NonCuttingReturnRefusal();
    const gap = returnSideGapMm(ctx);
    const sharp=ADAPTIVE_MOTION_SWITCHES.keepDownLinksSmooth && pts.some((p,i)=>{
      if(!i||i===pts.length-1)return false;
      const a=pts[i-1],b=pts[i+1],ux=p.x-a.x,uy=p.y-a.y,vx=b.x-p.x,vy=b.y-p.y;
      return ux*vx+uy*vy < -1e-9*Math.hypot(ux,uy)*Math.hypot(vx,vy);
    });
    // The shared planner has already offered priced, proved low routes. With
    // machine facts, a rejected route must take the stock-proved flight; the
    // old floor-feed split cannot bypass its time/geometry decision.
    const split = ctx.linkMotion || sharp || contacting ? null : splitReturnGap(pts,gap,route => route.every((point,i) => i===0 ||
      (returnEdgeIsCovered({...route[i-1],z:z+hop},{...point,z:z+hop},ctx.cutter!.diameter/2+gap+entryProofStock.cell*Math.SQRT1_2,ctx.returnProofBounds) && maxTraverseIntrusion(entryProofStock,{x0:route[i-1].x,y0:route[i-1].y,z0:z+hop,
        x1:point.x,y1:point.y,z1:z+hop},
        {...ctx.cutter!,diameter:ctx.cutter!.diameter+2*(gap+entryProofStock.cell*Math.SQRT1_2)}).intrusionMm<=TRAVERSE_INTRUSION_TOLERANCE_MM)));
    if(!split) {
      // No full-gap corridor: use the stock-aware retract rather than a wall-skimming return.
      const end=pts[pts.length-1];
      const hit=maxTraverseIntrusion(entryProofStock,{x0:cur.x,y0:cur.y,z0:z,x1:end.x,y1:end.y,z1:z},
        {...ctx.cutter,diameter:ctx.cutter.diameter+2*(gap+entryProofStock.cell*Math.SQRT1_2)});
      const travelZ=Math.min(clearanceZ,Math.max(z+hop,Math.max(Number.isFinite(hit.contactTipZ)?hit.contactTipZ+LOW_TRAVEL_HEADROOM_MM:z+hop,
      !returnEdgeIsCovered({...cur},{...end,z},ctx.cutter.diameter/2+gap+entryProofStock.cell*Math.SQRT1_2,ctx.returnProofBounds)
        ?ctx.returnProofBounds!.materialTopZ+LOW_TRAVEL_HEADROOM_MM:-Infinity)));
      if (ctx.linkMotion) {
        const retract: IrMove[] = [
          { ...cur, z: travelZ, t: 'rapid', role: 'rapid' },
          { ...end, z: travelZ, t: 'rapid', role: 'rapid' },
          { ...end, z, t: 'rapid', role: 'rapid' },
        ];
        const result = planNonCuttingLink({
          from: { ...cur }, to: { ...end, z }, cutter: ctx.cutter, stock: entryProofStock,
          retract, retractTravelCount: 3, clearanceZ, minimumTravelZ:travelZ, machine: ctx.linkMotion,
        });
        const proposed=[...result.moves,...retract.slice(result.resumeEntryAt)];
        const covered=proposed.every((move,i)=>{
          const a=i?proposed[i-1]:cur;
          const lateral=a.x!==move.x||a.y!==move.y;
          return returnEdgeIsCovered(a,move,ctx.cutter!.diameter/2
            +(lateral&&move.t==='rapid'?gap+entryProofStock.cell*Math.SQRT1_2:0),ctx.returnProofBounds);
        });
        // The shared graph may find a path outside a clipped field. Unknown
        // surrounding stock cannot certify that path; retain the proved flight.
        for (const move of covered?proposed:retract) {
          push(move.t === 'rapid' ? 'rapid' : 'feed', move.x, move.y, move.z, move.role!,move.f,true);
        }
        return true;
      }
      retractTo(travelZ);
      push('rapid',end.x,end.y,travelZ,'rapid');
      push('rapid',end.x,end.y,z,'rapid');
      return true;
    }
    // The traverse guard requires this headroom along the whole lateral rapid.
    // A blended descent below it on each short final facet produces repeated
    // guard lift/land pairs. Raise once, hold the proved height, then land once.
    const candidate: IrMove[] = [
      {...cur,z:z+hop,t:'rapid',role:'rapid'},
      ...split.prefix.slice(1).map(point=>({...point,z:z+hop,t:'feed' as const,role:'link' as const})),
      {...split.rapid[0],z:z+hop,t:'rapid',role:'rapid'},
      ...split.rapid.slice(1).map(point=>({...point,z:z+hop,t:'rapid' as const,role:'rapid' as const})),
      ...split.suffix.slice(1).map(point=>({...point,z:z+hop,t:'feed' as const,role:'link' as const})),
      {...pts[pts.length-1],z,t:'rapid',role:'rapid'},
    ];
    let previous={...cur};
    for(const move of candidate) {
      if(!returnEdgeIsCovered(previous,move,ctx.cutter.diameter/2+(move.t==='rapid'&&(move.x!==previous.x||move.y!==previous.y)?gap+entryProofStock.cell*Math.SQRT1_2:0),ctx.returnProofBounds) || maxTraverseIntrusion(entryProofStock,{x0:previous.x,y0:previous.y,z0:previous.z,
        x1:move.x,y1:move.y,z1:move.z},ctx.cutter).intrusionMm>TRAVERSE_INTRUSION_TOLERANCE_MM)return false;
      previous=move;
    }
    for(const move of candidate)push(move.t==='rapid'?'rapid':'feed',move.x,move.y,move.z,move.role!,move.f,true);
    return true;
  };

  const emitLoopback = (pts: readonly Pt[], role: 'stepover'|'cut' = 'stepover',fallbackHelix?:{center:Pt;radius:number}): void => {
    if(canUseStockAwareEntry && Number.isFinite(cur.x) && Math.abs(cur.z-z)<=EPS && pts[0]
      && Math.hypot(cur.x-pts[0].x,cur.y-pts[0].y)>1e-6)pts=[{x:cur.x,y:cur.y},...pts];
    if (ctx.linkMotion && (!canUseStockAwareEntry || !Number.isFinite(cur.x) || Math.abs(cur.z-z)>EPS
      || !pts[0])) throw new NonCuttingReturnRefusal();
    try {
      if (emitClearReturn(pts)) return;
    } catch(error) {
      if(!(error instanceof NonCuttingReturnRefusal)||!fallbackHelix||fallbackHelix.radius<minHelixR)throw error;
      const end=pts.at(-1);
      if(!end)throw error;
      // Refuse the contacting return. Use the producer's independently fitting
      // entry instead, without consuming any part of the rejected return path.
      emittingReturn=false;returnOpenedEntry=true;
      emitHelixLanding(end,fallbackHelix);
      return;
    }
    // OBSERVE the bound, do not merely trust it (ADR-0003). A cutting-role move is not
    // re-proved by the traverse guard, and the planner's proof is a POLYGON belief; the
    // live carved field is the authority here, exactly as it is for landings (WO-400)
    // and keep-down links (WO-409). Measure what the ride actually meets and name the
    // worst window when it exceeds the keep-down link's own plough fraction.
    let worstFraction = 0;
    let worstAt: Pt | null = null;
    for (const p of pts) {
      if (canUseStockAwareEntry && Number.isFinite(cur.x) && Number.isFinite(cur.y)) {
        const cutter = ctx.cutter!;
        const proofStock = entryProofStock!;
        const L = Math.hypot(p.x - cur.x, p.y - cur.y);
        if (L > 1e-6) {
          const freshPerMm = engagementAt(
            proofStock,
            { x0: cur.x, y0: cur.y, z0: z, x1: p.x, y1: p.y, z1: z },
            cutter,
          );
          const standing = plungeUncutFraction(proofStock, p.x, p.y, z, cutter).highestContactTipZ;
          const depth = Number.isFinite(standing) ? standing - z : 0;
          const fraction = depth > 1e-6 ? freshPerMm / (cutter.diameter * depth) : 0;
          if (fraction > worstFraction) {
            worstFraction = fraction;
            worstAt = p;
          }
        }
      }
      push('feed', p.x, p.y, z, role);
    }
    if (worstFraction > KEEP_DOWN_PECK_FRACTION && worstAt) {
      // eslint-disable-next-line no-console
      console.warn(
        `[loopback] ride at z=${z.toFixed(2)} meets ${(worstFraction * 100).toFixed(0)}% of a ` +
        `full slot by the live stock near (${worstAt.x.toFixed(2)}, ${worstAt.y.toFixed(2)}) -- ` +
        `above the ${(KEEP_DOWN_PECK_FRACTION * 100).toFixed(0)}% keep-down plough fraction, so the ` +
        `planner's one-engage-band-bite traverse bound and the live field disagree here (WO-462); ` +
        `posted at the cutting feed via role 'stepover', never as a rapid`,
      );
    }
  };

  /**
   * WO-3328: share of the cutter disk at `c` (radius `R`) that this call's own motion at
   * the cutting depth has NOT swept, read on a grid of R / SWEPT_PROOF_CELLS_PER_RADIUS.
   * A grid point counts as swept when some emitted segment at depth passes within R of it.
   */
  const unsweptDiskFraction = (c: Pt, R: number): number => {
    const near: number[] = [];
    for (let k = 0; k < sweptAtZ.length; k += 4) {
      const x0 = sweptAtZ[k], y0 = sweptAtZ[k + 1], x1 = sweptAtZ[k + 2], y1 = sweptAtZ[k + 3];
      if (Math.max(x0, x1) < c.x - 2 * R || Math.min(x0, x1) > c.x + 2 * R) continue;
      if (Math.max(y0, y1) < c.y - 2 * R || Math.min(y0, y1) > c.y + 2 * R) continue;
      near.push(x0, y0, x1, y1);
    }
    const n = SWEPT_PROOF_CELLS_PER_RADIUS;
    const h = R / n;
    let total = 0;
    let unswept = 0;
    for (let i = -n; i <= n; i++) {
      for (let j = -n; j <= n; j++) {
        if (Math.hypot(i * h, j * h) > R + EPS) continue;
        total++;
        const px = c.x + i * h;
        const py = c.y + j * h;
        let swept = false;
        for (let k = 0; k < near.length && !swept; k += 4) {
          const ax = near[k], ay = near[k + 1];
          const ex = near[k + 2] - ax, ey = near[k + 3] - ay;
          const l2 = ex * ex + ey * ey;
          let t = l2 > 0 ? ((px - ax) * ex + (py - ay) * ey) / l2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          swept = Math.hypot(px - (ax + ex * t), py - (ay + ey * t)) <= R + EPS;
        }
        if (!swept) unswept++;
      }
    }
    return total > 0 ? unswept / total : 1;
  };

  /**
   * Emit a 'side' (outside-in) entry. The engine supplies both the fully-clear point C
   * on preEngage and the bounded grazing point P. Retract, rapid over C, descend at C,
   * then feed laterally C -> P so engageProtrusion is consumed by the cutter side.
   *
   * FAIL LOUD (ADR-0003): prove the whole cutter disk at C is clear of the stock section.
   * A centre-only point-membership check cannot express that physical invariant.
   */
  const emitSideEntry = (pass: Extract<AdaptivePass, { type: 'entry' }>): void => {
    // (1) Fail loud only when no proof source exists. A bounded lateral
    // reseed can be planned after this Z section is already empty; in the 3D
    // strategy the replayed live stock is the physical authority in that case.
    // WO-3328: an interior operation on a field the strategy could not prove
    // (stockProven false) has neither, yet the planner still rolls a helix-less
    // leftover in from the cleared side (WO-409, WO-1178). Its clear disk lies in
    // ground this call's own motion swept at this depth, and that motion is the
    // proof. An outside-in opening whose section was never wired descends in air
    // nothing swept, so it still fails loud here.
    const hasLiveStockProof = entryProofStock !== undefined && ctx.cutter !== undefined;
    const hasStockSection = stockSection !== undefined && stockSection.length > 0;
    const sweptProof = !hasStockSection && !hasLiveStockProof
      && pass.clearPoint !== undefined
      && ctx.toolRadius !== undefined && Number.isFinite(ctx.toolRadius) && ctx.toolRadius > 0
      && unsweptDiskFraction(pass.clearPoint, ctx.toolRadius) <= SIDE_RESEED_CLEAR_UNCUT_MAX;
    if (!hasStockSection && !hasLiveStockProof && !sweptProof) {
      throw new Error(
        `emitLevelPasses: 'side' entry at z=${z} has no stock section (wiring bug, ADR-0003).`,
      );
    }
    if (stockSection && stockSection.length > 0
      && !stockSection.some((ring) => area(ring) > 0)
      && !hasLiveStockProof) {
      throw new Error(
        `emitLevelPasses: 'side' entry at z=${z}: stock section has no positive-area outer ring.`,
      );
    }
    const R = ctx.toolRadius;
    if (!(R !== undefined && Number.isFinite(R) && R > 0)) {
      throw new Error(
        `emitLevelPasses: 'side' entry at z=${z} requires a finite positive toolRadius.`,
      );
    }
    const P = pass.point;
    const C = pass.clearPoint;
    if (!C) {
      throw new Error(
        `emitLevelPasses: 'side' entry at z=${z} is missing its fully-clear descent point.`,
      );
    }

    // (2) fail loud if any positive area of the cutter disk at C overlaps material.
    // The vertical move's XY is constant, so this disk is its complete swept volume.
    const clearPointIntersects = entryProofStock && ctx.cutter
      ? maxTraverseIntrusion(entryProofStock, {
          x0: C.x, y0: C.y, z0: z,
          x1: C.x, y1: C.y, z1: z,
        }, ctx.cutter).intrusionMm > 1e-3
      : sweptProof
        ? false
        : cutterDiskIntersectsRegion(stockSection!, C.x, C.y, R);
    if (clearPointIntersects) {
      throw new Error(
        `emitLevelPasses: 'side' entry at z=${z}: cutter disk at clear point ` +
          `(${C.x.toFixed(3)}, ${C.y.toFixed(3)}), radius ${R.toFixed(3)}, intersects ` +
          `the stock section -- refusing an unsafe descent (ADR-0003).`,
      );
    }

    // (3) The complete cutter disk at C is constructively proven outside the
    // stock section above, so its vertical swept volume is empty. Rapid to
    // depth there; the lateral lead is the first move that can meet material
    // and therefore is the first feed move.
    // Pack v4 (opt-in, VITE_ADAPTIVE_3D_SIDE_REENTRY=staydown): the planner clears a thin leftover strip with a
    // run of side entries a fraction of a millimetre apart (tray: 29 on one level, 0.3 mm apart), and each one
    // was a lift, a hop and a descent. When the cutter already stands at this depth and the live stock proves the
    // straight sweep from here to the clear point touches nothing, cross at depth instead. Same proof field and
    // threshold as the descent check above; every later guard still sees the move.
    // Only a crossing shorter than the cutter is wide: it is emitted as part of the lead-in (a cutting step at
    // lead-in feed, Architect 11-13 ruling 1: travel only the bare cutter proves is a cutting step, never a link),
    // so the final linker does not re-plan it into a lift. A longer transit stays a link for the final linker.
    const crossAtDepth = SIDE_REENTRY_STAY_DOWN && Number.isFinite(cur.x) && Math.abs(cur.z - z) <= EPS
      && Math.hypot(C.x - cur.x, C.y - cur.y) <= 2 * R
      && entryProofStock !== undefined && ctx.cutter !== undefined
      && maxTraverseIntrusion(entryProofStock, { x0: cur.x, y0: cur.y, z0: z, x1: C.x, y1: C.y, z1: z }, ctx.cutter).intrusionMm <= 1e-3;
    if (crossAtDepth) {
      if (Math.hypot(C.x - cur.x, C.y - cur.y) > EPS) push('feed', C.x, C.y, z, 'lead_in');
    } else {
      if (!Number.isFinite(cur.x)) {
        push('rapid', C.x, C.y, clearanceZ, 'rapid');
        push('rapid', C.x, C.y, feedZ, 'rapid');
      } else {
        moveToEntryAt(C, z);
      }
      push('rapid', C.x, C.y, z, 'rapid');
    }
    push('feed', P.x, P.y, z, 'lead_in');
  };

  // The first point the tool feeds to after the entry at passes[i] (spec E3).
  const firstPointAfterEntry = (i: number): Pt | undefined => {
    const next = passes[i + 1];
    return next && 'points' in next && Array.isArray(next.points) && next.points.length > 0
      ? next.points[0] as Pt : undefined;
  };

  const emitPathRamp = (path: readonly Pt[]): boolean => {
    const top=highestSweptContactAlong(path,z);
    const from=top===undefined ? feedZ : Math.max(z,top+ENTRY_CLEARANCE_MM);
    const selected=entryFallback({ramp:()=>zigzagEntry(path.map(p=>({...p,z})),from,helixRampTan)});
    if(!selected)return false;
    moveToEntryAt(path[0],from);
    push('rapid',path[0].x,path[0].y,from,'rapid');
    for(const p of selected.value)push('feed',p.x,p.y,p.z,'ramp');
    return true;
  };

  for (let i = 0; i < passes.length; i++) {
    const pass = passes[i];
    const observer = ctx.pricing ? null : nonCuttingReturnObserver;
    let isReturn = pass.type === 'loopback' || (pass.type === 'link' && pass.jumpType === 1 && !pass.cuttingAdvance)
      || (pass.type === 'wallfollow' && pass.connectionReturn === true);
    emittingReturn = isReturn;returnOpenedEntry=false;
    const beforeReturn = observer && isReturn ? entryProofStock?.clone() : undefined;
    const returnStart = {...cur};
    const returnMoveStart = moves.length;
    switch (pass.type) {
      case 'entry': {
        if(pass.rampPath) {
          if(!emitPathRamp(pass.rampPath)) {
            console.warn(entrySkipMessage(`3D rough region at (${pass.point.x.toFixed(2)}, ${pass.point.y.toFixed(2)}), Z ${z.toFixed(2)}`));
            ctx.onUnenterableEntry?.(pass,z);i=passes.length;
          }
          break;
        }
        if (pass.mode === 'side') {
          // Outside-in lateral entry: descend fully clear, then feed in with the side.
          emitSideEntry(pass);
          break;
        }
        if (entriesAtMaterial && entryVisitsNothing(i)) {
          // WO-3028: nothing to cut here -- skip the entry and its passes; the
          // next entry repositions from wherever the tool stands.
          while (i + 1 < passes.length && passes[i + 1].type !== 'entry') i++;
          break;
        }
        // Open a region. The first entry honors Feed Height. Later entries use
        // the live stock to lift only above remaining material; the downstream
        // traverse guard proves the low lateral link and raises it to clearance
        // automatically if the corridor is not actually clear.
        const firstEntry = !Number.isFinite(cur.x);
        const useHelix = pass.mode === 'helix' && pass.radius >= minHelixR;
        if (useHelix) {
          const r = Math.max(pass.radius - HELIX_EDGE_BACKOFF, pass.radius * 0.5);
          const rampStartZ = stockAwareRampStart(pass.point, pass.radius, z, firstEntry);
          const startAngle = helixStartAngle(pass.point, pass.radius, rampStartZ, z, firstPointAfterEntry(i));
          const entryPoint = startAngle === 0 ? { x: pass.point.x + r, y: pass.point.y }
            : helixStartPoint(pass.point, pass.radius, startAngle);
          if (firstEntry || !canUseStockAwareEntry) {
            retractTo(clearanceZ);
            push('rapid', entryPoint.x, entryPoint.y, clearanceZ, 'rapid');
          } else {
            moveToEntryAt(entryPoint, rampStartZ);
          }
          push('rapid', entryPoint.x, entryPoint.y, rampStartZ, 'rapid');
          if (rampStartZ > z + EPS) emitHelix(pass.point, pass.radius, rampStartZ, z, 'ramp', startAngle);
          else push('rapid', entryPoint.x, entryPoint.y, z, 'rapid');
        } else {
          // A narrow disconnected remnant can survive the cutter inset while holding
          // no legal descent helix. Do not credit the planner's plunge disk or emit
          // its visit through stock. A previously cleared shaft still takes the
          // original path, and every unclassified entry keeps the strict refusal.
          if (!straightDescentIsClear(pass.point, z)) {
            console.warn(entrySkipMessage(`3D rough region at (${pass.point.x.toFixed(2)}, ${pass.point.y.toFixed(2)}), Z ${z.toFixed(2)}`));
            ctx.onUnenterableEntry?.(pass, z);
            i=passes.length;
            break;
          }
          assertStraightDescentIsClear(
            pass.point,
            z,
            { kind: 'region', mode: pass.mode, helixRadius: pass.radius, minHelixRadius: minHelixR },
          );
          const rampStartZ = stockAwareRampStart(pass.point, 0, z, firstEntry);
          if (firstEntry || !canUseStockAwareEntry) {
            retractTo(clearanceZ);
            push('rapid', pass.point.x, pass.point.y, clearanceZ, 'rapid');
          } else {
            moveToEntryAt(pass.point, rampStartZ);
          }
          push('rapid', pass.point.x, pass.point.y, rampStartZ, 'rapid');
          if (rampStartZ > z + EPS) push('feed', pass.point.x, pass.point.y, z, 'plunge');
          else push('rapid', pass.point.x, pass.point.y, z, 'rapid');
        }
        break;
      }
      case 'cut':
        emitPolyline(pass.points, 'cut', 'feed');
        break;
      case 'lead':
        emitPolyline(pass.points.slice(resumedLeads.get(i)??0), 'lead_in', 'feed');
        break;
      case 'wallfollow':
        if (pass.connectionReturn) { emitLoopback(pass.points,'cut',pass.fallbackHelix); break; }
        emitPolyline(pass.points, 'cut', 'feed');
        break;
      case 'finish':
        emitPolyline(pass.points, 'finish', 'feed');
        break;
      case 'loopback':
        emitLoopback(pass.points,'stepover',pass.fallbackHelix);
        break;
      case 'link': {
        // A link immediately before an entry is superseded by that entry's own
        // safe approach (the entry owns the reposition), so skip it -- mirrors
        // the 2D engine emit.
        const next = passes[i + 1];
        if (next && next.type === 'entry') break;
        const b = pass.points[1];
        if (pass.jumpType===2 && next?.type==='lead' && canUseStockAwareEntry && entryProofStock && ctx.cutter) {
          // The old flight landing can be far from the real stock frontier.
          // Resume the ORIGINAL bounded entry at its deepest already-clear
          // vertex, as the shared contract does for finishing entries. Every
          // skipped edge must remove zero stock before this connection runs.
          let prior=b, resume=-1;
          for(let k=0;k<next.points.length;k++) {
            const point=next.points[k];
            if(maxTraverseIntrusion(entryProofStock,{x0:prior.x,y0:prior.y,z0:z,x1:point.x,y1:point.y,z1:z},ctx.cutter)
              .intrusionMm>TRAVERSE_INTRUSION_TOLERANCE_MM)break;
            prior=point;resume=k;
          }
          if(resume>=0 && emitFrontierReturn(prior)) {
            resumedLeads.set(i+1,resume+1);
            break;
          }
        }
        const liveArrivalUnclear=pass.jumpType===1&&!pass.cuttingAdvance&&canUseStockAwareEntry&&entryProofStock&&ctx.cutter
          && maxTraverseIntrusion(entryProofStock,{x0:b.x,y0:b.y,z0:z,x1:b.x,y1:b.y,z1:z},{...ctx.cutter,diameter:ctx.cutter.diameter+2*entryProofStock.cell*Math.SQRT1_2})
            .intrusionMm>TRAVERSE_INTRUSION_TOLERANCE_MM;
        const gatedReturnEntry=liveArrivalUnclear&&pass.fallbackHelix&&pass.fallbackHelix.radius>=minHelixR;
        if(gatedReturnEntry){isReturn=false;emittingReturn=false;}
        if (pass.jumpType === 1 && !gatedReturnEntry) {
          // Keep-down stepover feed through cleared stock, at depth - pecked where
          // the live stock says it would plough (KEEP_DOWN_PECK_FRACTION).
          if(pass.cuttingAdvance)emitKeepDownLink(b);
          else emitLoopback(pass.points);
        } else {
          if (emitFrontierReturn(b)) break;
          // Lift only as far as remaining stock requires. The traverse-safety
          // pass owns the final verdict and reroutes a blocked candidate over
          // clearance, so this optimization cannot rapid through material.
          //
          // Which descent (WO-400): the planner's mandatory helixDescent wins.
          // Otherwise the planner accepted a straight descent from its polygon
          // model of cleared stock; the LIVE carved field is the final authority
          // on that shaft. If it disagrees (a corner sliver the polygon disk did
          // not see, a cell the corridor missed), the planner's fallbackHelix --
          // proven to fit inside the cut region -- descends instead of a plunge
          // through standing material. Only with neither does the plunge branch
          // refuse, loudly.
          const helix =
            pass.helixDescent && pass.helixDescent.radius >= minHelixR
              ? pass.helixDescent
              : pass.fallbackHelix && pass.fallbackHelix.radius >= minHelixR
                  && (!straightDescentIsClear(b, z)||gatedReturnEntry)
                ? pass.fallbackHelix
                : undefined;
          if (helix) {
            emitHelixLanding(b,helix);
          } else {
            if(!straightDescentIsClear(b,z)) {
              const next=passes[i+1];
              if(next?.type==='cut' && next.points.length>1 && Math.hypot(next.points[0].x-b.x,next.points[0].y-b.y)<EPS
                && emitPathRamp(next.points))break;
              console.warn(entrySkipMessage(`3D rough landing at (${b.x.toFixed(2)}, ${b.y.toFixed(2)}), Z ${z.toFixed(2)}`));
              ctx.onUnenterableEntry?.({type:'entry',point:b,radius:0,mode:'plunge'},z);
              i=passes.length;break;
            }
            assertStraightDescentIsClear(
              b,
              z,
              { kind: 'landing', fallbackHelixTooSmall: Boolean(pass.fallbackHelix) },
            );
            const rampStartZ = stockAwareRampStart(b, 0, z, false);
            if (canUseStockAwareEntry) {
              moveToEntryAt(b, rampStartZ);
            } else {
              retractTo(retractZ);
              push('rapid', b.x, b.y, retractZ, 'rapid');
            }
            push('rapid', b.x, b.y, rampStartZ, 'rapid');
            if (rampStartZ > z + EPS) push('feed', b.x, b.y, z, 'plunge');
            else push('rapid', b.x, b.y, z, 'rapid');
          }
        }
        break;
      }
      default: {
        // Exhaustiveness guard (ADR-0003): a new pass type must be handled.
        const _never: never = pass;
        throw new Error(`emitLevelPasses: unhandled pass type ${(_never as AdaptivePass).type}`);
      }
    }
    if (observer && isReturn && !returnOpenedEntry && beforeReturn && ctx.cutter) {
      observer({stock:beforeReturn,cutter:ctx.cutter,from:returnStart,moves:moves.slice(returnMoveStart)});
    }
  }

  return moves;
}
