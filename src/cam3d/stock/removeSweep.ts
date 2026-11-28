// cam3d stock: subtract a linear tool move from the z-dexel field.
//
// The move is the TOOL TIP path. For a radially-monotone cutter the material
// surface a sweep leaves in a column is
//   envelope(col) = min over t in [0,1] of  tipZ(t) + height(dist_xy(col, axis(t)))
// and the update is simply  top = min(top, envelope)  per column (D-016).
//
// Two paths:
//  - HORIZONTAL moves (z0 === z1), the perf path (simulation replay is
//    dominated by these): the min over t collapses in closed form to
//    z + height(point-to-segment xy distance), so each column is one
//    distance computation -- no stepping, exact up to f32 storage rounding.
//    The loop touches only the columns inside the capsule footprint
//    (segment bbox inflated by R) and its body is branch-minimal: one
//    footprint test, one min.
//  - Z-VARYING moves (ramps): parametric stepping with sample spacing
//    ds <= cell/2 along the move, stamping the instantaneous circular
//    imprint at each sample and min-ing per column. ERROR BOUND (honest):
//    stamps UNDER-remove, never over-remove. Between samples the tool
//    travels <= ds, so the un-stamped envelope differs by at most ds/2
//    laterally (imprint boundary raggedness <= cell/4, below the field's
//    own cell resolution) and |z1-z0|/len * ds/2 vertically on the flat of
//    the profile. Near a BALL cutter's rim the profile slope diverges, so
//    the vertical error there is bounded not by the slope but by the
//    lateral quantization (height change across ds/2 of rim), i.e. the
//    same cell-resolution bound that already limits the field's fidelity.
//  - A vertical plunge (x0 == x1, y0 == y1) degenerates cleanly to ONE
//    circular imprint at min(z0, z1) -- handled explicitly, and the generic
//    stepping path would produce the identical result.
//
// Determinism (D-006): fixed iteration order (j outer, i inner, samples in
// t order), no RNG; identical inputs give byte-identical arrays. Cutting at
// or below the field bottom clamps to the canonical empty encoding
// (top === bottom exactly).

import type { CutterSpec } from '../kernel/types';
import { sweepProfile, profileHeight } from './cutterProfile';
import type { ZDexelField } from './zdexel';
import {endpointRowBoundary} from './endpointRows';

/** Linear tool-tip move, mm world coordinates. */
export interface LinearMove {
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
}

export interface SweepResult {
  /**
   * Material removed by THIS sweep, mm^3: sum over changed columns of
   * (oldTop - newTop) * cell^2, accumulated in f64 from the f32 tops.
   */
  removedVolumeMm3: number;
  /**
   * Number of column-top updates applied. On the horizontal perf path this
   * equals distinct columns changed; a ramp's stepped stamps may update the
   * same column more than once.
   */
  columnsChanged: number;
}

function assertMoveFinite(move: LinearMove): void {
  // The common case allocates nothing (a tuple list per move was gigabytes on one tray link proof); a bad move
  // names its first non-finite field in the order x0, y0, z0, x1, y1, z1.
  if (Number.isFinite(move.x0) && Number.isFinite(move.y0) && Number.isFinite(move.z0)
    && Number.isFinite(move.x1) && Number.isFinite(move.y1) && Number.isFinite(move.z1)) return;
  for (const [v, label] of [
    [move.x0, 'x0'], [move.y0, 'y0'], [move.z0, 'z0'],
    [move.x1, 'x1'], [move.y1, 'y1'], [move.z1, 'z1'],
  ] as const) {
    if (!Number.isFinite(v)) {
      throw new Error(`removeSweep: move.${label} must be finite, got ${v}.`);
    }
  }
}

/** Inclusive column-index range whose CENTERS can lie within [lo, hi]. */
export interface SweepWindow {
  i0:number;i1:number;j0:number;j1:number
  /** Optional upper bound on the tops of each window row, indexed from j0 and
   * covering columns i0..i1. A sweep skips rows it cannot lower and rewrites
   * a row's bound after lowering it, so the bounds stay valid. */
  rowMaxima?:Float64Array
}

/** Recompute a window row's bound after a sweep lowered it. */
function refreshRowMaximum(field: ZDexelField, window: SweepWindow, j: number): void {
  const {top,nx}=field,base=j*nx
  let m=-Infinity
  for(let i=window.i0;i<=window.i1;i++) {const t=top[base+i];if(t>m)m=t}
  window.rowMaxima![j-window.j0]=m
}

