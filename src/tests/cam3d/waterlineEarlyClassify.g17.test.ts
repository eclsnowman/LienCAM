// G17 (Waterline Generate speed): the pool slices the costliest (lowest) levels first, so the top level lands
// last. Each level is classified as soon as its own slice lands, not after the top level, and the program is
// byte-identical to the serial route. A slice that fails still takes the serial route only when its level is read.
import { describe, expect, it, vi } from 'vitest';
import { bossInOpenStock } from '../../cam3d/fixtures';
import type { Ring } from '../../cam3d/geom2d';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import { waterlineSamplingFor, type WaterlineSlicer } from '../../cam3d/kernel/oclWaterline';
import { createPooledWaterlineSlicer } from '../../cam3d/kernel/pooledWaterline';
import { waterlineFinish, type WaterlineFinishInput } from '../../cam3d/strategies/waterline';

const part = bossInOpenStock({ x: 40, y: 40 }, { x: 20, y: 20, z: 14 });
const ring = () => [new Float64Array([7, 7, 33, 7, 33, 33, 7, 33])];
const sampling = waterlineSamplingFor(0.05);
const linking = { stockBounds: { minX: 0, minY: 0, minZ: 0, maxX: 40, maxY: 40, maxZ: 14 },
  motion: { rapidRate: 6000, feedRate: 800, plungeRate: 200, floorHopMm: 0.3 } };
function input(kernel: BvhKernel): WaterlineFinishInput {
  return {
    mesh: kernel.uploadMesh(part), partMesh: part, cutter: { kind: 'flat', diameter: 6 },
    stepdown: 4, sampling, stockToLeave: 0, minSlopeDeg: 0, flatAreaDetection: false,
    order: 'region', direction: 'climb', spindle: 'cw', topZ: 14, bottomZ: 0,
    heights: { clearanceZ: 30, retractZ: 25, feedZ: 19 }, zSeed: -1, linking, captureLinkStock: true,
  };
}
const tick = async () => { for (let k = 0; k < 20; k++) await Promise.resolve(); };

describe('Waterline classifies each level as its slice lands (G17)', () => {
  it('probes the lower levels while the top level is still slicing; the IR is byte-identical', async () => {
    const serial: WaterlineSlicer = { name: 'ocl-adaptive-waterline', slice: async () => ring() };
    const referenceKernel = new BvhKernel();
    const expected = await waterlineFinish(referenceKernel, serial, input(referenceKernel));

    const completions = new Map<number, () => void>();
    const pooled = createPooledWaterlineSlicer({ slice: job => new Promise<Ring[]>(resolve => {
      completions.set(job.z, () => resolve(ring()));
    }) });
    const kernel = new BvhKernel();
    const probes = vi.spyOn(kernel, 'dropPoints');
    const run = waterlineFinish(kernel, pooled, input(kernel));
    await tick();
    // Levels 10, 6, 2, 0 (top down); every level but the top (z 10) lands.
    for (const z of [0, 2, 6]) { completions.get(z)!(); await tick(); }
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(probes.mock.calls.length, 'the landed levels are classified before the top level lands').toBeGreaterThan(0);
    completions.get(10)!();
    const actual = await run;
    expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
  });

  it('a failed prefetched slice falls back to the serial route only when its level is read', async () => {
    const sliced: number[] = [];
    const serial: WaterlineSlicer = { name: 'ocl-adaptive-waterline', slice: async (_m, _c, z) => { sliced.push(z); return ring(); } };
    const pooled = createPooledWaterlineSlicer({ slice: () => Promise.reject(Object.assign(new Error('gone'), { name: 'PlannerWorkerUnavailable' })) }, serial);
    const kernel = new BvhKernel();
    const referenceKernel = new BvhKernel();
    const expected = await waterlineFinish(referenceKernel, { name: 'ocl-adaptive-waterline', slice: async () => ring() }, input(referenceKernel));
    const actual = await waterlineFinish(kernel, pooled, input(kernel));
    expect(sliced).toEqual([10, 6, 2, 0]);
    expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
  });
});
