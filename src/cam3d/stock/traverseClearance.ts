// cam3d stock: "is this traverse clear of material?" -- the read-only mirror of
// removeSweep.
//
// WO-096. removeSweep answers "what does this move REMOVE". This module answers
// the safety question nobody was asking: "what would this move HIT". Same field,
// same cutter profile, same capsule footprint -- but it never mutates and it
// reports the worst intrusion instead of a removed volume.
//
// COLLISION MODEL (mirrors cutterProfile.ts exactly). With the tool tip at z,
// the cutter occupies, in a column at radial distance r from the tool axis,
// everything from z + height(r) UPWARD (the shank continues forever -- which is
// why one z-dexel interval per column is exact here, D-016). So a column with
// material top T collides iff
//     T > z + height(r)
// and the INTRUSION depth is T - (z + height(r)) mm.
//
// CONSERVATIVE BY CONSTRUCTION -- this is a safety query, so every approximation
// leans toward "unsafe":
//  - horizontal moves (z0 === z1) use the exact closed-form point-to-segment
//    distance, same as sweepHorizontal;
//  - z-VARYING moves are evaluated at the LOWEST tip z of the whole segment,
//    so the answer can only over-report, never miss a hit between samples
//    (removeSweep's stepping is allowed to under-remove; a safety check is not
//    allowed to under-detect);
//  - an EMPTY column (top === bottom, the canonical empty encoding) holds no
//    material and is skipped.
//
// Determinism (D-006): fixed iteration order (j outer, i inner), no RNG; the
// reported witness column is the worst one, ties broken by first-seen order.

import type { CutterSpec } from '../kernel/types';
import { sweepProfile, profileHeight } from './cutterProfile';
import { capsuleRowBounds } from './capsuleRows';
import type { LinearMove } from './removeSweep';
import type { ZDexelField } from './zdexel';
import type {TraverseTopTiles} from './traverseTopTiles';

/** Worst material contact found under a swept move. */
export interface TraverseIntrusion {
  /**
   * Depth the material rises INTO the tool, mm. <= 0 means the move is clear
   * (and its magnitude is the smallest gap found under the swept footprint);
   * -Infinity means the footprint touched no material at all.
   */
  intrusionMm: number;
  /** Center of the worst column, mm (NaN when nothing was under the sweep). */
  x: number;
  y: number;
  /** Material top of the worst column, mm. */
  materialTopZ: number;
  /** Tool-tip z at which the cutter just touches the worst column. */
  contactTipZ: number;
  /** Tool tip z the worst column was judged against, mm. */
  tipZ: number;
  /** Columns inspected (footprint size); 0 means the sweep left the field. */
  columnsTested: number;
}

const CLEAR: TraverseIntrusion = Object.freeze({
  intrusionMm: Number.NEGATIVE_INFINITY,
  x: NaN,
  y: NaN,
  materialTopZ: NaN,
  contactTipZ: NaN,
  tipZ: NaN,
  columnsTested: 0,
});

/** Inclusive column-index range whose CENTERS can lie within [lo, hi]. */
const idxFirst = (lo: number, origin: number, cell: number): number => Math.max(0, Math.floor((lo - origin) / cell - 0.5));
const idxLast = (hi: number, origin: number, cell: number, n: number): number => Math.min(n - 1, Math.ceil((hi - origin) / cell - 0.5));
function idxRange(lo: number, hi: number, origin: number, cell: number, n: number): [number, number] {
  const a = Math.max(0, Math.floor((lo - origin) / cell - 0.5));
  const b = Math.min(n - 1, Math.ceil((hi - origin) / cell - 0.5));
  return [a, b];
}

/**
 * Worst material intrusion into the cutter along a linear tool-tip move.
 *
 * Positive `intrusionMm` means the move drives the tool through material that
 * is still standing in `field` -- for a rapid or a traverse that is a crash.
 * Flat, ball and bull-nose cutters are supported.
 */
export function maxTraverseIntrusion(field: ZDexelField, move: LinearMove, cutter: CutterSpec, ignore?: (x:number,y:number,top:number,tip:number)=>boolean): TraverseIntrusion {
  return queryTraverseIntrusion(field,move,cutter,undefined,ignore)
}

/** Internal lowering-only stock port. The caller certifies a ceiling on ALL
 * stored tops belonging to this field, after materializing the swept footprint.
 * A flat cutter reaching that ceiling has found the exact maximum. Keep the
 * accumulated first witness: distinct tops can subtract to the same double.
 * Never use this certificate after externally raising a field's public arrays.
 * Curved profiles and nonfinite certificates retain the full-scan oracle.
 */
export function maxTraverseIntrusionBelowCeiling(field: ZDexelField, move: LinearMove, cutter: CutterSpec, ceiling: number, ignore?: (x:number,y:number,top:number,tip:number)=>boolean, tiles?: TraverseTopTiles): TraverseIntrusion {
  return queryTraverseIntrusion(field,move,cutter,undefined,ignore,Math.fround(ceiling),tiles?.belongsTo(field) ? tiles : undefined)
}

