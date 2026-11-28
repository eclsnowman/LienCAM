import type { ContactMesh } from './dropContactWasm';
import type { GridSpec } from './types';
import { workerBudget } from '../worker/workerBudget';

export type RowCutter = { kind: 'flat' | 'ball' | 'bull' | 'vbit'; radius: number; cornerRadius: number };
export type RowRequest = { type: 'rows'; grid: GridSpec; cutter: RowCutter; start: number; end: number; surface: boolean };
export type PointsRequest = { type: 'points'; xy: Float64Array; zSeed: number; cutter: RowCutter; start: number };
export type RowReply = { type: 'ready'; memoryBytes?: number } | { type: 'error'; message: string } | {
  type: 'chunk'; start: number; end: number; values: Float64Array; surface?: Float64Array; computeMs: number; memoryBytes?: number;
};

export { rowCoordinates } from './dropContactRowCoordinates';

type Pool = { workers: Worker[]; ready: Promise<void>; shared: boolean; meshBytes: number; serializationMs: number; startupMs: number; nativeMemoryBytes: number; workerMemory: number[]; busy: boolean; retired: boolean };
const pools = new WeakMap<ContactMesh, Pool>();
export function releaseDropContactRows(mesh: ContactMesh): void {
  const pool = pools.get(mesh);
  // A held drop may finish after release, matching the synchronous backend.
  if (pool?.busy) { pool.retired = true; return; }
  pool?.workers.forEach(worker => worker.terminate());
  pools.delete(mesh);
}
export function dropContactRowWorkerCount(family?: string): number {
  const selected = family === 'pencil_3d' || family === 'scallop_3d' ? 4 : 0;
  // Sized in workerBudget.ts (the one place pools are sized); only measured families fan out.
  const cores = typeof navigator === 'undefined' ? 0 : navigator.hardwareConcurrency;
  const n = Number(import.meta.env.VITE_DROP_CONTACT_WORKERS ?? (selected ? Math.min(selected, workerBudget('rows', cores)) : 0));
  return n === 2 || n === 3 || n === 4 ? n : 0;
}
function meshForWorkers(mesh: ContactMesh, shared: boolean): { mesh: ContactMesh; bytes: number } {
  let bytes = 0;
  function copy<T extends Float64Array | Float32Array | Uint32Array>(input: T): T {
    bytes += input.byteLength;
    if (!shared) return input;
    const buffer = new SharedArrayBuffer(input.byteLength);
    const ctor = input.constructor as { new(buffer: SharedArrayBuffer): T };
    const output = new ctor(buffer);
    output.set(input);
    return output;
  }
  return { mesh: { triVerts: copy(mesh.triVerts), cells: { ...mesh.cells,
    cellStart: copy(mesh.cells.cellStart), entries: copy(mesh.cells.entries),
    entryGate: copy(mesh.cells.entryGate), cellZMax: copy(mesh.cells.cellZMax),
  } }, get bytes() { return bytes; } };
}
function getPool(mesh: ContactMesh, count: number): Pool {
  const old = pools.get(mesh);
  if (old?.workers.length === count) return old;
  releaseDropContactRows(mesh);
  const started = performance.now();
  const shared = globalThis.crossOriginIsolated === true && typeof SharedArrayBuffer !== 'undefined';
  const prepared = meshForWorkers(mesh, shared);
  const pool: Pool = { workers: [], ready: Promise.resolve(), shared, meshBytes: prepared.bytes, serializationMs: 0, startupMs: 0, nativeMemoryBytes: 0, workerMemory: [], busy: false, retired: false };
  const ready: Promise<void>[] = [];
  // Register before construction so partial startup failure releases created workers.
  pools.set(mesh, pool);
  for (let i = 0; i < count; i++) {
    const worker = new Worker(new URL('./dropContactRowWorker.ts', import.meta.url), { type: 'module' });
    pool.workers.push(worker);
    ready.push(new Promise((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<RowReply>) => {
        if (event.data.type === 'ready') { pool.workerMemory[i] = event.data.memoryBytes ?? 0; pool.nativeMemoryBytes = pool.workerMemory.reduce((a, b) => a + b, 0); resolve(); }
        else if (event.data.type === 'error') reject(new Error(event.data.message));
      };
      worker.onerror = event => reject(new Error(event.message));
    }));
    const before = performance.now();
    worker.postMessage({ type: 'init', mesh: prepared.mesh });
    pool.serializationMs += performance.now() - before;
  }
  pool.ready = Promise.all(ready).then(() => { pool.startupMs = performance.now() - started; });
  return pool;
}

