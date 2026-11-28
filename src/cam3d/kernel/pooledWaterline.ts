// Operation-local prefetch on the app's existing bounded geometry worker pool.
// The complete original mesh and sampling cross by structured clone. Only when
// slices run changes; the strategy still classifies and links in level order.
import type { Ring } from '../geom2d';
import type { CutterSpec, PartMesh } from './types';
import { createOclWaterlineSlicer, type WaterlineSampling, type WaterlineSlicer } from './oclWaterline';

export interface WaterlineSliceJob {
  mesh: PartMesh;
  cutter: CutterSpec;
  z: number;
  sampling: WaterlineSampling;
}
export interface WaterlineSlicePool {
  slice(job: WaterlineSliceJob, signal?: AbortSignal): Promise<Ring[]>;
}

export function createPooledWaterlineSlicer(
  pool: WaterlineSlicePool, serial: WaterlineSlicer = createOclWaterlineSlicer(),
): WaterlineSlicer {
  return {
    name: serial.name,
    slice: (...args) => serial.slice(...args),
    prefetch(mesh, cutter, levels, sampling, signal, onSliceDone) {
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      const dispose = () => {
        signal?.removeEventListener('abort', abort);
        controller.abort();
      };
      try {
        // P1-WO6: each level is independent and returned by index, so only
        // the queue order changes. The pool is FIFO; enqueue the costliest
        // levels first (most triangles at or above the tip) so the last
        // worker to finish is not left alone on the deepest level.
        const slices: Promise<Ring[]>[] = new Array(levels.length);
        for (const index of costliestFirst(mesh, levels)) {
          const result = pool.slice({ mesh, cutter, z: levels[index], sampling }, controller.signal);
          // A later level can fail before the strategy reaches it. Keep the
          // rejection for that await, without an unhandled rejection meanwhile.
          // The strategy reads levels top-down while the costliest (lowest) run first, so the
          // first level resolves near the end. Report each finished slice so a slow host still
          // shows activity to the stall watchdog.
          void result.then(() => onSliceDone?.(), () => undefined);
          slices[index] = result;
        }
        return {
          async slice(index) {
            try { return await slices[index]; }
            catch (error) {
              if (controller.signal.aborted) throw Object.assign(new Error('waterline: aborted'), { name: 'AbortError' });
              if (!(error instanceof Error) || error.name !== 'PlannerWorkerUnavailable') throw error;
              // Nested workers can be blocked by the host. Read the original
              // serial slicer only as each level is consumed, so cancellation
              // never leaves an eager queue of native fallback work behind.
              return serial.slice(mesh, cutter, levels[index], sampling);
            }
          },
          landed: index => slices[index].then(() => true, () => false),
          dispose,
        };
      } catch (error) {
        dispose();
        throw error;
      }
    },
  };
}

/** Level indices by descending slice cost: the triangles OCL must consider at
 *  that tip Z (top at or above it), ties in level order. */
export function costliestFirst(mesh: PartMesh, levels: readonly number[]): number[] {
  const { positions, indices } = mesh;
  const tops = new Float64Array(indices.length / 3);
  for (let t = 0; t < tops.length; t++) {
    tops[t] = Math.max(positions[indices[3 * t] * 3 + 2], positions[indices[3 * t + 1] * 3 + 2], positions[indices[3 * t + 2] * 3 + 2]);
  }
  tops.sort();
  const cost = levels.map(z => {
    let lo = 0, hi = tops.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (tops[mid] < z) lo = mid + 1; else hi = mid; }
    return tops.length - lo;
  });
  return levels.map((_, i) => i).sort((a, b) => cost[b] - cost[a] || a - b);
}
