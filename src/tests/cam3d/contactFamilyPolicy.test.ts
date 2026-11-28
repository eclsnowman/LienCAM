import { afterEach, describe, expect, it, vi } from 'vitest';

// Reload the policy to test production defaults independently of benchmark overrides.
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
describe('production contact backend policy', () => {
  it('enables only the four measured faster families', async () => {
    vi.stubEnv('VITE_DROP_CONTACT_BACKEND', 'auto');
    const { dropContactWasmForFamily } = await import('../../cam3d/kernel/dropContactWasm');
    for (const family of ['scallop_3d', 'pencil_3d', 'parallel_3d', 'adaptive_3d']) {
      expect(dropContactWasmForFamily(family), family).toBe(true);
    }
    for (const family of ['waterline_3d', 'steep_shallow_3d', 'rest_3d', 'surface_spiral', undefined]) {
      expect(dropContactWasmForFamily(family), family).toBe(false);
    }
  });
  it('keeps request policies independent while sharing mesh handles', async () => {
    vi.stubEnv('VITE_DROP_CONTACT_BACKEND', 'auto');
    const backend = await import('../../cam3d/kernel/dropContactWasm');
    const { BvhKernel } = await import('../../cam3d/kernel/bvhKernel');
    expect(await backend.ensureDropContactWasmReady()).toBe(true);
    const batch = vi.spyOn(backend, 'dropContactBatch');
    const kernel = new BvhKernel();
    const mesh = kernel.uploadMesh({
      positions: new Float32Array([0, 0, 1, 10, 0, 1, 0, 10, 1]),
      indices: new Uint32Array([0, 1, 2]),
      bounds: { min: [0, 0, 1], max: [10, 10, 1] }, source: 'fixture',
    });
    const cutter = kernel.makeCutter({ kind: 'ball', diameter: 2 });
    try {
      const fast = kernel.forOperation('parallel_3d');
      const slow = kernel.forOperation('steep_shallow_3d');
      const xy = new Float64Array([2, 2, 3, 3]);
      const [a, b] = await Promise.all([fast.dropPath(mesh, cutter, xy, -5), slow.dropPath(mesh, cutter, xy, -5)]);
      expect(new Uint8Array(a.buffer)).toEqual(new Uint8Array(b.buffer));
      expect(batch).toHaveBeenCalledTimes(1);
      await slow.dropPath(mesh, cutter, xy, -5);
      expect(batch).toHaveBeenCalledTimes(1);
    } finally { kernel.releaseCutter(cutter); kernel.releaseMesh(mesh); batch.mockRestore(); }
  });
  it('benchmark overrides retain TS, WASM, and unsupported V-bit behavior', async () => {
    vi.stubEnv('VITE_DROP_CONTACT_BACKEND', 'ts');
    const backend = await import('../../cam3d/kernel/dropContactWasm');
    expect(backend.dropContactWasmForFamily('pencil_3d')).toBe(false);
    backend.setDropContactWasmEnabled(true);
    expect(backend.dropContactWasmForFamily('waterline_3d')).toBe(true);
    expect(await backend.dropContactWasmEnabled({ kind: 'vbit', radius: 3, cornerRadius: 0 }, 'pencil_3d')).toBe(false);
  });
});
