import { FINISH_CHORD_BELOW_MM, simplifyFinishPass } from './simplifyFinishPass'

/** WO-1: protect a finishing pass with drops placed where the surface needs
 * them, not one batch of four per grid sample.
 *
 * 1. The pass is thinned in 3D (Douglas-Peucker within `surfaceEpsilon`, no
 *    segment longer than `maxSegmentMm`). Keep the field heights: points
 *    on a steep wall can share XY while supporting different contact heights.
 * 2. Every kept vertex is dropped (exact cutter contact).
 * 3. Each segment drops three interior points (1/4, 1/2, 3/4). Where one sits
 *    more than `liftMm` above the chord, or misses the part, the segment is
 *    split into quarters and checked again, down to `minSegmentMm`; at that
 *    length the interior drops become vertices (as protectFinishPasses does).
 *
 * A miss is a break in the pass, never a fabricated height. This is sampled
 * protection, like protectFinishPasses; the exact gouge check is the proof.
 */
export interface AdaptiveProtectOptions { surfaceEpsilon: number; maxSegmentMm: number; minSegmentMm: number; liftMm: number }

interface Seg { pass: number; ax: number; ay: number; az: number; bx: number; by: number; bz: number; len: number; order: number[] }

export async function adaptiveProtectPasses(
  passes: readonly Float64Array[],
  sample: (xy: Float64Array) => Promise<Float64Array>,
  o: AdaptiveProtectOptions,
): Promise<Float64Array[]> {
  const thinned = passes.map(p => simplifyFinishPass(p, o.surfaceEpsilon, FINISH_CHORD_BELOW_MM, o.maxSegmentMm))
  // Drop every kept vertex in one batch.
  const total = thinned.reduce((n, p) => n + p.length / 3, 0)
  const vxy = new Float64Array(total * 2)
  let k = 0
  for (const p of thinned) for (let i = 0; i < p.length; i += 3) { vxy[k++] = p[i]; vxy[k++] = p[i + 1] }
  const vz = await sample(vxy)
  // Points per pass as (sort key, x, y, z|NaN). Keys order points along the pass.
  const points: { key: number[]; x: number; y: number; z: number }[][] = thinned.map(() => [])
  let pending: Seg[] = []
  k = 0
  thinned.forEach((p, pi) => {
    const n = p.length / 3
    for (let i = 0; i < n; i++, k++) {
      const z = Number.isFinite(vz[k]) ? Math.max(p[3 * i + 2], vz[k]) : NaN
      points[pi].push({ key: [i], x: p[3 * i], y: p[3 * i + 1], z })
      if (i) {
        const a = points[pi][i - 1], b = points[pi][i]
        if (Number.isFinite(a.z) && Number.isFinite(b.z))
          pending.push({ pass: pi, ax: a.x, ay: a.y, az: a.z, bx: b.x, by: b.y, bz: b.z, len: Math.hypot(b.x - a.x, b.y - a.y), order: [i - 1] })
      }
    }
  })
  while (pending.length) {
    const xy = new Float64Array(pending.length * 6)
    pending.forEach((s, i) => { for (let j = 1; j < 4; j++) { xy[6 * i + 2 * (j - 1)] = s.ax + (s.bx - s.ax) * j / 4; xy[6 * i + 2 * (j - 1) + 1] = s.ay + (s.by - s.ay) * j / 4 } })
    const z = await sample(xy)
    const next: Seg[] = []
    pending.forEach((s, i) => {
      let bad = false
      for (let j = 1; j < 4; j++) { const v = z[3 * i + j - 1]; if (!Number.isFinite(v) || v > s.az + (s.bz - s.az) * j / 4 + o.liftMm) bad = true }
      if (!bad) return
      const sub = [{ x: s.ax, y: s.ay, z: s.az }, ...[1, 2, 3].map(j => ({ x: xy[6 * i + 2 * (j - 1)], y: xy[6 * i + 2 * (j - 1) + 1], z: z[3 * i + j - 1] })), { x: s.bx, y: s.by, z: s.bz }]
      for (let j = 1; j < 4; j++) {
        const v = sub[j].z
        // Interior drop below the chord keeps the chord height (as protectFinishPasses).
        const chord = s.az + (s.bz - s.az) * j / 4
        points[s.pass].push({ key: [...s.order, j], x: sub[j].x, y: sub[j].y, z: Number.isFinite(v) ? Math.max(v, chord) : NaN })
      }
      if (s.len / 4 < o.minSegmentMm) return
      for (let j = 0; j < 4; j++) {
        const a = sub[j], b = sub[j + 1]
        if (Number.isFinite(a.z) && Number.isFinite(b.z))
          next.push({ pass: s.pass, ax: a.x, ay: a.y, az: Math.max(a.z, j ? s.az + (s.bz - s.az) * j / 4 : a.z), bx: b.x, by: b.y,
            bz: Math.max(b.z, j < 3 ? s.az + (s.bz - s.az) * (j + 1) / 4 : b.z), len: s.len / 4, order: [...s.order, j] })
      }
    })
    pending = next
  }
  const cmp = (a: number[], b: number[]) => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i]; return a.length - b.length }
  const result: Float64Array[] = []
  for (const list of points) {
    list.sort((a, b) => cmp(a.key, b.key))
    let piece: number[] = []
    const end = () => { if (piece.length >= 6) result.push(Float64Array.from(piece)); piece = [] }
    for (const p of list) { if (!Number.isFinite(p.z)) end(); else piece.push(p.x, p.y, p.z) }
    end()
  }
  return result
}