function idxRange(lo: number, hi: number, origin: number, cell: number, n: number, lower=0, upper=n-1): [number, number] {
  // Center of column k is origin + (k + 0.5) * cell; conservative by one
  // cell on each side -- the exact footprint test inside the loop filters.
  const a = Math.max(0, lower, Math.floor((lo - origin) / cell - 0.5));
  const b = Math.min(n - 1, upper, Math.ceil((hi - origin) / cell - 0.5));
  return [a, b];
}

/**
 * Subtract the swept volume of `cutter` moving linearly along `move` (tool
 * tip path) from `field`, in place. Returns the removed volume (see
 * SweepResult). Flat, ball and bull-nose cutters are supported. Re-running
 * the identical sweep is a no-op (idempotent).
 */
export function removeSweep(field: ZDexelField, move: LinearMove, cutter: CutterSpec, rampMode: 'sampled' | 'analytic' = 'sampled', startPoseCleared = false, window?: SweepWindow, endPoseCleared=false, finalTopsOnly=false): SweepResult {
  // The deferred replay validated the move once, when it entered history.
  if (!finalTopsOnly) assertMoveFinite(move);
  const prof = sweepProfile(cutter);
  const R = prof.radius;
  const isBall = prof.kind === 'ball';
  const cornerRadius = prof.cornerRadius;

  const acc: SweepResult = { removedVolumeMm3: 0, columnsChanged: 0 };
  const dx = move.x1 - move.x0;
  const dy = move.y1 - move.y0;
  const dz = move.z1 - move.z0;

  if (dx === 0 && dy === 0) {
    // Vertical plunge (or zero-length move): one imprint at the lowest tip z.
    stampDisc(field, move.x0, move.y0, Math.min(move.z0, move.z1), R, isBall, acc,window,cornerRadius);
  } else if (dz === 0) {
    sweepHorizontal(field, move, R, isBall, acc,rampMode==='analytic',startPoseCleared,window,endPoseCleared,cornerRadius,finalTopsOnly);
  } else if (rampMode === 'analytic') {
    sweepRamp(field,move,R,isBall,acc,window,cornerRadius);
  } else {
    // Ramp: parametric stepping, sample spacing <= cell/2 along the move.
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const nSteps = Math.max(1, Math.ceil(len / (field.cell / 2)));
    if (finalTopsOnly && cornerRadius === undefined) { sampledRampTops(field, move, R, isBall, nSteps, window); return acc }
    for (let k = 0; k <= nSteps; k++) {
      const t = k / nSteps;
      stampDisc(field, move.x0 + t * dx, move.y0 + t * dy, move.z0 + t * dz, R, isBall, acc,window,cornerRadius);
    }
  }

  const cellArea = field.cell * field.cell;
  acc.removedVolumeMm3 *= cellArea;
  return acc;
}

/**
 * Perf path: horizontal capsule sweep. envelope = z + height(point-to-
 * segment distance), exact closed form; iterates only the capsule bbox.
 */
