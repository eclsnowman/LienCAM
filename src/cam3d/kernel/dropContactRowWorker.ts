import { dropContactBatch, ensureDropContactWasmReady, dropContactWasmMemoryBytes } from './dropContactWasm';
import type { ContactMesh } from './dropContactWasm';
import { rowCoordinates } from './dropContactRowCoordinates';
import type { PointsRequest, RowRequest } from './dropContactRows';

let mesh: ContactMesh;
self.onmessage = async (event: MessageEvent<{ type: 'init'; mesh: ContactMesh } | RowRequest | PointsRequest>) => {
  try {
    const request = event.data;
    if (request.type === 'init') {
      mesh = request.mesh;
      if (!await ensureDropContactWasmReady()) throw new Error('WASM unavailable in row worker');
      // Include the once-per-worker native mesh upload in startup measurements.
      dropContactBatch(mesh, { kind: 'flat', radius: 0, cornerRadius: 0 }, new Float64Array(0), 0, false);
      self.postMessage({ type: 'ready', memoryBytes: dropContactWasmMemoryBytes() });
      return;
    }
    if (request.type === 'points') {
      // The serial dropPath batch size, so each value comes from the same routine.
      const n = request.xy.length / 2;
      for (let at = 0; at < n; at += 2048) {
        const next = Math.min(n, at + 2048);
        const before = performance.now();
        const values = dropContactBatch(mesh, request.cutter, request.xy.subarray(2 * at, 2 * next), request.zSeed, false).slice(0, next - at);
        self.postMessage({ type: 'chunk', start: request.start + at, end: request.start + next, values, computeMs: performance.now() - before, memoryBytes: dropContactWasmMemoryBytes() },
          { transfer: [values.buffer] });
      }
      return;
    }
    const { grid, cutter, end, surface } = request;
    const rowsPerChunk = Math.max(1, Math.round(2048 / grid.nx));
    for (let start = request.start; start < end; start += rowsPerChunk) {
      const next = Math.min(end, start + rowsPerChunk);
      const before = performance.now();
      const xy = rowCoordinates(grid, start, next);
      const batch = dropContactBatch(mesh, cutter, xy, grid.zSeed, surface);
      const count = (next - start) * grid.nx;
      const values = batch.slice(0, count);
      const surfaceValues = surface ? batch.slice(count) : undefined;
      self.postMessage({ type: 'chunk', start, end: next, values, surface: surfaceValues, computeMs: performance.now() - before, memoryBytes: dropContactWasmMemoryBytes() },
        { transfer: surfaceValues ? [values.buffer, surfaceValues.buffer] : [values.buffer] });
    }
  } catch (error) {
    self.postMessage({ type: 'error', message: String(error) });
  }
};