/** Boolean proof can stop at the first rejecting column; roof queries cannot. */
export function isTraverseClear(field: ZDexelField, move: LinearMove, cutter: CutterSpec, toleranceMm: number, ignore?: (x:number,y:number,top:number,tip:number)=>boolean, tiles?:TraverseTopTiles): boolean {
  if(tiles?.belongsTo(field)&&Number.isFinite(toleranceMm))
    return tiledTraverseIsClear(field,move,cutter,toleranceMm,ignore,tiles)
  return queryTraverseIntrusion(field,move,cutter,toleranceMm,ignore,undefined,tiles?.belongsTo(field) ? tiles : undefined).intrusionMm <= toleranceMm
}

/** WO-7: exact Boolean form of "is any standing column under this flat
 * footprint at or above `threshold`?". It accepts exactly the columns
 * maxTraverseIntrusion tests (centres within the swept radius, empty columns
 * skipped) and answers the same question as comparing that scan's highest top
 * with `threshold`, but walks the footprint one top tile at a time, skips any
 * tile whose stored maximum is already below `threshold`, and stops at the
 * first witness. Tile maxima are float32 maxima of the float32 tops, so the
 * skip is exact; stale or unmeasured (+Infinity) tiles only skip less. Each
 * tile row is clipped to a conservative capsule band; the per-column distance
 * test stays the certificate.
 */
export function hasStandingTopAtOrAbove(field: ZDexelField, move: Pick<LinearMove, 'x0' | 'y0' | 'x1' | 'y1'>, diameter: number, threshold: number, tiles?: TraverseTopTiles, ignoreMaterial?: (x: number, y: number, top: number) => boolean): boolean {
  for (const v of [move.x0, move.y0, move.x1, move.y1]) {
    if (!Number.isFinite(v)) throw new Error('hasStandingTopAtOrAbove: finite XY endpoints are required.');
  }
  const R = sweepProfile({ kind: 'flat', diameter }).radius;
  const r2 = R * R;
  const { nx, ny, cell, originX, originY, top, bottom } = field;
  const ax = move.x0, ay = move.y0, bx = move.x1, by = move.y1;
  const abx = bx - ax, aby = by - ay;
  const ab2 = abx * abx + aby * aby;
  const [i0, i1] = idxRange(Math.min(ax, bx) - R, Math.max(ax, bx) + R, originX, cell, nx);
  const [j0, j1] = idxRange(Math.min(ay, by) - R, Math.max(ay, by) + R, originY, cell, ny);
  if (i0 > i1 || j0 > j1) return false;
  const useTiles = !!tiles && tiles.belongsTo(field);
  const pitch = useTiles ? tiles!.pitch : 8;
  const guard = 16 * Number.EPSILON * (Math.abs(ax) + Math.abs(ay) + Math.abs(bx) + Math.abs(by) + R + 1) + cell;
  const radius = R + guard;
  for (let ty = Math.floor(j0 / pitch); ty <= Math.floor(j1 / pitch); ty++) {
    const ja = Math.max(j0, ty * pitch), jb = Math.min(j1, ty * pitch + pitch - 1);
    const ya = originY + (ja + 0.5) * cell, yb = originY + (jb + 0.5) * cell;
    // Conservative X interval of the capsule over this band of row centres:
    // the segment clipped to the band widened by the radius, then widened again.
    let lo: number, hi: number;
    if (aby === 0) { lo = Math.min(ax, bx) - radius; hi = Math.max(ax, bx) + radius; }
    else {
      const p = (ya - radius - ay) / aby, q = (yb + radius - ay) / aby;
      const s0 = Math.max(0, Math.min(p, q)), s1 = Math.min(1, Math.max(p, q));
      if (s0 > s1) continue;
      const x0 = ax + abx * s0, x1 = ax + abx * s1;
      lo = Math.min(x0, x1) - radius; hi = Math.max(x0, x1) + radius;
    }
    const [ra, rb] = idxRange(lo, hi, originX, cell, nx);
    const ia = Math.max(i0, ra), ib = Math.min(i1, rb);
    for (let tx = Math.floor(ia / pitch); tx <= Math.floor(ib / pitch); tx++) {
      if (useTiles && tiles!.maxima[ty * tiles!.nx + tx] < threshold) continue;
      const ca = Math.max(ia, tx * pitch), cb = Math.min(ib, tx * pitch + pitch - 1);
      for (let j = ja; j <= jb; j++) {
        const wyOff = originY + (j + 0.5) * cell - ay;
        const rowBase = j * nx;
        for (let i = ca; i <= cb; i++) {
          const c = rowBase + i, t0 = top[c];
          if (!(t0 > bottom[c]) || !(t0 >= threshold)) continue;
          const wxOff = originX + (i + 0.5) * cell - ax;
          let d2: number;
          if (ab2 > 0) {
            let t = (wxOff * abx + wyOff * aby) / ab2;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const ex = wxOff - t * abx, ey = wyOff - t * aby;
            d2 = ex * ex + ey * ey;
          } else d2 = wxOff * wxOff + wyOff * wyOff;
          if (d2 <= r2 && !ignoreMaterial?.(originX + (i + 0.5) * cell, originY + (j + 0.5) * cell, t0)) return true;
        }
      }
    }
  }
  return false;
}

