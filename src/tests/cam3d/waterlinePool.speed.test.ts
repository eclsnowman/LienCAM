import { describe, expect, it, vi } from 'vitest';
import { bossInOpenStock } from '../../cam3d/fixtures';
import type { Ring } from '../../cam3d/geom2d';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import { waterlineSamplingFor, type WaterlineSlicer } from '../../cam3d/kernel/oclWaterline';
import { createPooledWaterlineSlicer, type WaterlineSliceJob } from '../../cam3d/kernel/pooledWaterline';
import { waterlineFinish, type WaterlineFinishInput } from '../../cam3d/strategies/waterline';
import { WorkerPlannerPool, type PlannerWorkerLike, type PlannerWorkerRequest, type PlannerWorkerResponse } from '../../cam3d/worker/plannerPool';

const part = bossInOpenStock({ x: 40, y: 40 }, { x: 20, y: 20, z: 14 });
const ring = () => [new Float64Array([7, 7, 33, 7, 33, 33, 7, 33])];
const sampling = waterlineSamplingFor(0.05);
const job = (z: number): WaterlineSliceJob => ({ mesh: part, cutter: { kind: 'flat', diameter: 6 }, z, sampling });
function input(kernel: BvhKernel): WaterlineFinishInput {
  return {
    mesh: kernel.uploadMesh(part), partMesh: part, cutter: { kind: 'flat', diameter: 6 },
    stepdown: 4, sampling, stockToLeave: 0, minSlopeDeg: 0, flatAreaDetection: false,
    order: 'region', direction: 'climb', spindle: 'cw', topZ: 14, bottomZ: 0,
    heights: { clearanceZ: 30, retractZ: 25, feedZ: 19 }, zSeed: -1,
  };
}
class Worker implements PlannerWorkerLike {
  onmessage: PlannerWorkerLike['onmessage'] = null;
  onerror: PlannerWorkerLike['onerror'] = null;
  received: PlannerWorkerRequest[] = [];
  terminated = false;
  postMessage(message: PlannerWorkerRequest) { this.received.push(structuredClone(message)); }
  terminate() { this.terminated = true; }
  reply(message: PlannerWorkerResponse) { this.onmessage?.({ data: message } as MessageEvent<PlannerWorkerResponse>); }
}
function poolOf(size = 2) {
  const workers: Worker[] = [];
  const pool = new WorkerPlannerPool(() => { const w = new Worker(); workers.push(w); return w; }, size);
  return { pool, workers };
}

