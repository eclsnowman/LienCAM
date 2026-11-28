import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import { ensureDropContactWasmReady, dropContactWasmReady, setDropContactWasmEnabled } from '../../cam3d/kernel/dropContactWasm';
import * as contactBackend from '../../cam3d/kernel/dropContactWasm';
import { importStlToPartMesh } from '../../cam3d/input/stl';
import { resolveAdaptive3dPartSource } from '../../cam3d/integration/adaptive3dPartSource';
import { computeBounds } from '../../cam3d/fixtures/meshBuilder';
import type { CutterSpec, GridSpec, PartMesh } from '../../cam3d/kernel/types';
import type { Project } from '../../types';

function exact(actual: Float64Array, expected: Float64Array, label: string): void {
  expect(actual.length, label).toBe(expected.length);
  let differing = 0, maxDiff = 0, first = -1;
  for (let i = 0; i < actual.length; i++) {
    if (actual[i] !== expected[i]) {
      differing++;
      if (first === -1) first = i;
      maxDiff = Math.max(maxDiff, Math.abs(actual[i] - expected[i]));
    }
  }
  expect(differing, `${label}: ${differing} differences, max |diff|=${maxDiff} mm, first=${first}, TS=${expected[first]}, WASM=${actual[first]}; investigate arithmetic order/FMA before shipping`).toBe(0);
}

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
}

function fuzzMesh(): PartMesh {
  const rand = random(0x90bad);
  const positions = Float32Array.from({ length: 9 * 160 }, () => (rand() - 0.5) * 30);
  // Independent triangles exercise overlapping, nearly vertical and back faces.
  return { positions, indices: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i), bounds: computeBounds(positions), source: 'fixture' };
}

async function plate(): Promise<PartMesh> {
  const bytes = readFileSync(fixturePath('src/tests/fixtures/WO-2935/attempt3/Plate-NEMA17.stl'));
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return (await importStlToPartMesh(buffer)).mesh;
}

function knob(): PartMesh {
  const project = JSON.parse(readFileSync(fixturePath('examples/06-knob-handwheel/knob-handwheel.camproject'), 'utf8')) as Project;
  // The shipped knob is modeled geometry, with its real retained tessellation.
  return resolveAdaptive3dPartSource(project.geometry[0], project.modelItemPlacements!).partMesh;
}