/** The material top maxTraverseIntrusion reports for a FLAT sweep, without
 * reading every column under it. Same columns (row clip, centre distance,
 * empty columns skipped) and the same witness: the full scan (j outer, i
 * inner) keeps the FIRST column whose intrusion equals the maximum, and
 * distinct tops can subtract to the same double. Removal only lowers tops, so
 * a top tile's stored maximum bounds all its columns (stale and unmeasured
 * +Infinity bounds only skip less). Phase 1 finds the highest standing top,
 * starting in the tile with the highest bound and skipping every tile whose
 * bound cannot beat it. Phase 2 replays the scan order only through tiles
 * that can tie that top and returns the first tying column. NaN when no
 * standing column lies under the sweep. Without tiles it IS the full scan.
 */
export function maxTraverseTopZ(field: ZDexelField, move: LinearMove, diameter: number, tiles?: TraverseTopTiles): number {
  if (!tiles || !tiles.belongsTo(field)) return queryTraverseIntrusion(field, move, { kind: 'flat', diameter }).materialTopZ;
  for (const [v, label] of [
    [move.x0, 'x0'], [move.y0, 'y0'], [move.z0, 'z0'],
    [move.x1, 'x1'], [move.y1, 'y1'], [move.z1, 'z1'],
  ] as const) {
    if (!Number.isFinite(v)) throw new Error(`maxTraverseIntrusion: move.${label} must be finite, got ${v}.`);
  }
  const R = sweepProfile({ kind: 'flat', diameter }).radius;
  const r2 = R * R;
  const { nx, ny, cell, originX, originY, top, bottom } = field;
  const ax = move.x0, ay = move.y0;
  const abx = move.x1 - move.x0, aby = move.y1 - move.y0;
  const ab2 = abx * abx + aby * aby;
  const clipRows = Math.abs(abx) > 2 * R && Math.abs(aby) > 2 * R;
  const tipZ = move.z0 === move.z1 ? move.z0 : Math.min(move.z0, move.z1);
  const [i0, i1] = idxRange(Math.min(move.x0, move.x1) - R, Math.max(move.x0, move.x1) + R, originX, cell, nx);
  const [j0, j1] = idxRange(Math.min(move.y0, move.y1) - R, Math.max(move.y0, move.y1) + R, originY, cell, ny);
  if (i0 > i1 || j0 > j1) return NaN;
  // Conservative per-row ranges; the distance test rejects extra columns.
  const rowLo = new Int32Array(j1 - j0 + 1), rowHi = new Int32Array(j1 - j0 + 1);
  for (let j = j0; j <= j1; j++) {
    let a = i0, b = i1;
    if (clipRows) {
      const [lo, hi] = capsuleRowBounds(ax, ay, move.x1, move.y1, R, originY + (j + 0.5) * cell);
      const [first, last] = idxRange(lo, hi, originX, cell, nx);
      a = Math.max(i0, first); b = Math.min(i1, last);
    }
    rowLo[j - j0] = a; rowHi[j - j0] = b;
  }
  const p = tiles.pitch, maxima = tiles.maxima, tilesX = tiles.nx;
  const ty0 = Math.floor(j0 / p), ty1 = Math.floor(j1 / p);
  // Each tile row's column-tile span: the union of its rows' ranges.
  const spanLo = new Int32Array(ty1 - ty0 + 1).fill(-1), spanHi = new Int32Array(ty1 - ty0 + 1).fill(-2);
  for (let ty = ty0; ty <= ty1; ty++) {
    let lo = Infinity, hi = -Infinity;
    for (let j = Math.max(j0, ty * p); j <= Math.min(j1, ty * p + p - 1); j++) {
      if (rowLo[j - j0] > rowHi[j - j0]) continue;
      lo = Math.min(lo, rowLo[j - j0]); hi = Math.max(hi, rowHi[j - j0]);
    }
    if (lo <= hi) { spanLo[ty - ty0] = Math.floor(lo / p); spanHi[ty - ty0] = Math.floor(hi / p); }
  }
  let best = Number.NEGATIVE_INFINITY;
  const scanTile = (tx: number, ty: number): void => {
    for (let j = Math.max(j0, ty * p); j <= Math.min(j1, ty * p + p - 1); j++) {
      const a = Math.max(rowLo[j - j0], tx * p), b = Math.min(rowHi[j - j0], tx * p + p - 1);
      const wyOff = originY + (j + 0.5) * cell - ay, rowBase = j * nx;
      for (let i = a; i <= b; i++) {
        const c = rowBase + i, t0 = top[c];
        if (!(t0 > bottom[c]) || !(t0 > best)) continue;
        const wxOff = originX + (i + 0.5) * cell - ax;
        let d2: number;
        if (ab2 > 0) {
          let t = (wxOff * abx + wyOff * aby) / ab2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const ex = wxOff - t * abx, ey = wyOff - t * aby;
          d2 = ex * ex + ey * ey;
        } else d2 = wxOff * wxOff + wyOff * wyOff;
        if (d2 <= r2) best = t0;
      }
    }
  };
  // Phase 1: seed from the highest bound, then only tiles that can beat it.
  let seedX = -1, seedY = -1, seedBound = Number.NEGATIVE_INFINITY;
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = spanLo[ty - ty0]; tx <= spanHi[ty - ty0]; tx++) {
    const m = maxima[ty * tilesX + tx];
    if (!(m <= seedBound)) { seedX = tx; seedY = ty; seedBound = m; if (m !== m || m === Infinity) break; }
  }
  if (seedX < 0) return NaN;
  scanTile(seedX, seedY);
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = spanLo[ty - ty0]; tx <= spanHi[ty - ty0]; tx++) {
    if (tx === seedX && ty === seedY) continue;
    if (maxima[ty * tilesX + tx] <= best) continue;
    scanTile(tx, ty);
  }
  if (best === Number.NEGATIVE_INFINITY) return NaN;
  // Phase 2: the first column in scan order whose intrusion ties the maximum.
  const target = best - tipZ;
  for (let j = j0; j <= j1; j++) {
    const a = rowLo[j - j0], b = rowHi[j - j0], rowBase = j * nx, tileRow = Math.floor(j / p) * tilesX;
    const wyOff = originY + (j + 0.5) * cell - ay;
    for (let i = a; i <= b; i++) {
      if (i === a || i % p === 0) {
        if (maxima[tileRow + Math.floor(i / p)] - tipZ < target) { i = Math.min(b, Math.floor(i / p) * p + p - 1); continue; }
      }
      const c = rowBase + i, t0 = top[c];
      if (!(t0 > bottom[c]) || t0 - tipZ !== target) continue;
      const wxOff = originX + (i + 0.5) * cell - ax;
      let d2: number;
      if (ab2 > 0) {
        let t = (wxOff * abx + wyOff * aby) / ab2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = wxOff - t * abx, ey = wyOff - t * aby;
        d2 = ex * ex + ey * ey;
      } else d2 = wxOff * wxOff + wyOff * wyOff;
      if (d2 <= r2) return t0;
    }
  }
  return best;
}

