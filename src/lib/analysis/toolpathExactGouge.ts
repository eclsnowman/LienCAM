/** Exact gouge for the scorecard (WO-0): the true dip of the tool into the part.
 *
 * For a ball cutter the dip at a pose is radius - (distance from the ball
 * centre's upward axis ray to the nearest part triangle). The ray includes
 * the cylindrical cutting portion above the hemisphere. That is depth along the
 * surface normal, the same quantity the operation tolerance bounds. A height
 * grid cannot represent vertical walls or hole edges, and a vertical drop
 * reads a ball tangent to a wall as cutting the wall's full height; neither
 * applies here. Every move (cutting and travel) is sampled every stepMm, and
 * each move's deepest sample is refined between its neighbours, so the result
 * does not depend on any cell size.
 *
 * Measurement only. No motion is changed.
 */
import type { ToolpathMove } from '../../types'
import { pointAlongArcMove, sampleArcMovesForLinearConsumers } from '../cam/toolpathArcSampling'

export interface ExactGouge {
  /** Deepest dip of the tool into the part, mm (0 when it never touches). */
  maxGougeMm: number
  /** Index (into the input moves) of the move holding the deepest dip, or -1. */
  worstMove: number
  /** Tool-tip position of the deepest dip. */
  worstAt: { x: number; y: number; z: number } | null
  /** Moves whose dip exceeds the reporting threshold. */
  movesOverThreshold: number
  thresholdMm: number
  samples: number
  stepMm: number
  method: 'ball-profile-to-triangle' | 'flat-cylinder-to-triangle'
}

/** Uniform XY bins over triangle bounds; queries return candidate triangles. */
class TriangleBins {
  readonly cell: number
  readonly x0: number
  readonly y0: number
  readonly nx: number
  readonly ny: number
  readonly start: Uint32Array
  readonly items: Uint32Array
  readonly zmin: Float64Array
  readonly zmax: Float64Array
  readonly tri: Float64Array
  private readonly stamp: Uint32Array
  private epoch = 0

