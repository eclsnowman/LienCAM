// The cutting entry onto one sampled finish pass (Parallel, Scallop, Spiral, Pencil): the
// reverse ramp down the pass onto its first sample, or the short-pass fallbacks, then the whole
// pass. One implementation for the raster finish linker and for the candidate program the shared
// finish linker (linkProgram.ts) proves; moved out of finishLinker3d.ts unchanged.
import type { IrMove } from './ir';
import { linkRuntime, type CutterSpec, type StockField } from './runtime';
import type { RasterLinkContext } from './nonCuttingLink';
import { standoffMm } from './standoffs';
import { roughStockDescent } from './roughStockDescent';
import { landingIntrusion } from './landingProof';
import { entryFallback, reportEntry, zigzagEntry } from '../notices/entryReport';

const Z_EPS = 1e-9;
/** Ramp-top search step: the void descent before a short-pass ramp is proved to within this. */
const RAMP_TOP_SEARCH_MM = 0.05;
const TRAVERSE_STANDOFF_MM = standoffMm('material_top');

function fail(msg: string): never {
  throw new Error(`pathbuild: ${msg}`);
}

/**
 * #1468: the candidate program's entry heights are proved against the stock as the operation
 * starts. The shared finish linker re-plans a registered pass entry against the stock as cut so
 * far (its arrival is the candidate's arrival move): the family's lift, over and descent, then the
 * pass's entry, ending where its cuts start. Undefined when the pass is skipped.
 */
export const PASS_ENTRY_REPLAN = new WeakMap<IrMove, (at: { x: number; y: number; z: number }, stock: StockField) => IrMove[] | undefined>();

export type PassEntryPush = (t: 'rapid' | 'feed', x: number, y: number, z: number, role: IrMove['role']) => void;

export interface PassEntryEnv {
  feedZ: number;
  materialTopZ?: number;
  /** The lateral traverse plane (first approach) and the low re-entry plane (WO-2210). */
  traverseZ: number;
  lowLinkZ?: number;
  rampTan: number;
  stock?: StockField;
  cutter?: CutterSpec;
  context?: RasterLinkContext;
  onEntryNotice?: (message: string) => void;
  /** Candidate program for the shared finish linker: the descent stays one rapid to the entry
   *  height; the linker proves it and applies H2 (roughStockDescent) itself. */
  candidate?: boolean;
}

/**
 * Enter `pass` from `at` (the previous pass end; undefined on the first approach) and cut it
 * whole, through `push`. Nothing is pushed when a too-short pass is skipped (reported).
 */
