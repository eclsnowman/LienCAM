import { instantiateEmbeddedWasm } from './embeddedWasm';
import { SURFACE_CONTOURS_WASM_BASE64 } from './surfaceContoursWasm.generated';

export interface SurfaceWorkBudget { expired(): boolean; yield(): Promise<void> }
interface Exports {
  memory: WebAssembly.Memory;
  sc_init(nx: number, ny: number): number;
  sc_f64(slot: number, length: number): number;
  sc_rings(length: number): number;
  sc_inside(): number;
  sc_mask_step(limit: number, x0: number, y0: number, dx: number, dy: number): number;
  sc_seed_step(limit: number): number;
  sc_relax_step(limit: number): number;
  sc_index_begin(step: number, levels: number, scan: number): number;
  sc_index_step(limit: number): number;
  sc_index_ptr(cells: number): number;
  sc_index_len(cells: number): number;
  sc_contour_begin(level: number): number;
  sc_contour_step(limit: number): number;
  sc_output(): number;
  sc_offsets(): number;
  sc_paths(): number;
  sc_free(): void;
}
const required = ['sc_init', 'sc_f64', 'sc_rings', 'sc_inside', 'sc_mask_step', 'sc_seed_step', 'sc_relax_step',
  'sc_index_begin', 'sc_index_step', 'sc_index_ptr', 'sc_index_len', 'sc_contour_begin', 'sc_contour_step',
  'sc_output', 'sc_offsets', 'sc_paths', 'sc_free'] as const;
const BATCH = 2048;

/** One operation owns one instance. Published buffers are copies; views are
 * reacquired after every potentially growing call. Dispose on success/error/abort.
 */
export class SurfaceContours {
  private native: Exports | undefined;
  private busy = false;
  private fieldReady = false;
  private samplesReady = false;
  private maskReady = false;
  private indexed = false;
  readonly nx: number;
  readonly ny: number;
  private constructor(native: Exports, nx: number, ny: number) {
    this.native = native; this.nx = nx; this.ny = ny;
  }