  constructor(positions: ArrayLike<number>, indices: ArrayLike<number>, cell: number) {
    const count = indices.length / 3
    this.tri = new Float64Array(count * 9)
    this.zmin = new Float64Array(count)
    this.zmax = new Float64Array(count)
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (let t = 0; t < count; t++) {
      let lo = Infinity, hi = -Infinity
      for (let k = 0; k < 3; k++) {
        const v = indices[3 * t + k] * 3
        for (let a = 0; a < 3; a++) this.tri[9 * t + 3 * k + a] = positions[v + a]
        const x = positions[v], y = positions[v + 1], z = positions[v + 2]
        minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y)
        lo = Math.min(lo, z); hi = Math.max(hi, z)
      }
      this.zmin[t] = lo; this.zmax[t] = hi
    }
    if (!count) { minX = minY = 0; maxX = maxY = 0 }
    this.cell = cell
    this.x0 = minX; this.y0 = minY
    this.nx = Math.max(1, Math.ceil((maxX - minX) / cell) + 1)
    this.ny = Math.max(1, Math.ceil((maxY - minY) / cell) + 1)
    const counts = new Uint32Array(this.nx * this.ny + 1)
    const range = (t: number) => {
      const b = 9 * t, xs = [this.tri[b], this.tri[b + 3], this.tri[b + 6]], ys = [this.tri[b + 1], this.tri[b + 4], this.tri[b + 7]]
      return [this.ix(Math.min(...xs)), this.ix(Math.max(...xs)), this.iy(Math.min(...ys)), this.iy(Math.max(...ys))]
    }
    for (let t = 0; t < count; t++) {
      const [i0, i1, j0, j1] = range(t)
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) counts[j * this.nx + i + 1]++
    }
    for (let c = 1; c < counts.length; c++) counts[c] += counts[c - 1]
    this.start = counts.slice()
    const fill = counts.slice()
    this.items = new Uint32Array(counts[counts.length - 1])
    for (let t = 0; t < count; t++) {
      const [i0, i1, j0, j1] = range(t)
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.items[fill[j * this.nx + i]++] = t
    }
    this.stamp = new Uint32Array(count)
  }
  ix(x: number) { return Math.min(this.nx - 1, Math.max(0, Math.floor((x - this.x0) / this.cell))) }
  iy(y: number) { return Math.min(this.ny - 1, Math.max(0, Math.floor((y - this.y0) / this.cell))) }

  /** Highest triangle Z filed under each bin, built on first use. */
  private binTop: Float64Array | null = null
  /** Per-triangle XY bounds, built on first use. */
  private xyBox: Float64Array | null = null

  /** Deepest cylinder dip at one pose. Two culls skip a triangle only when its
   * dip cannot exceed the best so far: dip <= zmax - z (axial) and
   * dip <= radius - XY distance to its bounding box (radial). The answer is the
   * same maximum as testing every triangle; only the work changes. */
  flatDip(x: number, y: number, z: number, radius: number): number {
    if (++this.epoch === 0xffffffff) { this.stamp.fill(0); this.epoch = 1 }
    if (!this.binTop) {
      const count = this.zmax.length
      this.binTop = new Float64Array(this.nx * this.ny).fill(-Infinity)
      for (let b = 0; b < this.binTop.length; b++) for (let k = this.start[b]; k < this.start[b + 1]; k++)
        this.binTop[b] = Math.max(this.binTop[b], this.zmax[this.items[k]])
      this.xyBox = new Float64Array(count * 4)
      for (let t = 0; t < count; t++) {
        const o = 9 * t, tri = this.tri
        this.xyBox[4 * t] = Math.min(tri[o], tri[o + 3], tri[o + 6]); this.xyBox[4 * t + 1] = Math.max(tri[o], tri[o + 3], tri[o + 6])
        this.xyBox[4 * t + 2] = Math.min(tri[o + 1], tri[o + 4], tri[o + 7]); this.xyBox[4 * t + 3] = Math.max(tri[o + 1], tri[o + 4], tri[o + 7])
      }
    }
    const top = this.binTop, box = this.xyBox!
    let best = 0
    for (let j = this.iy(y - radius); j <= this.iy(y + radius); j++) {
      for (let i = this.ix(x - radius); i <= this.ix(x + radius); i++) {
        const c = j * this.nx + i
        if (top[c] <= z + best) continue
        for (let k = this.start[c]; k < this.start[c + 1]; k++) {
          const t = this.items[k]
          if (this.stamp[t] === this.epoch) continue
          this.stamp[t] = this.epoch
          if (this.zmax[t] <= z + best) continue
          const b = 4 * t
          const ex = x < box[b] ? box[b] - x : x > box[b + 1] ? x - box[b + 1] : 0
          const ey = y < box[b + 2] ? box[b + 2] - y : y > box[b + 3] ? y - box[b + 3] : 0
          if (ex >= radius || ey >= radius || radius - Math.hypot(ex, ey) <= best) continue
          best = Math.max(best, flatTriangleDip(x, y, z, radius, this.tri, 9 * t))
        }
      }
    }
    return best
  }

  /** Smallest distance from p to any triangle within reach of p (else Infinity). */
  nearest(px: number, py: number, pz: number, reach: number): number {
    if (++this.epoch === 0xffffffff) { this.stamp.fill(0); this.epoch = 1 }
    const i0 = this.ix(px - reach), i1 = this.ix(px + reach), j0 = this.iy(py - reach), j1 = this.iy(py + reach)
    let best = reach * reach
    let hit = false
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = j * this.nx + i
      for (let k = this.start[c]; k < this.start[c + 1]; k++) {
        const t = this.items[k]
        if (this.stamp[t] === this.epoch) continue
        this.stamp[t] = this.epoch
        if (this.zmax[t] < pz - reach) continue
        const d2 = this.zmax[t] <= pz ? pointTriangleDistanceSq(px, py, pz, this.tri, 9 * t)
          : upwardRayTriangleDistanceSq(px, py, pz, this.tri, 9 * t)
        if (d2 < best) { best = d2; hit = true }
      }
    }
    return hit ? Math.sqrt(best) : Infinity
  }
}

/** Maximize min(r - hypot(X,Y), Z) over a triangle in the tool frame.
 * This is the triangle's deepest point inside the cylinder, equivalently the
 * radius/bottom erosion needed to clear it. No drop kernel or linker proof is
 * used. On an edge the maximum is at an endpoint, the radial stationary point,
 * or where radial and axial depths cross (a quadratic). Inside a face the only
 * other candidates are the axis and the uphill radial/axial crossing.
 */
