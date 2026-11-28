// One serializable, world-space initial material description for planning and playback.
import type { StockVolume, Vec3 } from '../../types'
export type { StockVolume } from '../../types'

export interface StockGrid { x0: number; y0: number; nx: number; ny: number; cell: number }
type Point = [number, number, number]

/** Clip a triangle to an XY cell; keeping Z gives a conservative whole-cell maximum. */
function clip(poly: Point[], axis: 0 | 1, edge: number, sign: number): Point[] {
  const out: Point[] = []
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length]
    const da = sign * (a[axis] - edge), db = sign * (b[axis] - edge)
    if (da >= 0) out.push(a)
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db)
      out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])])
    }
  }
  return out
}

/** Top envelope. Whole-cell samples never declare partially occupied cells empty. */
export function stockShapeTops(volume: StockVolume, grid: StockGrid, conservative = true): Float64Array {
  const { min, max, shape } = volume
  const { x0, y0, nx, ny, cell } = grid
  const tops = new Float64Array(nx * ny).fill(min.z)
  if (shape.kind === 'cylinder') {
    const cx = (min.x + max.x) / 2, cy = (min.y + max.y) / 2
    const r = Math.min(max.x - min.x, max.y - min.y) / 2
    const inner = (shape.innerDiameter ?? 0) / 2
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = x0 + (i + 0.5) * cell - cx, y = y0 + (j + 0.5) * cell - cy
      const h = conservative ? cell / 2 : 0
      const near = Math.hypot(Math.max(0, Math.abs(x) - h), Math.max(0, Math.abs(y) - h))
      const far = Math.hypot(Math.abs(x) + h, Math.abs(y) + h)
      if (near < r && (inner === 0 || far > inner)) tops[j * nx + i] = max.z
    }
    return tops
  }
  const { positions: p, indices } = shape
  for (let t = 0; t < indices.length; t += 3) {
    const tri = indices.slice(t, t + 3).map(k => [p[k * 3] + min.x, p[k * 3 + 1] + min.y, p[k * 3 + 2] + min.z] as Point)
    const ix0 = Math.max(0, Math.floor((Math.min(...tri.map(v => v[0])) - x0) / cell))
    const ix1 = Math.min(nx - 1, Math.floor((Math.max(...tri.map(v => v[0])) - x0) / cell))
    const iy0 = Math.max(0, Math.floor((Math.min(...tri.map(v => v[1])) - y0) / cell))
    const iy1 = Math.min(ny - 1, Math.floor((Math.max(...tri.map(v => v[1])) - y0) / cell))
    for (let j = iy0; j <= iy1; j++) for (let i = ix0; i <= ix1; i++) {
      const left = x0 + i * cell, bottom = y0 + j * cell
      let poly = clip(tri, 0, left, 1)
      poly = clip(poly, 0, left + cell, -1)
      poly = clip(poly, 1, bottom, 1)
      poly = clip(poly, 1, bottom + cell, -1)
      // A triangle touching only an edge has no occupied area in this cell.
      let area = 0
      for (let k = 0; k < poly.length; k++) {
        const a = poly[k], b = poly[(k + 1) % poly.length]
        area += a[0] * b[1] - a[1] * b[0]
      }
      if (Math.abs(area) > 1e-12) tops[j * nx + i] = Math.max(tops[j * nx + i], ...poly.map(v => v[2]))
    }
  }
  return tops
}