  static async create(nx: number, ny: number, signal?: AbortSignal): Promise<SurfaceContours> {
    if (!Number.isSafeInteger(nx) || !Number.isSafeInteger(ny) || nx < 2 || ny < 2 || nx * ny > 0xffffffff / 3) {
      throw new Error('Invalid sampled-surface dimensions');
    }
    const native = await instantiateEmbeddedWasm(SURFACE_CONTOURS_WASM_BASE64, required, signal) as unknown as Exports;
    if (native.sc_init(nx, ny) !== 0) throw new Error('Cannot initialize sampled-surface contours');
    const owner = new SurfaceContours(native, nx, ny);
    try { signal?.throwIfAborted(); return owner; } catch (error) { owner.dispose(); throw error; }
  }
  private get ex(): Exports {
    if (!this.native) throw new Error('Sampled-surface contours are disposed');
    return this.native;
  }
  private checkIdle(): Exports {
    if (this.busy) throw new Error('Sampled-surface continuation already active');
    return this.ex;
  }
  private upload(slot: number, values: Float64Array): void {
    const ex = this.ex, ptr = ex.sc_f64(slot, values.length);
    new Float64Array(ex.memory.buffer, ptr, values.length).set(values);
  }
  private async work<T>(operation: () => Promise<T>): Promise<T> {
    this.checkIdle(); this.busy = true;
    try {
      const result = await operation();
      if (!this.native) throw new Error('Sampled-surface contours are disposed');
      return result;
    } finally { this.busy = false; }
  }
  private async run(step: (ex: Exports) => number, budget: SurfaceWorkBudget): Promise<number> {
    while (true) {
      if (budget.expired()) await budget.yield();
      const status = step(this.ex);
      if (status !== 0) return status;
    }
  }
  async mask(rings: readonly Float64Array[], frame: { x0: number; y0: number; dx: number; dy: number }, budget: SurfaceWorkBudget): Promise<Uint8Array> {
    return this.work(async () => {
      const ex = this.ex;
      if (this.maskReady) throw new Error('Surface region already initialized');
      this.maskReady = true;
      if (!Object.values(frame).every(Number.isFinite) || frame.dx <= 0 || frame.dy <= 0 || !rings.length ||
          rings.some(r => r.length < 6 || r.length % 2 || !r.every(Number.isFinite))) throw new Error('Invalid surface region');
      const offsets = new Uint32Array(rings.length + 1);
      for (let i = 0; i < rings.length; i++) offsets[i + 1] = offsets[i] + rings[i].length;
      const flat = new Float64Array(offsets.at(-1)!);
      rings.forEach((ring, i) => flat.set(ring, offsets[i]));
      this.upload(4, flat);
      const ptr = ex.sc_rings(offsets.length);
      new Uint32Array(ex.memory.buffer, ptr, offsets.length).set(offsets);
      await this.run(m => m.sc_mask_step(BATCH, frame.x0, frame.y0, frame.dx, frame.dy), budget);
      const live = this.ex;
      return new Uint8Array(live.memory.buffer, live.sc_inside(), this.nx * this.ny).slice();
    });
  }
  /** Upload the complete sampled/allowance-shifted surface once. */
  surface(inside: Uint8Array, xs: Float64Array, ys: Float64Array, zs: Float64Array, seedDistances?: Float64Array): void {
    const ex = this.checkIdle(), n = this.nx * this.ny;
    if ([inside.length, xs.length, ys.length, zs.length].some(length => length !== n)) throw new Error('Surface buffers do not match dimensions');
    if (seedDistances && (seedDistances.length !== n || seedDistances.some((d, i) => inside[i] && Number.isFinite(d) && d < 0))) throw new Error('Invalid surface boundary distances');
    if (this.fieldReady) throw new Error('Surface already relaxed');
    [xs, ys, zs].forEach((values, slot) => this.upload(slot, values));
    if (seedDistances) this.upload(5, seedDistances);
    new Uint8Array(ex.memory.buffer, ex.sc_inside(), n).set(inside);
    this.samplesReady = true;
  }
  async distance(budget: SurfaceWorkBudget): Promise<Float64Array> {
    return this.work(async () => {
      if (this.fieldReady || !this.samplesReady) throw new Error('Surface must be uploaded once before relaxation');
      await this.run(m => m.sc_seed_step(BATCH), budget);
      await this.run(m => m.sc_relax_step(BATCH), budget);
      this.fieldReady = true;
      const ex = this.ex;
      return new Float64Array(ex.memory.buffer, ex.sc_f64(3, this.nx * this.ny), this.nx * this.ny).slice();
    });
  }
  /** Extend a relaxed field through the cut cells of its continuous boundary.
   * Negative exterior values participate in interpolation, never relaxation.
   * XYZ remain the uploaded supported surface, not a fitted output polyline. */
  extendBoundary(inside: Uint8Array, field: Float64Array): void {
    const ex = this.checkIdle(), n = this.nx * this.ny;
    if (!this.fieldReady || this.indexed || inside.length !== n || field.length !== n) throw new Error('Invalid surface boundary extension');
    this.upload(3, field);
    new Uint8Array(ex.memory.buffer, ex.sc_inside(), n).set(inside);
  }
  /** Differential/index adapter: supply the field without running relaxation. */
  field(inside: Uint8Array, field: Float64Array): void {
    const ex = this.checkIdle(), n = this.nx * this.ny;
    if (inside.length !== n || field.length !== n) throw new Error('Field buffers do not match dimensions');
    if (this.fieldReady) throw new Error('Surface field already initialized');
    this.upload(3, field);
    new Uint8Array(ex.memory.buffer, ex.sc_inside(), n).set(inside);
    this.fieldReady = true;
  }
  async index(stepover: number, levels: number, budget: SurfaceWorkBudget, scan = false): Promise<boolean> {
    return this.work(async () => {
      const ex = this.ex;
      if (!this.fieldReady || !Number.isFinite(stepover) || stepover <= 0 || !Number.isSafeInteger(levels) || levels < 0 || levels > 0xfffffffd) {
        throw new Error('Invalid surface contour levels');
      }
      const status = ex.sc_index_begin(stepover, levels, Number(scan));
      if (status === -2) throw new Error('Invalid surface contour index');
      const indexed = status !== -1 && await this.run(m => m.sc_index_step(BATCH), budget) === 1;
      this.indexed = true;
      return indexed;
    });
  }
  indexBuffers(): { starts: Uint32Array; cells: Uint32Array } {
    const ex = this.checkIdle();
    const copy = (kind: number) => new Uint32Array(ex.memory.buffer, ex.sc_index_ptr(kind), ex.sc_index_len(kind)).slice();
    return { starts: copy(0), cells: copy(1) };
  }
  async contours(level: number, budget: SurfaceWorkBudget): Promise<{ xyz: Float64Array; offsets: Uint32Array }> {
    return this.work(async () => {
      const ex = this.ex;
      if (!this.indexed || ex.sc_contour_begin(level) !== 0) throw new Error('Invalid surface contour continuation');
      await this.run(m => m.sc_contour_step(BATCH), budget);
      const live = this.ex;
      const offsets = new Uint32Array(live.memory.buffer, live.sc_offsets(), live.sc_paths() + 1).slice();
      const xyz = new Float64Array(live.memory.buffer, live.sc_output(), offsets.at(-1)!).slice();
      return { xyz, offsets };
    });
  }
  dispose(): void { this.native?.sc_free(); this.native = undefined; }
}

