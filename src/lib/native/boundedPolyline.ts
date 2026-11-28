import { instantiateEmbeddedWasmSync } from './embeddedWasm'
import { BOUNDED_POLYLINE_WASM_BASE64 } from './boundedPolylineWasm.generated'

export const PolylinePolicy = { Ordered: 0, OpenLine: 1, ClosedRing: 2 } as const
export type PolylinePolicy = typeof PolylinePolicy[keyof typeof PolylinePolicy]
interface Native {
  memory: WebAssembly.Memory
  bp_f64(slot: number, length: number): number
  bp_u32(slot: number, length: number): number
  bp_create(): number
  bp_release(id: number): void
  bp_simplify(id: number): number
  bp_deviation(id: number, lo: number, hi: number): number
  bp_kept(): number
  bp_offsets(): number
  bp_originals(): number
}
const required = ['bp_f64', 'bp_u32', 'bp_create', 'bp_release', 'bp_simplify', 'bp_deviation',
  'bp_kept', 'bp_offsets', 'bp_originals'] as const
let loaded: Native | undefined
function native(): Native {
  return loaded ??= instantiateEmbeddedWasmSync(BOUNDED_POLYLINE_WASM_BASE64, required) as unknown as Native
}
export interface PolylineSelection {
  indices: Uint32Array
  offsets: Uint32Array
  /** Caller must retain its original array on minimum-ring/tiny-run fallback. */
  originals: Uint32Array
}

/** Immutable packed XY revision. One upload serves selection and all subsequent
 * original-point line validations. Results own copies; dispose in a finally block.
 * Offsets and indices count vertices, not XY scalars. No asynchronous work or pool.
 */
export class BoundedPolyline {
  private id: number
  private readonly ex: Native
  readonly count: number
  private constructor(ex: Native, id: number, count: number) { this.ex = ex; this.id = id; this.count = count }
  static create(xy: Float64Array, signal?: AbortSignal): BoundedPolyline {
    signal?.throwIfAborted()
    if (xy.length % 2) throw new Error('Polyline upload requires packed XY pairs')
    const ex = native(), ptr = ex.bp_f64(0, xy.length)
    new Float64Array(ex.memory.buffer, ptr, xy.length).set(xy)
    signal?.throwIfAborted()
    const id = ex.bp_create()
    if (!id) throw new Error('Cannot upload polyline revision')
    try {
      signal?.throwIfAborted()
      return new BoundedPolyline(ex, id, xy.length / 2)
    } catch (error) { ex.bp_release(id); throw error }
  }
  select(offsets: Uint32Array, tolerances: Float64Array, policies: Uint32Array): PolylineSelection {
    if (!this.id) throw new Error('Polyline revision is disposed')
    const ex = this.ex
    // Each allocation can grow memory. Never retain a view across calls.
    let ptr = ex.bp_u32(0, offsets.length)
    new Uint32Array(ex.memory.buffer, ptr, offsets.length).set(offsets)
    ptr = ex.bp_u32(1, policies.length)
    new Uint32Array(ex.memory.buffer, ptr, policies.length).set(policies)
    ptr = ex.bp_f64(1, tolerances.length)
    new Float64Array(ex.memory.buffer, ptr, tolerances.length).set(tolerances)
    const status = ex.bp_simplify(this.id)
    if (status) throw new RangeError(`Invalid polyline batch (status ${status})`)
    const outOffsets = new Uint32Array(ex.memory.buffer, ex.bp_offsets(), offsets.length).slice()
    return { offsets: outOffsets,
      indices: new Uint32Array(ex.memory.buffer, ex.bp_kept(), outOffsets.at(-1) ?? 0).slice(),
      originals: new Uint32Array(ex.memory.buffer, ex.bp_originals(), policies.length).slice() }
  }
  orderedDeviation(lo: number, hi: number): { dist: number; index: number } {
    if (!this.id) throw new Error('Polyline revision is disposed')
    if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < 0 || hi < lo || hi >= this.count) {
      throw new RangeError('Invalid polyline span')
    }
    const ptr = this.ex.bp_deviation(this.id, lo, hi)
    if (!ptr) throw new Error('Polyline revision is unavailable')
    const row = new Float64Array(this.ex.memory.buffer, ptr, 2)
    return { dist: row[0], index: row[1] }
  }
  dispose(): void {
    if (this.id) this.ex.bp_release(this.id)
    this.id = 0
  }
}
export function packPolyline(points: readonly { x: number; y: number }[]): Float64Array {
  const xy = new Float64Array(points.length * 2)
  for (let i = 0; i < points.length; i++) { xy[2 * i] = points[i].x; xy[2 * i + 1] = points[i].y }
  return xy
}
/** Independent runs share one upload and one numerical crossing. */
export function selectPolylines(runs: readonly Float64Array[], epsilon: number, policy: PolylinePolicy): PolylineSelection {
  const offsets = new Uint32Array(runs.length + 1)
  for (let i = 0; i < runs.length; i++) {
    if (runs[i].length % 2) throw new Error('Polyline run requires packed XY pairs')
    offsets[i + 1] = offsets[i] + runs[i].length / 2
  }
  const xy = new Float64Array(offsets.at(-1)! * 2)
  for (let i = 0; i < runs.length; i++) xy.set(runs[i], offsets[i] * 2)
  const owner = BoundedPolyline.create(xy)
  try { return owner.select(offsets, new Float64Array(runs.length).fill(epsilon), new Uint32Array(runs.length).fill(policy)) }
  finally { owner.dispose() }
}
