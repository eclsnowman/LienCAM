// WO-3339: the adaptive planner's cleared-area index (native/cleared-index, Rust -> WASM).
//
// The engage walker's disk bite (toolGeometry diskBiteIn) and the lift-landing gate's uncut
// fraction (processFeature landingDiskUncutFraction) each asked Clipper for a Boolean of a
// small polygon against the cleared set, copying the whole set into Clipper per probe. The
// set grows every pass, so the probes cost O(passes^2) per level (WO-3336 H1/H2: 47% of the
// tray). Here the set is copied into the Rust module once per cleared state and indexed; a
// probe sends only its own polygon and gets back the exact-arithmetic uncut area plus a
// bound on how far Clipper's grid-rounded answer can sit from it.
//
// NOTHING HERE DECIDES A VERDICT ON ITS OWN. `uncutBounds` returns an interval that
// provably contains the number Clipper would return (or `null`: ask Clipper). The callers
// compare the interval against their threshold and ask Clipper for the exact number only
// when the threshold falls inside it - so every verdict, and every toolpath, is the one the
// Clipper-only planner produced (src/tests/cam/adaptiveSpeedCensus.wo3339.test.ts).
//
// The bound. Clipper's Booleans round every input coordinate to their 2^-14 mm grid, work
// there exactly and return grid values (measured: a returned disk's vertices are its inputs
// rounded to 2^-14, areas equal to the bit). The Rust side snaps P and the cleared set to the
// same grid, so the only vertices whose returned position it does not know are the crossings
// of dP with dC, each rounded by Clipper by at most rho = grid * sqrt(2) / 2. Moving vertex v
// by d changes the area by (d x (v_next - v_prev)) / 2, and v's neighbours lie on the two
// crossing edges, so the change is at most rho / 2 * the sum over crossings of
// (|P edge| + |C edge|) (src/lib.rs OUT_CROSS_ERR). Margin: grid * that sum, 2.8 times the
// bound. When the caller's Clipper reference clips the cleared set to a box
// first, the cleared edges that leave the box end at a rounded box crossing and so tilt by at
// most rho near P: add 2 grid * their length near P (OUT_BOX_CROSS_LEN).
// Plus second-order and floating-point slack. src/tests/cam/clearedIndex.wo3339.test.ts
// checks every bound handed out on real runs against Clipper's own number.
//
// Loaded with the Clipper module (ensureEngineClipperReady), from bytes embedded in the
// bundle (clearedIndexWasm.generated.ts): no fetch, the same module on every route. If it
// is not loaded, every query answers `null` and the planner runs exactly as before.
import { CLEARED_INDEX_WASM_BASE64 } from './clearedIndexWasm.generated'
import { embeddedWasmBytes } from '../../../native/embeddedWasm'

type Pt = { x: number; y: number }
type Loops = Pt[][]

interface Exports {
  memory: WebAssembly.Memory
  stage_f64(kind: number, n: number): number
  stage_i32(kind: number, n: number): number
  out_ptr(): number
  index_build(nLoops: number, cell: number): number
  index_free(handle: number): void
  index_count(): number
  index_query(handle: number, nLoops: number, pad: number, bx0: number, by0: number, bx1: number, by1: number): number
  index_inside(handle: number, x: number, y: number): number
}

let ex: Exports | null = null
let initPromise: Promise<void> | null = null

/** Compile + instantiate the index module once. Safe to call repeatedly. A failure leaves
 *  the index off (every query `null`), never the planner broken. */
export function ensureClearedIndexReady(): Promise<void> {
  if (ex) return Promise.resolve()
  if (!initPromise) {
    initPromise = WebAssembly.compile(embeddedWasmBytes(CLEARED_INDEX_WASM_BASE64))
      .then(module => WebAssembly.instantiate(module, {}))
      .then(instance => { ex = instance.exports as unknown as Exports })
      .catch((e: unknown) => { console.warn(`[cleared-index] not loaded, planner runs on Clipper alone: ${String(e)}`) })
  }
  return initPromise
}

/** True once the index module is loaded. */
export function clearedIndexReady(): boolean {
  return ex !== null
}

// Test/diagnostic switches: run without the index (every query `null`); see every bound
// handed out (the audit test checks each against Clipper's own number).
let disabled = false
export function setClearedIndexEnabled(on: boolean): void { disabled = !on }
type Box = readonly [number, number, number, number]
type Audit = (p: Loops, cleared: Loops, bounds: { lo: number; hi: number; exactZero: boolean }, box: Box | undefined) => void
let audit: Audit | null = null
export function setClearedIndexAudit(fn: Audit | null): void { audit = fn }

/** Clipper's Boolean grid: PREC = 4 decimal places becomes the power-of-two scale 2^14 in
 *  Clipper2's ClipperD, so its Booleans work on (and return) multiples of 2^-14 mm. */
const GRID = 2 ** -14
/** Proof clearance (mm): no cleared edge within this of P's boundary proves P - C has no
 *  piece Clipper could keep. Ten grid steps: Clipper moves nothing by more than one. */
export const PROOF_CLEARANCE = 10 * GRID
/** Cleared sets smaller than this go straight to Clipper: the probes' box clips are cheap
 *  there and building an index would cost more than it saves (WO-3336 E6 on the knob). */
export const MIN_INDEXED_VERTICES = 1200
let minIndexedVertices = MIN_INDEXED_VERTICES
/** Tests: index sets of any size (0) or restore the default (undefined). */
export function setClearedIndexMinVertices(n?: number): void { minIndexedVertices = n ?? MIN_INDEXED_VERTICES }
const LIVE_INDEXES = 6

interface Entry { readonly loops: Loops; readonly handle: number; readonly vertices: number }
const byLoops = new WeakMap<Loops, Entry>()
const lru: Entry[] = []