function sweepHorizontal(
  field: ZDexelField,
  move: LinearMove,
  R: number,
  isBall: boolean,
  acc: SweepResult,
  fastBall = false,
  startPoseCleared = false,
  window?: SweepWindow,
  endPoseCleared=false,
  cornerRadius?: number,
  topsOnly=false,
): void {
  const { nx, ny, cell, originX, originY, top, bottom } = field;
  const z = move.z0;
  const minEnvelope = isBall ? z - 4 * Number.EPSILON * (Math.abs(z) + R) : z;
  const ax = move.x0;
  const ay = move.y0;
  const abx = move.x1 - move.x0;
  const aby = move.y1 - move.y0;
  const ab2 = abx * abx + aby * aby; // > 0: dx==dy==0 handled by caller
  const invAb2 = 1 / ab2;
  const r2 = R * R;

  const [i0, i1] = idxRange(Math.min(move.x0, move.x1) - R, Math.max(move.x0, move.x1) + R, originX, cell, nx,window?.i0,window?.i1);
  const [j0, j1] = idxRange(Math.min(move.y0, move.y1) - R, Math.max(move.y0, move.y1) + R, originY, cell, ny,window?.j0,window?.j1);

  let removed = 0;
  let changed = 0;
  const rowMaxima = window?.rowMaxima;
  for (let j = j0; j <= j1; j++) {
    if (rowMaxima && rowMaxima[j - window!.j0] <= minEnvelope) continue;
    const cy = originY + (j + 0.5) * cell;
    const wy = cy - ay;
    const rowBase = j * nx;
    const changedBefore = changed;
    let first=i0,last=i1;
    if(endPoseCleared) {
      const boundary=endpointRowBoundary(i0,i1,originX,cell,ax,abx,wy,aby,invAb2);
      if(boundary!==null) {
        if(abx<0)first=boundary;
        else last=boundary-1;
      }
    }
    for (let i = first; i <= last; i++) {
      const c = rowBase + i;
      const cur = top[c];
      // WO-3126: every supported profile has envelope >= tip Z. A column
      // already at/below it cannot change; retain the same f32/delta order.
      if (cur <= minEnvelope) continue;
      const cx = originX + (i + 0.5) * cell;
      const wx = cx - ax;
      // Closest point on the segment (clamped projection).
      let t = (wx * abx + wy * aby) * invAb2;
      // Behind a contiguous cutting segment's departure, the footprint is
      // exactly its already removed start pose. Do not restamp that half-disc.
      if(startPoseCleared && t<=0) continue;
      // Deferred replay runs newest emitted cuts first. Its following cut may
      // already have cleared this END pose; no future cut earns permission.
      if(endPoseCleared && t>=1) continue;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = wx - t * abx;
      const ey = wy - t * aby;
      const d2 = ex * ex + ey * ey;
      if (d2 <= r2) {
        if(fastBall && isBall && cur<=z+R) {
          const h=z+R-cur;
          // Equivalent to env >= cur, with a roundoff guard at equality.
          if(r2-d2<h*h-32*Number.EPSILON*(r2+h*h)) continue;
        }
        const env = cornerRadius !== undefined ? z + profileHeight('bull', R, Math.sqrt(d2), cornerRadius) : isBall ? z + R - Math.sqrt(r2 - d2) : z;
        const bot = bottom[c];
        const nt = env < bot ? bot : env;
        if (nt < cur) {
          top[c] = nt;
          // f32 round-trip: charge the STORED delta. The deferred replay reads only tops.
          if (!topsOnly) removed += cur - top[c];
          changed++;
        }
      }
    }
    if (rowMaxima && changed !== changedBefore) refreshRowMaximum(field, window!, j);
  }
  acc.removedVolumeMm3 += removed;
  acc.columnsChanged += changed;
}

/** One circular imprint of the tip at (x, y, z): top = min(top, z + height(d)). */
/**
 * S6: the column tops the sampled ramp's stampDisc loop leaves, without
 * stamping every pose. Each column's envelope over the poses is convex in the
 * pose parameter (a linear tip height plus the ball's lower surface, or the flat
 * bottom over its reach interval), so its least pose value is at a pose next
 * to the continuous minimum. Those poses are evaluated with stampDisc's own
 * arithmetic, so a column gets the same stored top. Removed volume and update
 * counts are not reported: the deferred replay reads only the tops.
 */