function flatTriangleDip(x: number, y: number, z: number, r: number, tri: ArrayLike<number>, o: number): number {
  const p = [0, 3, 6].map(k => [tri[o + k] - x, tri[o + k + 1] - y, tri[o + k + 2] - z])
  let best = 0
  const take = (a: number, b: number, c: number) => { best = Math.max(best, Math.min(r - Math.hypot(a, b), c)) }
  for (let i = 0; i < 3; i++) {
    const a = p[i], b = p[(i + 1) % 3], dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2]
    take(...a as [number, number, number])
    const at = (t: number) => { if (t > 0 && t < 1) take(a[0] + dx * t, a[1] + dy * t, a[2] + dz * t) }
    const xy2 = dx * dx + dy * dy
    if (xy2 > 0) at(-(a[0] * dx + a[1] * dy) / xy2)
    const h = r - a[2], aa = dz * dz - xy2, bb = -2 * (h * dz + a[0] * dx + a[1] * dy)
    const cc = h * h - a[0] * a[0] - a[1] * a[1]
    // Extra roots from squaring are harmless: every candidate is evaluated on
    // the original min function, and cannot exceed its true maximum.
    if (Math.abs(aa) < 1e-14 * Math.max(1, dz * dz, xy2)) {
      if (bb !== 0) at(-cc / bb)
    } else {
      const disc = bb * bb - 4 * aa * cc
      if (disc >= 0) {
        const q = -.5 * (bb + (bb < 0 ? -1 : 1) * Math.sqrt(disc))
        if (q !== 0) { at(q / aa); at(cc / q) } else at(-bb / (2 * aa))
      }
    }
  }
  const [a, b, c] = p, ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2]
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2], det = ux * vy - uy * vx
  if (det !== 0) {
    const gx = (uz * vy - uy * vz) / det, gy = (ux * vz - uz * vx) / det
    const h = a[2] - gx * a[0] - gy * a[1], slope = Math.hypot(gx, gy)
    const face = (px: number, py: number) => {
      const s = ((px - a[0]) * vy - (py - a[1]) * vx) / det
      const t = (ux * (py - a[1]) - uy * (px - a[0])) / det
      if (s >= 0 && t >= 0 && s + t <= 1) take(px, py, h + gx * px + gy * py)
    }
    face(0, 0)
    const rho = (r - h) / (1 + slope)
    if (slope > 0 && rho > 0 && rho < r) face(gx * rho / slope, gy * rho / slope)
  }
  return best
}

/** Distance from the ball centre's upward axis ray to a triangle. Below the
 * centre it is the usual point distance; above it, the distance to the XY
 * projection of the triangle clipped at centre Z. This retains cutter-side
 * collisions which a sphere-only test would miss above its equator.
 */
function upwardRayTriangleDistanceSq(x:number,y:number,z:number,tri:ArrayLike<number>,o:number):number {
  let best=pointTriangleDistanceSq(x,y,z,tri,o)
  const polygon:number[][]=[]
  for(let k=0;k<3;k++) {
    const a=o+3*k,b=o+3*((k+1)%3),az=tri[a+2],bz=tri[b+2]
    if(az>=z)polygon.push([tri[a],tri[a+1]])
    if((az<z)!==(bz<z)) {
      const t=(z-az)/(bz-az)
      polygon.push([tri[a]+t*(tri[b]-tri[a]),tri[a+1]+t*(tri[b+1]-tri[a+1])])
    }
  }
  let inside=false
  for(let i=0,j=polygon.length-1;i<polygon.length;j=i++) {
    const [ax,ay]=polygon[j],[bx,by]=polygon[i],dx=bx-ax,dy=by-ay,len2=dx*dx+dy*dy
    const t=len2?Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/len2)):0
    best=Math.min(best,(x-ax-t*dx)**2+(y-ay-t*dy)**2)
    if((ay>y)!==(by>y)&&x<ax+(y-ay)*dx/dy)inside=!inside
  }
  return inside?0:best
}

/** Squared distance from p to triangle (a, b, c) stored at tri[o..o+8]
 * (closest-point regions, Ericson, Real-Time Collision Detection 5.1.5). */
