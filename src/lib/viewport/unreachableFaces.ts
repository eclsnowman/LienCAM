// WO-3379: which faces of a part a 3-axis cutter cannot reach from this setup's side. The tool
// comes down the setup's tool axis (world -Z in the view), so a face is out of reach when
//   - it faces down (away from the tool), except the part's own bottom, which a through cut frees, or
//   - material of the same part lies straight above it (an undercut, the far side of a side hole):
//     straight up from the face, the underside of the part is met.
// View only: nothing here changes an operation, a toolpath or G-code.
//
// Input is the part's triangles in world space (9 numbers each). Faces are the solid's own face
// ids when the mesh carries them (a B-rep or modelled body), else connected patches of triangles
// (an STL), so a count reads in faces either way.

/** A triangle faces down when its normal's Z is below this (about 1.1 degrees past vertical): a
 *  vertical wall tessellated a hair off stays a wall. */
const DOWN_NZ = -0.02
/** The part's bottom: down-facing triangles within this of its lowest Z (mm). */
const FLOOR_MM = 0.01
/** How far above a point material must lie to hide it (mm), and how far a test point stands off
 *  its own face (mm). */
const ABOVE_MM = 1e-4
const STANDOFF_MM = 1e-3
/** A face with less unreachable area than this share of its own (and under this many mm²) is
 *  rounding along a shared edge, not a hidden face. */
const MIN_SHARE = 0.01
const MIN_AREA_MM2 = 0.05

export interface UnreachableResult {
  /** Per triangle: out of reach. */
  readonly triangles: Uint8Array
  /** The faces with any real unreachable area. */
  readonly faces: number
}

interface Tri { ax: number; ay: number; az: number; bx: number; by: number; bz: number; cx: number; cy: number; cz: number }

function tri(pos: ArrayLike<number>, i: number): Tri {
  const o = i * 9
  return { ax: pos[o], ay: pos[o + 1], az: pos[o + 2], bx: pos[o + 3], by: pos[o + 4], bz: pos[o + 5], cx: pos[o + 6], cy: pos[o + 7], cz: pos[o + 8] }
}

/** The triangles bucketed on an XY grid, for straight-up rays. */
class UpGrid {
  private readonly cells = new Map<number, number[]>()
  private readonly size: number
  private readonly x0: number
  private readonly y0: number
  private readonly tris: readonly Tri[]
  private readonly down: Uint8Array
  constructor(tris: readonly Tri[], down: Uint8Array, minX: number, minY: number, maxX: number, maxY: number) {
    this.tris = tris
    this.down = down
    const span = Math.max(maxX - minX, maxY - minY, 1e-6)
    this.size = span / Math.max(1, Math.min(256, Math.ceil(Math.sqrt(tris.length))))
    this.x0 = minX
    this.y0 = minY
    tris.forEach((t, i) => {
      const i0 = this.ix(Math.min(t.ax, t.bx, t.cx)), i1 = this.ix(Math.max(t.ax, t.bx, t.cx))
      const j0 = this.iy(Math.min(t.ay, t.by, t.cy)), j1 = this.iy(Math.max(t.ay, t.by, t.cy))
      for (let a = i0; a <= i1; a++) for (let b = j0; b <= j1; b++) {
        const key = a * 100003 + b
        const list = this.cells.get(key)
        if (list) list.push(i); else this.cells.set(key, [i])
      }
    })
  }
  private ix(x: number) { return Math.floor((x - this.x0) / this.size) }
  private iy(y: number) { return Math.floor((y - this.y0) / this.size) }
  /** Whether the underside of a triangle other than `self` lies straight above (x, y, z). */
  above(x: number, y: number, z: number, self: number): boolean {
    for (const i of this.cells.get(this.ix(x) * 100003 + this.iy(y)) ?? []) {
      if (i === self) continue
      const t = this.tris[i]
      const d = (t.by - t.cy) * (t.ax - t.cx) + (t.cx - t.bx) * (t.ay - t.cy)
      if (Math.abs(d) < 1e-14) continue // edge-on from above: a wall, it hides nothing
      if (!this.down[i]) continue // material above shows its underside first; an upward face met from below is a seam between two faces' tessellations
      const u = ((t.by - t.cy) * (x - t.cx) + (t.cx - t.bx) * (y - t.cy)) / d
      const v = ((t.cy - t.ay) * (x - t.cx) + (t.ax - t.cx) * (y - t.cy)) / d
      const w = 1 - u - v
      if (u < -1e-9 || v < -1e-9 || w < -1e-9) continue
      if (u * t.az + v * t.bz + w * t.cz > z + ABOVE_MM) return true
    }
    return false
  }
}

/** Two triangles sharing an edge are one face when their normals turn less than this (degrees):
 *  a cylinder's facets stay one face, a box's sides do not. */
const CREASE_DEG = 30

