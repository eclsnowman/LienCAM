// Waterline: Node tests run the SAME patched OpenCAMLib WASM the app ships,
// and that build slices the Tray exactly like the stock upstream library.
//
// PR #1322 replaced the package's wasm with a rebuild from upstream source
// plus patches/opencamlib-2023.01.11-waterline-perf.patch (speed only). The
// package's Node `main` is a published native addon, a different build, so a
// test that loads it proves nothing about ours. oclWaterline.ts now loads the
// shipped web factory in Node too; this file pins that, and pins one real
// Tray level (flat and ball, 6 mm) to the loops the STOCK build produces.
//
// Regenerating the pins from a stock build (upstream tag 2023.01.11, no
// patch, vendor/opencamlib/build.sh recipe): run this file with
//   OCL_PARITY_FACTORY=/abs/path/to/stock/build/ocl.js
// and it prints the stock hashes instead of asserting them.

import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import type { CutterSpec, PartMesh } from '../../cam3d/kernel/types';
import { createOclWaterlineSlicer, waterlineSamplingFor, type WaterlineSlicer } from '../../cam3d/kernel/oclWaterline';

const nodeRequire = createRequire(import.meta.url);
const pkgDir = nodeRequire.resolve('@opencamlib/opencamlib/package.json').replace(/package\.json$/, '');
const embeddedWasm = (file: string) => {
  const found = readFileSync(pkgDir + file, 'utf8').match(/'data:application\/octet-stream;base64,([A-Za-z0-9+/=]+)'/);
  if (!found) throw new Error(`${file}: no embedded wasm`);
  return createHash('sha256').update(Buffer.from(found[1], 'base64')).digest('hex');
};

describe('the OpenCAMLib build Node tests load is the one the app ships', () => {
  it('is the vendored LienCAM build, with one wasm in both web factories', () => {
    // The version the repo pins (vendor tarball name in package.json) must be
    // the one installed. A node_modules shared across checkouts (merge-batch
    // worktrees, gate slots) keeps the OLD build until `npm ci` runs; then every
    // Waterline test silently measures that old build instead of this one.
    const pinned = (JSON.parse(readFileSync('package.json', 'utf8')) as { dependencies: Record<string, string> })
      .dependencies['@opencamlib/opencamlib'].match(/opencamlib-(.+)\.tgz$/)?.[1];
    const installed = (JSON.parse(readFileSync(pkgDir + 'package.json', 'utf8')) as { version: string }).version;
    expect(pinned).toMatch(/-liencam\.\d+$/);
    expect(installed, `node_modules has @opencamlib/opencamlib ${installed} but package.json pins ${pinned}: run npm ci`)
      .toBe(pinned);
    // build/ocl.js is what the app's workers and these tests load;
    // browser.js is the package's browser entry (WO-2485 contract).
    expect(embeddedWasm('build/ocl.js')).toBe(embeddedWasm('browser.js'));
  });

  it('loads the web factory in Node without leaving a window behind', async () => {
    const slicer = createOclWaterlineSlicer();
    const before = 'window' in globalThis;
    const loops = await slicer.slice(boxMesh(), { kind: 'flat', diameter: 6 }, 5, waterlineSamplingFor(0.05));
    expect(loops.length).toBe(1);
    expect('window' in globalThis).toBe(before);
    await slicer.dispose?.();
  });
});

// One Tray level as the Tray waterline_3d op slices it (heightScenario tray,
// tolerance 0.05 -> sampling 0.5 / 0.025, the op's 6 mm cutter, Z -4: the
// floor rim plus the inner pockets). Pins come from the STOCK build.
const TRAY_TOLERANCE = 0.05;
const TRAY_Z = -4;
const TRAY_MESH = { triangles: 81855, sha256: 'e94299163195017ca18776498ebe7684c107e5526c74a26b24ba33df3879ceb1' };
const STOCK_LOOPS: Record<'flat' | 'ball', { loops: number; sha256: string }> = {
  flat: { loops: 5, sha256: 'bf3fae94049f2aba4aaf63d596e335a0ccc1ce025d0282fb7a00b8d2f903a87a' },
  ball: { loops: 6, sha256: 'd4a910e139713f93d04e768b2ac03e21fcf55dd11b8aa2863a6550693acc80e4' },
};

describe('the shipped build slices a Tray level exactly like stock OpenCAMLib', () => {
  const override = process.env.OCL_PARITY_FACTORY;
  let slicer: WaterlineSlicer | undefined;
  const get = () => slicer ??= override
    ? createOclWaterlineSlicer({
      loadNative: async () => {
        const g = globalThis as { window?: unknown };
        g.window = globalThis;
        try { return await (nodeRequire(override) as () => Promise<never>)(); } finally { delete g.window; }
      },
    })
    : createOclWaterlineSlicer(); // the production loader, nothing injected
  afterAll(async () => { await slicer?.dispose?.(); });

  let tray: PartMesh | undefined;
  const trayMesh = async () => {
    if (!tray) {
      const { tessellateSolid } = await import('../helpers/heightScenario');
      const bytes = readFileSync('src/tests/geom/fixtures/tray.step');
      tray = await tessellateSolid({ format: 'step', bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer }, TRAY_TOLERANCE);
    }
    return tray;
  };

  it('slices the same Tray mesh the pins were made from', async () => {
    const mesh = await trayMesh();
    const sha = createHash('sha256').update(new Uint8Array(mesh.positions.buffer, mesh.positions.byteOffset, mesh.positions.byteLength))
      .update(new Uint8Array(mesh.indices.buffer, mesh.indices.byteOffset, mesh.indices.byteLength)).digest('hex');
    if (override) console.log(`[ocl parity] mesh ${mesh.indices.length / 3} triangles sha256 ${sha}`);
    expect({ triangles: mesh.indices.length / 3, sha256: sha }).toEqual(TRAY_MESH);
  }, 300_000);

  for (const kind of ['flat', 'ball'] as const) {
    it(`${kind} 6 mm at Z ${TRAY_Z}: loops byte-identical to stock`, async () => {
      const cutter: CutterSpec = { kind, diameter: 6 };
      const loops = await get().slice(await trayMesh(), cutter, TRAY_Z, waterlineSamplingFor(TRAY_TOLERANCE));
      const sha = createHash('sha256').update(JSON.stringify(loops.map(l => Array.from(l)))).digest('hex');
      if (override) console.log(`[ocl parity] ${kind}: ${loops.length} loops sha256 ${sha}`);
      expect({ loops: loops.length, sha256: sha }).toEqual(STOCK_LOOPS[kind]);
    }, 300_000);
  }
});

function boxMesh(): PartMesh {
  // 20 x 20 x 10 block on Z 0: one outside loop at Z 5.
  const p = [0, 0, 0, 20, 0, 0, 20, 20, 0, 0, 20, 0, 0, 0, 10, 20, 0, 10, 20, 20, 10, 0, 20, 10];
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const indices = quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]);
  return {
    positions: Float32Array.from(p), indices: Uint32Array.from(indices),
    bounds: { min: [0, 0, 0], max: [20, 20, 10] },
  } as PartMesh;
}
