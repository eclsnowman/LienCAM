import { describe, expect, it, vi } from 'vitest';
import { indexContourCells } from '../../cam3d/strategies/scallop/contourCells';
import { SurfaceContours } from '../../lib/native/surfaceContours';
import { scallopFinish } from '../../cam3d/strategies/scallop';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import { hemisphereOnSlab } from '../../cam3d/fixtures';

const budget = { expired: () => false, yield: async () => {} };

function fullScan(nx: number, ny: number, inside: Uint8Array, field: Float64Array, level: number): number[] {
  const cells: number[] = [];
  for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const corners = [y * nx + x, y * nx + x + 1, (y + 1) * nx + x, (y + 1) * nx + x + 1];
    if (!corners.every(i => inside[i])) continue;
    const high = corners.map(i => field[i] >= level);
    if (high.some(Boolean) && !high.every(Boolean)) cells.push(corners[0]);
  }
  return cells;
}

describe('Scallop contour-cell index vs full marching-squares classification', () => {
  it.each([0.1, Math.SQRT2 / 7, 0.0000001, 17.3])('preserves every cell and its order at step %s', async step => {
    const nx = 91, ny = 77, levels = 31;
    let seed = 719;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
    const inside = Uint8Array.from({ length: nx * ny }, () => random() < 0.07 ? 0 : 1);
    const field = Float64Array.from({ length: nx * ny }, (_, i) => {
      const exact = (i % (levels + 1)) * step;
      // Equal-level corners, both neighboring sides, plateaus, arbitrary
      // discontinuities and unreachable (+Infinity) cells all occur.
      return [exact, exact * (1 - Number.EPSILON), exact * (1 + Number.EPSILON),
        random() * levels * step, 0, Infinity][i % 6];
    });
    const index = await indexContourCells(nx, ny, inside, field, step, levels, budget);
    if (!index) throw new Error('Fixture unexpectedly exceeded the index budget');
    for (let level = 1; level <= levels; level++) {
      expect(Array.from(index.cells.subarray(index.starts[level], index.starts[level + 1])), `level ${level}`)
        .toEqual(fullScan(nx, ny, inside, field, level * step));
    }
  });

  it('has no entries for constant fields, missing corners or zero levels', async () => {
    for (const [inside, field, levels] of [
      [new Uint8Array(9).fill(1), new Float64Array(9).fill(2), 4],
      [new Uint8Array(9), Float64Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8]), 4],
      [new Uint8Array(9).fill(1), Float64Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8]), 0],
    ] as const) {
      const index = await indexContourCells(3, 3, inside, field, 0.5, levels, budget);
      if (!index) throw new Error('Fixture unexpectedly exceeded the index budget');
      expect(index.cells.length).toBe(0);
      expect(Array.from(index.starts).every(value => value === 0)).toBe(true);
    }
  });

  it('retains the full-scan fallback when the index exceeds its storage budget', async () => {
    expect(await indexContourCells(2, 2, new Uint8Array(4).fill(1),
      new Float64Array([0, 1, 1, 0]), 0.1, 8 * 1024 * 1024, budget)).toBeNull();
    // A small grid crossing every level exceeds the entry budget before the
    // starts array does. No large candidate array is allocated.
    expect(await indexContourCells(4, 4, new Uint8Array(16).fill(1),
      Float64Array.from({ length: 16 }, (_, i) => i % 2), 0.000001, 1000000, budget)).toBeNull();
  });

  it('services the work budget in both scans and propagates cancellation', async () => {
    let yields = 0;
    const inside = new Uint8Array(4096).fill(1);
    const field = Float64Array.from({ length: inside.length }, (_, i) => i % 7);
    await indexContourCells(64, 64, inside, field, 0.5, 6, {
      expired: () => true, yield: async () => { yields++; },
    });
    // Owner 2026-11-08 C10a: continuation batches are an implementation
    // detail; retain cancellation/event service rather than a TS scan count.
    expect(yields).toBeGreaterThan(0);
    await expect(indexContourCells(64, 64, inside, field, 0.5, 6, {
      expired: () => true, yield: async () => { throw new DOMException('cancelled', 'AbortError'); },
    })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('indexed contours and the storage-budget fallback emit identical complete moves', async () => {
    const kernel = new BvhKernel();
    const mesh = kernel.uploadMesh(hemisphereOnSlab(4, { x: 12, y: 12, t: 2 }));
    const input = {
      mesh, cutter: { kind: 'ball', diameter: 4 } as const,
      scallopHeight: 0.02, tolerance: 0.3, direction: 'climb' as const,
      xyBounds: { minX: 0, minY: 0, maxX: 12, maxY: 12 },
      heights: { clearanceZ: 15, retractZ: 12, feedZ: 10 }, zSeed: 0,
    };
    try {
      const indexed = await scallopFinish(kernel, input);
      expect(indexed.moves.length).toBeGreaterThan(100);
      const index = SurfaceContours.prototype.index;
      const fallback = vi.spyOn(SurfaceContours.prototype, 'index').mockImplementation(function (this: SurfaceContours, step, levels, work) {
        return index.call(this, step, levels, work, true);
      });
      try {
        const scanned = await scallopFinish(kernel, input);
        expect(fallback).toHaveBeenCalled();
        expect(JSON.stringify(scanned.moves)).toBe(JSON.stringify(indexed.moves));
      } finally { fallback.mockRestore(); }
    } finally { kernel.releaseMesh(mesh); }
  });
});
