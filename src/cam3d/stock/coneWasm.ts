import { CONE_STOCK_WASM_BASE64 } from './coneWasm.generated'
import { embeddedWasmBytes } from '../../lib/native/embeddedWasm'
import type { ColumnAllocator, ZDexelField } from './zdexel'
import type { LinearMove } from './removeSweep'

interface ConeExports {
  memory: WebAssembly.Memory
  cone_init(nx: number, ny: number, ox: number, oy: number, cell: number): number
  cone_columns(bottom: number): number
  cone_sweep(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number,
    radius: number, tip: number, tan: number, maxTop: number, remove: number): number
  cone_result(): number
}
let module: WebAssembly.Module | undefined
let unavailable = false
// Each field owns one instance. No global native field registry or finalizer:
// the buffer, views and instance become collectible together with their field.
const owners = new WeakMap<Float32Array, { exports: ConeExports; bottom: Float32Array; result: Float64Array }>()

/** Owner 2026-11-09: production native only where Generate measurably wins.
 * The all-cone candidate did not clear Engrave/Chamfer/Pattern on both fixtures.
 * Explicit overrides are for differential tests and paired measurements.
 */
export function nativeConeForFamily(family?: string): boolean {
  const backend = import.meta.env.VITE_CONE_STOCK_BACKEND
  return backend === 'wasm' || backend !== 'ts' && family === 'vcarve'
}

/** Allocate before publishing ANY column views. Queries never allocate or grow
 * memory, and another field has its own instance, so saved JS views stay live.
 * A failed initialization publishes nothing and retains ordinary TS storage.
 */
export const coneColumnAllocator: ColumnAllocator = frame => {
  if (unavailable) return undefined
  try {
    module ??= new WebAssembly.Module(embeddedWasmBytes(CONE_STOCK_WASM_BASE64))
    const ex = new WebAssembly.Instance(module, {}).exports as unknown as ConeExports
    if (ex.cone_init(frame.nx, frame.ny, frame.originX, frame.originY, frame.cell) !== 0) return undefined
    const n = frame.nx * frame.ny
    const top = new Float32Array(ex.memory.buffer, ex.cone_columns(0), n)
    const bottom = new Float32Array(ex.memory.buffer, ex.cone_columns(1), n)
    const result = new Float64Array(ex.memory.buffer, ex.cone_result(), 2)
    owners.set(top, { exports: ex, bottom, result })
    return { top, bottom }
  } catch (error) {
    unavailable = true
    console.warn(`[cone-stock] WASM unavailable; using TypeScript: ${String(error)}`)
    return undefined
  }
}

/** Null means this is an ordinary TS field (including independent replay).
 * Only scalar motion/profile metadata crosses a query barrier; the live stock
 * arrays are shared with JS removal, snapshots and direct writes, never mirrored.
 */
export function nativeConeSweep(field: ZDexelField, move: LinearMove, radius: number, tip: number,
  tan: number, maximumTopZ: number | undefined, remove: boolean): { intrusionMm: number; materialTopZ: number } | null {
  const owner = owners.get(field.top)
  if (!owner || owner.bottom !== field.bottom) return null
  if (Number.isNaN(maximumTopZ)) return null
  const status = owner.exports.cone_sweep(move.x0, move.y0, move.z0, move.x1, move.y1, move.z1,
    radius, tip, tan, maximumTopZ ?? NaN, Number(remove))
  // Overflow/underflow in derived geometry retains the TS numerical policy.
  if (status === -2) return null
  if (status !== 0) throw new Error('V-bit native sweep rejected invalid motion/profile')
  return { intrusionMm: owner.result[0], materialTopZ: owner.result[1] }
}
