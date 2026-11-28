// Pack v4: the published path's full-envelope link proof, one depth level at a time.
//
// The proof walks the path once, deciding every link against the stock the cuts before it left.
// Nothing a link decides changes a cut, so what a level starts from is known from the cuts alone.
// Each level's job therefore gets the path up to its own end: it replays the part before its level
// exactly as authored (cuts carve the same fine proof stock and fill the same cut history, links are
// not planned again) and plans only its own links. The levels are then independent and run on the
// planner workers at the same time.
//
// A first form handed each level the coarse stock field carved so far instead of the replay. That
// lost the fine proof stock and let fast stay-down links brush standing stock (tray, browser: 43
// travel contacts). The replay keeps the single walk's own stock and history.
//
// The split is by the path, never by the number of workers, so the result is the same on every route
// (browser pool, headless in-line).

import type { IrMove } from '../ir/types';
import type { CutterSpec } from '../kernel/types';
import { ZDexelField } from '../stock';
import { linkRuntime } from '../../lib/cam/operationManifest';
import type { PredecessorStockReplay, ToolTipPosition } from './replayStock';
import { enforceTraverseSafety, linkProofMoveCuts, type TraverseSafetyInput, type TraverseSafetyReport, type TraverseProofCheckpoint } from './traverseSafety';

type SharedLinking = NonNullable<TraverseSafetyInput['sharedLinking']>;

/**
 * How many per-level jobs may run on the planner workers at once. Each link-proof job builds its own fine proof
 * stock; eight at once took a tray-sized browser tab to 7 GB and ended it, four stayed near 3 GB.
 */
export const LEVEL_JOBS_AT_ONCE = 4;

/**
 * The same limit by path size. A job's memory grows with the path it replays: on the tray at 25% stepover
 * (190,000 moves) four link-proof jobs reached 5.6 GB and ended the tab, where the 124,000-move 40% path held
 * near 5 GB. Long paths run two at a time. The split and the result do not depend on this number.
 */
// Evidence only (pack v4 step D): VITE_ADAPTIVE_3D_LINK_JOBS=n forces n jobs at once for long paths.
const LONG_PATH_JOBS = Number(import.meta.env.VITE_ADAPTIVE_3D_LINK_JOBS ?? 2) || 2;
export function levelJobsAtOnce(moveCount: number): number {
  return moveCount > 140_000 ? LONG_PATH_JOBS : LEVEL_JOBS_AT_ONCE;
}

/** Runs the tasks handed to it at most `limit` at a time, in the order given. */
export function limitedRunner(limit: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (running >= limit) await new Promise<void>(resolve => waiting.push(resolve));
    running++;
    try { return await task(); } finally { running--; waiting.shift()?.(); }
  };
}

/** A uniform-bottom field as plain values (the tops stay a typed array, outside the script heap). */
export interface FieldSnapshot {
  nx: number; ny: number; originX: number; originY: number; cell: number;
  top: Float32Array; bottom: number; originalBoxTopZ?: number;
}

/** Undefined when the field's bottom is not one plane (no snapshot form; the caller proves in one walk). */
export function snapshotField(field: ZDexelField): FieldSnapshot | undefined {
  const bottom = field.bottom[0];
  for (let i = 1; i < field.bottom.length; i++) if (field.bottom[i] !== bottom) return undefined;
  return {
    nx: field.nx, ny: field.ny, originX: field.originX, originY: field.originY, cell: field.cell,
    top: field.top.slice(), bottom,
    ...(field.originalBoxTopZ === undefined ? {} : { originalBoxTopZ: field.originalBoxTopZ }),
  };
}

export function restoreField(snapshot: FieldSnapshot): ZDexelField {
  return ZDexelField.fromColumnTops(snapshot, snapshot.top, snapshot.bottom, snapshot.originalBoxTopZ);
}

/**
 * The part of the path before a level, as numbers only. The replay needs each move's geometry and
 * whether it cuts, nothing else, and a level's job would otherwise carry tens of thousands of move
 * objects it only walks past (the browser tab ran out of memory on the second Generate).
 * coords: x, y, z, i, j per move. kinds: 0 a point passed without cutting, 1 a cutting line,
 * 2 a cutting clockwise arc, 3 a cutting counter-clockwise arc.
 */
export interface PackedPath { coords: Float64Array; kinds: Uint8Array }

