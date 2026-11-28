import { linkRuntime } from '../../../lib/cam/operationManifest';
import type { RasterLinkContext } from '../../../lib/cam/operationManifest';
import type { CutterSpec } from '../../kernel/types';
import type { WaterlinePass } from './loops';

/**
 * F1c (Architect, board #25): Steep and Shallow with Scallop rings on top runs its Waterline half
 * only on wall the rings leave unfinished. The steep mask is the stock the rings leave: the
 * composer cuts the rings first and hands that stock to this half, and a Waterline pass whose
 * cutter, swept along it, meets less than `minRestRunMm` of stock standing one stock cell or more
 * proud of it (and deeper than `minRestDepthMm`, what the op itself leaves) removes no wall rest,
 * so it is not cut (no piece, no entry, no link for it).
 *
 * Returns the passes that cut; the stock is read, never changed.
 */
export function passesThatCutRest(
  passes: readonly WaterlinePass[],
  linking: RasterLinkContext,
  cutter: CutterSpec,
  minRestRunMm: number,
  minRestDepthMm = 0,
): WaterlinePass[] {
  const runtime = linkRuntime();
  if (cutter.kind !== 'flat' && cutter.kind !== 'ball') return [...passes];
  const stock = runtime.stock(linking, cutter);
  if (!stock) return [...passes];
  // Rest one stock cell deep or more is wall rest (the cell is the stock's own resolution); a
  // shallower bite is the rings' own cusp or the field's rounding, not wall left standing.
  const minRestMm = Math.max(stock.cell, runtime.intrusionToleranceMm);
  // The caller supplies its rest budget. A revised supported transition uses
  // the authored cusp here, without adding machining tolerance. Rest deeper than
  // d is rest the same cutter shrunk by d about its own centre still meets.
  const d = Math.min(Math.max(0, minRestDepthMm), cutter.diameter / 2 - 0.01);
  const probe: CutterSpec = d > 0 ? { ...cutter, diameter: cutter.diameter - 2 * d } : cutter;
  const lift = cutter.kind === 'ball' ? d : 0; // a ball's tip rises as it shrinks about its centre
  const step = Math.max(stock.cell, 0.05);
  const cuts = (pass: WaterlinePass): boolean => {
    const { xy, z } = pass;
    const n = xy.length / 2;
    const edges = pass.closed ? n : n - 1;
    let run = 0;
    for (let e = 0; e < edges; e++) {
      const a = e, b = (e + 1) % n;
      const ax = xy[2 * a], ay = xy[2 * a + 1], bx = xy[2 * b], by = xy[2 * b + 1];
      const length = Math.hypot(bx - ax, by - ay);
      const pieces = Math.max(1, Math.ceil(length / step));
      for (let q = 0; q < pieces; q++) {
        const t0 = q / pieces, t1 = (q + 1) / pieces;
        const sweep = {
          x0: ax + t0 * (bx - ax), y0: ay + t0 * (by - ay), z0: z + lift,
          x1: ax + t1 * (bx - ax), y1: ay + t1 * (by - ay), z1: z + lift,
        };
        if (runtime.intrusion(stock, sweep, probe).intrusionMm >= minRestMm) {
          run += length / pieces;
          if (run >= minRestRunMm) return true;
        }
      }
    }
    return false;
  };
  return passes.filter(cuts);
}