/** Shared mask policy for sampled finish strategies; no per-point callbacks. */
export async function surfaceRingMask(nx: number, ny: number, rings: readonly Float64Array[],
  frame: { x0: number; y0: number; dx: number; dy: number }, signal?: AbortSignal): Promise<Uint8Array> {
  const owner = await SurfaceContours.create(nx, ny, signal);
  let deadline = performance.now() + 12;
  try {
    return await owner.mask(rings, frame, {
      expired: () => { signal?.throwIfAborted(); return performance.now() >= deadline; },
      yield: async () => { await new Promise<void>(resolve => setTimeout(resolve, 0)); signal?.throwIfAborted(); deadline = performance.now() + 12; },
    });
  } finally { owner.dispose(); }
}

/**
 * S6: the native mask's classification (geometry-core `in_region`: edge-inclusive
 * nonzero winding, sample (x0 + i*dx, y0 + j*dy)), computed a row at a time.
 * Along a row each edge's cross product is a monotone floating function of x,
 * so the samples where it is positive, negative or within the on-edge band are
 * contiguous runs found by bisection with the same arithmetic. Bit-identical
 * to `SurfaceContours.mask`, without testing every sample against every edge.
 */
export function ringMaskByRows(nx: number, ny: number, rings: readonly Float64Array[],
  frame: { x0: number; y0: number; dx: number; dy: number }): Uint8Array {
  const { x0, y0, dx, dy } = frame;
  if (!Object.values(frame).every(Number.isFinite) || dx <= 0 || dy <= 0 || !rings.length ||
      rings.some(r => r.length < 6 || r.length % 2 || !r.every(Number.isFinite))) throw new Error('Invalid surface region');
  const out = new Uint8Array(nx * ny);
  const winding = new Int32Array(nx + 1), edge = new Int32Array(nx + 1);
  // First i in [lo, hi] where pass(i) is true, for pass false...false true...true; hi + 1 if none.
  const first = (lo: number, hi: number, pass: (i: number) => boolean): number => {
    let a = lo, b = hi + 1;
    while (a < b) { const m = (a + b) >> 1; if (pass(m)) b = m; else a = m + 1 }
    return a;
  };
  for (let j = 0; j < ny; j++) {
    const y = y0 + j * dy;
    winding.fill(0); edge.fill(0);
    let any = false;
    for (const ring of rings) {
      const count = ring.length / 2;
      for (let i = 0; i < count; i++) {
        const k = (i + count - 1) % count;
        const ax = ring[2 * k], ay = ring[2 * k + 1], bx = ring[2 * i], by = ring[2 * i + 1];
        const ex = bx - ax, ey = by - ay, rowTerm = ex * (y - ay);
        const cross = (s: number) => rowTerm - (x0 + s * dx - ax) * ey;
        // cross is non-increasing in the sample index when ey > 0, non-decreasing when ey < 0.
        const rising = ey < 0;
        if (y >= Math.min(ay, by) - 1e-9 && y <= Math.max(ay, by) + 1e-9) {
          const xa = first(0, nx - 1, s => x0 + s * dx >= Math.min(ax, bx) - 1e-9);
          const xb = first(0, nx - 1, s => x0 + s * dx > Math.max(ax, bx) + 1e-9) - 1;
          let a = xa, b = xb;
          if (ey !== 0) {
            const inBand = rising
              ? [first(xa, xb, s => cross(s) >= -1e-9), first(xa, xb, s => cross(s) > 1e-9) - 1]
              : [first(xa, xb, s => cross(s) <= 1e-9), first(xa, xb, s => cross(s) < -1e-9) - 1];
            a = inBand[0]; b = inBand[1];
          } else if (!(Math.abs(rowTerm - (x0 - ax) * ey) <= 1e-9)) b = a - 1;
          if (a <= b) { edge[a]++; edge[b + 1]--; any = true }
        }
        if (ay <= y) {
          if (by > y) { // cross > 0 contributes +1
            const s = rising ? first(0, nx - 1, t => cross(t) > 0) : 0;
            const e = rising ? nx - 1 : first(0, nx - 1, t => !(cross(t) > 0)) - 1;
            if (s <= e) { winding[s]++; winding[e + 1]--; any = true }
          }
        } else if (by <= y) { // cross < 0 contributes -1
          const s = rising ? 0 : first(0, nx - 1, t => cross(t) < 0);
          const e = rising ? first(0, nx - 1, t => !(cross(t) < 0)) - 1 : nx - 1;
          if (s <= e) { winding[s]--; winding[e + 1]++; any = true }
        }
      }
    }
    if (!any) continue;
    let w = 0, on = 0;
    const row = j * nx;
    for (let i = 0; i < nx; i++) {
      w += winding[i]; on += edge[i];
      if (on > 0 || w !== 0) out[row + i] = 1;
    }
  }
  return out;
}
