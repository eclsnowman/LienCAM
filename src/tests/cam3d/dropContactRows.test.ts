import { afterEach, describe, expect, it, vi } from 'vitest';
import { dropContactPoints, dropContactRows, releaseDropContactRows, rowCoordinates, dropContactRowWorkerCount, DROP_POINTS_PARALLEL_MIN } from '../../cam3d/kernel/dropContactRows';
import type { PointsRequest, RowReply, RowRequest } from '../../cam3d/kernel/dropContactRows';
import type { ContactMesh } from '../../cam3d/kernel/dropContactWasm';
import type { GridSpec } from '../../cam3d/kernel/types';

const grid: GridSpec = { x0: -0.7, y0: 0.1, dx: 0.13, dy: 0.1, nx: 5, ny: 23, zSeed: -4 };
const cutter = { kind: 'ball' as const, radius: 2, cornerRadius: 0 };
function mesh(): ContactMesh {
  return { triVerts: new Float64Array(9), cells: { gx0: 0, gy0: 0, gx1: 1, gy1: 1, csx: 1, csy: 1,
    nx: 1, ny: 1, cellStart: new Uint32Array([0, 1]), entries: new Uint32Array([0]),
    entryGate: new Float64Array([0]), cellZMax: new Float32Array([0]) } };
}
class TestWorker {
  static all: TestWorker[] = [];
  onmessage?: (event: MessageEvent<RowReply>) => void;
  terminated = false;
  constructor() { TestWorker.all.push(this); }
  postMessage(request: { type: 'init'; mesh: ContactMesh } | RowRequest | PointsRequest): void {
    if (request.type === 'init') {
      queueMicrotask(() => this.onmessage?.({ data: { type: 'ready' } } as MessageEvent<RowReply>));
      return;
    }
    if (request.type === 'points') {
      // Two chunks per slice, the later one first: merging must use absolute offsets.
      const n = request.xy.length / 2, half = n >> 1;
      for (const [a, b] of [[half, n], [0, half]]) {
        const values = Float64Array.from({ length: b - a }, (_, i) => request.xy[2 * (a + i)] - request.xy[2 * (a + i) + 1] + request.zSeed);
        setTimeout(() => { if (!this.terminated) this.onmessage?.({ data: { type: 'chunk', start: request.start + a, end: request.start + b, values, computeMs: 1 } } as MessageEvent<RowReply>); }, a ? 1 : 5);
      }
      return;
    }
    const xy = rowCoordinates(request.grid, request.start, request.end);
    const values = Float64Array.from({ length: xy.length / 2 }, (_, i) => xy[2 * i] + xy[2 * i + 1]);
    const surface = request.surface ? values.map(v => v - 2) : undefined;
    // Later row ranges arrive first: the merger must use their absolute offsets.
    setTimeout(() => {
      if (!this.terminated) this.onmessage?.({ data: { type: 'chunk', start: request.start, end: request.end,
        values, surface, computeMs: 1 } } as MessageEvent<RowReply>);
    }, 25 - request.start);
  }
  terminate(): void { this.terminated = true; }
}
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); TestWorker.all = []; });
describe('measured drop-contact row fan-out', () => {
  it('defaults only measured families to four workers on a host with four or more cores', () => {
    vi.stubEnv('VITE_DROP_CONTACT_WORKERS', undefined);
    vi.stubGlobal('navigator', { hardwareConcurrency: 24 });
    expect(dropContactRowWorkerCount('pencil_3d')).toBe(4);
    expect(dropContactRowWorkerCount('scallop_3d')).toBe(4);
    expect(dropContactRowWorkerCount('parallel_3d')).toBe(0);
    expect(dropContactRowWorkerCount()).toBe(0);
    vi.stubGlobal('navigator', { hardwareConcurrency: 5 });
    expect(dropContactRowWorkerCount('scallop_3d')).toBe(4);
    vi.stubGlobal('navigator', { hardwareConcurrency: 4 });
    expect(dropContactRowWorkerCount('scallop_3d')).toBe(4);
    vi.stubGlobal('navigator', { hardwareConcurrency: 3 });
    expect(dropContactRowWorkerCount('scallop_3d')).toBe(0);
    vi.stubGlobal('navigator', { hardwareConcurrency: 2 });
    expect(dropContactRowWorkerCount('scallop_3d')).toBe(0);
  });
  it('uses global row arithmetic bit-for-bit for every partition', () => {
    const full = rowCoordinates(grid, 0, grid.ny);
    for (const n of [2, 3, 4]) {
      const merged = new Float64Array(full.length);
      for (let i = 0; i < n; i++) {
        const start = Math.floor(i * grid.ny / n), end = Math.floor((i + 1) * grid.ny / n);
        merged.set(rowCoordinates(grid, start, end), start * grid.nx * 2);
      }
      expect(new Uint8Array(merged.buffer)).toEqual(new Uint8Array(full.buffer));
    }
    // This fixture detects the tempting but incorrect y0 rebasing optimization.
    expect(grid.y0 + 6 * grid.dy).not.toBe((grid.y0 + 5 * grid.dy) + grid.dy);
  });
  for (const count of [2, 3, 4]) {
    it(`merges ${count} workers in row order with surface data and monotonic progress`, async () => {
      vi.stubEnv('VITE_DROP_CONTACT_WORKERS', String(count));
      vi.stubGlobal('Worker', TestWorker);
      const prepared = mesh();
      const surfaceZ = new Float64Array(grid.nx * grid.ny);
      const progress: number[] = [];
      try {
        const out = await dropContactRows(prepared, cutter, grid, { surfaceZ, onProgress: f => progress.push(f) });
        const xy = rowCoordinates(grid, 0, grid.ny);
        const expected = Float64Array.from({ length: grid.nx * grid.ny }, (_, i) => xy[2 * i] + xy[2 * i + 1]);
        expect(out).toEqual(expected);
        expect(surfaceZ).toEqual(expected.map(v => v - 2));
        expect(progress.at(-1)).toBe(1);
        expect(progress).toEqual([...progress].sort((a, b) => a - b));
        expect(TestWorker.all.length).toBe(count);
      } finally { releaseDropContactRows(prepared); }
      expect(TestWorker.all.every(worker => worker.terminated)).toBe(true);
    });
  }
  it('cancels on progress and terminates every worker', async () => {
    vi.stubEnv('VITE_DROP_CONTACT_WORKERS', '3');
    vi.stubGlobal('Worker', TestWorker);
    const controller = new AbortController();
    await expect(dropContactRows(mesh(), cutter, grid, {
      signal: controller.signal, onProgress: () => controller.abort(),
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(TestWorker.all.every(worker => worker.terminated)).toBe(true);
  });
  it('shares cloned worker mesh storage under COOP/COEP without sharing caller-owned arrays', async () => {
    vi.stubEnv('VITE_DROP_CONTACT_WORKERS', '2');
    vi.stubGlobal('crossOriginIsolated', true);
    const uploads: ContactMesh[] = [];
    class CloningWorker extends TestWorker {
      override postMessage(request: { type: 'init'; mesh: ContactMesh } | RowRequest): void {
        // Real postMessage structured-clones the envelope, preserving SAB storage.
        const received = structuredClone(request);
        if (received.type === 'init') uploads.push(received.mesh);
        super.postMessage(received);
      }
    }
    vi.stubGlobal('Worker', CloningWorker);
    const prepared = mesh();
    const arrays = (value: ContactMesh) => [value.triVerts, value.cells.cellStart,
      value.cells.entries, value.cells.entryGate, value.cells.cellZMax];
    const originalBytes = arrays(prepared).map(view => new Uint8Array(view.buffer).slice());
    try {
      const out = await dropContactRows(prepared, cutter, grid);
      const xy = rowCoordinates(grid, 0, grid.ny);
      const expected = Float64Array.from({ length: grid.nx * grid.ny }, (_, i) => xy[2 * i] + xy[2 * i + 1]);
      expect(out).not.toBeNull();
      expect(new Uint8Array(out!.buffer)).toEqual(new Uint8Array(expected.buffer));
      expect(uploads).toHaveLength(2);
      expect(uploads[0]).not.toBe(uploads[1]);
      const first = arrays(uploads[0]), second = arrays(uploads[1]);
      for (let i = 0; i < first.length; i++) {
        expect(first[i].buffer).toBeInstanceOf(SharedArrayBuffer);
        expect(second[i].buffer).toBeInstanceOf(SharedArrayBuffer);
        expect(first[i]).not.toBe(second[i]);
        // Diagnostic mutation proves shared backing storage, not merely equal copies.
        // Production workers only read these arrays.
        const diagnosticValue = first[i][0] + 17;
        first[i][0] = diagnosticValue;
        expect(second[i][0]).toBe(diagnosticValue);
        expect(new Uint8Array(arrays(prepared)[i].buffer)).toEqual(originalBytes[i]);
      }
    } finally { releaseDropContactRows(prepared); }
    expect(TestWorker.all.every(worker => worker.terminated)).toBe(true);
  });
  it('finishes a held drop after release and then retires its workers', async () => {
    vi.stubEnv('VITE_DROP_CONTACT_WORKERS', '2');
    vi.stubGlobal('Worker', TestWorker);
    const prepared = mesh();
    const pending = dropContactRows(prepared, cutter, grid);
    releaseDropContactRows(prepared);
    expect(await pending).toHaveLength(grid.nx * grid.ny);
    expect(TestWorker.all.every(worker => worker.terminated)).toBe(true);
  });
  it('uses the single-worker path for concurrent drops over an occupied mesh', async () => {
    vi.stubEnv('VITE_DROP_CONTACT_WORKERS', '2');
    vi.stubGlobal('Worker', TestWorker);
    const prepared = mesh();
    try {
      const pending = dropContactRows(prepared, cutter, grid);
      expect(await dropContactRows(prepared, cutter, grid)).toBeNull();
      expect(await pending).toHaveLength(grid.nx * grid.ny);
      expect(await dropContactRows(prepared, cutter, grid)).toHaveLength(grid.nx * grid.ny);
      expect(TestWorker.all).toHaveLength(2); // Mesh uploaded only once per worker.
    } finally { releaseDropContactRows(prepared); }
  });
  it('preserves exceptions from progress callbacks', async () => {
    vi.stubEnv('VITE_DROP_CONTACT_WORKERS', '2');
    vi.stubGlobal('Worker', TestWorker);
    const error = new Error('progress callback failed');
    await expect(dropContactRows(mesh(), cutter, grid, { onProgress: () => { throw error; } })).rejects.toBe(error);
    expect(TestWorker.all.every(worker => worker.terminated)).toBe(true);
  });
  it('stays on the current single-worker implementation unless explicitly requested', async () => {
    vi.stubEnv('VITE_DROP_CONTACT_WORKERS', '0');
    vi.stubGlobal('Worker', TestWorker);
    expect(await dropContactRows(mesh(), cutter, grid)).toBeNull();
    expect(TestWorker.all).toHaveLength(0);
  });
});

// Speed S6: arbitrary drop points fan out in contiguous slices and merge by absolute offset.
describe('drop-contact point fan-out (speed S6)', () => {
  it('returns every point at its own index for 2-4 workers, and leaves small batches serial', async () => {
    vi.stubGlobal('Worker', TestWorker);
    const n = DROP_POINTS_PARALLEL_MIN + 1234;
    const xy = Float64Array.from({ length: 2 * n }, (_, i) => Math.sin(i) * 40);
    const expected = Float64Array.from({ length: n }, (_, i) => xy[2 * i] - xy[2 * i + 1] - 3);
    for (const count of [2, 3, 4]) {
      vi.stubEnv('VITE_DROP_CONTACT_WORKERS', String(count));
      const prepared = mesh();
      try { expect(await dropContactPoints(prepared, cutter, xy, -3, undefined, 'scallop_3d')).toEqual(expected) }
      finally { releaseDropContactRows(prepared) }
    }
    expect(await dropContactPoints(mesh(), cutter, xy.subarray(0, 2 * (DROP_POINTS_PARALLEL_MIN - 1)), -3, undefined, 'scallop_3d')).toBeNull();
  });
});
