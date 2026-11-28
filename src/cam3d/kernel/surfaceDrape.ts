// cam3d seam 1 (SURFACE): the finish-floor drape (F1a, TOOLPATH-CORE plan S1).
//
// One implementation of "a finish pass drapes over the part onto the finish
// floor", for every finish that samples the drop-cutter surface along a pass
// (Parallel today; Scallop's rim band, F1c, next). Strategies own their pass
// geometry (scanlines, rings) and call these rules for the heights:
//
//   - drapePassOnFloor: a sampled pass's misses become the floor inside the
//     region, hits are held at or above it, overrun misses hold the nearest
//     kept height.
//   - markDrapeVoids: a miss inside the part's outline is a hole, never floor.
//   - drapeFloorSpan: the floor runs one cutter radius past the last contact.
//   - drapeHeight / drapeNeighborHeight: the height a later probe stands for
//     (chord refinement, normals), by the same rule.
//   - splitDrapeOverStock: a floor stretch never slots rough rest.
//
// Pure functions over sampled arrays; no kernel calls, no strategy imports.
// The import guard (surfaceDrape.s1.test.ts) keeps these definitions here and
// nowhere else under src/cam3d/strategies.

/**
 * F1a (WHY C1). Drape one sampled pass on the finish floor, in place. Inside
 * the region (flags 0) a miss becomes the floor and a hit is held at or above
 * it; outside it (overrun, flags 1) a miss holds the nearest in-region or hit
 * height, as WO-1271 does, and a hit is kept. `neighborZ` (4 probes per
 * sample) is patched the same way so normals on the floor are level. A
 * sample flagged in `isVoid` (a hole through the part) is left a miss. Returns
 * the number of draped misses, or undefined when the pass has no true contact
 * with the part at all (nothing to finish on this scanline).
 */
export function drapePassOnFloor(
  z: Float64Array,
  hit: Uint8Array,
  flags: readonly number[] | Uint8Array,
  neighborZ: Float64Array | undefined,
  zSeed: number,
  floorZ: number,
  isVoid?: Uint8Array,
): number | undefined {
  const n = z.length;
  let anyHit = false;
  for (let i = 0; i < n && !anyHit; i++) anyHit = hit[i] === 1;
  if (!anyHit) return undefined;
  let draped = 0;
  const known: number[] = [];
  for (let i = 0; i < n; i++) {
    if (isVoid?.[i] === 1) continue;
    if (flags[i] === 0) {
      if (hit[i] === 1) z[i] = Math.max(z[i], floorZ);
      else {
        z[i] = floorZ;
        draped++;
      }
      known.push(i);
    } else if (hit[i] === 1) known.push(i);
  }
  for (let i = 0; i < n; i++) {
    if (flags[i] !== 0 && hit[i] === 0 && isVoid?.[i] !== 1) {
      let best = known[0];
      for (const k of known) if (Math.abs(k - i) < Math.abs(best - i)) best = k;
      z[i] = z[best];
    }
  }
  if (neighborZ !== undefined) {
    for (let i = 0; i < n; i++) {
      if (isVoid?.[i] === 1) continue;
      for (let j = 0; j < 4; j++) {
        const v = neighborZ[4 * i + j];
        if (flags[i] === 0) neighborZ[4 * i + j] = v <= zSeed ? floorZ : Math.max(v, floorZ);
        else if (v <= zSeed) neighborZ[4 * i + j] = z[i];
      }
    }
  }
  return draped;
}

/**
 * F1a (Fable 11-18, the auditor's voids point): a draped floor stretch never
 * slots rough rest. Where the stock record still stands more than this above
 * the finish floor under the ball (a notch the rough tool could not enter),
 * the floor point is left out and the row splits there, as WO-1279 did. A
 * finishing allowance (tenths of a millimetre) is cut as usual. The stock
 * record still holds the part itself; a floor point is a miss, so nothing of
 * the part lies within one radius of it, and the read stays one cell inside
 * that radius to see only rest.
 */
export const DRAPE_STOCK_LIMIT_MM = 1;

/**
 * Split a pass at every floor-held point (z at the drape floor) where the
 * stock record stands more than `limitMm` above the floor under the ball
 * (within `radius` less one cell of its centre). Returns the pass itself when nothing is
 * left out, else the pieces of two or more points that remain.
 */
