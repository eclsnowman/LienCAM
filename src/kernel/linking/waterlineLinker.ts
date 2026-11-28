import type { IrMove } from './ir';
import { linkFinishProgram, linkFinishProgramAsync, type FinishBridgeOutcome } from './linkProgram';
import type { TransitionSurface } from './cuttingTransition';
import type { CutterSpec, RasterStockState } from './runtime';
import type { RasterLinkContext } from './nonCuttingLink';
import { TRAVERSE_STANDOFF_MM, type PathBuildHeights } from './finishLinker3d';
import { AUTOMATIC_ENTRY_PATHS, entryFallback, reportEntry, zigzagEntry } from '../notices/entryReport';

/** One waterline pass (src/cam3d/strategies/waterline/loops.ts WaterlinePass, structurally). */
export interface WaterlinePass {
  xy: Float64Array;
  z: number;
  closed: boolean;
  /** Index into the level ladder (0 = highest). */
  level: number;
  /** Material inside the loop (boss / island) or outside (pocket wall). */
  materialInside: boolean;
  /** Assigned by regionise(); -1 until then. */
  region: number;
}

export interface WaterlineLinkPolicy {
  cutter?: CutterSpec;
  linking?: RasterLinkContext;
  onRemaining?: (stock: RasterStockState) => void;
  onEntryNotice?: (message:string)=>void;
  /** Level spacing, mm (> 0). */
  stepdown: number;
  /** Cutter radius, mm (> 0): the other half of the stay-down bound. */
  cutterRadiusMm: number;
  /** Profile-ramp descent angle from horizontal, degrees in (0, 90). Default 10. */
  rampAngleDeg?: number;
  /** The finish floor hop's ridge limit, mm (F1b, finishHop.ts). Default the stepdown. */
  maxStayDownDeviationZ?: number;
}

/** The owner 11-18: the shared stay-down transition between passes, tried where the planner would lift. */
export interface WaterlineBridge {
  /** Lowest allowed tip Z at each (x, y) pair: drops of the loops' own cutter on the part. */
  surface: TransitionSurface;
  onStep?: (outcome: FinishBridgeOutcome) => void;
}

const DEFAULT_RAMP_ANGLE_DEG = 10;
const Z_EPS = 1e-9;

function fail(msg: string): never {
  throw new Error(`waterline link: ${msg}`);
}

/** Cumulative xy arc length along a pass (closed: one full lap incl. the seam). */
function perimeter(pass: WaterlinePass): number {
  const n = pass.xy.length / 2;
  let len = 0;
  for (let i = 1; i < n; i++) {
    len += Math.hypot(pass.xy[2 * i] - pass.xy[2 * i - 2], pass.xy[2 * i + 1] - pass.xy[2 * i - 1]);
  }
  if (pass.closed && n > 1) len += Math.hypot(pass.xy[0] - pass.xy[2 * n - 2], pass.xy[1] - pass.xy[2 * n - 1]);
  return len;
}

/**
 * The point of a closed pass nearest to (x, y): which edge, where along it,
 * and how far away. The stay-down reach is measured to THIS point, and the
 * pass is then started there, so a level-to-level link on a vertical wall
 * has zero reach wherever the previous lap happened to touch down.
 */
function nearestPointOnPass(pass: WaterlinePass, x: number, y: number): { edge: number; t: number; x: number; y: number; dist: number } {
  const n = pass.xy.length / 2;
  let best = { edge: 0, t: 0, x: pass.xy[0], y: pass.xy[1], dist: Infinity };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ax = pass.xy[2 * i];
    const ay = pass.xy[2 * i + 1];
    const bx = pass.xy[2 * j];
    const by = pass.xy[2 * j + 1];
    const vx = bx - ax;
    const vy = by - ay;
    const lenSq = vx * vx + vy * vy;
    let t = lenSq > 0 ? ((x - ax) * vx + (y - ay) * vy) / lenSq : 0;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const qx = ax + vx * t;
    const qy = ay + vy * t;
    const d = Math.hypot(qx - x, qy - y);
    if (d < best.dist - Z_EPS) best = { edge: i, t, x: qx, y: qy, dist: d };
  }
  return best;
}