function sampledRampTops(field: ZDexelField, move: LinearMove, R: number, isBall: boolean, nSteps: number, window?: SweepWindow): void {
  const { nx, ny, cell, originX, originY, top, bottom } = field;
  const r2 = R * R;
  const dx = move.x1 - move.x0, dy = move.y1 - move.y0, dz = move.z1 - move.z0;
  const L2 = dx * dx + dy * dy, L = Math.sqrt(L2), slope = Math.sqrt(L2 + dz * dz);
  const lowZ = Math.min(move.z0, move.z1);
  const minEnvelope = isBall ? lowZ - 4 * Number.EPSILON * (Math.abs(lowZ) + R) : lowZ;
  const [i0, i1] = idxRange(Math.min(move.x0, move.x1) - R, Math.max(move.x0, move.x1) + R, originX, cell, nx, window?.i0, window?.i1);
  const [j0, j1] = idxRange(Math.min(move.y0, move.y1) - R, Math.max(move.y0, move.y1) + R, originY, cell, ny, window?.j0, window?.j1);
  // A ball pose lowers a column only if the column top lies inside the ball
  // or above its centre. Columns whose top is below every reaching centre and
  // outside the swept centre segment's R + guard tube keep their top: skip them
  // before the pose search. The guard dwarfs every rounding in the pose arithmetic.
  const D2 = L2 + dz * dz, centreZ0 = move.z0 + R, rL = R / L;
  const guard = 1e-6 * (1 + R + Math.abs(move.z0) + Math.abs(move.z1));
  const tube2 = (R + guard) * (R + guard);
  const rowMaxima = window?.rowMaxima;
  for (let j = j0; j <= j1; j++) {
    if (rowMaxima && rowMaxima[j - window!.j0] <= minEnvelope) continue;
    const cy = originY + (j + 0.5) * cell, wy = cy - move.y0, rowBase = j * nx;
    let lowered = false;
    for (let i = i0; i <= i1; i++) {
      const c = rowBase + i, cur = top[c];
      if (cur <= minEnvelope) continue;
      const cx = originX + (i + 0.5) * cell, wx = cx - move.x0;
      if (isBall) {
        const wz = cur - centreZ0;
        let s = (wx * dx + wy * dy + wz * dz) / D2;
        s = s < 0 ? 0 : s > 1 ? 1 : s;
        const ex = wx - s * dx, ey = wy - s * dy, ez = wz - s * dz;
        if (ex * ex + ey * ey + ez * ez >= tube2) {
          const a2 = (wx * dx + wy * dy) / L2;
          const ta = a2 - rL < 0 ? 0 : a2 - rL, tb = a2 + rL > 1 ? 1 : a2 + rL;
          if (ta > tb || cur + guard <= centreZ0 + (dz < 0 ? tb : ta) * dz) continue;
        }
      }
      const along = (wx * dx + wy * dy) / L2;
      const reach2 = r2 - Math.max(0, wx * wx + wy * wy - along * along * L2);
      if (reach2 < -1e-9 * r2) continue;
      const reach = Math.sqrt(Math.max(0, reach2));
      const best = isBall ? along - Math.sign(dz) * Math.abs(dz) * reach / (L * slope) : along - Math.sign(dz) * reach / L;
      // Outside the move, the convex minimum over its poses is at the nearer end.
      const kc = Math.min(nSteps, Math.max(0, best * nSteps));
      const ka = Math.max(0, Math.floor(kc - 1e-3)), kb = Math.min(nSteps, Math.ceil(kc + 1e-3));
      let env = Infinity;
      for (let k = ka; k <= kb; k++) {
        const t = k / nSteps;
        const ex = cx - (move.x0 + t * dx), ey = cy - (move.y0 + t * dy);
        const d2 = ex * ex + ey * ey;
        if (d2 <= r2) {
          const z = move.z0 + t * dz;
          const e = isBall ? z + R - Math.sqrt(r2 - d2) : z;
          if (e < env) env = e;
        }
      }
      if (env === Infinity) continue;
      const bot = bottom[c];
      const nt = env < bot ? bot : env;
      if (nt < cur) { top[c] = nt; lowered = true; }
    }
    if (rowMaxima && lowered) refreshRowMaximum(field, window!, j);
  }
}

function stampDisc(
  field: ZDexelField,
  x: number,
  y: number,
  z: number,
  R: number,
  isBall: boolean,
  acc: SweepResult,
  window?: SweepWindow,
  cornerRadius?: number,
): void {
  const { nx, ny, cell, originX, originY, top, bottom } = field;
  const r2 = R * R;
  // Include roundoff of z + R - sqrt(...); update counts include even writes
  // whose f32 round-trip stores the same value, so use a conservative bound.
  const minEnvelope = isBall ? z - 4 * Number.EPSILON * (Math.abs(z) + R) : z;
  const [i0, i1] = idxRange(x - R, x + R, originX, cell, nx,window?.i0,window?.i1);
  const [j0, j1] = idxRange(y - R, y + R, originY, cell, ny,window?.j0,window?.j1);

  let removed = 0;
  let changed = 0;
  for (let j = j0; j <= j1; j++) {
    const ey = originY + (j + 0.5) * cell - y;
    const ey2 = ey * ey;
    const rowBase = j * nx;
    const changedBefore = changed;
    for (let i = i0; i <= i1; i++) {
      const c = rowBase + i;
      const cur = top[c];
      if (cur <= minEnvelope) continue;
      const ex = originX + (i + 0.5) * cell - x;
      const d2 = ex * ex + ey2;
      if (d2 <= r2) {
        const env = cornerRadius !== undefined ? z + profileHeight('bull', R, Math.sqrt(d2), cornerRadius) : isBall ? z + R - Math.sqrt(r2 - d2) : z;
        const bot = bottom[c];
        const nt = env < bot ? bot : env;
        if (nt < cur) {
          top[c] = nt;
          removed += cur - top[c];
          changed++;
        }
      }
    }
    if (window?.rowMaxima && changed !== changedBefore) refreshRowMaximum(field, window, j);
  }
  acc.removedVolumeMm3 += removed;
  acc.columnsChanged += changed;
}