export function pointTriangleDistanceSq(px: number, py: number, pz: number, tri: ArrayLike<number>, o = 0): number {
  const ax = tri[o], ay = tri[o + 1], az = tri[o + 2]
  const bx = tri[o + 3], by = tri[o + 4], bz = tri[o + 5]
  const cx = tri[o + 6], cy = tri[o + 7], cz = tri[o + 8]
  const abx = bx - ax, aby = by - ay, abz = bz - az
  const acx = cx - ax, acy = cy - ay, acz = cz - az
  const apx = px - ax, apy = py - ay, apz = pz - az
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz
  const sq = (x: number, y: number, z: number) => (px - x) ** 2 + (py - y) ** 2 + (pz - z) ** 2
  if (d1 <= 0 && d2 <= 0) return sq(ax, ay, az)
  const bpx = px - bx, bpy = py - by, bpz = pz - bz
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz
  if (d3 >= 0 && d4 <= d3) return sq(bx, by, bz)
  const vc = d1 * d4 - d3 * d2
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3)
    return sq(ax + v * abx, ay + v * aby, az + v * abz)
  }
  const cpx = px - cx, cpy = py - cy, cpz = pz - cz
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz
  if (d6 >= 0 && d5 <= d6) return sq(cx, cy, cz)
  const vb = d5 * d2 - d1 * d6
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6)
    return sq(ax + w * acx, ay + w * acy, az + w * acz)
  }
  const va = d3 * d6 - d5 * d4
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6))
    return sq(bx + w * (cx - bx), by + w * (cy - by), bz + w * (cz - bz))
  }
  const denom = 1 / (va + vb + vc)
  const v = vb * denom, w = vc * denom
  return sq(ax + abx * v + acx * w, ay + aby * v + acy * w, az + abz * v + acz * w)
}

/**
 * Exact dip of a ball cutter (radius = diameter / 2, tip at the move point)
 * into the part triangles. stepMm is the sampling interval along every move
 * (the plan's 0.05 mm by default); thresholdMm only gates movesOverThreshold.
 */
export function measureExactBallGouge(part: { positions: ArrayLike<number>; indices: ArrayLike<number> },
  diameter: number, moves: ToolpathMove[], opts: { stepMm?: number; thresholdMm?: number } = {}): ExactGouge {
  const stepMm = opts.stepMm ?? .05, thresholdMm = opts.thresholdMm ?? .05
  if (!(diameter > 0) || !(stepMm > 0)) throw new Error('Exact gouge needs a positive ball diameter and step')
  const r = diameter / 2
  const bins = new TriangleBins(part.positions, part.indices, Math.max(1, r))
  const origins: number[] = []
  const sampled = sampleArcMovesForLinearConsumers(moves, { maxChordMm: stepMm, maxAngleDeg: 2, maxSegmentsPerArc: 65536 }, origins)
  const dipAt = (x: number, y: number, z: number) => {
    const d = bins.nearest(x, y, z + r, r)
    return d === Infinity ? -Infinity : r - d
  }
  let maxGougeMm = 0, worstMove = -1, samples = 0
  let worstAt: ExactGouge['worstAt'] = null
  const perMove = new Map<number, number>()
  for (let i = 1; i < sampled.length; i++) {
    const a = sampled[i - 1], b = sampled[i]
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dy, dz) / stepMm))
    let best = -Infinity, bestK = 0
    // k = 0 is the previous segment's end; it is sampled there.
    for (let k = i === 1 ? 0 : 1; k <= n; k++) {
      const t = k / n, dip = dipAt(a.x + dx * t, a.y + dy * t, a.z + dz * t)
      samples++
      if (dip > best) { best = dip; bestK = k }
    }
    if (best === -Infinity || best < -stepMm) continue
    // Refine between the deepest sample's neighbours (golden section).
    let lo = Math.max(0, bestK - 1) / n, hi = Math.min(n, bestK + 1) / n, bestT = bestK / n
    const g = (Math.sqrt(5) - 1) / 2
    let x1 = hi - g * (hi - lo), x2 = lo + g * (hi - lo)
    const f = (t: number) => dipAt(a.x + dx * t, a.y + dy * t, a.z + dz * t)
    let f1 = f(x1), f2 = f(x2)
    for (let it = 0; it < 24 && hi - lo > 1e-6; it++) {
      if (f1 > f2) { hi = x2; x2 = x1; f2 = f1; x1 = hi - g * (hi - lo); f1 = f(x1) }
      else { lo = x1; x1 = x2; f1 = f2; x2 = lo + g * (hi - lo); f2 = f(x2) }
    }
    for (const [t, v] of [[x1, f1], [x2, f2]]) if (v > best) { best = v; bestT = t }
    const move = origins[i]
    perMove.set(move, Math.max(perMove.get(move) ?? -Infinity, best))
    if (best > maxGougeMm) {
      maxGougeMm = best; worstMove = move
      worstAt = { x: a.x + dx * bestT, y: a.y + dy * bestT, z: a.z + dz * bestT }
    }
  }
  let movesOverThreshold = 0
  for (const v of perMove.values()) if (v > thresholdMm) movesOverThreshold++
  return { maxGougeMm, worstMove, worstAt, movesOverThreshold, thresholdMm, samples, stepMm, method: 'ball-profile-to-triangle' }
}