describe('Rust/WASM batched contact equivalence (no fallback permitted)', () => {
  beforeAll(async () => {
    setDropContactWasmEnabled(true);
    expect(await ensureDropContactWasmReady(), 'actual WASM module must load').toBe(true);
    expect(dropContactWasmReady()).toBe(true);
  }, 60000);
  afterEach(() => setDropContactWasmEnabled(true));

  for (const [name, load] of [['NEMA17 plate', plate], ['shipped knob', knob], ['seeded random triangles', fuzzMesh]] as const) {
    it(`${name}: exact grid/path contact and fused surface Z for ball, flat and bull`, async () => {
      const mesh = await load();
      const kernel = new BvhKernel();
      const handle = kernel.uploadMesh(mesh);
      const rand = random(0x719ac);
      const [xmin, ymin, zmin] = mesh.bounds.min;
      const [xmax, ymax] = mesh.bounds.max;
      const grid: GridSpec = { x0: xmin - 3, y0: ymin - 3, dx: (xmax - xmin + 6) / 26, dy: (ymax - ymin + 6) / 22, nx: 27, ny: 23, zSeed: zmin - 5 };
      const xy = Float64Array.from({ length: 2 * 600 }, (_, i) => i % 2 === 0 ? xmin - 5 + rand() * (xmax - xmin + 10) : ymin - 5 + rand() * (ymax - ymin + 10));
      const specs: CutterSpec[] = [
        { kind: 'flat', diameter: 6 }, { kind: 'ball', diameter: 6 },
        { kind: 'bull', diameter: 6, cornerRadius: 0.7 },
        { kind: 'bull', diameter: 6, cornerRadius: 0 },
        { kind: 'bull', diameter: 6, cornerRadius: 3 },
      ];
      try {
        for (const spec of specs) {
          const cutter = kernel.makeCutter(spec);
          const batch = vi.spyOn(contactBackend, 'dropContactBatch');
          try {
            const tsSurface = new Float64Array(grid.nx * grid.ny);
            const wasmSurface = new Float64Array(tsSurface.length);
            setDropContactWasmEnabled(false);
            const tsGrid = await kernel.dropGrid(handle, cutter, grid, { surfaceZ: tsSurface });
            const tsPath = await kernel.dropPath(handle, cutter, xy, grid.zSeed);
            expect(batch, 'TS control must never execute a WASM batch').not.toHaveBeenCalled();
            setDropContactWasmEnabled(true);
            expect(dropContactWasmReady(), 'test must not compare fallback TS against itself').toBe(true);
            const wasmGrid = await kernel.dropGrid(handle, cutter, grid, { surfaceZ: wasmSurface });
            expect(batch, 'grid must execute the actual WASM backend').toHaveBeenCalled();
            batch.mockClear();
            const wasmPath = await kernel.dropPath(handle, cutter, xy, grid.zSeed);
            expect(batch, 'path must execute the actual WASM backend').toHaveBeenCalled();
            const label = `${name} ${JSON.stringify(spec)}`;
            exact(wasmGrid, tsGrid, `${label} grid`);
            exact(wasmPath, tsPath, `${label} path`);
            exact(wasmSurface, tsSurface, `${label} physical surface`);
          } finally { batch.mockRestore(); kernel.releaseCutter(cutter); }
        }
      } finally { kernel.releaseMesh(handle); }
    }, 120000);
  }

  it('disabled-backend path honors abort delivered during asynchronous backend selection', async () => {
    const kernel = new BvhKernel();
    const mesh = kernel.uploadMesh(fuzzMesh());
    const cutter = kernel.makeCutter({ kind: 'ball', diameter: 6 });
    const controller = new AbortController();
    setDropContactWasmEnabled(false);
    try {
      const result = kernel.dropPath(mesh, cutter, new Float64Array([0, 0]), -50, { signal: controller.signal });
      controller.abort();
      await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    } finally { kernel.releaseCutter(cutter); kernel.releaseMesh(mesh); }
  });

  it('release during initial await preserves in-flight contact without leaking a native mesh', async () => {
    const kernel = new BvhKernel();
    const mesh = kernel.uploadMesh({
      positions: new Float32Array([-10, -10, 4, 10, -10, 4, 0, 10, 4]),
      indices: new Uint32Array([0, 1, 2]),
      bounds: { min: [-10, -10, 4], max: [10, 10, 4] }, source: 'fixture',
    });
    const cutter = kernel.makeCutter({ kind: 'ball', diameter: 6 });
    const countBefore = contactBackend.dropContactWasmMeshCount();
    setDropContactWasmEnabled(true);
    const batch = vi.spyOn(contactBackend, 'dropContactBatch');
    try {
      const result = kernel.dropPath(mesh, cutter, new Float64Array([0, 0]), -5);
      kernel.releaseMesh(mesh);
      exact(await result, new Float64Array([4]), 'released in-flight mesh');
      expect(batch, 'lifecycle check must exercise WASM allocation').toHaveBeenCalled();
      expect(contactBackend.dropContactWasmMeshCount(), 'released mesh must not acquire a persistent native handle').toBe(countBefore);
    } finally { batch.mockRestore(); kernel.releaseCutter(cutter); }
  });
});

it('failed WASM load warns once and repeated production drops return the TS result', async () => {
  // Fresh module state isolates the failure from the real-loaded equivalence
  // tests above. Do not alter generated bytes or leave process-wide mocks.
  vi.resetModules();
  const instantiate = vi.spyOn(WebAssembly, 'instantiate').mockRejectedValue(new Error('intentional unavailable WASM'));
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const mesh: PartMesh = {
    positions: new Float32Array([-10, -10, 4, 10, -10, 4, 0, 10, 4]),
    indices: new Uint32Array([0, 1, 2]),
    bounds: { min: [-10, -10, 4], max: [10, 10, 4] }, source: 'fixture',
  };
  try {
    const backend = await import('../../cam3d/kernel/dropContactWasm');
    const { BvhKernel: IsolatedKernel } = await import('../../cam3d/kernel/bvhKernel');
    const kernel = new IsolatedKernel();
    const handle = kernel.uploadMesh(mesh);
    const cutter = kernel.makeCutter({ kind: 'ball', diameter: 6 });
    const points = new Float64Array([0, 0, 40, 40]);
    try {
      backend.setDropContactWasmEnabled(false);
      const reference = await kernel.dropPath(handle, cutter, points, -5);
      backend.setDropContactWasmEnabled(true);
      expect(await backend.ensureDropContactWasmReady()).toBe(false);
      expect(await backend.ensureDropContactWasmReady()).toBe(false);
      exact(await kernel.dropPath(handle, cutter, points, -5), reference, 'fallback first drop');
      exact(await kernel.dropPath(handle, cutter, points, -5), reference, 'fallback repeated drop');
      expect(backend.dropContactWasmReady()).toBe(false);
      expect(instantiate).toHaveBeenCalledTimes(1);
      expect(warning).toHaveBeenCalledTimes(1);
      expect(warning.mock.calls[0][0]).toContain('[drop-contact] WASM not loaded; using TypeScript:');
    } finally { kernel.releaseCutter(cutter); kernel.releaseMesh(handle); }
  } finally { instantiate.mockRestore(); warning.mockRestore(); vi.resetModules(); }
});
