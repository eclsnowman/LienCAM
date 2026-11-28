// cam3d L5: path builder -- links pre-sampled surface passes into one IR
// move program (rapids, plunges, ramp lead-ins, cuts, stay-down links).
//
// Uses production stock sweeps and the shared link contract; no store or UI imports.
// Cut geometry arrives fully sampled (dense polylines already ON the drop
// surface) and is NEVER resampled here; the only surface queries the builder
// no longer treats the finished surface as remaining-stock clearance. The
// sampler parameter is retained for existing callers; links query stock instead.
//
// Determinism (D-006): fixed iteration order, no RNG, no time dependence.
// Identical passes + heights + policy + a deterministic sampler give a
// byte-identical move list. Browser headroom (D-014): scratch is per-pass
// typed arrays; the output is one object per emitted IR move, which is the
// IR's own shape (ir/types.ts) -- no per-point garbage beyond it.
//
// Role vocabulary: the EXISTING IrMoveRole values suffice -- no extension
// was needed. Mapping from the linking vocabulary to ir/types.ts roles:
//   rapid -> 'rapid'      positioning on the traverse plane (see traverseZ)
//   plunge -> 'plunge'    cutting descent below feedZ, and the degenerate vertical
//                         entry when a pass is too short to ramp (the
//                         'plunge' role on the surface-touching feed move IS
//                         the degenerate-entry flag)
//   lead  -> 'lead_in'    ramp descent along the pass line onto its start
//   cut   -> 'cut'        on-surface pass geometry
//   link  -> 'link' or rapid, proved against stock BEFORE the move

import type { IrMove } from './ir';
import { createCutReplay, underRemovingReplay } from './cutReplay';
export { underRemovingReplay } from './cutReplay';
import { linkRuntime, type CutterSpec } from './runtime';
import { planNonCuttingLink, type RasterLinkContext } from './nonCuttingLink';
import { feedRapidsNearStock, finishFloorHop } from './finishHop';
import { createDetachedLinks } from './detachedLink';
export { ENTRY_SIDE_ENGAGEMENT } from './detachedLink';
import { standoffMm } from './standoffs';
import { plannerLiftReason, stampLiftProofCell, tagIrLifts } from './liftTags';
import { enterPass } from './passEntry';
import { AREA_READ_SPREAD, covers, cuttingTransition, ENGAGEMENT_STEP_MM, engagementWalk, passTangent, readLocalStock, resample, sequentialEngagement, type CuttingTransitionRefusal } from './cuttingTransition';

/**
 * Z vocabulary per the repo convention (ADR-0002 local-alias rule: drop
 * "Height", append "Z"). Units mm, Z-up, Z=0 at table surface.
 */
export type PathBuildHeights = {
  /** Authored safe traverse level; the traverse plane is never BELOW this. */
  clearanceZ: number;
  /** Safe retract/link plane above Feed Height. */
  retractZ: number;
  /**
   * Lowest legal rapid-descent endpoint when no material top is proven; all
   * cutting entry starts here or, on a proven top, lower (WO-2210).
   */
  feedZ: number;
  /**
   * Top of the highest material the tool can meet -- the IN-PROCESS STOCK top,
   * NOT the part top (WO-127; Operator, WO-096: "Just because it is above the part
   * does not mean it is above uncleared stock"). When present, every traverse
   * rapid is
   * emitted at `max(clearanceZ, materialTopZ + TRAVERSE_STANDOFF_MM)`, so a
   * clearance plane authored level with -- or below -- the stock cannot put a
   * positioning move inside material.
   *
   * UNDEFINED MEANS UNPROVEN, not "no material". The builder then has nothing
   * to floor the traverse plane against and leaves it at the authored
   * clearanceZ, which is only as safe as the caller's number. Callers that
   * cannot prove a material top must SAY SO rather than pass the part top --
   * substituting the part top is the defect this field exists to close, and
   * `computeParallel3dMoves` warns loudly when it has to fall back.
   */
  materialTopZ?: number;
};

/**
 * A rapid must clear proven material by at least this much, mm. Operator's rule
 * from WO-096: the clearance plane "must sit strictly ABOVE the highest
 * material - never level with it", because his own project resolved clearance
 * to EXACTLY the stock top (z=15.000) and that is not a clearance plane.
 *
 * Spec L7/H1: positioning above a proven complete material envelope uses
 * the same positive gap as Adaptive 3D. Lateral flights against remaining
 * stock retain the separate standing-stock gap, never Feed Height (L5).
 */
export const TRAVERSE_STANDOFF_MM = standoffMm('material_top');

/**
 * Samples the drop surface at arbitrary (x, y) pairs (x0,y0,x1,y1,...),
 * returning one z per point in input order. MUST be deterministic --
 * identical inputs must give identical outputs -- or builder determinism
 * breaks. The strategy layer wires this to GeometryKernel.dropPoints; tests
 * wire synthetic surfaces.
 */
export type ConnectorSampler = (xy: Float64Array) => Promise<Float64Array>;