const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
/** The next float32 below a finite float32 value. */
function previousFloat32(t: number): number {
  if (t === 0) return -(2 ** -149);
  f32[0] = t;
  if (t > 0) u32[0]--; else u32[0]++;
  return f32[0];
}

/** Boolean form of `maxTraverseTopZ(...) + hop > z`: true or false when a
 * standing column lies under the flat sweep, undefined when none does (the
 * NaN case). Any standing top T with T + hop > z is a witness unless the
 * full scan's first-witness rule could report a LOWER top that subtracts from
 * the tip to the same double. That needs T's float32 predecessor to tie T, so
 * a tying witness falls back to the exact top; every other witness decides at
 * once. Tiles whose bound cannot pass `z` are skipped.
 */
export function traverseRoofExceeds(field: ZDexelField, move: LinearMove, diameter: number, hop: number, z: number, tiles?: TraverseTopTiles): boolean | undefined {
  const exact = (): boolean | undefined => {
    const top = maxTraverseTopZ(field, move, diameter, tiles);
    return Number.isFinite(top) ? top + hop > z : undefined;
  };
  if (!tiles || !tiles.belongsTo(field)) return exact();
  for (const [v, label] of [
    [move.x0, 'x0'], [move.y0, 'y0'], [move.z0, 'z0'],
    [move.x1, 'x1'], [move.y1, 'y1'], [move.z1, 'z1'],
  ] as const) {
    if (!Number.isFinite(v)) throw new Error(`maxTraverseIntrusion: move.${label} must be finite, got ${v}.`);
  }
  const R = sweepProfile({ kind: 'flat', diameter }).radius;
  const r2 = R * R;
  const { nx, ny, cell, originX, originY, top, bottom } = field;
  const ax = move.x0, ay = move.y0;
  const abx = move.x1 - move.x0, aby = move.y1 - move.y0;
  const ab2 = abx * abx + aby * aby;
  const clipRows = Math.abs(abx) > 2 * R && Math.abs(aby) > 2 * R;
  const tipZ = move.z0 === move.z1 ? move.z0 : Math.min(move.z0, move.z1);
  const [i0, i1] = idxRange(Math.min(move.x0, move.x1) - R, Math.max(move.x0, move.x1) + R, originX, cell, nx);
  const [j0, j1] = idxRange(Math.min(move.y0, move.y1) - R, Math.max(move.y0, move.y1) + R, originY, cell, ny);
  if (i0 > i1 || j0 > j1) return undefined;
  const p = tiles.pitch, maxima = tiles.maxima, tilesX = tiles.nx;
  // Conservative column range for row j; the distance test stays exact.
  let rowA = 0, rowB = -1;
  const rowRange = (j: number): void => {
    rowA = i0; rowB = i1;
    if (clipRows) {
      const [lo, hi] = capsuleRowBounds(ax, ay, move.x1, move.y1, R, originY + (j + 0.5) * cell);
      const [first, last] = idxRange(lo, hi, originX, cell, nx);
      rowA = Math.max(i0, first); rowB = Math.min(i1, last);
    }
  };
  // A superset of a tile row's column ranges: the segment clipped to the
  // band's row centres widened by more than capsuleRowBounds' radius, plus a cell.
  const wide = R + 32 * Number.EPSILON * (Math.abs(ax) + Math.abs(ay) + Math.abs(move.x1) + Math.abs(move.y1) + R + 1) + cell;
  let standing = false, skipped = false;
  // 1: a column that passes `z`; -1: a tying one; 0: none in this tile.
  const scanTile = (tx: number, ty: number, existence: boolean): number => {
    for (let j = Math.max(j0, ty * p); j <= Math.min(j1, ty * p + p - 1); j++) {
      rowRange(j);
      const a = Math.max(rowA, tx * p), b = Math.min(rowB, tx * p + p - 1);
      const wyOff = originY + (j + 0.5) * cell - ay, rowBase = j * nx;
      for (let i = a; i <= b; i++) {
        const c = rowBase + i, t0 = top[c];
        if (!(t0 > bottom[c])) continue;
        if (!existence && standing && !(t0 + hop > z)) continue;
        const wxOff = originX + (i + 0.5) * cell - ax;
        let d2: number;
        if (ab2 > 0) {
          let t = (wxOff * abx + wyOff * aby) / ab2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const ex = wxOff - t * abx, ey = wyOff - t * aby;
          d2 = ex * ex + ey * ey;
        } else d2 = wxOff * wxOff + wyOff * wyOff;
        if (d2 > r2) continue;
        standing = true;
        if (existence) return 0;
        if (t0 + hop > z) return previousFloat32(t0) - tipZ < t0 - tipZ ? 1 : -1;
      }
    }
    return 0;
  };
  const walk = (existence: boolean): number => {
    for (let ty = Math.floor(j0 / p); ty <= Math.floor(j1 / p); ty++) {
      let ia = i0, ib = i1;
      if (clipRows) {
        const ya = originY + (Math.max(j0, ty * p) + 0.5) * cell, yb = originY + (Math.min(j1, ty * p + p - 1) + 0.5) * cell;
        const u = (ya - wide - ay) / aby, v = (yb + wide - ay) / aby;
        const s0 = Math.max(0, Math.min(u, v)), s1 = Math.min(1, Math.max(u, v));
        if (s0 > s1) continue;
        const xa = ax + abx * s0, xb = ax + abx * s1;
        const [ra, rb] = idxRange(Math.min(xa, xb) - wide, Math.max(xa, xb) + wide, originX, cell, nx);
        ia = Math.max(i0, ra); ib = Math.min(i1, rb);
      }
      for (let tx = Math.floor(ia / p); tx <= Math.floor(ib / p); tx++) {
        if (existence) { scanTile(tx, ty, true); if (standing) return 0; continue; }
        // Stale and unmeasured (+Infinity) bounds only skip less.
        if (!(maxima[ty * tilesX + tx] + hop > z)) { skipped = true; continue; }
        const found = scanTile(tx, ty, false);
        if (found !== 0) return found;
      }
    }
    return 0;
  };
  const found = walk(false);
  if (found === 1) return true;
  if (found === -1) return exact();
  if (standing) return false;
  if (!skipped) return undefined;
  walk(true);
  return standing ? false : undefined;
}

