// Design parts lane D5: the outline of a 3D part seen from above, so the nest can pack 3D parts
// the same way it packs 2D ones.
//
// The outline is the shadow the part casts straight down: every triangle laid flat on XY,
// joined into one shape. It is drawn on a fine grid (a cell is the part's longest side / 1200,
// at least 0.05 mm), every cell any triangle touches is filled, the filled area grows by one
// cell, and its edge is traced and simplified by one cell. So the outline never cuts into the
// part: it sits 0 to about 2.5 cells outside the true shadow. A hole the part has all the way
// through (open from above and below) stays a hole, so a small part may nest inside it, as in a
// 2D part's window. A shadow made of several separate pieces (a file holding two bodies) becomes
// one shape: the hull round all of them, so the part stays one part on the sheet.
//
// Pure: no store, no viewport. Inputs are triangle corner positions (xyz triples) in the pose
// the part is nested in (its rotation applied, its position not), with or without an index.
import type { Loop2D, Vec2 } from '../../types'
import { assignStableLoopIds } from './loopId'

export const NEST_OUTLINE_LAYER_ID = 'nest_outline_layer'

export interface OutlineFromAbove {
  /** One closed outer loop (type 'contour') and any through-holes (type 'hole'), in the
   *  positions' own XY frame. Empty when the input holds no triangle. */
  loops: Loop2D[]
  /** Lowest and highest Z of the part in this pose (mm). */
  minZ: number
  maxZ: number
  /** maxZ - minZ: how tall the part stands on the sheet in this pose. */
  heightMm: number
  /** The grid cell used (mm). */
  cellMm: number
}

export interface OutlineOptions {
  /** Grid cell size (mm). Default: longest side / 1200, at least 0.05 mm. */
  cellMm?: number
  /** Most cells along the longest side (caps memory for a huge part). Default 1600. */
  maxCells?: number
}

const EMPTY: OutlineFromAbove = { loops: [], minZ: 0, maxZ: 0, heightMm: 0, cellMm: 0 }

export function outlineFromAbove(
  positions: ArrayLike<number>,
  index: ArrayLike<number> | null = null,
  options: OutlineOptions = {},
): OutlineFromAbove {
  const vertexCount = Math.floor(positions.length / 3)
  const triCount = index ? Math.floor(index.length / 3) : Math.floor(vertexCount / 3)
  if (triCount === 0) return EMPTY
  let minX = Infinity, minY = Infinity, minZ = Infinity
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let v = 0; v < vertexCount; v++) {
    const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2]
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  if (!Number.isFinite(minX)) return EMPTY
  const longest = Math.max(maxX - minX, maxY - minY, 1e-6)
  const maxCells = Math.max(16, options.maxCells ?? 1600)
  const cell = Math.max(options.cellMm ?? Math.max(0.05, longest / 1200), longest / maxCells)

  // Two cells of margin on every side: one for the grow step, one so the traced edge never
  // touches the grid border.
  const ox = minX - 2 * cell
  const oy = minY - 2 * cell
  const nx = Math.ceil((maxX - minX) / cell) + 5
  const ny = Math.ceil((maxY - minY) / cell) + 5
  const grid = new Uint8Array(nx * ny)

  const corner = (t: number, k: number): number => (index ? index[t * 3 + k] : t * 3 + k)
  for (let t = 0; t < triCount; t++) {
    const a = corner(t, 0), b = corner(t, 1), c = corner(t, 2)
    const tri: [number, number][] = [
      [positions[a * 3], positions[a * 3 + 1]],
      [positions[b * 3], positions[b * 3 + 1]],
      [positions[c * 3], positions[c * 3 + 1]],
    ]
    if (tri.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) continue
    fillTriangle(grid, nx, ny, ox, oy, cell, tri)
  }

  const grown = grow(grid, nx, ny)
  let rings = traceRings(grown, nx, ny)
  const outers = rings.filter(r => signedArea(r) > 0)
  if (outers.length === 0) return EMPTY
  if (outers.length > 1) {
    // Several separate pieces: the hull round all of them, no holes.
    rings = [convexHull(outers.flat())]
  }
  const minHoleArea = 4 * 4 // cells², in grid units: a hole smaller than 4 x 4 cells is noise
  const loops: Loop2D[] = []
  for (const ring of rings) {
    const area = signedArea(ring)
    if (area < 0 && -area < minHoleArea) continue
    const simplified = simplifyClosed(ring, 1)
    if (simplified.length < 3) continue
    const points: Vec2[] = simplified.map(([i, j]) => ({ x: ox + i * cell, y: oy + j * cell }))
    loops.push({
      id: '',
      points,
      closed: true,
      type: area > 0 ? 'contour' : 'hole',
      layerId: NEST_OUTLINE_LAYER_ID,
      area: Math.abs(area) * cell * cell,
    })
  }
  loops.sort((p, q) => (p.type === q.type ? q.area - p.area : p.type === 'contour' ? -1 : 1))
  return { loops: assignStableLoopIds(loops), minZ, maxZ, heightMm: maxZ - minZ, cellMm: cell }
}