/** Faces of a mesh with no face ids: triangles joined across shared edges without a crease. */
function patches(tris: readonly Tri[], on: Uint8Array): Int32Array {
  const parent = Int32Array.from({ length: tris.length }, (_, i) => i)
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i] } return i }
  const normal = (t: Tri): [number, number, number] => {
    const ux = t.bx - t.ax, uy = t.by - t.ay, uz = t.bz - t.az, vx = t.cx - t.ax, vy = t.cy - t.ay, vz = t.cz - t.az
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const l = Math.hypot(nx, ny, nz) || 1
    return [nx / l, ny / l, nz / l]
  }
  const normals = tris.map(normal)
  const crease = Math.cos((CREASE_DEG * Math.PI) / 180)
  const point = (x: number, y: number, z: number) => `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`
  const edges = new Map<string, number[]>()
  tris.forEach((t, i) => {
    if (!on[i]) return
    const p = [point(t.ax, t.ay, t.az), point(t.bx, t.by, t.bz), point(t.cx, t.cy, t.cz)]
    for (let k = 0; k < 3; k++) {
      const a = p[k], b = p[(k + 1) % 3]
      const key = a < b ? `${a}|${b}` : `${b}|${a}`
      const list = edges.get(key)
      if (list) list.push(i); else edges.set(key, [i])
    }
  })
  for (const list of edges.values()) {
    for (let x = 1; x < list.length; x++) {
      const i = list[0], j = list[x]
      const d = normals[i][0] * normals[j][0] + normals[i][1] * normals[j][1] + normals[i][2] * normals[j][2]
      if (d >= crease) parent[find(i)] = find(j)
    }
  }
  return Int32Array.from({ length: tris.length }, (_, i) => (on[i] ? find(i) : -1))
}

/** The triangles of one part (world space, 9 numbers each) a cutter coming down -Z cannot reach,
 *  and how many faces they make. `faceOf` names each triangle's face when the mesh knows it. */
export function unreachableFaces(positions: ArrayLike<number>, faceOf?: (triangle: number) => number | null): UnreachableResult {
  const n = Math.floor(positions.length / 9)
  const tris = Array.from({ length: n }, (_, i) => tri(positions, i))
  const out = new Uint8Array(n)
  if (n === 0) return { triangles: out, faces: 0 }
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const t of tris) {
    minX = Math.min(minX, t.ax, t.bx, t.cx); maxX = Math.max(maxX, t.ax, t.bx, t.cx)
    minY = Math.min(minY, t.ay, t.by, t.cy); maxY = Math.max(maxY, t.ay, t.by, t.cy)
    minZ = Math.min(minZ, t.az, t.bz, t.cz)
  }
  const facesDown = new Uint8Array(n)
  tris.forEach((t, i) => {
    const ux = t.bx - t.ax, uy = t.by - t.ay, vx = t.cx - t.ax, vy = t.cy - t.ay, uz = t.bz - t.az, vz = t.cz - t.az
    const nz = ux * vy - uy * vx
    const l = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, nz)
    if (l > 1e-12 && nz / l < DOWN_NZ) facesDown[i] = 1
  })
  const grid = new UpGrid(tris, facesDown, minX, minY, maxX, maxY)
  const area = new Float64Array(n)
  tris.forEach((t, i) => {
    const ux = t.bx - t.ax, uy = t.by - t.ay, uz = t.bz - t.az
    const vx = t.cx - t.ax, vy = t.cy - t.ay, vz = t.cz - t.az
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const l = Math.hypot(nx, ny, nz)
    area[i] = l / 2
    if (l < 1e-12) return
    const z = nz / l
    if (z < DOWN_NZ) {
      // facing away from the tool: out of reach unless it is the part's own bottom
      const onFloor = Math.max(t.az, t.bz, t.cz) <= minZ + FLOOR_MM
      if (!onFloor) out[i] = 1
      return
    }
    // facing up or sideways: out of reach when the part itself lies straight above it
    const cx = (t.ax + t.bx + t.cx) / 3 + (nx / l) * STANDOFF_MM
    const cy = (t.ay + t.by + t.cy) / 3 + (ny / l) * STANDOFF_MM
    const cz = (t.az + t.bz + t.cz) / 3 + z * STANDOFF_MM
    if (grid.above(cx, cy, cz, i)) out[i] = 1
  })
  // faces: the mesh's own, else connected patches; a face counts when its hidden area is real
  const ids = faceOf ? Int32Array.from({ length: n }, (_, i) => faceOf(i) ?? -1 - i) : patches(tris, out)
  const total = new Map<number, number>(), hidden = new Map<number, number>()
  for (let i = 0; i < n; i++) {
    total.set(ids[i], (total.get(ids[i]) ?? 0) + area[i])
    if (out[i]) hidden.set(ids[i], (hidden.get(ids[i]) ?? 0) + area[i])
  }
  let faces = 0
  for (const [id, a] of hidden) {
    if (a >= MIN_AREA_MM2 || a >= MIN_SHARE * (total.get(id) ?? 0)) faces++
    else for (let i = 0; i < n; i++) if (ids[i] === id) out[i] = 0
  }
  return { triangles: out, faces }
}
