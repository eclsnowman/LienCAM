import { describe, expect, it, vi } from 'vitest';
import { SurfaceContours, surfaceRingMask, ringMaskByRows } from '../../lib/native/surfaceContours';
import { instantiateEmbeddedWasm } from '../../lib/native/embeddedWasm';
import { SURFACE_CONTOURS_WASM_BASE64 } from '../../lib/native/surfaceContoursWasm.generated';
import { buildDistanceField, pointInRegion, segmentsAtLevel, stitchSegments } from './surfaceContoursOracle';
const budget = { expired: () => false, yield: async () => {} };
const bytes = (a: Float64Array) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

function sample(nx: number, ny: number, mode: string) {
  const inside = new Uint8Array(nx * ny).fill(mode === 'zero' ? 0 : 1);
  const xs = new Float64Array(inside.length), ys = xs.slice(), zs = xs.slice();
  for (let i = 0; i < inside.length; i++) {
    const x = i % nx, y = Math.floor(i / nx);
    xs[i] = x * .13 - 2; ys[i] = y * .17 + 1;
    zs[i] = mode === 'steep' ? x * 7.13 + y * .77 : mode === 'flat' ? 1 : Math.sin(x * .32) * Math.cos(y * .71);
    if (mode === 'irregular' && (x + y < 8 || x > nx - 4 && y < 10 || x > 11 && x < 19 && y > 9 && y < 17)) inside[i] = 0;
    if (mode === 'disconnected' && x === 15) inside[i] = 0;
  }
  return { inside, xs, ys, zs };
}