/** Boolean proofs keep the original exact tests without allocating witnesses. */
function tiledTraverseIsClear(
  field: ZDexelField,
  move: LinearMove,
  cutter: CutterSpec,
  stopAboveMm: number,
  ignore: ((x:number,y:number,top:number,tip:number)=>boolean) | undefined,
  tiles: TraverseTopTiles,
): boolean {
  // Pack v4: this query runs millions of times in a link proof and used to build seven small lists per call for
  // this check alone (a quarter of the 72 GB the tray's link proof allocated). The lists are built only on failure.
  if (!(Number.isFinite(move.x0) && Number.isFinite(move.y0) && Number.isFinite(move.z0)
      && Number.isFinite(move.x1) && Number.isFinite(move.y1) && Number.isFinite(move.z1))) {
    for (const [v, label] of [
      [move.x0, 'x0'], [move.y0, 'y0'], [move.z0, 'z0'],
      [move.x1, 'x1'], [move.y1, 'y1'], [move.z1, 'z1'],
    ] as const) {
      if (!Number.isFinite(v)) {
        throw new Error(`maxTraverseIntrusion: move.${label} must be finite, got ${v}.`);
      }
    }
  }

  const prof = sweepProfile(cutter);
  const R = prof.radius;
  const isBall = prof.kind === 'ball';
  const r2 = R * R;

  const { nx, ny, cell, originX, originY, top, bottom } = field;
  const ax = move.x0;
  const ay = move.y0;
  const abx = move.x1 - move.x0;
  const aby = move.y1 - move.y0;
  const ab2 = abx * abx + aby * aby;
  const clipRows = Math.abs(abx) > 2 * R && Math.abs(aby) > 2 * R;
  // Z-varying (and vertical) moves are judged at the LOWEST tip z of the whole
  // segment -- the conservative choice (see module header).
  const tipZ = move.z0 === move.z1 ? move.z0 : Math.min(move.z0, move.z1);

  const i0 = idxFirst(Math.min(move.x0, move.x1) - R, originX, cell);
  const i1 = idxLast(Math.max(move.x0, move.x1) + R, originX, cell, nx);
  const j0 = idxFirst(Math.min(move.y0, move.y1) - R, originY, cell);
  const j1 = idxLast(Math.max(move.y0, move.y1) + R, originY, cell, ny);

  // Boolean flat-cutter proofs need no first/worst witness. Visit each top
  // tile once instead of caching and re-reading its proof on every row.
  // Removal only lowers tops: a tile maximum below the rejection threshold
  // certifies all its columns. Doubt still takes the exact column test.
  const pitch = tiles.pitch;
  const tx0 = Math.floor(i0 / pitch), tx1 = Math.floor(i1 / pitch);
  for (let ty = Math.floor(j0 / pitch); ty <= Math.floor(j1 / pitch); ty++) {
    const ja = Math.max(j0, ty * pitch), jb = Math.min(j1, (ty + 1) * pitch - 1);
    let firstTx = tx0, lastTx = tx1;
    if (clipRows && tx0 < tx1) {
      // Enclose every row centre in this band with the same conservative
      // capsule bound used by deferred replay. Exact column tests remain.
      const midY = originY + (ja + jb + 1) * cell / 2;
      const [lo, hi] = capsuleRowBounds(ax, ay, move.x1, move.y1, R + (jb - ja) * cell / 2 + cell, midY);
      firstTx = Math.max(tx0, Math.floor(idxFirst(lo, originX, cell) / pitch));
      lastTx = Math.min(tx1, Math.floor(idxLast(hi, originX, cell, nx) / pitch));
    }
    for (let tx = firstTx; tx <= lastTx; tx++) {
      if (tiles.maxima[ty * tiles.nx + tx] - tipZ <= stopAboveMm) continue;
      // A ball's lowest possible height over the tile tightens the bound.
      if (isBall && tiles.clear(tx, ty, move, R, true, stopAboveMm)) continue;
      const ia = Math.max(i0, tx * pitch), ib = Math.min(i1, (tx + 1) * pitch - 1);
      // A tile whose every column centre lies farther than R from the segment
      // holds no column the distance test below could accept.
      {
        const xa = originX + (ia + 0.5) * cell, xb = originX + (ib + 0.5) * cell;
        const ya = originY + (ja + 0.5) * cell, yb = originY + (jb + 0.5) * cell;
        const cx = (xa + xb) / 2 - ax, cy = (ya + yb) / 2 - ay;
        const t = ab2 > 0 ? Math.max(0, Math.min(1, (cx * abx + cy * aby) / ab2)) : 0;
        const half = Math.hypot(xb - xa, yb - ya) / 2;
        const pad = 128 * Number.EPSILON * (Math.abs(ax) + Math.abs(ay) + Math.abs(move.x1) + Math.abs(move.y1) + Math.abs(xa) + Math.abs(ya) + R + 1);
        if (Math.hypot(cx - t * abx, cy - t * aby) - half - pad > R) continue;
      }
      for (let j = ja; j <= jb; j++) {
        const cy = originY + (j + 0.5) * cell, wyOff = cy - ay, rowBase = j * nx;
        for (let i = ia; i <= ib; i++) {
          const c = rowBase + i, t0 = top[c], intrusion = t0 - tipZ;
          if (!(t0 > bottom[c]) || intrusion <= stopAboveMm) continue;
          const cx = originX + (i + 0.5) * cell, wxOff = cx - ax;
          const t = ab2 > 0 ? Math.max(0, Math.min(1, (wxOff * abx + wyOff * aby) / ab2)) : 0;
          const ex = wxOff - t * abx, ey = wyOff - t * aby, d2 = ex * ex + ey * ey;
          if (d2 > r2) continue;
          if (prof.kind !== 'flat') {
            // The same radial height and comparison as the full scan below.
            const heightAboveTip = prof.kind === 'bull' ? profileHeight('bull', R, Math.sqrt(d2), prof.cornerRadius) : R - Math.sqrt(r2 - d2), ballIntrusion = t0 - (tipZ + heightAboveTip);
            if (ignore && ballIntrusion > 0 && ignore(cx, cy, t0, tipZ)) continue;
            if (!(ballIntrusion > stopAboveMm)) continue;
            return false;
          }
          if (ignore && intrusion > 0 && ignore(cx, cy, t0, tipZ)) continue;
          return false;
        }
      }
    }
  }
  return true;

}

