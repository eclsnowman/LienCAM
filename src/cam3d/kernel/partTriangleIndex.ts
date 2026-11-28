// cam3d seam 1 (SURFACE): the finished part's triangle broad phase (board #32).
//
// One index of the immutable part mesh, shared by every query on that mesh. Linking's
// continuous part proof (kernel/linking/partSweep.ts) reads candidate triangles through the
// LinkRuntime `partTriangles` port; it no longer keeps its own bins. Moved verbatim from
// partSweep.ts (#1425): the same 32 x 32 bins, the same validity rules, the same visit order.
//
// Pure: no kernel, linking or strategy imports.

export interface PartPoint { x: number; y: number; z: number }
export interface PartMeshInput { positions: Float32Array; indices: Uint32Array }

/** Candidate triangles of the finished part near an XY box. */
export interface PartTriangleQuery {
  /** Visits each triangle whose bins overlap [minX, maxX] x [minY, maxY] once, in bin row-major order,
   *  until `visit` returns true. Returns true when a visit stopped the walk. */
  near(minX: number, minY: number, maxX: number, maxY: number, visit: (triangle: readonly PartPoint[]) => boolean): boolean
}

const N = 32

/** Immutable triangle broad phase. A fixed bin count bounds allocation even for malformed or
 *  extremely large bounds; every overlapping triangle is retained. */
class PartBins implements PartTriangleQuery {
  readonly bins: number[][] = Array.from({ length: N * N }, () => [])
  readonly triangles: PartPoint[][] = []
  readonly minX: number
  readonly minY: number
  readonly dx: number
  readonly dy: number
  readonly valid: boolean
  constructor(mesh: PartMeshInput) {
    const { positions: p, indices } = mesh
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    let valid = p.length > 0 && p.length % 3 === 0 && indices.length > 0 && indices.length % 3 === 0
    for (let i = 0; i < p.length; i += 3) {
      valid &&= Number.isFinite(p[i]) && Number.isFinite(p[i + 1]) && Number.isFinite(p[i + 2])
      x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1])
    }
    this.minX = x0; this.minY = y0; this.dx = (x1 - x0) / N || 1; this.dy = (y1 - y0) / N || 1
    for (let i = 0; valid && i < indices.length; i += 3) {
      const tri: PartPoint[] = []
      for (let j = 0; j < 3; j++) {
        const k = 3 * indices[i + j]
        if (k + 2 >= p.length) { valid = false; break }
        tri.push({ x: p[k], y: p[k + 1], z: p[k + 2] })
      }
      if (!valid) break
      const t = this.triangles.length; this.triangles.push(tri)
      const a = this.ix(Math.min(...tri.map(q => q.x))), b = this.ix(Math.max(...tri.map(q => q.x)))
      const c = this.iy(Math.min(...tri.map(q => q.y))), d = this.iy(Math.max(...tri.map(q => q.y)))
      for (let y = c; y <= d; y++) for (let x = a; x <= b; x++) this.bins[y * N + x].push(t)
    }
    this.valid = valid
  }
  ix(x: number) { return Math.max(0, Math.min(N - 1, Math.floor((x - this.minX) / this.dx))) }
  iy(y: number) { return Math.max(0, Math.min(N - 1, Math.floor((y - this.minY) / this.dy))) }
  near(minX: number, minY: number, maxX: number, maxY: number, visit: (triangle: readonly PartPoint[]) => boolean): boolean {
    const seen = new Set<number>()
    for (let y = this.iy(minY); y <= this.iy(maxY); y++)
      for (let x = this.ix(minX); x <= this.ix(maxX); x++)
        for (const t of this.bins[y * N + x]) {
          if (seen.has(t)) continue
          seen.add(t)
          if (visit(this.triangles[t])) return true
        }
    return false
  }
}

const cached = new WeakMap<Float32Array, { indices: Uint32Array; bins: PartBins }>()

/** The part's shared triangle index, built once per mesh. Undefined for a malformed mesh
 *  (empty, non-finite, ragged or out-of-range indices): nothing can be proved against it. */
export function partTriangleIndex(mesh: PartMeshInput): PartTriangleQuery | undefined {
  let entry = cached.get(mesh.positions)
  if (!entry || entry.indices !== mesh.indices) {
    entry = { indices: mesh.indices, bins: new PartBins(mesh) }; cached.set(mesh.positions, entry)
  }
  return entry.bins.valid ? entry.bins : undefined
}