/** Fill every cell the flat triangle touches: per grid row, the triangle's x-range inside that
 *  row's band (its corners in the band and where its edges cross the band's lines). */
function fillTriangle(
  grid: Uint8Array, nx: number, ny: number, ox: number, oy: number, cell: number,
  tri: [number, number][],
): void {
  const ys = tri.map(p => p[1])
  const r0 = Math.max(0, Math.floor((Math.min(...ys) - oy) / cell))
  const r1 = Math.min(ny - 1, Math.floor((Math.max(...ys) - oy) / cell))
  for (let r = r0; r <= r1; r++) {
    const y0 = oy + r * cell
    const y1 = y0 + cell
    let lo = Infinity, hi = -Infinity
    for (const [x, y] of tri) {
      if (y >= y0 && y <= y1) { lo = Math.min(lo, x); hi = Math.max(hi, x) }
    }
    for (let e = 0; e < 3; e++) {
      const [xa, ya] = tri[e]
      const [xb, yb] = tri[(e + 1) % 3]
      if (ya === yb) continue
      for (const yl of [y0, y1]) {
        if ((yl - ya) * (yl - yb) > 0) continue
        const x = xa + ((yl - ya) / (yb - ya)) * (xb - xa)
        lo = Math.min(lo, x)
        hi = Math.max(hi, x)
      }
    }
    if (lo > hi) continue
    const c0 = Math.max(0, Math.floor((lo - ox) / cell))
    const c1 = Math.min(nx - 1, Math.floor((hi - ox) / cell))
    grid.fill(1, r * nx + c0, r * nx + c1 + 1)
  }
}

/** The filled cells grown by one cell in all eight directions. */
function grow(grid: Uint8Array, nx: number, ny: number): Uint8Array {
  const out = new Uint8Array(grid.length)
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      if (!grid[j * nx + i]) continue
      for (let dj = -1; dj <= 1; dj++) {
        const jj = j + dj
        if (jj < 0 || jj >= ny) continue
        for (let di = -1; di <= 1; di++) {
          const ii = i + di
          if (ii >= 0 && ii < nx) out[jj * nx + ii] = 1
        }
      }
    }
  }
  return out
}

type GridPoint = [number, number]

/** The edges of the filled area as closed rings of grid corners: outer edges counter-clockwise,
 *  hole edges clockwise (filled cells always on the left). Where two filled cells meet only at a
 *  corner, the ring turns right, so they read as one piece. */
function traceRings(grid: Uint8Array, nx: number, ny: number): GridPoint[][] {
  const filled = (i: number, j: number) => i >= 0 && j >= 0 && i < nx && j < ny && grid[j * nx + i] === 1
  const W = nx + 1
  const key = (i: number, j: number) => j * W + i
  // Outgoing edges per corner: up to two (at a corner where only diagonal cells are filled).
  const out = new Map<number, number[]>()
  const add = (fi: number, fj: number, ti: number, tj: number) => {
    const k = key(fi, fj)
    const list = out.get(k)
    if (list) list.push(key(ti, tj))
    else out.set(k, [key(ti, tj)])
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      if (!filled(i, j)) continue
      if (!filled(i, j - 1)) add(i, j, i + 1, j)
      if (!filled(i + 1, j)) add(i + 1, j, i + 1, j + 1)
      if (!filled(i, j + 1)) add(i + 1, j + 1, i, j + 1)
      if (!filled(i - 1, j)) add(i, j + 1, i, j)
    }
  }
  const rings: GridPoint[][] = []
  const at = (k: number): GridPoint => [k % W, Math.floor(k / W)]
  for (const startKey of [...out.keys()].sort((p, q) => p - q)) {
    while ((out.get(startKey)?.length ?? 0) > 0) {
      const ring: GridPoint[] = []
      let prev = startKey
      let cur = takeEdge(out, startKey, null, at)
      ring.push(at(startKey))
      let guard = 0
      while (cur !== null && cur !== startKey && guard++ < 4 * grid.length + 8) {
        ring.push(at(cur))
        const next = takeEdge(out, cur, prev, at)
        if (next === null) break
        prev = cur
        cur = next
      }
      if (ring.length >= 4) rings.push(dropCollinear(ring))
    }
  }
  return rings
}