function queryTraverseIntrusion(
  field: ZDexelField,
  move: LinearMove,
  cutter: CutterSpec,
  stopAboveMm?: number,
  ignore?: (x:number,y:number,top:number,tip:number)=>boolean,
  ceiling?: number,
  tiles?:TraverseTopTiles,
): TraverseIntrusion {
  // Pack v4: this query runs millions of times in a link proof and used to build seven small lists per call for
  // this check alone (a quarter of the 72 GB the tray's link proof allocated). The lists are built only on failure.
  if (!(Number.isFinite(move.x0) && Number.isFinite(move.y0) && Number.isFinite(move.z0)
      && Number.isFinite(move.x1) && Number.isFinite(move.y1) && Number.isFinite(move.z1))) {
    for (const [v, label] of [
      [move.x0, 'x0'], [move.y0, 'y0'], [move.z0, 'z0'],
      [move.x1, 'x1'], [move.y1, 'y1'], [move.z1, 'z1'],
    ] as const) {
      if (!Number.isFinite(v)) {
        throw new Error(`maxTraverseIntrusion: move.${label} must be finite, got ${v}.`);
      }
    }
  }

  const prof = sweepProfile(cutter);
  const R = prof.radius;
  const isBall = prof.kind === 'ball';
  const certifiedCeiling = prof.kind === 'flat' && Number.isFinite(ceiling);
  const r2 = R * R;

  const { nx, ny, cell, originX, originY, top, bottom } = field;
  const ax = move.x0;
  const ay = move.y0;
  const abx = move.x1 - move.x0;
  const aby = move.y1 - move.y0;
  const ab2 = abx * abx + aby * aby;
  const clipRows = ab2 === 0 || (Math.abs(abx) > 2 * R && Math.abs(aby) > 2 * R);
  // Z-varying (and vertical) moves are judged at the LOWEST tip z of the whole
  // segment -- the conservative choice (see module header).
  const tipZ = move.z0 === move.z1 ? move.z0 : Math.min(move.z0, move.z1);

  const i0 = idxFirst(Math.min(move.x0, move.x1) - R, originX, cell);
  const i1 = idxLast(Math.max(move.x0, move.x1) + R, originX, cell, nx);
  const j0 = idxFirst(Math.min(move.y0, move.y1) - R, originY, cell);
  const j1 = idxLast(Math.max(move.y0, move.y1) + R, originY, cell, ny);


  let worst = Number.NEGATIVE_INFINITY;
  let wx = NaN;
  let wy = NaN;
  let wTop = NaN;
  let wHeightAboveTip = 0;
  let tested = 0;
  let tileProofs:Map<number,boolean>|undefined;

  rows: for (let j = j0; j <= j1; j++) {
    const cy = originY + (j + 0.5) * cell;
    const wyOff = cy - ay;
    const rowBase = j * nx;
    let rowI0=i0,rowI1=i1;
    if(clipRows) {
      const [lo,hi]=capsuleRowBounds(ax,ay,move.x1,move.y1,R,cy);
      rowI0=Math.max(i0,idxFirst(lo,originX,cell));rowI1=Math.min(i1,idxLast(hi,originX,cell,nx));
    }
    for (let i = rowI0; i <= rowI1; i++) {
      // Worst-intrusion queries: a tile whose stored maximum cannot beat the
      // worst found so far holds no new witness. Every profile rises from the
      // tip, so top - tip bounds each column's intrusion; ties keep the first.
      if(tiles && stopAboveMm===undefined && (i===rowI0 || i%tiles.pitch===0) &&
        tiles.maxima[Math.floor(j/tiles.pitch)*tiles.nx+Math.floor(i/tiles.pitch)] - tipZ <= worst) {
        i=Math.min(rowI1,(Math.floor(i/tiles.pitch)+1)*tiles.pitch-1);continue
      }
      if(tiles && stopAboveMm!==undefined && (i===rowI0 || i%tiles.pitch===0)) {
        const x=Math.floor(i/tiles.pitch),y=Math.floor(j/tiles.pitch),key=y*tiles.nx+x;
        tileProofs??=new Map<number,boolean>();
        let clear=tileProofs.get(key);
        if(clear===undefined) {clear=tiles.clear(x,y,move,R,isBall,stopAboveMm);tileProofs.set(key,clear)}
        if(clear) {i=Math.min(rowI1,(x+1)*tiles.pitch-1);continue}
      }
      if (stopAboveMm !== undefined) {
        const c = rowBase + i, t = top[c];
        // All supported profiles rise from the tip. If even the flat lower
        // bound cannot reject, the radial projection and ball sqrt cannot
        // change the Boolean answer. The full maximum/witness oracle is intact.
        if (!(t > bottom[c]) || t - tipZ <= stopAboveMm) continue;
      }
      const cx = originX + (i + 0.5) * cell;
      const wxOff = cx - ax;
      let d2: number;
      if (ab2 > 0) {
        let t = (wxOff * abx + wyOff * aby) / ab2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = wxOff - t * abx;
        const ey = wyOff - t * aby;
        d2 = ex * ex + ey * ey;
      } else {
        d2 = wxOff * wxOff + wyOff * wyOff;
      }
      if (d2 > r2) continue;
      tested++;
      const c = rowBase + i;
      const t0 = top[c];
      // Canonical empty encoding: top === bottom means no material here.
      if (!(t0 > bottom[c])) continue;
      const heightAboveTip = prof.kind === 'bull' ? profileHeight('bull', R, Math.sqrt(d2), prof.cornerRadius) : isBall ? R - Math.sqrt(r2 - d2) : 0;
      const intrusion = t0 - (tipZ + heightAboveTip);
      if(ignore && intrusion>0 && ignore(cx,cy,t0,tipZ)) continue;
      if (stopAboveMm !== undefined && intrusion > stopAboveMm) {
        return {intrusionMm:intrusion,x:cx,y:cy,materialTopZ:t0,
          contactTipZ:t0-heightAboveTip,tipZ,columnsTested:tested}
      }
      if (intrusion > worst) {
        worst = intrusion;
        wx = cx;
        wy = cy;
        wTop = t0;
        wHeightAboveTip = heightAboveTip;
      }
      if (certifiedCeiling && t0 === ceiling) break rows;
    }
  }

  if (tested === 0) return CLEAR;
  if (worst === Number.NEGATIVE_INFINITY) {
    return {
      intrusionMm: worst,
      x: NaN,
      y: NaN,
      materialTopZ: NaN,
      contactTipZ: NaN,
      tipZ,
      columnsTested: tested,
    };
  }
  return {
    intrusionMm: worst,
    x: wx,
    y: wy,
    materialTopZ: wTop,
    contactTipZ: wTop - wHeightAboveTip,
    tipZ,
    columnsTested: tested,
  };
}

