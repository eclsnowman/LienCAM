import { partTriangleIndex } from '../../kernel/partTriangleIndex';
import type { PartTriangleQuery } from '../../kernel/partTriangleIndex';
import type { PartMesh } from '../../kernel/types';
import type { WaterlinePass } from './loops';

/**
 * F1c (owner's Scallop card 11-20; Fable, Architect): Steep and Shallow with Scallop rings finishes
 * only the steep walls that lie INSIDE the op's machining boundary. A wall with no part under the
 * cutter centre, seen from above, is cut-out work, not finishing: the part's outside wall, and
 * the wall of an opening right through the part. Waterline there runs down past the part's
 * bottom, through the stock under the opening, and leaves the middle of that stock loose. With
 * a part-shaped boundary (auto, or a face selection) those stretches are not cut and the walls
 * are left to Contour. A blind pocket's wall keeps its floor under the cutter, and a boss keeps
 * its base: both are kept. The caller decides whether the outside is in the boundary (a stock
 * boundary reaching past the part).
 *
 * Each pass is trimmed where its cutter centre leaves the part (Fable 11-20: trim, not keep or
 * drop the whole loop): a loop that runs along an inside wall and then out along the outside wall
 * keeps only its inside stretch. A pass wholly over the part is returned as it was. A stretch
 * shorter than `minRunMm` is dropped, as the slope split drops one (loops.ts).
 *
 * "Part under" is read from the Surface seam's shared triangle index (partTriangleIndex.ts).
 */
export function passesOverPart(
  passes: readonly WaterlinePass[],
  partMesh: PartMesh,
  cutterRadiusMm: number,
  minRunMm: number,
): WaterlinePass[] {
  const index = partTriangleIndex(partMesh);
  if (!index) return [...passes];
  const over = (x: number, y: number) => partUnder(index, x, y);
  // A sample spacing well under the cutter radius, so a centre one radius off a wall is seen off it.
  const step = Math.min(0.25, Math.max(0.02, cutterRadiusMm / 3));
  return passes.flatMap(pass => trimToPart(pass, over, step, minRunMm));
}

/** True when a vertical line at (x, y) meets a triangle of the part that faces up or down. */
function partUnder(index: PartTriangleQuery, x: number, y: number): boolean {
  return index.near(x, y, x, y, ([a, b, c]) => {
    const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (Math.abs(area) < 1e-12) return false; // a vertical face covers nothing from above
    const w0 = (b.x - x) * (c.y - y) - (b.y - y) * (c.x - x);
    const w1 = (c.x - x) * (a.y - y) - (c.y - y) * (a.x - x);
    const w2 = (a.x - x) * (b.y - y) - (a.y - y) * (b.x - x);
    return (w0 >= 0 && w1 >= 0 && w2 >= 0) || (w0 <= 0 && w1 <= 0 && w2 <= 0);
  });
}

/** The stretches of `pass` with part under the cutter centre, cut at the part's edge. */
export function trimToPart(
  pass: WaterlinePass,
  over: (x: number, y: number) => boolean,
  step: number,
  minRunMm: number,
): WaterlinePass[] {
  const { xy, closed } = pass;
  const n = xy.length / 2;
  const edges = closed ? n : n - 1;
  // The pass as a chain of nodes; node k's flag says whether the stretch to node k + 1 is over the part.
  const px: number[] = [], py: number[] = [], on: boolean[] = [];
  for (let e = 0; e < edges; e++) {
    const a = e, b = (e + 1) % n;
    const ax = xy[2 * a], ay = xy[2 * a + 1], bx = xy[2 * b], by = xy[2 * b + 1];
    const at = (t: number): [number, number] => [ax + t * (bx - ax), ay + t * (by - ay)];
    const pieces = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    let prev = over(...at(0.5 / pieces));
    px.push(ax); py.push(ay); on.push(prev);
    for (let q = 1; q < pieces; q++) {
      const cur = over(...at((q + 0.5) / pieces));
      if (cur === prev) continue;
      // The part's edge lies between the two sample midpoints: find it to well under a micron.
      let lo = (q - 0.5) / pieces, hi = (q + 0.5) / pieces;
      for (let k = 0; k < 20; k++) { const mid = (lo + hi) / 2; if (over(...at(mid)) === prev) lo = mid; else hi = mid; }
      const [cx, cy] = at((lo + hi) / 2);
      px.push(cx); py.push(cy); on.push(cur);
      prev = cur;
    }
  }
  if (!closed) { px.push(xy[2 * (n - 1)]); py.push(xy[2 * (n - 1) + 1]); on.push(false); }
  const count = px.length;
  const segs = closed ? count : count - 1;
  let offAt = -1;
  for (let k = 0; k < segs; k++) if (!on[k]) { offAt = k; break; }
  if (offAt < 0) return [pass];
  const out: WaterlinePass[] = [];
  for (let s = 1; s <= segs; ) {
    const k = (offAt + s) % count;
    if (!closed && k >= segs) break;
    if (!on[k]) { s++; continue; }
    const xs: number[] = [px[k], py[k]];
    let length = 0, j = k;
    while (s <= segs && on[j]) {
      const next = (j + 1) % count;
      length += Math.hypot(px[next] - px[j], py[next] - py[j]);
      xs.push(px[next], py[next]);
      j = next; s++;
      if (!closed && j >= segs) break;
    }
    if (length >= minRunMm) out.push({ ...pass, xy: Float64Array.from(xs), closed: false });
  }
  return out;
}