describe('native sampled surface contours', () => {
  it.each(['flat', 'steep', 'irregular', 'disconnected', 'zero'])('compares every distance and every ordered path: %s', async mode => {
    const nx = 37, ny = 29, { inside, xs, ys, zs } = sample(nx, ny, mode);
    const expected = await buildDistanceField(nx, ny, inside, xs, ys, zs, budget);
    const owner = await SurfaceContours.create(nx, ny);
    try {
      owner.surface(inside, xs, ys, zs);
      const actual = await owner.distance(budget);
      expect(bytes(actual)).toEqual(bytes(expected));
      for (const scan of [false, true]) {
        await owner.index(.51, 6, budget, scan);
        for (let level = 1; level <= 6; level++) {
          const paths = stitchSegments(await segmentsAtLevel(nx, ny, inside, undefined, expected, xs, ys, zs, level * .51, budget));
          const native = await owner.contours(level, budget);
          expect(native.offsets.length).toBe(paths.length + 1);
          paths.forEach((path, i) => expect(bytes(native.xyz.subarray(native.offsets[i], native.offsets[i + 1]))).toEqual(bytes(path)));
        }
      }
      expect(bytes(actual)).toEqual(bytes(expected)); // Published field survived all native scratch growth.
    } finally { owner.dispose(); }
    expect(() => owner.surface(inside, xs, ys, zs)).toThrow('disposed');
  });

  it.each([[0, 2, 2, 0], [0, 4, 4, 0], [1, 1, 1, 1], [0, Infinity, Infinity, 0]].map(field => [field]))('preserves saddle/plateau interpolation and segment ordering: %j', async field => {
    const owner = await SurfaceContours.create(2, 2);
    const inside = new Uint8Array(4).fill(1), xs = new Float64Array([0, 1, 0, 1]), ys = new Float64Array([0, 0, 1, 1]), zs = new Float64Array([0, .3, .7, 1]);
    try {
      owner.surface(inside, xs, ys, zs); owner.field(inside, new Float64Array(field));
      await owner.index(1, 1, budget);
      const native = await owner.contours(1, budget);
      const expected = stitchSegments(await segmentsAtLevel(2, 2, inside, undefined, new Float64Array(field), xs, ys, zs, 1, budget));
      expect(native.offsets.length).toBe(expected.length + 1);
      expected.forEach((path, i) => expect(bytes(native.xyz.subarray(native.offsets[i], native.offsets[i + 1]))).toEqual(bytes(path)));
    } finally { owner.dispose(); }
  });

  it('batches edge-inclusive winding for holes, reversed and overlapping rings', async () => {
    const outer = new Float64Array([-2, 1, 2, 1, 2, 5, -2, 5]);
    const hole = new Float64Array([-1, 2, -1, 4, 1, 4, 1, 2]);
    const reverse = (ring: Float64Array) => Float64Array.from(Array.from({ length: ring.length / 2 }, (_, i) => [ring[ring.length - 2 - 2 * i], ring[ring.length - 1 - 2 * i]]).flat());
    for (const rings of [[outer, hole], [reverse(outer), reverse(hole)], [outer, reverse(hole)], [outer, outer]]) {
      const actual = await surfaceRingMask(41, 41, rings, { x0: -2, y0: 1, dx: .1, dy: .1 });
      expect(actual).toEqual(Uint8Array.from({ length: actual.length }, (_, i) => Number(pointInRegion(-2 + (i % 41) * .1, 1 + Math.floor(i / 41) * .1, rings))));
    }
  });

  it('owns independent fields and copies output across growth and disposal', async () => {
    const a = await SurfaceContours.create(71, 67), b = await SurfaceContours.create(3, 3);
    const first = sample(71, 67, 'flat'), second = sample(3, 3, 'steep');
    try {
      a.surface(first.inside, first.xs, first.ys, first.zs); b.surface(second.inside, second.xs, second.ys, second.zs);
      const [af, bf] = await Promise.all([a.distance(budget), b.distance(budget)]);
      const saved = af.slice();
      await a.index(.13, 20, budget);
      const paths = await a.contours(1, budget), xyz = paths.xyz.slice(), offsets = paths.offsets.slice();
      for (let level = 2; level <= 20; level++) await a.contours(level, budget);
      b.dispose(); a.dispose(); a.dispose();
      expect(af).toEqual(saved); expect(paths.xyz).toEqual(xyz); expect(paths.offsets).toEqual(offsets);
      expect(bytes(bf)).toEqual(bytes(await buildDistanceField(3, 3, second.inside, second.xs, second.ys, second.zs, budget)));
    } finally { a.dispose(); b.dispose(); }
  });

  it('reacquires staging views after actual WASM memory growth', async () => {
    const ex = await instantiateEmbeddedWasm(SURFACE_CONTOURS_WASM_BASE64, ['sc_init', 'sc_f64', 'sc_free']) as unknown as {
      memory: WebAssembly.Memory; sc_init(nx: number, ny: number): number;
      sc_f64(slot: number, count: number): number; sc_free(): void;
    };
    try {
      expect(ex.sc_init(2, 2)).toBe(0);
      const original = ex.memory.buffer;
      const ptr = ex.sc_f64(0, 600000);
      expect(ex.memory.buffer.byteLength).toBeGreaterThan(original.byteLength);
      expect(original.byteLength).toBe(0);
      const staged = new Float64Array(ex.memory.buffer, ptr, 600000);
      staged[599999] = 123.5;
      const published = staged.slice();
      ex.sc_f64(1, 1200000);
      expect(new Float64Array(ex.memory.buffer, ptr, 600000)[599999]).toBe(123.5);
      expect(published[599999]).toBe(123.5);
    } finally { ex.sc_free(); }
  });

  it('rejects invalid initialization, pre-aborts and aborts an awaiting initialization', async () => {
    await expect(SurfaceContours.create(0, 2)).rejects.toThrow('dimensions');
    const pre = new AbortController(); pre.abort();
    await expect(SurfaceContours.create(2, 2, pre.signal)).rejects.toMatchObject({ name: 'AbortError' });
    const controller = new AbortController();
    const pending = SurfaceContours.create(2, 2, controller.signal); controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    const recovered = await SurfaceContours.create(2, 2); recovered.dispose();
  });

  it('retries failed compilation and refuses incompatible native exports', async () => {
    // An empty WASM module is valid but has no required exports.
    await expect(instantiateEmbeddedWasm('AGFzbQEAAAA=', ['sc_init'])).rejects.toThrow('incompatible exports');
    const compile = vi.spyOn(WebAssembly, 'compile');
    try {
      await expect(instantiateEmbeddedWasm('AA==', [])).rejects.toThrow();
      await expect(instantiateEmbeddedWasm('AA==', [])).rejects.toThrow();
      expect(compile).toHaveBeenCalledTimes(2);
    } finally { compile.mockRestore(); }
  });

  it.each(['distance', 'index', 'contour', 'mask'] as const)('cancels during %s continuation and releases the owner', async phase => {
    const owner = await SurfaceContours.create(71, 67), s = sample(71, 67, 'irregular');
    const controller = new AbortController();
    let calls = 0;
    const aborting = { expired: () => ++calls > (phase === 'distance' ? 4 : 1), yield: async () => { await new Promise(resolve => setTimeout(resolve, 0)); controller.abort(); controller.signal.throwIfAborted(); } };
    try {
      owner.surface(s.inside, s.xs, s.ys, s.zs);
      if (phase === 'index' || phase === 'contour') await owner.distance(budget);
      if (phase === 'contour') await owner.index(.1, 20, budget, true);
      const pending = phase === 'distance' ? owner.distance(aborting) : phase === 'index' ? owner.index(.1, 20, aborting)
        : phase === 'contour' ? owner.contours(1, aborting) : owner.mask([new Float64Array([0, 0, 10, 0, 10, 10, 0, 10])], { x0: 0, y0: 0, dx: 1, dy: 1 }, aborting);
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    } finally { owner.dispose(); }
    await expect(owner.distance(budget)).rejects.toThrow('disposed');
  });
  it.each(['mask', 'distance', 'index', 'contour'] as const)('rejects late %s results after disposal', async phase => {
    const owner = await SurfaceContours.create(3, 3), s = sample(3, 3, 'flat');
    owner.surface(s.inside, s.xs, s.ys, s.zs);
    if (phase === 'index' || phase === 'contour') await owner.distance(budget);
    if (phase === 'contour') await owner.index(.1, 1, budget);
    const pending = phase === 'mask'
      ? owner.mask([new Float64Array([0, 0, 2, 0, 2, 2, 0, 2])], { x0: 0, y0: 0, dx: 1, dy: 1 }, budget)
      : phase === 'distance' ? owner.distance(budget) : phase === 'index' ? owner.index(.1, 1, budget) : owner.contours(1, budget);
    owner.dispose();
    await expect(pending).rejects.toThrow('disposed');
  });

  it('holds exclusive ownership across asynchronous phase boundaries', async () => {
    const owner = await SurfaceContours.create(3, 3), s = sample(3, 3, 'flat');
    owner.surface(s.inside, s.xs, s.ys, s.zs);
    const pending = owner.distance(budget);
    try {
      expect(() => owner.surface(s.inside, s.xs, s.ys, s.zs)).toThrow('continuation already active');
      await pending;
      expect(await owner.index(.1, 1, budget)).toBe(true);
    } finally { await pending.catch(() => {}); owner.dispose(); }
  });

});