export function enterPass(env: PassEntryEnv, pass: Float64Array, at: { x: number; y: number; z: number } | undefined, push: PassEntryPush): void {
  const { feedZ, materialTopZ, traverseZ, lowLinkZ, rampTan, stock, cutter, context, onEntryNotice, candidate } = env;
  const emitCuts = (): void => {
    for (let j = 1; j < pass.length / 3; j++) push('feed', pass[j * 3], pass[j * 3 + 1], pass[j * 3 + 2], 'cut');
  };
  /**
   * Retract entry: lift, rapid over, rapid to the entry height (Feed Height, or
   * lower on a proven material top -- WO-2210 below), lead in, then cut
   * the WHOLE pass from its first sample to its last (WO-2209).
   *
   * WO-2206 measured the defect this closes: the ramp used to start over the
   * pass start and descend FORWARD along the pass, and the samples under it
   * were replaced by ramp vertices riding above the surface -- cutting began
   * only after touchdown. On the portrait relief 53.5 % of the pass length was
   * never cut, and after a rough that stretch kept the rough's stock-to-leave.
   *
   * Every lead-in below now ENDS on pass sample 0, at its surface z, before the
   * first cut move, so `emitCuts(pass, 1)` always cuts the whole pass:
   *   - reverse ramp (normal case): the rapid descent lands over the pass at
   *     the arc length where the ramp line from the start reaches the entry height,
   *     and the ramp descends BACK along the pass onto the start;
   *   - ramp and return (pass shorter than the reverse ramp, but the forward
   *     ramp line still meets a rising surface): the old forward ramp, then
   *     feed back along the pass surface to the start;
   *   - vertical plunge at the start (neither fits), exactly as before.
   * DECIDE AND LOG (LIENCAM rule 3, WO-2209): the reverse ramp is chosen over
   * ramp-and-return everywhere it fits because it rides the stretch once, not
   * three times; the fallback exists so no pass that used to ramp now plunges.
   *
   * Gouge and bite: every lead-in vertex sits on the pass's own xy polyline at
   * a z no lower than the pass sample there, and the top point sits at Feed
   * Height (>= every pass z). Lead-in z and the pass chord are both linear per
   * segment, so a segment at or above the surface at both ends is at or above
   * it throughout -- the same rule the passes obey. Running on the pass's own
   * line at or above its surface, the lead-in meets only material the pass
   * itself is about to cut: it takes no bite the operation does not already
   * take, which is the argument the forward ramp always rested on.
   *
   * Low re-entry (WO-2210). WO-2206 measured 219 s of a 483 s portrait finish
   * in these entries: each link climbed to the traverse plane and each ramp
   * started at Feed Height, 5 mm above a stock top the builder had already
   * PROVEN. When `materialTopZ` is proven, a link between passes lifts only to
   * `lowLinkZ` (that top + TRAVERSE_STANDOFF_MM), and the entry rapid stops at
   * `entryZ = min(feedZ, lowLinkZ)`; the ramp above starts there instead of at
   * Feed Height. Nothing of the stock stands above the proven top, so the
   * lateral leg and the rapid descent meet only air, with the standoff under
   * them -- the same proof the traverse plane itself rests on. The plane is
   * never raised (lowLinkZ <= traverseZ) and never under the proof. It is used
   * only where it stands at or above both the previous pass end and every sample
   * of the pass being entered, so the lift is a lift and the ramp's top point is
   * above the whole pass, which is all the gouge argument above needs. Otherwise,
   * and whenever no top is proven, the entry is exactly the traverse-plane one.
   * An authored Feed Height already below `lowLinkZ` is kept: this only lowers.
   * The first approach and the final retract stay on the traverse plane.
   * Workholding is not this module's to see: the tool-reach seam every 3D path
   * leaves through raises any non-cutting move over it (WO-1577).
   */
  /** xy point on the pass at arc length `run` from its start (the reverse ramp's top). */
  const pointAlong = (pass: Float64Array, run: number): {x:number;y:number;z:number} => {
    let d = 0;
    for (let j = 1; j < pass.length / 3; j++) {
      const ax = pass[(j - 1) * 3], ay = pass[(j - 1) * 3 + 1], az = pass[(j - 1) * 3 + 2];
      const bx = pass[j * 3], by = pass[j * 3 + 1], bz = pass[j * 3 + 2];
      const len = Math.hypot(bx - ax, by - ay);
      if (d + len >= run) {
        const t = len > 0 ? (run - d) / len : 0;
        return {x:ax + (bx - ax) * t, y:ay + (by - ay) * t, z:az + (bz - az) * t};
      }
      d += len;
    }
    return {x:pass[pass.length - 3], y:pass[pass.length - 2], z:pass[pass.length - 1]};
  };
  /**
   * WO-2 (Architect 11-11): between passes the cutting entry began 1 mm above the
   * RAW stock top, so on a roughed part every pass ramped tens of millimetres at
   * feed through air. Where the in-process stock is known, the entry starts one
   * floor hop above the stock actually standing under the cutter at the ramp's
   * top instead. The rapid descent to that pose is proved with the actual cutter
   * before it is used; otherwise, and with no stock or a workholding travel
   * floor, the raw-top entry is kept. The ramp itself is unchanged in form.
   */
  const localEntryZ = (pass: Float64Array, entryZ: number, liftZ: number): number => {
    if (!stock || !cutter || !context?.motion || context.minimumTravelZ !== undefined) return entryZ;
    if (cutter.kind !== 'flat' && cutter.kind !== 'ball') return entryZ;
    const runtime = linkRuntime(), hop = runtime.floorHop(context.motion) + runtime.intrusionToleranceMm;
    // The same cell-uncertainty margin the shared link contract proves poses with.
    const margin = stock.cell > 0.05 ? stock.cell * Math.SQRT1_2 : 0;
    const actual: CutterSpec = {...cutter, diameter: cutter.diameter + 2 * margin};
    let passTopZ = -Infinity;
    for (let k = 2; k < pass.length; k += 3) if (pass[k] > passTopZ) passTopZ = pass[k];
    let total = 0;
    for (let j = 1; j < pass.length / 3; j++) total += Math.hypot(pass[j * 3] - pass[(j - 1) * 3], pass[j * 3 + 1] - pass[(j - 1) * 3 + 1]);
    const top = (z: number): {x:number;y:number;z:number} => {
      const run = (z - pass[2]) / rampTan;
      return run <= total ? pointAlong(pass, run) : {x:pass[0], y:pass[1], z:pass[2]};
    };
    // The lowest tip height at the ramp top that touches standing stock.
    const touch = (p: {x:number;y:number;z:number}): number => {
      const hit = runtime.intrusion(stock, {x0:p.x,y0:p.y,z0:p.z,x1:p.x,y1:p.y,z1:p.z}, actual);
      return Number.isFinite(hit.intrusionMm) ? p.z + Math.max(0, hit.intrusionMm) : -Infinity;
    };
    let z = Math.max(pass[2], touch({x:pass[0], y:pass[1], z:pass[2]}) + hop);
    for (let round = 0; round < 6; round++) {
      const next = Math.max(z, touch(top(z)) + hop);
      if (next <= z) break;
      z = next;
    }
    const at = top(z);
    if (!(z < entryZ - hop) || z < at.z) return entryZ;
    if (landingIntrusion(stock, {x0:at.x,y0:at.y,z0:z,x1:at.x,y1:at.y,z1:liftZ}, cutter) > 0) return entryZ;
    return z;
  };
  /** True when a cutter landing at (x, y) meets the stock as loaded, not machined material or air. */
  const landsOnRoughStock = (x: number, y: number): boolean => {
    if (!stock || !cutter) return materialTopZ !== undefined;
    const pose = {x0:x,y0:y,z0:feedZ,x1:x,y1:y,z1:feedZ};
    return !linkRuntime().machinedSurface(stock, pose, cutter.diameter);
  };
  const enterViaRetract = (): void => {
    const x0 = pass[0];
    const y0 = pass[1];
    const z0 = pass[2];
    if (feedZ < z0 - Z_EPS) {
      fail(`feedZ ${feedZ} below pass entry z ${z0}; the entry would gouge`);
    }
    let passTopZ = -Infinity;
    for (let k = 2; k < pass.length; k += 3) if (pass[k] > passTopZ) passTopZ = pass[k];
    const low =
      lowLinkZ !== undefined && lowLinkZ >= passTopZ - Z_EPS && (!at || lowLinkZ >= at.z - Z_EPS);
    const liftZ = Math.max(low ? (lowLinkZ as number) : traverseZ,context?.minimumTravelZ??-Infinity);
    // With unknown stock, Feed Height is not evidence that the descent is in
    // air. Start the cutting entry at the authored safe plane; otherwise R1's
    // fix merely moves the stock contact from the connector to a rapid descent.
    const globalEntryZ = context?.minimumTravelZ!==undefined
      ? (materialTopZ===undefined ? traverseZ : Math.max(feedZ,materialTopZ+TRAVERSE_STANDOFF_MM))
      : low ? lowLinkZ as number : materialTopZ === undefined
        ? traverseZ : Math.max(feedZ, materialTopZ + TRAVERSE_STANDOFF_MM);
    const entryZ = at ? localEntryZ(pass, globalEntryZ, liftZ) : globalEntryZ;
    /**
     * Straight up, over, and down to the entry height at (x, y): over `liftZ`
     * from the previous pass, over the traverse plane on the first approach.
     */
    const descendAt = (x: number, y: number): void => {
      if (at) {
        push('rapid', at.x, at.y, liftZ, 'rapid');
        push('rapid', x, y, liftZ, 'rapid');
      } else {
        push('rapid', x, y, traverseZ, 'rapid');
      }
      // P1-H2 (TOOLPATH-SPEC H2): a descent onto UNCUT rough stock (or onto a
      // top only known from the raw block) stops at Feed and feeds the rest of
      // the way to the ramp top. Machined material and open air stay rapid.
      if (!candidate && entryZ < feedZ - Z_EPS && landsOnRoughStock(x, y)) {
        for (const m of roughStockDescent(x, y, feedZ, entryZ, materialTopZ, stock && cutter ? {stock, diameter: cutter.diameter} : undefined)) push(m.t as 'rapid' | 'feed', m.x, m.y, m.z, m.role);
        return;
      }
      push('rapid', x, y, entryZ, 'rapid');
    };
    if (entryZ <= z0 + Z_EPS) {
      // Entry height already at (or within eps of) the surface: nothing to ramp.
      descendAt(x0, y0);
      emitCuts();
      return;
    }

    const n = pass.length / 3;
    // Cumulative xy arc length to each vertex, for the ramp lines.
    const cum = new Float64Array(n);
    for (let j = 1; j < n; j++) {
      const dx = pass[j * 3] - pass[(j - 1) * 3];
      const dy = pass[j * 3 + 1] - pass[(j - 1) * 3 + 1];
      cum[j] = cum[j - 1] + Math.sqrt(dx * dx + dy * dy);
    }

    // Reverse ramp: rampZ(d) = z0 + tan(angle) * d reaches the entry height at
    // d = rampRun. Its top point T lies on the pass at that arc length.
    const rampRun = (entryZ - z0) / rampTan;
    if (cum[n - 1] >= rampRun - Z_EPS) {
      let k = 1;
      while (k < n - 1 && cum[k] < rampRun) k++;
      const segLen = cum[k] - cum[k - 1];
      const t = segLen > 0 ? Math.min(1, (rampRun - cum[k - 1]) / segLen) : 1;
      const tx = pass[(k - 1) * 3] + (pass[k * 3] - pass[(k - 1) * 3]) * t;
      const ty = pass[(k - 1) * 3 + 1] + (pass[k * 3 + 1] - pass[(k - 1) * 3 + 1]) * t;
      descendAt(tx, ty);
      // Back down the pass: on the ramp line, or ON the surface wherever the
      // surface stands above it, ending exactly on sample 0.
      for (let j = k - 1; j >= 1; j--) {
        const surfaceZ = pass[j * 3 + 2];
        push('feed', pass[j * 3], pass[j * 3 + 1], Math.max(z0 + rampTan * cum[j], surfaceZ), 'lead_in');
      }
      push('feed', x0, y0, z0, 'lead_in');
      emitCuts();
      return;
    }

    // Forward ramp: touchdown = first vertex where rampZ(d) = entryZ - tan * d
    // has reached the surface.
    let touch = -1;
    for (let j = 1; j < n; j++) {
      if (entryZ - rampTan * cum[j] <= pass[j * 3 + 2] + Z_EPS) {
        touch = j;
        break;
      }
    }
    if (touch < 0) {
      // A short pass needs a cutting ramp only where stock actually remains.
      // Replayed air is a void entry, including the first approach. Retain the
      // conservative whole-cutter stock proof; Feed Height alone proves nothing.
      const margin = stock && stock.cell > 0.05 ? stock.cell * Math.SQRT1_2 : 0;
      // The stock sweep proves flat and ball shapes; a bull or V-bit descent is
      // proved with the flat cylinder of its diameter, which contains it.
      const shape = cutter && (cutter.kind==='flat'||cutter.kind==='ball') ? cutter : cutter && {kind:'flat' as const,diameter:cutter.diameter};
      if (stock && shape && linkRuntime().clear(stock,
        {x0:x0,y0:y0,z0:liftZ,x1:x0,y1:y0,z1:z0},
        {...shape,diameter:shape.diameter+2*margin})) {
        descendAt(x0,y0);
        push('feed',x0,y0,z0,'link');
        emitCuts();
        return;
      }
      // The ramp starts at the lowest height the void descent is proved to
      // (spec A1: no cutting feed through air the stock proof clears). Bisect
      // between the refused surface and the entry height.
      let rampTop=entryZ;
      if (stock && shape) {
        const sized={...shape,diameter:shape.diameter+2*margin};
        let lo=z0,hi=entryZ;
        while (hi-lo>RAMP_TOP_SEARCH_MM) {
          const mid=(lo+hi)/2;
          // Spec S1 / ST3 (Architect ruling 2026-11-18 on PR #1301, safety over air feed): the
          // part of the descent that stays a link ends where the shared landing proof is
          // clear (whole cells, a ball's tip included), not where the sideways-grown cutter
          // first touches a column.
          if (linkRuntime().clear(stock,{x0:x0,y0:y0,z0:liftZ,x1:x0,y1:y0,z1:mid},sized) &&
            landingIntrusion(stock,{x0:x0,y0:y0,z0:liftZ,x1:x0,y1:y0,z1:mid},shape)<=0) hi=mid; else lo=mid;
        }
        // And one cleared-floor standoff over that height (spec L7): the last of the descent
        // belongs to the cutting ramp, never to travel that ends where material begins.
        rampTop=Math.min(entryZ,hi+standoffMm('cleared_floor'));
      }
      const path=Array.from({length:n},(_,j)=>({x:pass[j*3],y:pass[j*3+1],z:pass[j*3+2]}));
      const choice=entryFallback({ramp:()=>zigzagEntry(path,rampTop,rampTan)});
      if(!choice) { reportEntry(onEntryNotice,{chosen:'Auto',used:'skip',at:{x:x0,y:y0},reason:'the finish pass is too short to ramp onto'}); return; }
      descendAt(x0,y0);
      if (rampTop<entryZ-Z_EPS) push('feed',x0,y0,rampTop,'link');
      for(const p of choice.value)push('feed',p.x,p.y,p.z,'lead_in');
      emitCuts();
      return;
    }
    descendAt(x0, y0);
    // Ramp vertices strictly before touchdown ride the ramp line (above the
    // surface there -- the loop above did not fire); touchdown lands ON the
    // pass sample. Then feed back along the surface to sample 0 so the cut
    // starts at the pass start.
    for (let j = 1; j < touch; j++) {
      push('feed', pass[j * 3], pass[j * 3 + 1], entryZ - rampTan * cum[j], 'lead_in');
    }
    for (let j = touch; j >= 0; j--) {
      push('feed', pass[j * 3], pass[j * 3 + 1], pass[j * 3 + 2], 'lead_in');
    }
    emitCuts();
  };
  enterViaRetract();
}