/** Exact linear-sweep envelope, opt-in for finish linking's fine stock proof.
 * In distance s along XY, z = z0 + k*s. For a ball and a column whose
 * projection is u and perpendicular distance is d, minimize
 * z0 + k*s + R - sqrt(R*R-d*d-(s-u)*(s-u)). Its stationary point is
 * s = u - k*sqrt((R*R-d*d)/(1+k*k)), clipped to the segment.
 * A flat cutter instead uses the lowest-Z endpoint of the footprint interval.
 * A bull cutter minimizes the convex toroidal profile by derivative bisection.
 * No sampled footprint is credited as removing the space between stamps.
 */
function sweepRamp(field: ZDexelField, move: LinearMove, R: number, isBall: boolean, acc: SweepResult, window?: SweepWindow, cornerRadius?: number): void {
  const {nx,ny,cell,originX,originY,top,bottom}=field;
  const dx=move.x1-move.x0,dy=move.y1-move.y0,dz=move.z1-move.z0;
  const length=Math.hypot(dx,dy),ux=dx/length,uy=dy/length,k=dz/length,r2=R*R;
  const [i0,i1]=idxRange(Math.min(move.x0,move.x1)-R,Math.max(move.x0,move.x1)+R,originX,cell,nx,window?.i0,window?.i1);
  const [j0,j1]=idxRange(Math.min(move.y0,move.y1)-R,Math.max(move.y0,move.y1)+R,originY,cell,ny,window?.j0,window?.j1);
  const minimum=Math.min(move.z0,move.z1);
  const rounding=8*Number.EPSILON*(Math.abs(move.z0)+Math.abs(dz)+R);
  let removed=0,changed=0;
  for(let j=j0;j<=j1;j++) {
  const changedBefore=changed;
  for(let i=i0;i<=i1;i++) {
    const c=j*nx+i,cur=top[c];
    if(cur<=minimum) continue;
    const x=originX+(i+0.5)*cell-move.x0,y=originY+(j+0.5)*cell-move.y0;
    const u=x*ux+y*uy,d=x*uy-y*ux,h2=r2-d*d;
    if(h2<0) continue;
    const span=Math.sqrt(h2),lo=Math.max(0,u-span),hi=Math.min(length,u+span);
    if(lo>hi) continue;
    let s=isBall ? Math.max(lo,Math.min(hi,u-k*Math.sqrt(h2/(1+k*k)))) : dz<0?hi:lo;
    if (cornerRadius !== undefined) {
      // The toroidal underside plus linear tip Z is convex in s. Bisect its
      // monotone derivative over the column's clipped footprint interval.
      let a = lo, b = hi;
      for (let n = 0; n < 60; n++) {
        const mid = (a + b) / 2, offset = mid - u;
        const r = Math.hypot(d, offset), e = Math.max(0, r - (R - cornerRadius));
        const root = Math.sqrt(Math.max(0, cornerRadius * cornerRadius - e * e));
        const derivative = k + (e === 0 ? 0 : (e / root) * (offset / r));
        if (derivative < 0) a = mid; else b = mid;
      }
      s = (a + b) / 2;
    }
    // The clipped footprint interval already proves radial inclusion. Testing
    // a reconstructed rim distance would discard flat sweeps on roundoff.
    const env=move.z0+k*s+(cornerRadius !== undefined ? profileHeight('bull', R, Math.min(R, Math.hypot(d, s-u)), cornerRadius) : isBall ? R-Math.sqrt(Math.max(0,h2-(s-u)*(s-u))) : 0)+rounding;
    const next=Math.max(bottom[c],env);
    if(next<cur) {top[c]=next;removed+=cur-top[c];changed++;}
  }
  // Keep a caller's row bound exact, as the other sweeps do.
  if(window?.rowMaxima && changed!==changedBefore) refreshRowMaximum(field,window,j);
  }
  acc.removedVolumeMm3+=removed;
  acc.columnsChanged+=changed;
}