export type LinkPolicy = {
  cutter?: CutterSpec;
  linking?: RasterLinkContext;
  /** Pass spacing (mm); the stay-down rule keys off it. */
  stepover: number;
  /** Legacy geometry-only callers state the radius. Production also supplies
   * the actual cutter and remaining stock below; a radius is never clearance. */
  cutterContactRadiusMm: number;
  /**
   * Ramp lead-in descent angle from horizontal, degrees, in (0, 90).
   * Default 10.
   */
  rampAngleDeg?: number;
  /**
   * Finish stay-down limit (owner 11-18 seed, wired by F1b): how far the surface between two
   * passes may rise above the higher of the pass end and the next pass start (mm) for the finish
   * floor hop to ride over it. A higher ridge is a real climb: the planner's route takes it.
   * Default = stepover.
   */
  maxStayDownDeviationZ?: number;
  /** Legacy sampling hint, retained for callers; stock proof owns link clearance. */
  connectorSampleStep?: number;
  /** Alternate pass direction (odd-index passes reversed). Default true. */
  zigzag?: boolean;
  /** Spec E-NOTICE: where a skipped entry is reported (the operation's notices). */
  onEntryNotice?: (message: string) => void;
  /** The owner 11-18: each ring step tried as a stay-down cutting transition, bridged or refused by name. */
  onRingStep?: (outcome: RingStepOutcome) => void;
};

/** One closed-ring step: bridged at cutting feed (worst bite, mm, and its limit) or refused by name. */
export type RingStepOutcome =
  | { bridged: true; pass: number; worstEngagementMm: number; limitMm: number; lengthMm: number }
  | { bridged: false; pass: number; refusal: CuttingTransitionRefusal | 'not-adjacent' | 'slower' }
  /** The owner 11-18 seed: the finish floor hop rode over the gap instead (rise above the higher end, mm). */
  | { bridged: false; hopped: true; kind: 'ride' | 'hop'; pass: number; riseMm: number };

const DEFAULT_RAMP_ANGLE_DEG = 10;

const Z_EPS = 1e-9;

function fail(msg: string): never {
  throw new Error(`pathbuild: ${msg}`);
}

export function validateInputs(
  passes: readonly Float64Array[],
  heights: PathBuildHeights,
  policy: LinkPolicy,
): void {
  if (passes.length === 0) fail('no passes; linking nothing is an upstream bug');
  for (let i = 0; i < passes.length; i++) {
    const p = passes[i];
    if (p.length % 3 !== 0) fail(`pass ${i} length ${p.length} is not xyz triples`);
    if (p.length < 6) fail(`pass ${i} has ${p.length / 3} points; a pass needs >= 2`);
    for (let k = 0; k < p.length; k++) {
      if (!Number.isFinite(p[k])) fail(`pass ${i} has non-finite coordinate at index ${k}`);
    }
  }
  if (!Number.isFinite(heights.clearanceZ) || !Number.isFinite(heights.retractZ) ||
      !Number.isFinite(heights.feedZ)) {
    fail(`non-finite heights clearanceZ=${heights.clearanceZ} retractZ=${heights.retractZ} feedZ=${heights.feedZ}`);
  }
  if (heights.clearanceZ < heights.retractZ || heights.retractZ < heights.feedZ) {
    fail(`heights must satisfy clearanceZ >= retractZ >= feedZ; got ${heights.clearanceZ}, ${heights.retractZ}, ${heights.feedZ}`);
  }
  if (heights.materialTopZ !== undefined && !Number.isFinite(heights.materialTopZ)) {
    fail(`non-finite materialTopZ ${heights.materialTopZ}`);
  }
  for (let i = 0; i < passes.length; i++) {
    const p = passes[i];
    for (let k = 2; k < p.length; k += 3) {
      if (p[k] > heights.clearanceZ + Z_EPS) {
        fail(`pass ${i} reaches z=${p[k]} above clearanceZ=${heights.clearanceZ}; rapids would gouge`);
      }
      if (p[k] > heights.feedZ + Z_EPS) {
        fail(`pass ${i} reaches z=${p[k]} above feedZ=${heights.feedZ}; feed transition is below the cut`);
      }
    }
  }
  if (!(policy.stepover > 0) || !Number.isFinite(policy.stepover)) {
    fail(`invalid stepover ${policy.stepover}`);
  }
  if (!(policy.cutterContactRadiusMm > 0) || !Number.isFinite(policy.cutterContactRadiusMm)) {
    fail(`invalid cutterContactRadiusMm ${policy.cutterContactRadiusMm}`);
  }
  const ramp = policy.rampAngleDeg ?? DEFAULT_RAMP_ANGLE_DEG;
  if (!(ramp > 0) || !(ramp < 90)) fail(`rampAngleDeg ${ramp} outside (0, 90)`);
  const dev = policy.maxStayDownDeviationZ ?? policy.stepover;
  if (!(dev >= 0) || !Number.isFinite(dev)) fail(`invalid maxStayDownDeviationZ ${dev}`);
  const step = policy.connectorSampleStep ?? policy.stepover / 2;
  if (!(step > 0) || !Number.isFinite(step)) fail(`invalid connectorSampleStep ${step}`);
}

/** Reversed copy of an xyz-triple polyline (never mutates the input). */
function reversedPass(p: Float64Array): Float64Array {
  const n = p.length / 3;
  const out = new Float64Array(p.length);
  for (let j = 0; j < n; j++) {
    const src = (n - 1 - j) * 3;
    out[j * 3] = p[src];
    out[j * 3 + 1] = p[src + 1];
    out[j * 3 + 2] = p[src + 2];
  }
  return out;
}

