import { instantiateEmbeddedWasmSync } from './embeddedWasm'
import { BOUNDARY_QUERY_WASM_BASE64 } from './boundaryQueryWasm.generated'

export interface BoundaryPoint { x: number; y: number }
export const BoundaryPolicy = { ExactSquared: 0, HypotProjection: 1, PolygonSquared: 2, VertexSquared: 3 } as const
export type BoundaryPolicy = typeof BoundaryPolicy[keyof typeof BoundaryPolicy]
interface Native {
  memory: WebAssembly.Memory
  bq_f64(length: number): number
  bq_handles(length: number): number
  bq_loop_offsets(length: number): number
  bq_upload(): number
  bq_release(handle: number): void
  bq_query(policy: number, algorithm: number, candidates: boolean): number
  bq_output(): number
  bq_ids(): number
  bq_candidates(): number
  bq_candidate_values(): number
  bq_offsets(): number
  bq_segment(ax: number, ay: number, bx: number, by: number, x: number, y: number, clamp: boolean): number
}
const required = ['bq_f64', 'bq_handles', 'bq_loop_offsets', 'bq_upload', 'bq_release', 'bq_query', 'bq_output',
  'bq_ids', 'bq_candidates', 'bq_candidate_values', 'bq_offsets', 'bq_segment'] as const
let loaded: Native | undefined
const native = (): Native => loaded ??= instantiateEmbeddedWasmSync(BOUNDARY_QUERY_WASM_BASE64, required) as unknown as Native
export interface BoundaryBatch {
  /** Rows: distance, foot X, foot Y, squared distance. Vertex mode publishes squared distance in the last lane. */
  values: Float64Array
  /** Loop/edge pairs, UINT32_MAX for an empty result. */
  ids: Uint32Array
  candidateOffsets: Uint32Array
  candidateIds: Uint32Array
  /** Candidate rows: foot X, foot Y, squared distance. */
  candidateValues: Float64Array
}
function stage(ex: Native, xy: Float64Array): void {
  const ptr = ex.bq_f64(xy.length)
  new Float64Array(ex.memory.buffer, ptr, xy.length).set(xy)
}
function query(ex: Native, handles: Uint32Array, points: Float64Array, policy: BoundaryPolicy, candidates: boolean): BoundaryBatch {
  if (points.length % 2) throw new Error('Boundary queries require packed XY pairs')
  if (candidates && policy !== BoundaryPolicy.ExactSquared) throw new Error('Nearest candidates require the squared-distance policy')
  const hp = ex.bq_handles(handles.length)
  new Uint32Array(ex.memory.buffer, hp, handles.length).set(handles)
  stage(ex, points)
  if (ex.bq_query(policy, 2, candidates) !== 0) throw new Error('Boundary revision is no longer available')
  // Query may grow memory. Reacquire every view after it; publish copies before scratch reuse.
  const count = points.length / 2
  const values = new Float64Array(ex.memory.buffer, ex.bq_output(), count * 4).slice()
  const ids = new Uint32Array(ex.memory.buffer, ex.bq_ids(), count * 2).slice()
  const candidateOffsets = candidates ? new Uint32Array(ex.memory.buffer, ex.bq_offsets(), count + 1).slice() : new Uint32Array(0)
  const total = candidateOffsets.at(-1) ?? 0
  return { values, ids, candidateOffsets,
    candidateIds: new Uint32Array(ex.memory.buffer, ex.bq_candidates(), total * 2).slice(),
    candidateValues: new Float64Array(ex.memory.buffer, ex.bq_candidate_values(), total * 3).slice() }
}

/** An explicit immutable revision. Upload once; dispose after the operation.
 * Offsets count Float64 XY scalars. Published batches survive later queries/growth/disposal.
 */
