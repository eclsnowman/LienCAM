// Plain C ABI, embedded bytes: same loading/shipping pattern as cleared-index.
// A mesh is copied once, batches cross the boundary once, no point callbacks.
import { DROP_CONTACT_WASM_BASE64 } from './dropContactWasm.generated';
import { embeddedWasmBytes } from '../../lib/native/embeddedWasm';

export type ContactMesh = {
  triVerts: Float64Array;
  cells: {
    gx0: number; gy0: number; gx1: number; gy1: number;
    csx: number; csy: number; nx: number; ny: number;
    cellStart: Uint32Array; entries: Uint32Array;
    entryGate: Float64Array; cellZMax: Float32Array;
  };
};
type Cutter = { kind: 'flat' | 'ball' | 'bull' | 'vbit'; radius: number; cornerRadius: number };
interface Exports {
  memory: WebAssembly.Memory;
  stage_f64(kind: number, n: number): number;
  stage_u32(kind: number, n: number): number;
  mesh_build(): number;
  mesh_free(handle: number): void;
  mesh_count(): number;
  batch(handle: number, kind: number, radius: number, corner: number, seed: number, n: number, surface: number): number;
}
let ex: Exports | null = null;
let loading: Promise<boolean> | undefined;
// Explicit overrides are for paired benchmarks/tests. Production selects per family.
let enabled: boolean | undefined = import.meta.env.VITE_DROP_CONTACT_BACKEND === 'wasm'
  ? true : import.meta.env.VITE_DROP_CONTACT_BACKEND === 'ts' ? false : undefined;
export function setDropContactWasmEnabled(on: boolean): void { enabled = on; }
export function dropContactWasmForFamily(family?: string): boolean {
  return enabled ?? ['scallop_3d', 'pencil_3d', 'parallel_3d', 'adaptive_3d'].includes(family ?? '');
}
export function dropContactWasmMemoryBytes(): number { return ex?.memory.buffer.byteLength ?? 0; }
export function dropContactWasmReady(): boolean { return ex !== null; }
/** Lifecycle diagnostic: counts native allocations, independently of JS handles. */
export function dropContactWasmMeshCount(): number { return ex?.mesh_count() ?? 0; }
export function ensureDropContactWasmReady(): Promise<boolean> {
  if (ex) return Promise.resolve(true);
  loading ??= (async () => {
    try {
      const bytes = embeddedWasmBytes(DROP_CONTACT_WASM_BASE64);
      const result = await WebAssembly.instantiate(bytes, {});
      ex = result.instance.exports as unknown as Exports;
      console.debug('[drop-contact] WASM ready');
      return true;
    } catch (error) {
      console.warn(`[drop-contact] WASM not loaded; using TypeScript: ${String(error)}`);
      return false;
    }
  })();
  return loading;
}
const handles = new WeakMap<ContactMesh, number>();
const diagnostic = import.meta.env.VITE_DROP_CONTACT_DIAGNOSTICS === '1';
let profile = { batches: 0, points: 0, smallBatches: 0, uploadMs: 0, stageMs: 0, kernelMs: 0, copyMs: 0, memoryBytes: 0 };

// TS permits an in-flight drop to finish from its held arrays after release.
// Such a continuation may allocate temporary native storage, never cache it.
const retired = new WeakSet<ContactMesh>();
function stageF64(m: Exports, slot: number, values: Float64Array): void {
  const ptr = m.stage_f64(slot, values.length);
  new Float64Array(m.memory.buffer, ptr, values.length).set(values);
}
function handleFor(m: Exports, mesh: ContactMesh): number {
  const cached = handles.get(mesh);
  if (cached !== undefined) return cached;
  const c = mesh.cells;
  stageF64(m, 0, mesh.triVerts);
  stageF64(m, 1, c.entryGate);
  stageF64(m, 2, Float64Array.from(c.cellZMax));
  stageF64(m, 4, new Float64Array([c.gx0, c.gy0, c.gx1, c.gy1, c.csx, c.csy, c.nx, c.ny]));
  for (const [slot, values] of [[0, c.cellStart], [1, c.entries]] as const) {
    const ptr = m.stage_u32(slot, values.length);
    new Uint32Array(m.memory.buffer, ptr, values.length).set(values);
  }
  const handle = m.mesh_build();
  if (!retired.has(mesh)) handles.set(mesh, handle);
  return handle;
}
export function releaseDropContactMesh(mesh: ContactMesh): void {
  if (diagnostic && profile.batches) {
    console.debug('[drop-contact-profile] ' + JSON.stringify(profile));
    profile = { batches: 0, points: 0, smallBatches: 0, uploadMs: 0, stageMs: 0, kernelMs: 0, copyMs: 0, memoryBytes: 0 };
  }
  retired.add(mesh);
  const handle = handles.get(mesh);
  if (handle !== undefined && ex) { ex.mesh_free(handle); handles.delete(mesh); }
}
/** Load outside the synchronous batch. Unsupported profiles use the TS path. */
export async function dropContactWasmEnabled(cutter: Cutter, family?: string): Promise<boolean> {
  return dropContactWasmForFamily(family) && cutter.kind !== 'vbit' && await ensureDropContactWasmReady();
}
export function dropContactBatch(mesh: ContactMesh, cutter: Cutter, xy: Float64Array, seed: number, surface: boolean): Float64Array {
  const m = ex!;
  const t0 = diagnostic ? performance.now() : 0;
  const handle = handleFor(m, mesh);
  const t1 = diagnostic ? performance.now() : 0;
  try {
    stageF64(m, 3, xy);
    const n = xy.length / 2;
    const t2 = diagnostic ? performance.now() : 0;
    const ptr = m.batch(handle, cutter.kind === 'ball' ? 1 : cutter.kind === 'bull' ? 2 : 0,
      cutter.radius, cutter.cornerRadius, seed, n, surface ? 1 : 0);
    // Copy before the next batch can grow memory or reuse the output scratch.
    const t3 = diagnostic ? performance.now() : 0;
    const result = new Float64Array(m.memory.buffer, ptr, n * (surface ? 2 : 1)).slice();
    if (diagnostic) {
      profile.batches++; profile.points += n; if (n < 128) profile.smallBatches++;
      profile.uploadMs += t1 - t0; profile.stageMs += t2 - t1;
      profile.kernelMs += t3 - t2; profile.copyMs += performance.now() - t3;
      profile.memoryBytes = m.memory.buffer.byteLength;
    }
    return result;
  } finally {
    if (retired.has(mesh)) m.mesh_free(handle);
  }
}