export function splitDrapeOverStock(
  pass: Float64Array,
  stock: { bounds: { minX: number; minY: number }; nx: number; ny: number; resolutionMm: number; topZ: ArrayLike<number> },
  floorZ: number,
  radius: number,
  limitMm: number,
): Float64Array[] {
  const n = pass.length / 3;
  const res = stock.resolutionMm;
  const reach = Math.ceil(radius / res);
  const blocked = (x: number, y: number): boolean => {
    const ci = Math.floor((x - stock.bounds.minX) / res);
    const cj = Math.floor((y - stock.bounds.minY) / res);
    for (let j = Math.max(0, cj - reach); j <= Math.min(stock.ny - 1, cj + reach); j++) {
      for (let i = Math.max(0, ci - reach); i <= Math.min(stock.nx - 1, ci + reach); i++) {
        const cx = stock.bounds.minX + (i + 0.5) * res - x;
        const cy = stock.bounds.minY + (j + 0.5) * res - y;
        if (cx * cx + cy * cy > (radius - res) * (radius - res)) continue;
        if (stock.topZ[j * stock.nx + i] > floorZ + limitMm) return true;
      }
    }
    return false;
  };
  const drop = new Uint8Array(n);
  let any = false;
  for (let i = 0; i < n; i++) {
    if (pass[3 * i + 2] <= floorZ + 1e-9 && blocked(pass[3 * i], pass[3 * i + 1])) { drop[i] = 1; any = true; }
  }
  if (!any) return [pass];
  const out: Float64Array[] = [];
  for (let i = 0; i < n; i++) {
    if (drop[i] === 1) continue;
    let j = i;
    while (j + 1 < n && drop[j + 1] === 0) j++;
    if (j > i) out.push(pass.slice(3 * i, 3 * j + 3));
    i = j;
  }
  return out;
}

/**
 * F1a (owner's auditor 11-18): which samples of a pass are holes through the
 * part. A sample is a void when it is in the region (flags 0), missed the part,
 * and lies inside the part's outline from above (`inVoid(t)` at its pass
 * parameter `ts[i]`). A void is never floor: the pass splits there.
 */
export function markDrapeVoids(
  flags: readonly number[] | Uint8Array,
  hit: Uint8Array,
  ts: ArrayLike<number>,
  inVoid: (t: number) => boolean,
): Uint8Array {
  const n = hit.length;
  const isVoid = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (flags[i] === 0 && hit[i] === 0 && inVoid(ts[i])) isVoid[i] = 1;
  return isVoid;
}

/**
 * F1a. Beyond the part's reach the floor holds nothing to finish: a draped pass
 * runs on the floor one cutter radius past its first and last contact (so the
 * wall's foot is cleared and the pass ends flat), not to the region edge. Inner
 * misses (between lobes) stay draped. Returns the kept sample span [lo, hi] and
 * how many draped (in-region, non-void) samples fall outside it. The pass must
 * hold at least one hit (drapePassOnFloor returned a count).
 */
export function drapeFloorSpan(
  hit: Uint8Array,
  ts: ArrayLike<number>,
  radius: number,
  flags: readonly number[] | Uint8Array,
  isVoid: Uint8Array,
): { lo: number; hi: number; trimmedDrapes: number } {
  const nPts = hit.length;
  let first = 0;
  while (hit[first] === 0) first++;
  let last = nPts - 1;
  while (hit[last] === 0) last--;
  let lo = Math.max(first - 1, 0);
  while (lo > 0 && ts[first] - ts[lo - 1] <= radius + 1e-9) lo--;
  let hi = Math.min(last + 1, nPts - 1);
  while (hi < nPts - 1 && ts[hi + 1] - ts[last] <= radius + 1e-9) hi++;
  let trimmedDrapes = 0;
  if (lo > 0 || hi < nPts - 1) {
    for (let i = 0; i < lo; i++) if (flags[i] === 0 && isVoid[i] === 0) trimmedDrapes++;
    for (let i = hi + 1; i < nPts; i++) if (flags[i] === 0 && isVoid[i] === 0) trimmedDrapes++;
  }
  return { lo, hi, trimmedDrapes };
}

/**
 * F1a. The drape height a later probe stands for (chord refinement): a hit,
 * held at the floor inside the region; the floor for an in-region miss outside
 * the part; -Infinity (not judged) for a void or an overrun miss.
 */
export function drapeHeight(hit: number, z: number, inRegion: boolean, inVoid: boolean, floorZ: number): number {
  return hit === 1 ? (inRegion ? Math.max(z, floorZ) : z) : inRegion && !inVoid ? floorZ : -Infinity;
}

/**
 * F1a. A re-probed neighbour height (for surface normals) by the drape rule: a
 * miss is the floor inside the region outside a void, else the pass's own
 * height there; a hit is held at the floor inside the region.
 */
export function drapeNeighborHeight(
  v: number, zSeed: number, inRegion: boolean, inVoid: boolean, floorZ: number, passZ: number,
): number {
  return v <= zSeed ? (inRegion && !inVoid ? floorZ : passZ) : inRegion ? Math.max(v, floorZ) : v;
}