export function packPath(moves: readonly IrMove[], end = moves.length): PackedPath {
  const coords = new Float64Array(end * 5), kinds = new Uint8Array(end);
  for (let k = 0; k < end; k++) {
    const move = moves[k], at = k * 5;
    coords[at] = move.x; coords[at + 1] = move.y; coords[at + 2] = move.z;
    if (!linkProofMoveCuts(move)) continue;
    if (move.t === 'arc' && move.i !== undefined && move.j !== undefined) {
      coords[at + 3] = move.i; coords[at + 4] = move.j;
      kinds[k] = move.cw ? 2 : 3;
    } else kinds[k] = 1;
  }
  return { coords, kinds };
}

/** Geometry only (feed scaling by level): kinds 0 a line, 2 a clockwise arc, 3 a counter-clockwise arc. */
export function packGeometry(moves: readonly IrMove[], end = moves.length): PackedPath {
  const coords = new Float64Array(end * 5), kinds = new Uint8Array(end);
  for (let k = 0; k < end; k++) {
    const move = moves[k], at = k * 5;
    coords[at] = move.x; coords[at + 1] = move.y; coords[at + 2] = move.z;
    if (move.t === 'arc') { coords[at + 3] = move.i ?? 0; coords[at + 4] = move.j ?? 0; kinds[k] = move.cw ? 2 : 3; }
  }
  return { coords, kinds };
}

export function unpackGeometry(path: PackedPath): IrMove[] {
  const out: IrMove[] = new Array(path.kinds.length);
  for (let k = 0; k < out.length; k++) {
    const at = k * 5, x = path.coords[at], y = path.coords[at + 1], z = path.coords[at + 2], kind = path.kinds[k];
    out[k] = kind === 0 ? { t: 'feed', x, y, z, role: 'cut' }
      : { t: 'arc', x, y, z, i: path.coords[at + 3], j: path.coords[at + 4], cw: kind === 2, role: 'cut' };
  }
  return out;
}

function unpackPath(path: PackedPath): IrMove[] {
  const out: IrMove[] = new Array(path.kinds.length);
  for (let k = 0; k < out.length; k++) {
    const at = k * 5, x = path.coords[at], y = path.coords[at + 1], z = path.coords[at + 2], kind = path.kinds[k];
    out[k] = kind === 0 ? { t: 'rapid', x, y, z, role: 'rapid' }
      : kind === 1 ? { t: 'feed', x, y, z, role: 'cut' }
      : { t: 'arc', x, y, z, i: path.coords[at + 3], j: path.coords[at + 4], cw: kind === 2, role: 'cut' };
  }
  return out;
}

export interface LinkProofJob {
  /** This level's moves. */
  moves: IrMove[];
  /** The path before this level: replayed, not planned. */
  prefix?: PackedPath;
  stock: FieldSnapshot;
  predecessorReplay?: PredecessorStockReplay;
  retainedPart?: FieldSnapshot;
  cutter: CutterSpec;
  clearanceZ: number;
  materialTopZ: number;
  stockProven: boolean;
  initialTip: ToolTipPosition | null;
  motion: SharedLinking['motion'];
  finishedPart?: { positions: Float32Array | Float64Array; indices: Uint32Array };
  stockBounds?: SharedLinking['stockBounds'];
}

export interface LinkProofResult { moves: IrMove[]; report: TraverseSafetyReport }

/** One level's proof. Runs unchanged in a planner worker or in-line. */
export function runLinkProofJob(job: LinkProofJob, progress: Pick<TraverseSafetyInput, 'onTick' | 'onProgress'> = {}): LinkProofResult {
  const prefix = job.prefix ? unpackPath(job.prefix) : [];
  const proof = enforceTraverseSafety(prefix.length > 0 ? prefix.concat(job.moves) : job.moves, {
    ...progress, stock: restoreField(job.stock), cutter: job.cutter, clearanceZ: job.clearanceZ, materialTopZ: job.materialTopZ,
    stockProven: job.stockProven, initialTip: job.initialTip,
    sharedLinking: {
      adaptive3d: true,
      predecessorReplay: job.predecessorReplay,
      motion: job.motion,
      ...(prefix.length > 0 ? { replayOnlyBefore: prefix.length } : {}),
      ...(job.finishedPart ? { finishedPart: job.finishedPart as SharedLinking['finishedPart'] } : {}),
      ...(job.retainedPart ? { retainedPart: restoreField(job.retainedPart) } : {}),
      ...(job.stockBounds ? { stockBounds: job.stockBounds } : {}),
    },
  });
  return { moves: proof.moves, report: proof.report };
}