/** Vertical ray crossings for exact voxel occupancy, including holes and undercuts. */
export function stockRay(volume: StockVolume, x: number, y: number): number[] {
  const { min, max, shape } = volume
  if (shape.kind === 'cylinder') {
    const r = Math.hypot(x - (min.x + max.x) / 2, y - (min.y + max.y) / 2)
    return r < Math.min(max.x - min.x, max.y - min.y) / 2 && r >= (shape.innerDiameter ?? 0) / 2 ? [min.z, max.z] : []
  }
  const hits: number[] = []
  const { positions: p, indices: ids } = shape
  x -= min.x; y -= min.y
  for (let k = 0; k < ids.length; k += 3) {
    const a = ids[k] * 3, b = ids[k + 1] * 3, c = ids[k + 2] * 3
    const det = (p[b + 1] - p[c + 1]) * (p[a] - p[c]) + (p[c] - p[b]) * (p[a + 1] - p[c + 1])
    if (Math.abs(det) < 1e-14) continue
    const u = ((p[b + 1] - p[c + 1]) * (x - p[c]) + (p[c] - p[b]) * (y - p[c + 1])) / det
    const v = ((p[c + 1] - p[a + 1]) * (x - p[c]) + (p[a] - p[c]) * (y - p[c + 1])) / det
    if (u >= -1e-10 && v >= -1e-10 && u + v <= 1 + 1e-10) hits.push(min.z + u * p[a + 2] + v * p[b + 2] + (1 - u - v) * p[c + 2])
  }
  hits.sort((a, b) => a - b)
  return hits.filter((z, i) => i === 0 || z - hits[i - 1] > 1e-7)
}

/** Express the loaded blank in the rougher's display-local frame (Z-up). */
export function stockVolumeInFrame(volume: StockVolume | undefined, position: Vec3, yawDeg: number): StockVolume | undefined {
  if (!volume) return undefined
  const angle = -yawDeg * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle)
  const point = (x: number, y: number, z: number): Vec3 => ({
    x: c * (x - position.x) - s * (y - position.y),
    y: s * (x - position.x) + c * (y - position.y), z: z - position.z,
  })
  if (volume.shape.kind === 'cylinder') {
    const centre = point((volume.min.x + volume.max.x) / 2, (volume.min.y + volume.max.y) / 2, volume.min.z)
    const r = Math.min(volume.max.x - volume.min.x, volume.max.y - volume.min.y) / 2
    return { shape: volume.shape, min: { x: centre.x - r, y: centre.y - r, z: centre.z },
      max: { x: centre.x + r, y: centre.y + r, z: volume.max.z - position.z } }
  }
  const positions: number[] = [], min = { x: Infinity, y: Infinity, z: Infinity }, max = { x: -Infinity, y: -Infinity, z: -Infinity }
  const p = volume.shape.positions
  for (let k = 0; k < p.length; k += 3) {
    const v = point(p[k] + volume.min.x, p[k + 1] + volume.min.y, p[k + 2] + volume.min.z)
    positions.push(v.x, v.y, v.z)
    for (const axis of ['x', 'y', 'z'] as const) { min[axis] = Math.min(min[axis], v[axis]); max[axis] = Math.max(max[axis], v[axis]) }
  }
  for (let k = 0; k < positions.length; k += 3) { positions[k] -= min.x; positions[k + 1] -= min.y; positions[k + 2] -= min.z }
  return { shape: { ...volume.shape, positions }, min, max }
}

/** Expand occupied runs by a disk, for the rougher's cutter-centre run-off. */
export function stockMaterialMask(volume: StockVolume, grid: StockGrid, z: number, margin = 0): { material: Uint8Array; expanded: Uint8Array } {
  const tops = stockShapeTops(volume, grid)
  const material = Uint8Array.from(tops, top => top > z + 1e-6 ? 1 : 0)
  if (!(margin > 0)) return { material, expanded: material }
  const { nx, ny, cell } = grid
  const difference = new Int32Array((nx + 1) * ny)
  const radius = Math.ceil(margin / cell)
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!material[j * nx + i]) continue
    const start = i
    while (i + 1 < nx && material[j * nx + i + 1]) i++
    for (let dj = -radius; dj <= radius; dj++) {
      const row = j + dj
      if (row < 0 || row >= ny || Math.abs(dj) * cell > margin) continue
      const reach = Math.floor(Math.sqrt(Math.max(0, margin ** 2 - (dj * cell) ** 2)) / cell)
      const a = Math.max(0, start - reach), b = Math.min(nx, i + reach + 1)
      difference[row * (nx + 1) + a]++
      difference[row * (nx + 1) + b]--
    }
  }
  const expanded = new Uint8Array(nx * ny)
  for (let j = 0; j < ny; j++) {
    let count = 0
    for (let i = 0; i < nx; i++) { count += difference[j * (nx + 1) + i]; expanded[j * nx + i] = count > 0 ? 1 : 0 }
  }
  return { material, expanded }
}