/**
 * A closed pass re-started at an arbitrary point on edge `edge`: the point
 * first, then the vertices after that edge around the loop. Vertices that
 * coincide with the start point are not repeated.
 */
function startedAt(pass: WaterlinePass, at: { edge: number; t: number; x: number; y: number }): Float64Array {
  const n = pass.xy.length / 2;
  const out: number[] = [at.x, at.y];
  for (let k = 1; k <= n; k++) {
    const idx = (at.edge + k) % n;
    const vx = pass.xy[2 * idx];
    const vy = pass.xy[2 * idx + 1];
    if (vx === at.x && vy === at.y) continue;
    out.push(vx, vy);
  }
  return new Float64Array(out);
}

/**
 * Build the linked program. Passes arrive ALREADY ORDERED (see index.ts);
 * this function only decides how to get from one to the next.
 */
function waterlineCandidates(
  passes: readonly WaterlinePass[],
  heights: PathBuildHeights,
  policy: WaterlineLinkPolicy,
): IrMove[] {
  if (passes.length === 0) fail('no passes; linking nothing is an upstream bug');
  if (!(policy.stepdown > 0) || !Number.isFinite(policy.stepdown)) fail(`invalid stepdown ${policy.stepdown}`);
  if (!(policy.cutterRadiusMm > 0) || !Number.isFinite(policy.cutterRadiusMm)) {
    fail(`invalid cutterRadiusMm ${policy.cutterRadiusMm}`);
  }
  const rampDeg = policy.rampAngleDeg ?? DEFAULT_RAMP_ANGLE_DEG;
  if (!(rampDeg > 0) || !(rampDeg < 90)) fail(`rampAngleDeg ${rampDeg} outside (0, 90)`);
  const { clearanceZ, retractZ, feedZ } = heights;
  if (![clearanceZ, retractZ, feedZ].every(Number.isFinite)) {
    fail(`non-finite heights clearanceZ=${clearanceZ} retractZ=${retractZ} feedZ=${feedZ}`);
  }
  if (clearanceZ < retractZ || retractZ < feedZ) {
    fail(`heights must satisfy clearanceZ >= retractZ >= feedZ; got ${clearanceZ}, ${retractZ}, ${feedZ}`);
  }
  for (let i = 0; i < passes.length; i++) {
    const p = passes[i];
    if (p.xy.length < 4 || p.xy.length % 2 !== 0) fail(`pass ${i} has ${p.xy.length / 2} points; a pass needs >= 2`);
    if (!Number.isFinite(p.z)) fail(`pass ${i} has non-finite z`);
    if (p.z > feedZ + Z_EPS) fail(`pass ${i} at z=${p.z} is above feedZ=${feedZ}; the feed transition is below the cut`);
    for (let k = 0; k < p.xy.length; k++) if (!Number.isFinite(p.xy[k])) fail(`pass ${i} has a non-finite coordinate`);
  }

  const traverseZ = heights.materialTopZ === undefined
    ? clearanceZ
    : Math.max(clearanceZ, heights.materialTopZ + TRAVERSE_STANDOFF_MM);
  const wallCandidateReach = Math.min(policy.stepdown, policy.cutterRadiusMm);
  const rampTan = Math.tan((rampDeg * Math.PI) / 180);
  const minRampPerimeter = 2 * policy.cutterRadiusMm; // shorter loops zigzag

  const moves: IrMove[] = [];
  let px = NaN;
  let py = NaN;
  let pz = NaN;
  const push = (t: 'rapid' | 'feed', x: number, y: number, z: number, role: IrMove['role']): void => {
    if (px === x && py === y && pz === z) return;
    moves.push({ t, x, y, z, role });
    px = x;
    py = y;
    pz = z;
  };

  /**
   * Descend from the current height to `pass.z` and cut the whole pass. A
   * closed pass ramps along itself (lapping when it is smaller than the ramp)
   * and the cut runs one full loop from the touchdown point back to it.
   * Open and small passes offer a stock-proved air approach or a path zigzag,
   * then cut the complete pass from its first vertex.
   */
  const rampAndCut = (xy: Float64Array, closed: boolean, z: number): void => {
    const n = xy.length / 2;
    let drop = pz - z;
    const per = closed ? perimeter({ xy, z, closed, level: 0, materialInside: false, region: 0 }) : 0;
    if (drop <= Z_EPS) {
      // Already at the level (a stay-down onto the same height): cut from vertex 0.
      for (let i = 1; i < n; i++) push('feed', xy[2 * i], xy[2 * i + 1], z, 'cut');
      if (closed) push('feed', xy[0], xy[1], z, 'cut');
      return;
    }
    const canRamp = closed && per >= minRampPerimeter;
    // Offer the old low approach as a candidate, never as stock clearance.
    // The shared linker proves its complete shaft against live preceding cuts
    // and, if occupied, extends the entry along this same validated profile.
    if (policy.linking?.remaining || policy.linking?.stockBounds) {
      const arrivalZ = canRamp ? Math.min(pz, z + policy.stepdown) : z;
      if (arrivalZ < pz) {
        push('rapid', xy[0], xy[1], arrivalZ, 'rapid');
        const points = Array.from({length:n}, (_,i) => ({x:xy[2*i],y:xy[2*i+1],z:arrivalZ}));
        if (closed) points.push(points[0]);
        AUTOMATIC_ENTRY_PATHS.set(moves.at(-1)!, {points,tanAngle:rampTan});
        drop = pz - z;
      }
    }
    if (drop <= Z_EPS) {
      for (let i = 1; i < n; i++) push('feed', xy[2 * i], xy[2 * i + 1], z, 'cut');
      if (closed) push('feed', xy[0], xy[1], z, 'cut');
      return;
    }
    if (!canRamp) {
      const path=Array.from({length:n},(_,i)=>({x:xy[2*i],y:xy[2*i+1],z}));
      const choice=entryFallback({ramp:()=>zigzagEntry(path,pz,rampTan)});
      if(!choice) {reportEntry(policy.onEntryNotice,{chosen:'Ramp',used:'skip',at:{x:xy[0],y:xy[1]},reason:'the waterline loop is too short to ramp'});return;}
      for(const p of choice.value)push('feed',p.x,p.y,p.z,'lead_in');
      for (let i = 1; i < n; i++) push('feed', xy[2 * i], xy[2 * i + 1], z, 'cut');
      if (closed) push('feed', xy[0], xy[1], z, 'cut');
      return;
    }
    const rampLen = drop / rampTan;
    // Walk the pass (cyclically when closed) emitting lead_in vertices until
    // the ramp line reaches z; the touchdown point is interpolated exactly.
    const zStart = pz;
    let walked = 0;
    let i = 0; // index of the vertex we are standing on
    let touchX = xy[0];
    let touchY = xy[1];
    let touchIndex = 0; // vertex index the touchdown edge ends on
    for (let guard = 0; guard < n * 1000; guard++) {
      const j = (i + 1) % n; // closed passes only reach this loop
      const ax = xy[2 * i];
      const ay = xy[2 * i + 1];
      const bx = xy[2 * j];
      const by = xy[2 * j + 1];
      const edge = Math.hypot(bx - ax, by - ay);
      if (walked + edge >= rampLen - Z_EPS) {
        const t = edge > 0 ? (rampLen - walked) / edge : 1;
        touchX = ax + (bx - ax) * t;
        touchY = ay + (by - ay) * t;
        touchIndex = j;
        push('feed', touchX, touchY, z, 'lead_in');
        break;
      }
      walked += edge;
      push('feed', bx, by, zStart - rampTan * walked, 'lead_in');
      i = j;
    }
    // The cut: from the touchdown point around the pass and back to it.
    if (closed) {
      for (let k = 0; k < n; k++) {
        const idx = (touchIndex + k) % n;
        push('feed', xy[2 * idx], xy[2 * idx + 1], z, 'cut');
      }
      push('feed', touchX, touchY, z, 'cut');
    } else {
      for (let k = touchIndex; k < n; k++) push('feed', xy[2 * k], xy[2 * k + 1], z, 'cut');
    }
  };

  for (let i = 0; i < passes.length; i++) {
    const pass = passes[i];
    const hasPosition = Number.isFinite(pz);
    const xy = hasPosition && pass.closed ? startedAt(pass, nearestPointOnPass(pass, px, py)) : pass.xy;
    const sx = xy[0];
    const sy = xy[1];
    const reach = hasPosition ? Math.hypot(sx - px, sy - py) : Infinity;
    const sameOrLower = hasPosition && pass.z <= pz + Z_EPS;
    if (hasPosition && sameOrLower && reach <= wallCandidateReach + Z_EPS) {
      // Candidate only: slide onto the next wall, then keep its cutting ramp.
      // linkFinishProgram proves/prices this chord before any emission.
      push('feed', sx, sy, pz, 'stepover');
      AUTOMATIC_ENTRY_PATHS.set(moves.at(-1)!,{points:Array.from({length:xy.length/2},(_,k)=>({x:xy[2*k],y:xy[2*k+1],z:pz})),tanAngle:rampTan});
      rampAndCut(xy, pass.closed, pass.z);
      continue;
    }
    // Retract entry.
    if (hasPosition) push('rapid', px, py, traverseZ, 'rapid');
    push('rapid', sx, sy, traverseZ, 'rapid');
    if (feedZ < pass.z - Z_EPS) fail(`feedZ ${feedZ} below pass z ${pass.z}; the entry would gouge`);
    const entryZ=heights.materialTopZ===undefined ? traverseZ : Math.max(feedZ,heights.materialTopZ+TRAVERSE_STANDOFF_MM);
    push('rapid', sx, sy, entryZ, 'rapid');
    rampAndCut(xy, pass.closed, pass.z);
  }
  push('rapid', px, py, traverseZ, 'rapid');
  return moves;
}

