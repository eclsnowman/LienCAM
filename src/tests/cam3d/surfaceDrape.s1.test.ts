// S1 (TOOLPATH-CORE plan): the F1a finish-floor drape moved out of parallel.ts
// into the Surface seam (src/cam3d/kernel/surfaceDrape.ts), so Scallop's rim
// band (F1c) calls the same code instead of a copy.
//
// The per-probe rules, and an import guard: the drape rules are defined once, in the Surface seam, and
//    the seam imports no strategy, integration or worker code.

import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  drapeFloorSpan, drapeHeight, drapeNeighborHeight, markDrapeVoids,
} from '../../cam3d/kernel/surfaceDrape';


describe('S1: the F1a drape lives in the Surface seam', () => {

  it('the per-probe rules: void, floor span, drape height, neighbour height', () => {
    const hit = Uint8Array.from([0, 0, 1, 1, 0, 0, 1, 0, 0]);
    const flags = [1, 0, 0, 0, 0, 0, 0, 0, 1];
    const ts = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    const isVoid = markDrapeVoids(flags, hit, ts, t => t > 3.5 && t < 5.5);
    expect(Array.from(isVoid)).toEqual([0, 0, 0, 0, 1, 1, 0, 0, 0]);
    // Floor one radius (1.5) past the first and last contact.
    expect(drapeFloorSpan(hit, ts, 1.5, flags, isVoid)).toEqual({ lo: 1, hi: 7, trimmedDrapes: 0 });
    expect(drapeFloorSpan(hit, ts, 0.5, flags, isVoid)).toEqual({ lo: 1, hi: 7, trimmedDrapes: 0 });
    const far = Uint8Array.from([0, 0, 0, 0, 1, 0, 0, 0, 0]);
    expect(drapeFloorSpan(far, ts, 1, [0, 0, 0, 0, 0, 0, 0, 0, 0], new Uint8Array(9))).toEqual({ lo: 3, hi: 5, trimmedDrapes: 6 });
    expect(drapeHeight(1, 2, true, false, 4)).toBe(4);
    expect(drapeHeight(1, 2, false, false, 4)).toBe(2);
    expect(drapeHeight(0, -10, true, false, 4)).toBe(4);
    expect(drapeHeight(0, -10, true, true, 4)).toBe(-Infinity);
    expect(drapeHeight(0, -10, false, false, 4)).toBe(-Infinity);
    expect(drapeNeighborHeight(-10, -10, true, false, 4, 7)).toBe(4);
    expect(drapeNeighborHeight(-10, -10, true, true, 4, 7)).toBe(7);
    expect(drapeNeighborHeight(3, -10, true, false, 4, 7)).toBe(4);
    expect(drapeNeighborHeight(3, -10, false, false, 4, 7)).toBe(3);
  });

  it('import guard: one definition, in the Surface seam, which imports no strategy code', () => {
    const root = process.cwd();
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
      e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []);
    const rel = (p: string) => relative(root, p).split(sep).join('/');
    const definitions = /(?:function|const)\s+(drapePassOnFloor|splitDrapeOverStock|markDrapeVoids|drapeFloorSpan|drapeHeight|drapeNeighborHeight|DRAPE_STOCK_LIMIT_MM)\b/g;
    const found: string[] = [];
    for (const file of walk(join(root, 'src'))) {
      if (rel(file).startsWith('src/tests/')) continue;
      for (const m of readFileSync(file, 'utf8').matchAll(definitions)) found.push(`${rel(file)}:${m[1]}`);
    }
    expect(found.sort()).toEqual([
      'src/cam3d/kernel/surfaceDrape.ts:DRAPE_STOCK_LIMIT_MM',
      'src/cam3d/kernel/surfaceDrape.ts:drapeFloorSpan',
      'src/cam3d/kernel/surfaceDrape.ts:drapeHeight',
      'src/cam3d/kernel/surfaceDrape.ts:drapeNeighborHeight',
      'src/cam3d/kernel/surfaceDrape.ts:drapePassOnFloor',
      'src/cam3d/kernel/surfaceDrape.ts:markDrapeVoids',
      'src/cam3d/kernel/surfaceDrape.ts:splitDrapeOverStock',
    ]);
    const seam = readFileSync(join(root, 'src/cam3d/kernel/surfaceDrape.ts'), 'utf8');
    expect(seam).not.toMatch(/from '\.\.\/(strategies|integration|worker|pathbuild)\b/);
    expect(seam).not.toMatch(/^import /m);
    expect(readFileSync(join(root, 'src/cam3d/strategies/parallel.ts'), 'utf8')).toMatch(/from '\.\.\/kernel\/surfaceDrape'/);
  });
});

/** The drape stage's output before the fit. Recorded with the drape inline in parallel.ts (before S1: main 06b8e22d6
 * plus F2, 81b7ecad3b) and identical after S1 moved it into the Surface seam. The S1 fingerprints of the final
 * output (fb3675d4..., before F2) included the old per-op thinning, which F2 replaced. */