/** Take one outgoing edge from corner `k`; at a two-way corner, the right turn. */
function takeEdge(out: Map<number, number[]>, k: number, prev: number | null, at: (k: number) => GridPoint): number | null {
  const list = out.get(k)
  if (!list || list.length === 0) return null
  let pick = 0
  if (list.length > 1 && prev !== null) {
    const [pi, pj] = at(prev)
    const [ci, cj] = at(k)
    const dx = ci - pi, dy = cj - pj
    pick = list.findIndex(n => {
      const [ni, nj] = at(n)
      return dx * (nj - cj) - dy * (ni - ci) < 0 // cross < 0 = right turn
    })
    if (pick < 0) pick = 0
  }
  const [next] = list.splice(pick, 1)
  return next
}

function dropCollinear(ring: GridPoint[]): GridPoint[] {
  const out: GridPoint[] = []
  const n = ring.length
  for (let k = 0; k < n; k++) {
    const a = ring[(k - 1 + n) % n], b = ring[k], c = ring[(k + 1) % n]
    if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) !== 0) out.push(b)
  }
  return out
}

function signedArea(ring: readonly GridPoint[]): number {
  let s = 0
  for (let k = 0; k < ring.length; k++) {
    const [x0, y0] = ring[k]
    const [x1, y1] = ring[(k + 1) % ring.length]
    s += x0 * y1 - x1 * y0
  }
  return s / 2
}

/** Counter-clockwise convex hull (monotone chain). */
function convexHull(points: GridPoint[]): GridPoint[] {
  const pts = [...points].sort((p, q) => p[0] - q[0] || p[1] - q[1])
  const cross = (o: GridPoint, a: GridPoint, b: GridPoint) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lower: GridPoint[] = []
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: GridPoint[] = []
  for (let k = pts.length - 1; k >= 0; k--) {
    const p = pts[k]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop()
    upper.push(p)
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)]
}

/** Douglas-Peucker on a closed ring, split at its two farthest-apart corners. */
function simplifyClosed(ring: GridPoint[], tol: number): GridPoint[] {
  if (ring.length <= 4) return ring
  let far = 0, best = -1
  for (let k = 1; k < ring.length; k++) {
    const d = (ring[k][0] - ring[0][0]) ** 2 + (ring[k][1] - ring[0][1]) ** 2
    if (d > best) { best = d; far = k }
  }
  const first = dpOpen(ring.slice(0, far + 1), tol)
  const second = dpOpen([...ring.slice(far), ring[0]], tol)
  return [...first.slice(0, -1), ...second.slice(0, -1)]
}

function dpOpen(pts: GridPoint[], tol: number): GridPoint[] {
  if (pts.length <= 2) return pts
  const [ax, ay] = pts[0]
  const [bx, by] = pts[pts.length - 1]
  const len = Math.hypot(bx - ax, by - ay)
  let worst = 0, at = 0
  for (let k = 1; k < pts.length - 1; k++) {
    const [px, py] = pts[k]
    const d = len === 0 ? Math.hypot(px - ax, py - ay) : Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / len
    if (d > worst) { worst = d; at = k }
  }
  if (worst <= tol) return [pts[0], pts[pts.length - 1]]
  const left = dpOpen(pts.slice(0, at + 1), tol)
  const right = dpOpen(pts.slice(at), tol)
  return [...left.slice(0, -1), ...right]
}