/** Captured stock must enclose material; weld seam vertices before counting edges. */
export function isClosedStockMesh(positions: ArrayLike<number>, indices: ArrayLike<number>): boolean {
  if (positions.length < 12 || positions.length % 3 !== 0 || indices.length < 12 || indices.length % 3 !== 0) return false
  const keys: string[] = []
  for (let k = 0; k < positions.length; k += 3) {
    if (![positions[k], positions[k + 1], positions[k + 2]].every(Number.isFinite)) return false
    keys.push([positions[k], positions[k + 1], positions[k + 2]].map(v => Math.round(v * 1e6)).join(','))
  }
  const edges = new Map<string, number>()
  for (let k = 0; k < indices.length; k += 3) {
    const vertices = [indices[k], indices[k + 1], indices[k + 2]]
    if (vertices.some(v => !Number.isSafeInteger(v) || v < 0 || v >= keys.length)) return false
    const [a, b, c] = vertices.map(v => keys[v])
    if (a === b || a === c || b === c) continue
    for (const [from, to] of [[a, b], [b, c], [c, a]]) {
      const key = from < to ? from + '|' + to : to + '|' + from
      edges.set(key, (edges.get(key) ?? 0) + 1)
    }
  }
  return edges.size > 0 && [...edges.values()].every(count => count === 2)
}

/** Rasterize crossings once, rather than testing every mesh triangle at every voxel column. */
export function stockRayGrid(volume: StockVolume, grid: StockGrid): number[][] {
  const { nx, ny, x0, y0, cell } = grid
  if (volume.shape.kind === 'cylinder') return Array.from({ length: nx * ny }, (_, k) => stockRay(volume, x0 + (k % nx + 0.5) * cell, y0 + (Math.floor(k / nx) + 0.5) * cell))
  const rays: number[][] = Array.from({ length: nx * ny }, () => [])
  const { positions: p, indices: ids } = volume.shape
  for (let k = 0; k < ids.length; k += 3) {
    const a = ids[k] * 3, b = ids[k + 1] * 3, c = ids[k + 2] * 3
    const det = (p[b + 1] - p[c + 1]) * (p[a] - p[c]) + (p[c] - p[b]) * (p[a + 1] - p[c + 1])
    if (Math.abs(det) < 1e-14) continue
    const ix0 = Math.max(0, Math.ceil((Math.min(p[a], p[b], p[c]) + volume.min.x - x0) / cell - 0.5 - 1e-10))
    const ix1 = Math.min(nx - 1, Math.floor((Math.max(p[a], p[b], p[c]) + volume.min.x - x0) / cell - 0.5 + 1e-10))
    const iy0 = Math.max(0, Math.ceil((Math.min(p[a + 1], p[b + 1], p[c + 1]) + volume.min.y - y0) / cell - 0.5 - 1e-10))
    const iy1 = Math.min(ny - 1, Math.floor((Math.max(p[a + 1], p[b + 1], p[c + 1]) + volume.min.y - y0) / cell - 0.5 + 1e-10))
    for (let j = iy0; j <= iy1; j++) for (let i = ix0; i <= ix1; i++) {
      const x = x0 + (i + 0.5) * cell - volume.min.x, y = y0 + (j + 0.5) * cell - volume.min.y
      const u = ((p[b + 1] - p[c + 1]) * (x - p[c]) + (p[c] - p[b]) * (y - p[c + 1])) / det
      const v = ((p[c + 1] - p[a + 1]) * (x - p[c]) + (p[a] - p[c]) * (y - p[c + 1])) / det
      if (u >= -1e-10 && v >= -1e-10 && u + v <= 1 + 1e-10) rays[j * nx + i].push(volume.min.z + u * p[a + 2] + v * p[b + 2] + (1 - u - v) * p[c + 2])
    }
  }
  for (let k = 0; k < rays.length; k++) {
    rays[k].sort((a, b) => a - b)
    rays[k] = rays[k].filter((z, i, hits) => i === 0 || z - hits[i - 1] > 1e-7)
  }
  return rays
}