/**
 * Keep sampled cutting passes unchanged. Between them, emit the actual retract
 * entry as a trial, then ask the shared stock/time contract for a non-cutting
 * alternative. Trial motion never changes remaining stock. Only the accepted
 * cutting entry and pass are replayed, in emission order.
 *
 * No stock query means no low-link permission. The existing authored safe
 * plane owns that fallback; cutting entry begins there when material is unknown.
 * Intentional cutting re-entry remains lead_in/plunge, never link/rapid.
 */
export async function buildLinkedPath(
  passes: readonly Float64Array[],
  heights: PathBuildHeights,
  policy: LinkPolicy,
  _sampleSurface: ConnectorSampler,
): Promise<IrMove[]> {
  validateInputs(passes, heights, policy);
  const { clearanceZ, feedZ } = heights;
  // The lateral traverse plane, floored on PROVEN MATERIAL rather than the
  // part. Links between passes and entry rapids stop lower only on a proven material
  // top (WO-2210, see enterViaRetract).
  const traverseZ =
    heights.materialTopZ === undefined
      ? clearanceZ
      : Math.max(clearanceZ, heights.materialTopZ + TRAVERSE_STANDOFF_MM);
  const materialTopZ = heights.materialTopZ;
  /**
   * WO-2210: the low re-entry plane -- the proven material top plus the
   * traverse standoff. Undefined when no material top is proven; every link
   * then goes over `traverseZ` exactly as before. See enterViaRetract.
   */
  const lowLinkZ = materialTopZ === undefined ? undefined : materialTopZ + TRAVERSE_STANDOFF_MM;
  const rampTan = Math.tan(((policy.rampAngleDeg ?? DEFAULT_RAMP_ANGLE_DEG) * Math.PI) / 180);
  const zigzag = policy.zigzag ?? true;
  const maxDeviationZ = policy.maxStayDownDeviationZ ?? policy.stepover;
  const context = policy.linking;
  const stock = context ? linkRuntime().stock(context,policy.cutter) : undefined;
  const cutter = policy.cutter;
  const replayStock = stock && cutter && (cutter.kind==='flat'||cutter.kind==='ball'||cutter.kind==='bull') ? stock : undefined;
  // P1 D8 (S1): a column stores ONE top for its whole cell. A cut whose edge
  // passes between column centres lowers a centre it reaches while stock just
  // beyond the cutter, inside the same cell, still stands, and a later rapid
  // descent proved on that column lands in it (Full Suite scallop, 0.066 mm).
  // This proof-only replay therefore under-removes on a coarse field: the
  // cutter shrinks by the cell's half-diagonal about the same centre (a ball
  // keeps its centre, so its tip rises by the same amount). Every stored top
  // then stays at or above the real stock anywhere in its cell.
  const proofReplay = replayStock && cutter ? underRemovingReplay(cutter, replayStock.cell) : undefined;
  const replay=replayStock && proofReplay ? createCutReplay(move=>linkRuntime().remove(replayStock,
    proofReplay.lift ? {...move,z0:move.z0+proofReplay.lift,z1:move.z1+proofReplay.lift} : move,proofReplay.cutter),context?.proofResolutionMm===0.05) : undefined;
  let recording = true;
  const detached = stock && cutter && (cutter.kind==='flat'||cutter.kind==='ball') && context?.motion && context.minimumTravelZ===undefined
    ? createDetachedLinks({stock,cutter,machine:context.motion,margin:stock.cell>0.05 ? stock.cell*Math.SQRT1_2 : 0,
      materialTopZ:heights.materialTopZ,allowLocalRoof:false})
    : undefined;

  const oriented: Float64Array[] = new Array<Float64Array>(passes.length);
  for (let i = 0; i < passes.length; i++) {
    oriented[i] = zigzag && i % 2 === 1 ? reversedPass(passes[i]) : passes[i];
  }

  const moves: IrMove[] = [];
  // Current position; NaN until the first move (NaN === x is false, so the
  // duplicate-move suppression never swallows the first move).
  let px = NaN;
  let py = NaN;
  let pz = NaN;
  const push = (t: 'rapid' | 'feed' | 'arc', x: number, y: number, z: number, role: IrMove['role'], detail?: IrMove): void => {
    if (px === x && py === y && pz === z) return; // zero-length: skip
    // Spec E2: an arrival whose pass start the cutter, padded by the column half-diagonal,
    // finds in material (a rim between column centres) is the pass's side entry from open
    // air at depth: published as a cutting link, never as travel.
    if (detail?.linkPhase === 'arrival' && !detail.entersMaterial && stock && cutter && Number.isFinite(px)) {
      const pad = { ...cutter, diameter: cutter.diameter + 2 * stock.cell * Math.SQRT1_2 };
      if (linkRuntime().intrusion(stock, { x0: x, y0: y, z0: z, x1: x, y1: y, z1: z }, pad).intrusionMm > 1e-3) detail = { ...detail, entersMaterial: true };
    }
    if (recording && replayStock && cutter && Number.isFinite(px) && role && (linkRuntime().isCutting(role) || detail?.entersMaterial)) {
      replay!.cut({x0:px,y0:py,z0:pz,x1:x,y1:y,z1:z});
    }
    moves.push({ t, x, y, z, role, ...(t==='arc'?{i:detail!.i,j:detail!.j,cw:!!detail!.cw}:{}), ...(detail?.f!==undefined?{f:detail.f}:{}),
      ...(detail?.linkPhase?{linkPhase:detail.linkPhase}:{}),...(detail?.preserveLinkGeometry?{preserveLinkGeometry:true}: {}),
      ...(detail?.entersMaterial?{entersMaterial:true}:{}) });
    px = x;
    py = y;
    pz = z;
  };

  const emitCuts = (pass: Float64Array, fromIndex: number): void => {
    const n = pass.length / 3;
    for (let j = fromIndex; j < n; j++) {
      push('feed', pass[j * 3], pass[j * 3 + 1], pass[j * 3 + 2], 'cut');
    }
  };

  /** The cutting entry onto a pass and the whole pass (passEntry.ts, shared with the candidate program). */
  const enterViaRetract = (pass: Float64Array): void => enterPass(
    { feedZ, materialTopZ, traverseZ, lowLinkZ, rampTan, stock, cutter, context, onEntryNotice: policy.onEntryNotice },
    pass, Number.isFinite(pz) ? { x: px, y: py, z: pz } : undefined, (t, x, y, z, role) => push(t, x, y, z, role));

  /**
   * The owner 11-18 (ring-to-ring 3D leads): between closed rings the step is the shared stay-down
   * cutting transition, a tangent lead-out of one ring and lead-in to the next at cutting feed,
   * with Z blended in 3D and its bite held to the ring's own. The next ring is rotated to start
   * where the curve joins it, so every one of its samples is still cut. Any refusal falls back
   * to the planner below and is reported by name.
   */
  const same = (a: {x:number;y:number;z:number}, b: {x:number;y:number;z:number}): boolean => a.x === b.x && a.y === b.y && a.z === b.z;
  const closed = (p: Float64Array): boolean => p.length >= 12 && p[0] === p[p.length - 3] && p[1] === p[p.length - 2] && p[2] === p[p.length - 1];
  const bridgeable = !!replayStock && !!cutter && !!context?.motion && context.minimumTravelZ === undefined;
  // The bite each ring was read to take where the step into it joined it (its start and end).
  const ringBites = new Map<number, number>();
  const AREA_FEED_HEADROOM = 0.1;
  // And the most each removed per mm there (the acceptance oracle's 1 mm load).
  const ringAreas = new Map<number, number>();
  const ringStep = async (i: number, pass: Float64Array): Promise<Float64Array | undefined> => {
    const runtime = linkRuntime(), n = pass.length / 3, prev = oriented[i - 1];
    // Only straight off the end of the previous pass (a skipped entry leaves the tool elsewhere).
    if (px !== prev[prev.length - 3] || py !== prev[prev.length - 2] || pz !== prev[prev.length - 1]) return undefined;
    let near = 0, best = Infinity;
    for (let j = 0; j < n - 1; j++) {
      const d = Math.hypot(pass[j * 3] - px, pass[j * 3 + 1] - py);
      if (d < best) { best = d; near = j; }
    }
    // A ring step joins neighbouring rings: no farther than two stepovers plus a cell.
    if (best > 2 * policy.stepover + replayStock!.cell) { policy.onRingStep?.({bridged:false,pass:i,refusal:'not-adjacent'}); return undefined; }
    const from = {x:px,y:py,z:pz,heading:passTangent(prev,true)};
    const reach = Math.max(2 * policy.stepover, cutter!.diameter / 2);
    let refusal: CuttingTransitionRefusal = 'no-tangent-curve';
    const factors = [1, 1.5, 2.25, 3.5, 5, 7];
    // The ring from a cutter radius before its nearest sample (removed, not counted when its bite
    // is read) on downstream; `ringFrom(run)` stops `run` mm past that start.
    let back = near + n - 1, behind = 0;
    while (behind < cutter!.diameter / 2 && back > near + 1) {
      const a = (back - 1) % (n - 1), b = back % (n - 1);
      behind += Math.hypot(pass[b * 3] - pass[a * 3], pass[b * 3 + 1] - pass[a * 3 + 1]);
      back--;
    }
    const ringFrom = (run: number): Array<{x:number;y:number;z:number}> => {
      const out: Array<{x:number;y:number;z:number}> = [];
      for (let j = back, walked = 0; j <= back + n - 2 && walked < run; j++) {
        const a = j % (n - 1);
        if (out.length) walked += Math.hypot(pass[a * 3] - out[out.length - 1].x, pass[a * 3 + 1] - out[out.length - 1].y);
        out.push({x:pass[a*3],y:pass[a*3+1],z:pass[a*3+2]});
      }
      return out;
    };
    // One corridor read of the stock along the longest stretch any try reads, and one walk of the
    // ring's bite along it: each try reads the bite of its own prefix, each step walked once.
    const longest = resample(ringFrom(behind + 2 * factors[factors.length - 1] * reach + cutter!.diameter));
    const longWarmup = Math.min(longest.length - 2, Math.round(behind / ENGAGEMENT_STEP_MM));
    const longLocal = readLocalStock(replayStock!, cutter!, longest, true);
    const walk = longLocal && engagementWalk(replayStock!, cutter!, longest, longWarmup, longLocal);
    // Without it (too wide to copy at once), each try reads its own stretch.
    let local: ReturnType<typeof readLocalStock>;
    for (const factor of factors) {
      // Downstream on the next ring by `factor * reach` of arc length from its nearest sample.
      let k = near, run = 0;
      while (run < factor * reach && k < near + n - 2) {
        const a = k % (n - 1), b = (k + 1) % (n - 1);
        run += Math.hypot(pass[b * 3] - pass[a * 3], pass[b * 3 + 1] - pass[a * 3 + 1]);
        k++;
      }
      const at = k % (n - 1), after = (at + 1) % (n - 1);
      // The next ring's own bite, read as the ring takes it, from behind its nearest sample to
      // past where the curve joins it.
      const even = resample(ringFrom(behind + 2 * factor * reach + cutter!.diameter)), warmup = Math.min(even.length - 2, Math.round(behind / ENGAGEMENT_STEP_MM));
      // `even` is `longest` up to its own last point: read as that prefix of the one walk, then
      // the last step to its end when that is not a point of `longest`.
      const e = even.length - 1, tail = longest[e] && same(longest[e], even[e]) ? undefined : even[e];
      const prefix = tail ? e - 1 : e;
      let ringBite: { worstMm: number; worstAreaMm2: number } | undefined;
      if (walk && warmup === longWarmup && prefix >= 1 && same(longest[prefix], even[prefix])) ringBite = walk(prefix, tail);
      else {
        if (!local || !covers(local, even, cutter!)) local = readLocalStock(replayStock!, cutter!, even, true);
        ringBite = sequentialEngagement(replayStock!, cutter!, even, warmup, local);
      }
      if (!ringBite) { refusal = 'too-long'; continue; }
      // Held to the finishing cuts it joins: the larger of the next ring's bite here and the bite
      // the ring it leaves was read to take where it started and now ends.
      ringBites.set(i, Math.max(ringBites.get(i) ?? 0, ringBite.worstMm));
      ringAreas.set(i, Math.max(ringAreas.get(i) ?? 0, ringBite.worstAreaMm2));
      let limit = Math.max(ringBite.worstMm, ringBites.get(i - 1) ?? 0);
      limit += runtime.intrusionToleranceMm;
      // No more material per mm than either ring takes there: the bridge crosses the band between
      // them, so the same depth can be a wider cut than a ring's.
      // The grid reads one cut a little differently at different headings (AREA_READ_SPREAD).
      const areaLimit = Math.max(ringBite.worstAreaMm2, ringAreas.get(i - 1) ?? 0) * (1 + AREA_READ_SPREAD);
      // Up to the acceptance oracle's own 10% load allowance (I3) over that, at a feed slowed in
      // proportion: no more material per minute than the rings.
      const result = await cuttingTransition({
        from, to:{x:pass[at*3],y:pass[at*3+1],z:pass[at*3+2],heading:{x:pass[after*3]-pass[at*3],y:pass[after*3+1]-pass[at*3+1]}},
        cutter:cutter!, stock:replayStock!, surface:_sampleSurface, cutFeed:context!.motion!.feedRate,
        rampAngleDeg:policy.rampAngleDeg ?? DEFAULT_RAMP_ANGLE_DEG, engagementLimitMm:limit, areaLimitMm2:areaLimit, areaFeedHeadroom:AREA_FEED_HEADROOM,
      });
      if (!result.ok) { refusal = result.refusal; continue; }
      for (const move of result.moves) push(move.t === 'arc' ? 'arc' : 'feed', move.x, move.y, move.z, move.role, move);
      policy.onRingStep?.({bridged:true,pass:i,worstEngagementMm:result.worstEngagementMm,limitMm:limit,lengthMm:result.lengthMm});
      // The ring from the join round to the join: samples at..n-2, then 0..at (sample n-1 is sample 0).
      const rotated = new Float64Array(pass.length);
      for (let j = 0; j < n; j++) rotated.set(pass.subarray(((at + j) % (n - 1)) * 3, ((at + j) % (n - 1)) * 3 + 3), j * 3);
      return rotated;
    }
    policy.onRingStep?.({bridged:false,pass:i,refusal});
    return undefined;
  };

  /**
   * The same shared stay-down transition between OPEN passes (raster rows), tried only where the
   * planner below would lift: a tangent lead-out of the pass just cut and lead-in to the start of
   * the next, at cutting feed, held to the next pass's own bite over its first stretch. The next
   * pass is then cut whole from its start. Refused by name, and the planner's route stands.
   */
  const openStep = async (i: number, pass: Float64Array, planned: readonly IrMove[]): Promise<boolean> => {
    const prev = oriented[i - 1], n = pass.length / 3;
    if (!prev || n < 2) return false;
    if (px !== prev[prev.length - 3] || py !== prev[prev.length - 2] || pz !== prev[prev.length - 1]) return false;
    if (Math.hypot(pass[0] - px, pass[1] - py) > 2 * policy.stepover + replayStock!.cell) {
      policy.onRingStep?.({bridged:false,pass:i,refusal:'not-adjacent'});
      return false;
    }
    const from = {x:px,y:py,z:pz,heading:passTangent(prev,true)};
    const to = {x:pass[0],y:pass[1],z:pass[2],heading:passTangent(pass,false)};
    const transition = (limit: number, areaLimit?: number) => cuttingTransition({from,to,cutter:cutter!,stock:replayStock!,surface:_sampleSurface,
      cutFeed:context!.motion!.feedRate,rampAngleDeg:policy.rampAngleDeg ?? DEFAULT_RAMP_ANGLE_DEG,engagementLimitMm:limit,
      ...(areaLimit === undefined ? {} : {areaLimitMm2:areaLimit})});
    // The curve's own proofs first (part, ramp); the pass's bite is read only for a curve that passes.
    const free = await transition(Infinity);
    if (!free.ok) { policy.onRingStep?.({bridged:false,pass:i,refusal:free.refusal}); return false; }
    const stretch: Array<{x:number;y:number;z:number}> = [{x:pass[0],y:pass[1],z:pass[2]}];
    for (let j = 1, run = 0; j < n && run < 2 * cutter!.diameter; j++) {
      run += Math.hypot(pass[j * 3] - pass[j * 3 - 3], pass[j * 3 + 1] - pass[j * 3 - 2]);
      stretch.push({x:pass[j*3],y:pass[j*3+1],z:pass[j*3+2]});
    }
    const bite = stretch.length > 1 ? sequentialEngagement(replayStock!, cutter!, resample(stretch), 0) : undefined;
    if (!bite) { policy.onRingStep?.({bridged:false,pass:i,refusal:'too-long'}); return false; }
    // Held to the pass's own bite and its load per mm (the ring step's rule).
    const limit = bite.worstMm + linkRuntime().intrusionToleranceMm;
    const areaLimit = bite.worstAreaMm2 * (1 + AREA_READ_SPREAD);
    const result = free.worstEngagementMm <= limit && free.worstAreaMm2 <= areaLimit ? free : await transition(limit, areaLimit);
    if (!result.ok) { policy.onRingStep?.({bridged:false,pass:i,refusal:result.refusal}); return false; }
    // Architect 11-18 (a removed lift is a win only if nothing else gets worse): never slower than the planner's route.
    const here = {x:px,y:py,z:pz};
    if (linkRuntime().price(here, result.moves, context!.motion!) > linkRuntime().price(here, planned, context!.motion!)) {
      policy.onRingStep?.({bridged:false,pass:i,refusal:'slower'}); return false;
    }
    for (const move of result.moves) push(move.t === 'arc' ? 'arc' : 'feed', move.x, move.y, move.z, move.role, move);
    policy.onRingStep?.({bridged:true,pass:i,worstEngagementMm:result.worstEngagementMm,limitMm:limit,lengthMm:result.lengthMm});
    return true;
  };

  /** The owner 11-18 (F1b): where the tangent bridge is refused, the shared finish transition
   *  (finishHop.ts) between neighbouring passes: the surface ride, or the microhop where real stock
   *  blocks it; never slower than the planner's route. */
  const hopStep = async (i: number, pass: Float64Array, planned: readonly IrMove[]): Promise<false | 'pass' | 'ramp'> => {
    const prev = oriented[i - 1];
    if (!prev || !stock || !cutter || !context?.motion) return false;
    if (px !== prev[prev.length - 3] || py !== prev[prev.length - 2] || pz !== prev[prev.length - 1]) return false;
    // The planner's ramp into a pass that starts in standing stock: from its first lead-in on, fed.
    const rampAt = planned.findIndex(m => m.role === 'lead_in');
    const entry = rampAt > 0 && planned.slice(rampAt).every(m => m.t !== 'rapid')
      ? {start:{x:planned[rampAt - 1].x,y:planned[rampAt - 1].y,z:planned[rampAt - 1].z}, ramp:planned.slice(rampAt)} : undefined;
    replay?.flush();
    const from = {x:px,y:py,z:pz};
    // The next pass's first stretch, two cutter diameters (the open step's read): the ride's load limit.
    const nextStretch: Array<{x:number;y:number;z:number}> = [{x:pass[0],y:pass[1],z:pass[2]}];
    for (let j = 1, run = 0, n = pass.length / 3; j < n && run < 2 * cutter.diameter; j++) {
      run += Math.hypot(pass[j * 3] - pass[j * 3 - 3], pass[j * 3 + 1] - pass[j * 3 - 2]);
      nextStretch.push({x:pass[j*3],y:pass[j*3+1],z:pass[j*3+2]});
    }
    const leavingAreaMm2 = ringAreas.get(i - 1);
    const hop = await finishFloorHop({from, to:{x:pass[0],y:pass[1],z:pass[2]},
      ...(pass.length >= 6 ? {next:{x:pass[3],y:pass[4],z:pass[5]}} : {}), nextStretch,
      ...(leavingAreaMm2 === undefined ? {} : {leavingAreaMm2}),
      cutter, stock, part:context.finishRidePart ?? context.finishedPart, motion:context.motion, stepover:policy.stepover, maxDeviationZ, planned,
      ...(entry ? {entry} : {})}, _sampleSurface);
    if (!hop.ok) return false;
    for (const move of [...hop.moves, ...(hop.ramp ?? [])]) push('feed', move.x, move.y, move.z, move.role, move);
    policy.onRingStep?.({bridged:false,hopped:true,kind:hop.kind,pass:i,riseMm:hop.riseMm});
    return hop.ramp ? 'ramp' : 'pass';
  };

  // A ring entered without a ring step has no bite read where it ends; the step out of it would
  // be held to the next ring's alone. Read it before it is cut: its last stretch, as the cut takes
  // it, after its own start (which it cut first and closes onto).
  const closingBite = (i: number, pass: Float64Array): void => {
    if (!bridgeable || !closed(pass) || ringBites.has(i) || i + 1 >= oriented.length) return;
    const n = pass.length / 3, at = (j: number) => ({x:pass[j*3],y:pass[j*3+1],z:pass[j*3+2]});
    const reach = Math.max(2 * policy.stepover, cutter!.diameter / 2), want = cutter!.diameter / 2 + 2 * reach + cutter!.diameter;
    const last: Array<{x:number;y:number;z:number}> = [at(n - 1)];
    for (let j = n - 2, run = 0; j >= 0 && run < want; j--) { const p = at(j); run += Math.hypot(p.x - last[0].x, p.y - last[0].y); last.unshift(p); }
    const first: Array<{x:number;y:number;z:number}> = [at(0)];
    for (let j = 1, run = 0; j < n && run < cutter!.diameter; j++) { const p = at(j); run += Math.hypot(p.x - first[first.length - 1].x, p.y - first[first.length - 1].y); first.push(p); }
    const path = resample(last), pre = resample(first);
    const local = readLocalStock(replayStock!, cutter!, [...path, ...pre], true);
    const walk = local && engagementWalk(replayStock!, cutter!, path, Math.min(path.length - 2, Math.round(cutter!.diameter / 2 / ENGAGEMENT_STEP_MM)), local, pre);
    if (walk) { const bite = walk(path.length - 1); ringBites.set(i, bite.worstMm); ringAreas.set(i, bite.worstAreaMm2); }
  };

  // An open pass's own load per mm where it ends, read before it is cut: the step out of it may take
  // what the pass itself takes there (finishHop's leaving read; Feature Tour slot-side row ends, where
  // the next row's start alone held a 1 mm side step along the wall up).
  const leavingBite = (i: number, pass: Float64Array): void => {
    if (!bridgeable || closed(pass) || ringAreas.has(i) || i + 1 >= oriented.length) return;
    const n = pass.length / 3, at = (j: number) => ({x:pass[j*3],y:pass[j*3+1],z:pass[j*3+2]});
    const last: Array<{x:number;y:number;z:number}> = [at(n - 1)];
    for (let j = n - 2, run = 0; j >= 0 && run < 2 * cutter!.diameter; j--) { const p = at(j); run += Math.hypot(p.x - last[0].x, p.y - last[0].y); last.unshift(p); }
    const path = resample(last);
    replay?.flush();
    const bite = sequentialEngagement(replayStock!, cutter!, path, Math.min(path.length - 2, Math.round(cutter!.diameter / 2 / ENGAGEMENT_STEP_MM)));
    if (bite) ringAreas.set(i, bite.worstAreaMm2);
  };

  for (let i = 0; i < oriented.length; i++) {
    const pass = oriented[i];
    if (!Number.isFinite(pz)) {
      closingBite(i, pass);
      leavingBite(i, pass);
      enterViaRetract(pass);
      continue;
    }
    if(px===pass[0] && py===pass[1] && pz===pass[2]) {
      leavingBite(i, pass);
      emitCuts(pass,1);
      continue;
    }
    if (bridgeable && closed(pass) && i > 0) {
      const rotated = await ringStep(i, pass);
      if (rotated) { oriented[i] = rotated; emitCuts(rotated, 1); continue; }
    }
    closingBite(i, pass);
    leavingBite(i, pass);
    const from = {x:px,y:py,z:pz};
    const start = moves.length;
    // Emit the real entry alternative first. Trial motion cannot remove stock
    // or borrow clearance from the next pass while the common planner decides.
    replay?.flush();
    recording = false;
    enterViaRetract(pass);
    recording = true;
    const baseline = moves.splice(start);
    px=from.x; py=from.y; pz=from.z;
    if(baseline.length===0)continue;
    const travelCount = baseline.findIndex(m=>m.t!=='rapid');
    const entryEnd = baseline.findIndex(m=>m.role==='cut');
    const retractTravelCount = travelCount<0 ? baseline.length : travelCount;
    const entry = baseline.slice(0,entryEnd<0 ? baseline.length : entryEnd);
    const route = planNonCuttingLink({
      operatorPlunge:context?.operatorPlunge,
      proveLandingEnvelope:true,
      from,to:{x:pass[0],y:pass[1],z:pass[2]},
      cutter:cutter ?? {kind:'ball',diameter:policy.cutterContactRadiusMm*2},
      stock,materialTopZ,retractZ:heights.retractZ,clearanceZ:traverseZ,retract:entry,retractTravelCount,
      minimumTravelZ:context?.minimumTravelZ,
      minimumArrivalZ:context?.minimumTravelZ===undefined ? undefined : feedZ,
      // Geometry-only callers have no machine facts and cannot rank a low link.
      // Their only alternative is the existing authored safe-plane entry.
      machine:context?.motion ?? {rapidRate:1,feedRate:1,plungeRate:1},
    });
    let steppedOff=false;
    let chosen:readonly IrMove[]=[...route.moves,...baseline.slice(route.resumeEntryAt,entryEnd<0 ? baseline.length : entryEnd)];
    // WO-2: a pass that ends against a wall cannot keep the side gap, so its
    // link climbs over the wall. Price the proved step-off alternatives
    // (detachedLink.ts) that feed back onto the pass start, and keep the fastest.
    // Any climb counts, fed or rapid: the planner's one-link-hop skim is fed,
    // and a flat step-off can still beat it (zigzag row ends). Against a fed
    // skim only a step-off no higher than the skim may win.
    const top=Math.max(from.z,pass[2]),peak=(r:readonly IrMove[])=>Math.max(-Infinity,...r.map(m=>m.z))
    const rapidClimb=context?.motion!==undefined&&chosen.some(m=>m.t==='rapid'&&m.z>top+linkRuntime().floorHop(context.motion)+1e-6)
    if(detached && entryEnd>=0 && context?.motion && (rapidClimb||chosen.some(m=>m.z>top+1e-6))) {
      let best=linkRuntime().price(from,chosen,context.motion);
      const ceiling=rapidClimb?Infinity:peak(chosen)+1e-6
      for(const option of detached.detachedLinks(from,{x:pass[0],y:pass[1],z:pass[2]},traverseZ,zigzag)) {
        if(peak(option)>ceiling) continue;
        const time=linkRuntime().price(from,option,context.motion);
        // L1: similar-time alternatives stay low. A tiny isolated price gain
        // cannot replace a proved level step-off with another floor hop.
        const higher=peak(option)>peak(chosen)+1e-6,lower=peak(option)<peak(chosen)-1e-6
        if((time<best&&(!higher||time*1.1<best))||(lower&&time<=best*1.1)) {
          best=time;chosen=option;steppedOff=true;
        }
      }
    }
    // The planner would lift between two open passes: try the shared stay-down transition first.
    if(bridgeable && entryEnd>=0 && !closed(pass) && route.kind!=='stay-down' && peak(chosen)>top+1e-6) {
      replay?.flush();
      if(await openStep(i,pass,chosen)) { emitCuts(pass,1); continue; }
    }
    // Not bridged: the finish floor hop between neighbouring passes, before any climb.
    const hopped = bridgeable && entryEnd>=0 && route.kind!=='stay-down' && peak(chosen)>top+1e-6 ? await hopStep(i,pass,chosen) : false;
    if(hopped==='pass') { emitCuts(pass,1); continue; }
    // Onto the planner's ramp: the pass follows as the planner had it.
    if(hopped==='ramp') { for(const move of baseline.slice(entryEnd)) push(move.t==='rapid'?'rapid':'feed',move.x,move.y,move.z,move.role,move); continue; }
    const linkAt=moves.length;
    // Architect 11-18 (benchmark full, STEP twin move 1272): a rapid that passes over standing
    // stock closer than the floor hop is not a proved clearance. It is fed (finishHop.ts).
    const linked=stock&&cutter&&context?.motion&&Number.isFinite(px)?feedRapidsNearStock({x:px,y:py,z:pz},chosen,cutter,stock,context.motion):chosen;
    // Spec S1 / L7 (Architect ruling 2026-11-18 on PR #1301): the planner lands on the pass
    // start or on the deepest vertex of the entry that is in air, and feeds the last of the
    // way down as a link. That vertex may sit at the stock within the proof's tolerance
    // (tray Pencil after a rough: the fed link ended 0.053 mm in the stock, limit 0.05). The
    // last cleared-floor standoff of that descent belongs to the entry it lands on. Same
    // motion and feed; only the part that still keeps the standoff stays a link.
    const tailAt=route.moves.length-1,tail=linked[tailAt],over=tailAt>0?linked[tailAt-1]:from;
    const fedTail=!steppedOff&&tail!==undefined&&tail.t==='feed'&&tail.role==='link'&&!tail.linkPhase&&over.x===tail.x&&over.y===tail.y&&over.z>tail.z;
    for(const [k,move] of linked.entries()) {
      if(fedTail&&k===tailAt) {
        const standoff=standoffMm('cleared_floor');
        if(over.z-move.z>standoff+Z_EPS) push('feed',move.x,move.y,move.z+standoff,'link',move);
        // The descent keeps the link's own feed (a plunge into material, never the cutting feed).
        // Geometry-only callers have no machine facts: their placeholder rate is not a feed, and
        // the entry takes the operation's, like any other entry ramp move.
        push('feed',move.x,move.y,move.z,'lead_in',{...move,role:'lead_in',f:context?.motion?move.f:undefined});
        continue;
      }
      push(move.t==='rapid'?'rapid':'feed',move.x,move.y,move.z,move.role,move);
    }
    const [liftReason,liftDetail]=steppedOff
      ? ['no-proved-stay-down','the pass ends against a wall; a proved step-off beat climbing over it'] as const
      : plannerLiftReason(route);
    tagIrLifts(moves,linkAt,liftReason,liftDetail);
    if(entryEnd>=0) for(const move of baseline.slice(entryEnd)) push(move.t==='rapid'?'rapid':'feed',move.x,move.y,move.z,move.role,move);
  }
  replay?.flush();
  // Final retract: leave the tool at a safe traverse level.
  const finalAt = moves.length;
  push('rapid', px, py, traverseZ, 'rapid');
  tagIrLifts(moves, finalAt, 'end-of-op', 'final lift');
  return stampLiftProofCell(moves, stock?.cell);
}