type PrefixProof = (moves: IrMove[]) => LinkProofResult;
const preparedPrefixes = new WeakMap<PrefixProof, { job: LinkProofJob; state: TraverseProofCheckpoint }>();

/** Prepare an immutable replay boundary once, then prove suffixes on private branches.
 * The ordinary whole/level publication path remains the final proof authority.
 */
export function prepareLinkProofPrefix(job: LinkProofJob, progress: Pick<TraverseSafetyInput, 'onTick' | 'onProgress'> = {}, previous?: PrefixProof): PrefixProof | undefined {
  if (!job.prefix || !job.prefix.kinds.length || !linkRuntime().forkStock) return undefined;
  let prefix = unpackPath(job.prefix);
  const prior = previous ? preparedPrefixes.get(previous) : undefined;
  const old = prior?.job;
  const extendsPrior = old?.prefix && old.stock === job.stock && old.retainedPart === job.retainedPart &&
    old.predecessorReplay === job.predecessorReplay && old.cutter === job.cutter && old.motion === job.motion && old.finishedPart === job.finishedPart &&
    old.stockBounds === job.stockBounds && old.clearanceZ === job.clearanceZ && old.materialTopZ === job.materialTopZ &&
    old.stockProven === job.stockProven && old.initialTip === job.initialTip && old.prefix.kinds.length <= job.prefix.kinds.length &&
    old.prefix.kinds.every((v,i)=>v===job.prefix!.kinds[i]) && old.prefix.coords.every((v,i)=>v===job.prefix!.coords[i]);
  const resume = extendsPrior ? prior!.state : undefined;
  if (extendsPrior) prefix = prefix.slice(old!.prefix!.kinds.length);
  const stock = restoreField(job.stock);
  const retainedPart = job.retainedPart ? restoreField(job.retainedPart) : undefined;
  let checkpoint: TraverseProofCheckpoint | undefined;
  const sharedLinking = { adaptive3d: true, predecessorReplay: job.predecessorReplay, motion: job.motion, finishedPart: job.finishedPart as SharedLinking['finishedPart'],
    retainedPart, stockBounds: job.stockBounds };
  if (prefix.length) enforceTraverseSafety(prefix, { ...progress, stock, replayCallerStock: false, cutter: job.cutter, clearanceZ: job.clearanceZ,
    materialTopZ: job.materialTopZ, stockProven: job.stockProven, initialTip: resume?.links.previous ?? job.initialTip,
    sharedLinking: { ...sharedLinking, resume, replayOnlyBefore: prefix.length, onReplayCheckpoint: state => { checkpoint = state; } } });
  checkpoint ??= resume;
  if (!checkpoint) return undefined;
  const state = checkpoint;
  const branch: PrefixProof = moves => enforceTraverseSafety(moves, { ...progress, stock, replayCallerStock: false, cutter: job.cutter,
    clearanceZ: job.clearanceZ, materialTopZ: job.materialTopZ, stockProven: job.stockProven,
    initialTip: state.links.previous, sharedLinking: { ...sharedLinking, resume: state } });
  preparedPrefixes.set(branch, { job, state });
  return branch;
}

/**
 * Where the path is split: at the first non-cutting move after a cut, when the next cut runs at
 * another depth and the piece so far holds at least `minMoves` moves. Returns the start index of
 * every piece plus the path length.
 */
export function levelBounds(moves: readonly IrMove[], minMoves = Math.max(4000, Math.ceil(moves.length / 24))): number[] {
  const bounds = [0];
  let lastCutZ: number | undefined;
  let spanStart = -1;
  for (let i = 0; i < moves.length; i++) {
    const move = moves[i];
    if (move.role === 'cut') {
      if (lastCutZ !== undefined && Math.abs(move.z - lastCutZ) > 1e-6 && spanStart > 0
          && spanStart - bounds[bounds.length - 1] >= minMoves) bounds.push(spanStart);
      lastCutZ = move.z;
      spanStart = -1;
    } else if (spanStart < 0) spanStart = i;
  }
  bounds.push(moves.length);
  return bounds;
}