// Speed S6: the row-wise mask must classify every sample exactly as the native mask.
describe('row-wise ring mask (speed S6)', () => {
  it('matches the native mask sample for sample, including on-edge samples and opposite windings', async () => {
    let seed = 11;
    const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 };
    for (let trial = 0; trial < 40; trial++) {
      const nx = 40 + Math.floor(rand() * 60), ny = 30 + Math.floor(rand() * 50);
      const frame = { x0: -1.3, y0: 0.7, dx: trial % 3 ? 0.25 : 0.1, dy: trial % 3 ? 0.25 : 0.1 };
      const snap = (v: number, d: number, o: number) => trial % 2 ? o + Math.round((v - o) / d) * d : v;
      const rings = Array.from({ length: 1 + (trial % 3) }, (_, r) => {
        const n = 3 + Math.floor(rand() * 9), cx = frame.x0 + rand() * nx * frame.dx, cy = frame.y0 + rand() * ny * frame.dy;
        const ring = new Float64Array(2 * n);
        for (let i = 0; i < n; i++) {
          const a = (r % 2 ? -1 : 1) * 2 * Math.PI * i / n, rr = (0.2 + rand()) * Math.min(nx * frame.dx, ny * frame.dy) / 2;
          ring[2 * i] = snap(cx + rr * Math.cos(a), frame.dx, frame.x0); ring[2 * i + 1] = snap(cy + rr * Math.sin(a), frame.dy, frame.y0);
        }
        return ring;
      });
      const expected = await surfaceRingMask(nx, ny, rings, frame);
      expect(Buffer.from(ringMaskByRows(nx, ny, rings, frame)).equals(Buffer.from(expected))).toBe(true);
    }
  });
});