describe('waterline speed: existing worker pool', () => {
  it('bounds concurrency and delivers complete, unmodified mesh/sampling and out-of-order results to the right levels', async () => {
    const { pool, workers } = poolOf();
    const pending = [10, 6, 2].map(z => pool.slice(job(z)));
    expect(workers).toHaveLength(2);
    const message = workers[0].received[0];
    expect(message.kind).toBe('waterline');
    if (message.kind !== 'waterline') throw new Error('Expected slice');
    expect(message.job).toEqual(job(10));
    expect(message.job.mesh.positions).not.toBe(part.positions);
    const six = ring(), ten = ring(), two = ring();
    six[0][0] = 6; ten[0][0] = 10; two[0][0] = 2;
    workers[1].reply({ ok: true, kind: 'waterline', loops: six });
    expect(workers[1].received).toHaveLength(2);
    workers[0].reply({ ok: true, kind: 'waterline', loops: ten });
    workers[1].reply({ ok: true, kind: 'waterline', loops: two });
    expect((await Promise.all(pending)).map(r => r[0][0])).toEqual([10, 6, 2]);
    expect(workers).toHaveLength(2);
    pool.dispose();
  });

  it('retires a poisoned OCL worker and preserves its error name', async () => {
    const { pool, workers } = poolOf(1);
    const failed = pool.slice(job(10));
    const assertion = expect(failed).rejects.toMatchObject({ name: 'OclModulePoisoned' });
    const next = pool.slice(job(6));
    workers[0].reply({ ok: false, error: 'native abort', name: 'OclModulePoisoned' });
    await assertion;
    expect(workers[0].terminated).toBe(true);
    expect(workers).toHaveLength(2);
    workers[1].reply({ ok: true, kind: 'waterline', loops: ring() });
    await next;
    pool.dispose();
  });

  it('cancels running and queued slices when the batch is disposed', async () => {
    const { pool, workers } = poolOf();
    const batch = createPooledWaterlineSlicer(pool).prefetch!(part, job(0).cutter, [10, 6, 2, 0], sampling);
    const settled = Promise.allSettled([0, 1, 2, 3].map(index => batch.slice(index)));
    batch.dispose();
    expect((await settled).every(r => r.status === 'rejected' && r.reason.name === 'AbortError')).toBe(true);
    expect(workers).toHaveLength(2);
    expect(workers.every(w => w.terminated)).toBe(true);
    expect(pool.liveWorkers).toBe(0);
  });

  it('uses the original serial route lazily when nested workers cannot start, and cancels it between levels', async () => {
    const pool = new WorkerPlannerPool(() => { throw new Error('nested workers blocked'); }, 2);
    const sliced: number[] = [];
    const serial: WaterlineSlicer = { name: 'serial', slice: async (_m, _c, z) => { sliced.push(z); return ring(); } };
    const controller = new AbortController();
    const batch = createPooledWaterlineSlicer(pool, serial).prefetch!(part, job(0).cutter, [10, 6, 2, 0], sampling, controller.signal);
    await Promise.resolve();
    expect(sliced).toEqual([]);
    expect(await batch.slice(0)).toEqual(ring());
    expect(sliced).toEqual([10]);
    controller.abort();
    await expect(batch.slice(1)).rejects.toMatchObject({ name: 'AbortError' });
    expect(sliced).toEqual([10]);
    expect(pool.liveWorkers).toBe(0);
    batch.dispose();
  });

  it('keeps the complete IR byte-identical when the slices finish in reverse order', async () => {
    const serial: WaterlineSlicer = { name: 'ocl-adaptive-waterline', slice: async () => ring() };
    const referenceKernel = new BvhKernel();
    const linking={stockBounds:{minX:0,minY:0,minZ:0,maxX:40,maxY:40,maxZ:14},
      motion:{rapidRate:6000,feedRate:800,plungeRate:200,floorHopMm:0.3}};
    const expected = await waterlineFinish(referenceKernel, serial, {...input(referenceKernel),linking,captureLinkStock:true});
    const completions: Array<() => void> = [];
    const completed: number[] = [], submitted: number[] = [];
    const pooled = createPooledWaterlineSlicer({ slice: j => new Promise<Ring[]>(resolve => {
      submitted.push(j.z);
      completions.push(() => { completed.push(j.z); resolve(ring()); });
      if (completions.length === 4) queueMicrotask(() => completions.reverse().forEach(done => done()));
    }) });
    const kernel = new BvhKernel();
    const actual = await waterlineFinish(kernel, pooled, {...input(kernel),linking,captureLinkStock:true});
    expect(actual.remainingStock?.topZ.length).toBeGreaterThan(0);
    // P1-WO6: the costliest level (z 0, every facet) is queued first.
    expect(submitted).toEqual([0, 10, 6, 2]);
    expect(completed).toEqual([2, 6, 10, 0]);
    expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
  });

  it('reports activity as each prefetched slice finishes, before the top level resolves (stall watchdog)', async () => {
    const completions: Array<() => void> = [];
    const pooled = createPooledWaterlineSlicer({ slice: () => new Promise<Ring[]>(resolve => {
      completions.push(() => resolve(ring()));
    }) });
    const progress: number[] = [];
    const kernel = new BvhKernel();
    const run = waterlineFinish(kernel, pooled, input(kernel), { onProgress: f => progress.push(f) });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(completions).toHaveLength(4);
    // Submitted costliest first: [0, 10, 6, 2]. Finish all but the top level (z 10, index 1).
    for (const i of [0, 3, 2]) { completions[i](); await Promise.resolve(); await Promise.resolve(); }
    expect(progress).toEqual([0, 0, 0]);
    completions[1]();
    await run;
    expect(progress.slice(3).every((f, i, all) => i === 0 || f >= all[i - 1])).toBe(true);
    expect(progress.at(-1)).toBe(1);
  });

  it('cancels remaining work if classification fails and still releases the cutter', async () => {
    const { pool, workers } = poolOf();
    const kernel = new BvhKernel();
    const release = vi.spyOn(kernel, 'releaseCutter');
    vi.spyOn(kernel, 'dropPoints').mockRejectedValueOnce(new Error('probe failed'));
    const run = waterlineFinish(kernel, createPooledWaterlineSlicer(pool), input(kernel));
    const assertion = expect(run).rejects.toThrow('probe failed');
    // The strategy consumes level 10 first; it was not necessarily queued first.
    const first = workers.find(w => w.received.some(m => m.kind === 'waterline' && m.job.z === 10))!;
    first.reply({ ok: true, kind: 'waterline', loops: ring() });
    await assertion;
    expect(pool.liveWorkers).toBe(0);
    expect(workers.every(w => w.terminated)).toBe(true);
    expect(release).toHaveBeenCalledOnce();
  });
});
