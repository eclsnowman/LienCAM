// A loop narrower than two coarse fibers is refined against the true contour (drop = z);
// a larger loop is the slicer's own object, untouched. The feature block's through bore
// is the production case (C3 mirror test, waterline row).
import { describe, expect, it } from 'vitest'
import { refineSmallLoops } from '../../cam3d/strategies/waterline/refineLoops'
import type { CutterHandle, GeometryKernel, MeshHandle } from '../../cam3d/kernel/types'

const SAMPLING = { sampling: 0.5, minSampling: 0.025 }
const R = 0.167 // the bore-mouth contour at z 18
/** Drop height of a cone dimple: the cutter lands at z 18 on the circle of radius R, higher outside. */
function kernel(calls: { n: number }): GeometryKernel {
  return {
    async dropPoints(_m: MeshHandle, _c: CutterHandle, xy: Float64Array) {
      calls.n++
      const out = new Float64Array(xy.length / 2)
      for (let i = 0; i < out.length; i++) out[i] = 18 + (Math.hypot(xy[2 * i], xy[2 * i + 1]) - R)
      return out
    },
  } as unknown as GeometryKernel
}
const circle = (r: number, n: number, phase = 0) => {
  const ring = new Float64Array(2 * n)
  for (let i = 0; i < n; i++) { const a = phase + (2 * Math.PI * i) / n; ring[2 * i] = r * Math.cos(a); ring[2 * i + 1] = r * Math.sin(a) }
  return ring
}
/** Largest distance from a chord midpoint to the circle (sagitta), mm. */
function worstSagitta(ring: Float64Array): number {
  let worst = 0
  const n = ring.length / 2
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    worst = Math.max(worst, R - Math.hypot((ring[2 * i] + ring[2 * j]) / 2, (ring[2 * i + 1] + ring[2 * j + 1]) / 2))
  }
  return worst
}
const run = (loops: Float64Array[], calls = { n: 0 }) => refineSmallLoops({
  kernel: kernel(calls), mesh: {} as MeshHandle, cutter: {} as CutterHandle, loops, z: 18, zSeed: 40, sampling: SAMPLING,
})

describe('waterline: small slicer loops are refined against the contour', () => {
  it('a 0.33 mm loop sampled as a square comes back within the floor sampling of the contour', async () => {
    const square = circle(R, 4, 0.3)
    expect(worstSagitta(square)).toBeGreaterThan(SAMPLING.minSampling)
    const [refined] = await run([square])
    expect(refined.length).toBeGreaterThan(square.length)
    expect(worstSagitta(refined)).toBeLessThanOrEqual(SAMPLING.minSampling + 1e-9)
    // Every point is on the contour, and the slicer's own points are kept in order.
    for (let i = 0; i < refined.length; i += 2) expect(Math.abs(Math.hypot(refined[i], refined[i + 1]) - R)).toBeLessThan(1e-6)
    for (let i = 0, q = 0; i < 4; i++) {
      while (refined[q] !== square[2 * i] || refined[q + 1] !== square[2 * i + 1]) q += 2
      expect(q).toBeLessThan(refined.length)
    }
  })
  it('the same contour reaches the same tolerance from either phase of the slicer samples (mirror)', async () => {
    const [a] = await run([circle(R, 4, 0.3)])
    const [b] = await run([circle(R, 5, Math.PI - 0.3)])
    expect(worstSagitta(a)).toBeLessThanOrEqual(SAMPLING.minSampling + 1e-9)
    expect(worstSagitta(b)).toBeLessThanOrEqual(SAMPLING.minSampling + 1e-9)
  })
  it('a loop two coarse fibers across or larger is returned as the same object with no probe', async () => {
    const big = circle(1, 8)
    const calls = { n: 0 }
    const out = await run([big], calls)
    expect(out[0]).toBe(big)
    expect(calls.n).toBe(0)
  })
})