const stats = { builds: 0, queries: 0, undecided: 0, small: 0 }
export function clearedIndexStats(): { builds: number; queries: number; undecided: number; small: number; live: number } {
  return { ...stats, live: ex ? ex.index_count() : 0 }
}
export function resetClearedIndexStats(): void { stats.builds = 0; stats.queries = 0; stats.undecided = 0; stats.small = 0 }

function vertexCount(loops: Loops): number {
  let n = 0
  for (const l of loops) n += l.length
  return n
}

/** Copy `loops` into staging buffer `kind` (0 query, 1 build). Returns the loop count. */
function stage(m: Exports, kind: number, loops: Loops, total: number): number {
  let nLoops = 0
  for (const l of loops) if (l.length > 0) nLoops++
  const xyPtr = m.stage_f64(kind, total * 2)
  const stPtr = m.stage_i32(kind, nLoops + 1)
  const xy = new Float64Array(m.memory.buffer, xyPtr, total * 2)
  const st = new Int32Array(m.memory.buffer, stPtr, nLoops + 1)
  let k = 0, li = 0
  for (const l of loops) {
    if (l.length === 0) continue
    st[li++] = k
    for (const p of l) { xy[2 * k] = p.x; xy[2 * k + 1] = p.y; k++ }
  }
  st[li] = k
  return nLoops
}

function indexFor(m: Exports, cleared: Loops, cell: number): Entry | null {
  const hit = byLoops.get(cleared)
  // the planner never mutates a cleared set in place; the vertex count is the guard
  if (hit && hit.vertices === vertexCount(cleared)) {
    const at = lru.indexOf(hit)
    if (at > 0) { lru.splice(at, 1); lru.unshift(hit) }
    return hit
  }
  if (hit) dropEntry(m, hit)
  const total = vertexCount(cleared)
  if (total < minIndexedVertices) { stats.small++; return null }
  const nLoops = stage(m, 1, cleared, total)
  const handle = m.index_build(nLoops, cell)
  if (handle === 0) return null
  stats.builds++
  const entry: Entry = { loops: cleared, handle, vertices: total }
  byLoops.set(cleared, entry)
  lru.unshift(entry)
  while (lru.length > LIVE_INDEXES) dropEntry(m, lru[lru.length - 1])
  return entry
}

function dropEntry(m: Exports, e: Entry): void {
  const at = lru.indexOf(e)
  if (at >= 0) lru.splice(at, 1)
  if (byLoops.get(e.loops) === e) byLoops.delete(e.loops)
  m.index_free(e.handle)
}

/** Interval holding the area Clipper's `totalArea(difference(p, cleared))` returns (the bite
 *  convention: sum of |loop| of the result) - with `box` [x0, y0, x1, y1], against `cleared`
 *  clipped to that box first, as the walker's box cache does - or `null` when it cannot be
 *  bounded (index off,
 *  small set, or a configuration the index will not classify): ask Clipper.
 *  `exactZero`: proven that Clipper returns NO loop at all (area exactly 0) - P stands
 *  inside the cleared set with PROOF_CLEARANCE to spare and no cleared boundary inside it.
 *  `p` must be Clipper output (outer loops counter-clockwise), as diskPath and every
 *  Boolean result are. `cell` sizes the grid (mm) when this set is indexed first. */
export function uncutBounds(p: Loops, cleared: Loops, cell: number, box?: Box): { lo: number; hi: number; exactZero: boolean } | null {
  const m = ex
  if (!m || disabled || cleared.length === 0 || p.length === 0) return null
  const entry = indexFor(m, cleared, cell)
  if (!entry) return null
  const total = vertexCount(p)
  if (total < 3) return null
  const nLoops = stage(m, 0, p, total)
  stats.queries++
  const status = box
    ? m.index_query(entry.handle, nLoops, PROOF_CLEARANCE, box[0], box[1], box[2], box[3])
    : m.index_query(entry.handle, nLoops, PROOF_CLEARANCE, NaN, NaN, NaN, NaN)
  if (status !== 0) { stats.undecided++; return null }
  const out = new Float64Array(m.memory.buffer, m.out_ptr(), 16)
  const areaP = out[0], inter = out[1], errLen = out[2]
  const near = out[3] !== 0, allStartsInside = out[4] !== 0, cInP = out[5], holeRisk = out[6] !== 0
  const candidates = out[7], maxCoord = out[8]
  const crossErr = out[9], boxCrossLen = out[11], crossings = out[12]
  if (holeRisk || !Number.isFinite(areaP) || !Number.isFinite(inter)) { stats.undecided++; return null }
  const exactZero = !near && allStartsInside && cInP === 0
  let bounds: { lo: number; hi: number; exactZero: boolean }
  if (exactZero) bounds = { lo: 0, hi: 0, exactZero }
  else {
    const uncut = areaP - inter
    const fp = 1e-9 + 1e-13 * (1 + maxCoord) * errLen
    const margin = GRID * crossErr + 2 * GRID * boxCrossLen + 4 * GRID * GRID * (crossings + candidates + 1) + fp
    bounds = { lo: Math.max(0, uncut - margin), hi: uncut + margin, exactZero: false }
  }
  if (audit) audit(p, cleared, bounds, box)
  return bounds
}

/** Even-odd inside test against the index of `cleared` (tests only): 1, 0, or -1 (on an
 *  edge, small set, or index off). */
export function clearedIndexInside(cleared: Loops, pt: Pt, cell: number): number {
  const m = ex
  if (!m) return -1
  const entry = indexFor(m, cleared, cell)
  return entry ? m.index_inside(entry.handle, pt.x, pt.y) : -1
}