/** Keep the family's wall/profile candidates; distance never certifies clearance. */
export function linkWaterlinePasses(
  passes: readonly WaterlinePass[], heights: PathBuildHeights, policy: WaterlineLinkPolicy,
): IrMove[] {
  return linkFinishProgram(waterlineCandidates(passes, heights, policy), heights,
    policy.cutter ?? { kind: 'ball', diameter: policy.cutterRadiusMm * 2 }, policy.linking, policy.onRemaining,policy.onEntryNotice);
}

/** linkWaterlinePasses with the shared stay-down transition tried wherever the planner would lift. */
export function linkWaterlinePassesBridged(
  passes: readonly WaterlinePass[], heights: PathBuildHeights, policy: WaterlineLinkPolicy, bridge: WaterlineBridge,
): Promise<IrMove[]> {
  return linkFinishProgramAsync(waterlineCandidates(passes, heights, policy), heights,
    policy.cutter ?? { kind: 'ball', diameter: policy.cutterRadiusMm * 2 }, policy.linking, policy.onRemaining, policy.onEntryNotice,
    { ...bridge, rampAngleDeg: policy.rampAngleDeg ?? DEFAULT_RAMP_ANGLE_DEG,
      hop: { stepover: policy.stepdown, ...(policy.maxStayDownDeviationZ !== undefined ? { maxStayDownDeviationZ: policy.maxStayDownDeviationZ } : {}) } });
}