/** Exact cylinder/triangle dip at each pose; the motion maximum is sampled,
 * not a continuous clearance certificate. Every move, including travel, is
 * sampled at <= 0.05 mm and its deepest station refined locally. Arc stations
 * stay on the actual arc, avoiding chord penetration in a measurement oracle.
 * Like the ball judge, this tests the supplied surface and an unbounded cutting
 * side; it does not prove mesh fidelity, holder clearance, or solid containment.
 */
export function measureExactFlatGouge(part: { positions: ArrayLike<number>; indices: ArrayLike<number> },
  diameter: number, moves: ToolpathMove[], opts: { stepMm?: number; thresholdMm?: number } = {}): ExactGouge {
  const stepMm = opts.stepMm ?? .05, thresholdMm = opts.thresholdMm ?? .01
  if (!Number.isFinite(diameter) || diameter <= 0 || !Number.isFinite(stepMm) || stepMm <= 0 || stepMm > .05)
    throw new Error('Exact flat gouge needs a positive finite diameter and step <= 0.05 mm')
  if (!Number.isFinite(thresholdMm) || thresholdMm < 0) throw new Error('Exact flat gouge needs a nonnegative finite threshold')
  if (moves.some(m => ![m.x, m.y, m.z].every(Number.isFinite))) throw new Error('Exact flat gouge needs finite move positions')
  const r = diameter / 2, bins = new TriangleBins(part.positions, part.indices, Math.max(1, r))
  let maxGougeMm = 0, worstMove = -1, samples = 0, movesOverThreshold = 0
  let worstAt: ExactGouge['worstAt'] = null
  for (let i = 0; i < moves.length; i++) {
    const a = moves[Math.max(0, i - 1)], b = moves[i]
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z
    const arc = i > 0 && pointAlongArcMove(a, b, .5) !== null
    let lengthBound = Math.hypot(dx, dy, dz)
    if (arc) {
      const cx = b.cx!, cy = b.cy!, r0 = Math.hypot(a.x - cx, a.y - cy), r1 = Math.hypot(b.x - cx, b.y - cy)
      const sign = b.type === 'arc_ccw' ? 1 : -1
      let sweep = (sign * (Math.atan2(b.y - cy, b.x - cx) - Math.atan2(a.y - cy, a.x - cx)) + 2 * Math.PI) % (2 * Math.PI)
      if (sweep < 1e-9 && Math.hypot(dx, dy) < 1e-6) sweep = 2 * Math.PI
      lengthBound = Math.max(r0, r1) * sweep + Math.abs(r1 - r0) + Math.abs(dz)
    }
    const at = (t: number) => arc ? pointAlongArcMove(a, b, t)! : { x: a.x + dx * t, y: a.y + dy * t, z: a.z + dz * t }
    const dip = (t: number) => { const p = at(t); samples++; return bins.flatDip(p.x, p.y, p.z, r) }
    const n = Math.max(1, Math.ceil(lengthBound / stepMm))
    let best = 0, bestK = 0, bestT = 0
    for (let k = 0; k <= (i ? n : 0); k++) {
      const value = dip(k / n)
      if (value > best) { best = value; bestK = k; bestT = k / n }
    }
    if (i && best > 0 && lengthBound > 0) {
      let lo = Math.max(0, bestK - 1) / n, hi = Math.min(n, bestK + 1) / n
      const g = (Math.sqrt(5) - 1) / 2
      let t1 = hi - g * (hi - lo), t2 = lo + g * (hi - lo), f1 = dip(t1), f2 = dip(t2)
      for (let j = 0; j < 24; j++) {
        if (f1 > f2) { hi = t2; t2 = t1; f2 = f1; t1 = hi - g * (hi - lo); f1 = dip(t1) }
        else { lo = t1; t1 = t2; f1 = f2; t2 = lo + g * (hi - lo); f2 = dip(t2) }
      }
      for (const [t, value] of [[t1, f1], [t2, f2]]) if (value > best) { best = value; bestT = t }
    }
    if (best > thresholdMm) movesOverThreshold++
    if (best > maxGougeMm) { maxGougeMm = best; worstMove = i; worstAt = at(bestT) }
  }
  return { maxGougeMm, worstMove, worstAt, movesOverThreshold, thresholdMm, samples, stepMm, method: 'flat-cylinder-to-triangle' }
}