/** How much of the cutter face still stands above a plunge floor. */
export interface PlungeUncut {
  /** Columns whose centre lies under the cutter disk (0 = the disk left the field). */
  columns: number;
  /** Of those, columns with material still above the tool tip at `tipZ`. */
  uncutColumns: number;
  /** uncutColumns / columns (0 when nothing is under the disk). */
  fraction: number;
  /** Highest tool-tip contact among the uncut columns (-Infinity when none). */
  highestContactTipZ: number;
}

/**
 * Fraction of the cutter face that would meet standing material on a straight
 * descent to `tipZ` at (x, y) -- the honest measure for "is this plunge into
 * a cleared shaft or into a wall of stock". Same footprint test as
 * maxTraverseIntrusion (column centres within R, ball height per column), so
 * the two agree column for column; this one counts instead of taking the worst.
 * A column counts as uncut when its top is more than `eps` above the tip.
 */
export function plungeUncutFraction(
  field: ZDexelField,
  x: number,
  y: number,
  tipZ: number,
  cutter: CutterSpec,
  eps = 1e-3,
): PlungeUncut {
  const prof = sweepProfile(cutter);
  const R = prof.radius;
  const isBall = prof.kind === 'ball';
  const r2 = R * R;
  const { nx, ny, cell, originX, originY, top, bottom } = field;
  const [i0, i1] = idxRange(x - R, x + R, originX, cell, nx);
  const [j0, j1] = idxRange(y - R, y + R, originY, cell, ny);
  let columns = 0;
  let uncut = 0;
  let highest = Number.NEGATIVE_INFINITY;
  for (let j = j0; j <= j1; j++) {
    const dy = originY + (j + 0.5) * cell - y;
    const rowBase = j * nx;
    for (let i = i0; i <= i1; i++) {
      const dx = originX + (i + 0.5) * cell - x;
      const d2 = dx * dx + dy * dy;
      if (d2 > r2) continue;
      columns++;
      const c = rowBase + i;
      const t0 = top[c];
      if (!(t0 > bottom[c])) continue;
      const heightAboveTip = prof.kind === 'bull' ? profileHeight('bull', R, Math.sqrt(d2), prof.cornerRadius) : isBall ? R - Math.sqrt(r2 - d2) : 0;
      if (t0 > tipZ + heightAboveTip + eps) {
        uncut++;
        highest = Math.max(highest, t0 - heightAboveTip);
      }
    }
  }
  return {
    columns,
    uncutColumns: uncut,
    fraction: columns > 0 ? uncut / columns : 0,
    highestContactTipZ: highest,
  };
}