/** Measured row fan-out. Failure leaves the existing single-worker path available. */
export async function dropContactRows(mesh: ContactMesh, cutter: RowCutter, grid: GridSpec,
  opts?: { signal?: AbortSignal; onProgress?: (f: number) => void; surfaceZ?: Float64Array }, family?: string,
): Promise<Float64Array | null> {
  const count = Math.min(dropContactRowWorkerCount(family), grid.ny);
  if (count < 2 || typeof Worker === 'undefined') return null;
  const signal = opts?.signal;
  const started = performance.now();
  let abort: (() => void) | undefined;
  let activePool: Pool | undefined;
  let progressError: unknown;
  let progressFailed = false;
  try {
    // One mesh may serve concurrent kernel callers. The existing path can run
    // independently while a row pool is already handling a grid.
    if (pools.get(mesh)?.busy) return null;
    const pool = getPool(mesh, count);
    activePool = pool;
    pool.busy = true;
    const out = new Float64Array(grid.nx * grid.ny);
    let completedRows = 0;
    let computeMs = 0;
    const canceled = new Promise<never>((_, reject) => {
      abort = () => {
        pool.workers.forEach(worker => worker.terminate());
        pools.delete(mesh);
        reject(new DOMException('The operation was aborted', 'AbortError'));
      };
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
    });
    await Promise.race([pool.ready, canceled]);
    const jobs = pool.workers.map((worker, i) => new Promise<void>((resolve, reject) => {
      const start = Math.floor(i * grid.ny / count);
      const end = Math.floor((i + 1) * grid.ny / count);
      worker.onerror = event => reject(new Error(event.message));
      worker.onmessage = (event: MessageEvent<RowReply>) => {
        if (signal?.aborted) return;
        const result = event.data;
        if (result.type === 'error') { reject(new Error(result.message)); return; }
        if (result.type !== 'chunk') return;
        pool.workerMemory[i] = Math.max(pool.workerMemory[i] ?? 0, result.memoryBytes ?? 0);
        pool.nativeMemoryBytes = pool.workerMemory.reduce((a, b) => a + b, 0);
        out.set(result.values, result.start * grid.nx);
        if (result.surface) opts?.surfaceZ?.set(result.surface, result.start * grid.nx);
        completedRows += result.end - result.start;
        computeMs += result.computeMs;
        try { opts?.onProgress?.(completedRows / grid.ny); } catch (error) { progressError = error; progressFailed = true; reject(error); return; }
        if (result.end === end) resolve();
      };
      const request: RowRequest = { type: 'rows', grid, cutter, start, end, surface: opts?.surfaceZ !== undefined };
      worker.postMessage(request);
    }));
    await Promise.race([Promise.all(jobs), canceled]);
    if (signal?.aborted) throw new DOMException('The operation was aborted', 'AbortError');
    console.debug('[drop-contact-rows] ' + JSON.stringify({ workers: count, points: out.length,
      shared: pool.shared, nativeMemoryBytes: pool.nativeMemoryBytes, outputBytes: out.byteLength * (opts?.surfaceZ ? 2 : 1), meshBytes: pool.meshBytes, duplicatedJsMeshBytes: pool.shared ? pool.meshBytes : pool.meshBytes * count,
      // Each WASM instance also owns a native copy, including widened cell z maxima.
      nativeInputBytes: count * (pool.meshBytes + mesh.cells.cellZMax.byteLength),
      serializationMs: pool.serializationMs, startupMs: pool.startupMs, computeMs, elapsedMs: performance.now() - started,
    }));
    return out;
  } catch (error) {
    releaseDropContactRows(mesh);
    if (progressFailed && error === progressError) throw error;
    if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error;
    console.warn(`[drop-contact-rows] using single-worker WASM: ${String(error)}`);
    return null;
  } finally {
    if (abort) signal?.removeEventListener('abort', abort);
    if (activePool) {
      activePool.busy = false;
      if (activePool.retired) {
        activePool.workers.forEach(worker => worker.terminate());
        if (pools.get(mesh) === activePool) pools.delete(mesh);
      }
    }
  }
}

/** Below this many points the fan-out costs more than it saves. */
export const DROP_POINTS_PARALLEL_MIN = 65536;
/**
 * Speed S6: arbitrary drop points on the same row workers. Each worker runs the
 * single-worker batch routine on a contiguous slice, so every value equals the
 * serial result for its point. Returns null when the pool is unavailable or
 * busy; the caller then keeps the serial path.
 */
export async function dropContactPoints(mesh: ContactMesh, cutter: RowCutter, xy: Float64Array, zSeed: number,
  signal?: AbortSignal, family?: string): Promise<Float64Array | null> {
  const n = xy.length / 2;
  const count = Math.min(dropContactRowWorkerCount(family), Math.floor(n / 2048));
  if (count < 2 || n < DROP_POINTS_PARALLEL_MIN || typeof Worker === 'undefined') return null;
  let abort: (() => void) | undefined;
  let activePool: Pool | undefined;
  try {
    if (pools.get(mesh)?.busy) return null;
    const pool = getPool(mesh, count);
    activePool = pool;
    pool.busy = true;
    const out = new Float64Array(n);
    const canceled = new Promise<never>((_, reject) => {
      abort = () => {
        pool.workers.forEach(worker => worker.terminate());
        pools.delete(mesh);
        reject(new DOMException('The operation was aborted', 'AbortError'));
      };
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
    });
    await Promise.race([pool.ready, canceled]);
    const jobs = pool.workers.map((worker, i) => new Promise<void>((resolve, reject) => {
      const start = Math.floor(i * n / count), end = Math.floor((i + 1) * n / count);
      let done = start;
      worker.onerror = event => reject(new Error(event.message));
      worker.onmessage = (event: MessageEvent<RowReply>) => {
        if (signal?.aborted) return;
        const result = event.data;
        if (result.type === 'error') { reject(new Error(result.message)); return; }
        if (result.type !== 'chunk') return;
        out.set(result.values, result.start);
        done += result.end - result.start;
        if (done === end) resolve();
      };
      const request: PointsRequest = { type: 'points', xy: xy.slice(2 * start, 2 * end), zSeed, cutter, start };
      worker.postMessage(request, [request.xy.buffer]);
    }));
    await Promise.race([Promise.all(jobs), canceled]);
    if (signal?.aborted) throw new DOMException('The operation was aborted', 'AbortError');
    return out;
  } catch (error) {
    releaseDropContactRows(mesh);
    if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error;
    console.warn(`[drop-contact-rows] points using single-worker WASM: ${String(error)}`);
    return null;
  } finally {
    if (abort) signal?.removeEventListener('abort', abort);
    if (activePool) {
      activePool.busy = false;
      if (activePool.retired) {
        activePool.workers.forEach(worker => worker.terminate());
        if (pools.get(mesh) === activePool) pools.delete(mesh);
      }
    }
  }
}