export class BoundaryQuery {
  private handles: Uint32Array | undefined
  private readonly ex: Native
  private constructor(ex: Native, handles: Uint32Array) { this.ex = ex; this.handles = handles }
  static create(xy: Float64Array, offsets: Uint32Array, signal?: AbortSignal): BoundaryQuery {
    signal?.throwIfAborted()
    if (xy.length % 2 || offsets.length < 1 || offsets[0] !== 0 || offsets.at(-1) !== xy.length ||
        offsets.some((v, i) => v % 2 !== 0 || i > 0 && v < offsets[i - 1])) throw new Error('Invalid boundary loop offsets')
    const ex = native()
    // Both staging calls may grow memory. Upload each packed buffer only after
    // its allocation, and never retain a scratch view across another call.
    stage(ex, xy)
    const ptr = ex.bq_loop_offsets(offsets.length)
    new Uint32Array(ex.memory.buffer, ptr, offsets.length).set(offsets)
    signal?.throwIfAborted()
    const handle = ex.bq_upload()
    if (!handle) throw new Error('Cannot upload boundary revision')
    try {
      signal?.throwIfAborted()
      return new BoundaryQuery(ex, Uint32Array.of(handle))
    } catch (error) { ex.bq_release(handle); throw error }
  }

  query(points: Float64Array, policy: BoundaryPolicy = BoundaryPolicy.ExactSquared, candidates = false): BoundaryBatch {
    if (!this.handles) throw new Error('Boundary revision is disposed')
    return query(this.ex, this.handles, points, policy, candidates)
  }
  dispose(): void {
    this.handles?.forEach(h => this.ex.bq_release(h))
    this.handles = undefined
  }
  /** Internal composition retains caller loop order without re-uploading coordinates. */
  static queryLoops(loops: readonly (readonly BoundaryPoint[])[], points: Float64Array, policy: BoundaryPolicy, candidates: boolean): BoundaryBatch {
    const ex = native()
    const handles = Uint32Array.from(loops, loop => cachedLoop(loop).handles![0])
    return query(ex, handles, points, policy, candidates)
  }
}
const revisions = new WeakMap<readonly BoundaryPoint[], { xy: Float64Array; length: number; owner: BoundaryQuery }>()
const retired = new FinalizationRegistry<BoundaryQuery>(owner => owner.dispose())
// D21 (Architect 11-12): a revision is reused only when the loop still holds the uploaded
// coordinates, for every policy. Keyed on identity and length alone (the exact-distance
// policy), a loop edited in place was measured as its old shape.
function cachedLoop(loop: readonly BoundaryPoint[]): BoundaryQuery {
  const previous = revisions.get(loop)
  if (previous?.length === loop.length && loop.every((p, i) =>
    Object.is(p.x, previous.xy[2 * i]) && Object.is(p.y, previous.xy[2 * i + 1]))) return previous.owner
  if (previous) { retired.unregister(previous.owner); previous.owner.dispose() }
  const xy = Float64Array.from(loop.flatMap(p => [p.x, p.y]))
  const owner = BoundaryQuery.create(xy, Uint32Array.of(0, xy.length))
  revisions.set(loop, { xy, length: loop.length, owner })
  retired.register(loop, owner, owner)
  return owner
}
/** Frees a loop's revision now. An edited loop is re-uploaded on its next query either way. */
export function releaseBoundaryRevision(loop: readonly BoundaryPoint[]): void {
  const cached = revisions.get(loop)
  if (cached) { retired.unregister(cached.owner); cached.owner.dispose(); revisions.delete(loop) }
}
export function boundaryBatch(loops: readonly (readonly BoundaryPoint[])[], points: readonly BoundaryPoint[], policy: BoundaryPolicy = BoundaryPolicy.ExactSquared, candidates = false): BoundaryBatch {
  return BoundaryQuery.queryLoops(loops, Float64Array.from(points.flatMap(p => [p.x, p.y])), policy, candidates)
}
export function segmentProjection(a: BoundaryPoint, b: BoundaryPoint, p: BoundaryPoint, clamp = true): { clp: BoundaryPoint; distSq: number } {
  const ex = native(), ptr = ex.bq_segment(a.x, a.y, b.x, b.y, p.x, p.y, clamp)
  const row = new Float64Array(ex.memory.buffer, ptr, 4)
  return { clp: row[3] ? a : { x: row[0], y: row[1] }, distSq: row[2] }
}
