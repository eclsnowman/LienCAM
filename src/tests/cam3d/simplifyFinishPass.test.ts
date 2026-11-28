import { expect, it } from 'vitest'
import { simplifyFinishPass } from '../../cam3d/strategies/simplifyFinishPass'

// WO-1: thinning removes points only, and every original sample stays within
// epsilon of the thinned path.
it('thins a dense pass within epsilon using only original points', () => {
  const pts = Array.from({ length: 4001 }, (_, i) => [i * .01, Math.sin(i * .01) * 3, Math.cos(i * .007)])
  const eps = .02, thin = simplifyFinishPass(Float64Array.from(pts.flat()), eps)
  const tp = Array.from({ length: thin.length / 3 }, (_, i) => [thin[3 * i], thin[3 * i + 1], thin[3 * i + 2]])
  const original = new Set(pts.map(p => p.join(',')))
  expect(tp.every(p => original.has(p.join(',')))).toBe(true)
  expect(tp.length).toBeLessThan(pts.length / 2)
  const segDist = (p: number[], a: number[], b: number[]) => {
    const d = b.map((v, k) => v - a[k]), l2 = d.reduce((n, v) => n + v * v, 0)
    const t = l2 ? Math.max(0, Math.min(1, p.reduce((n, v, k) => n + (v - a[k]) * d[k], 0) / l2)) : 0
    return Math.hypot(...p.map((v, k) => v - a[k] - t * d[k]))
  }
  for (const p of pts) {
    let best = Infinity
    for (let i = 1; i < tp.length; i++) best = Math.min(best, segDist(p, tp[i - 1], tp[i]))
    expect(best).toBeLessThanOrEqual(eps + 1e-12)
  }
})

// WO-1: a pass that climbs onto a plateau and down off it (every chord
// between the low ends sits below the plateau) still collapses the plateau to
// its two ends.
it('keeps a plateau to its ends between a climb and a descent', () => {
  const pts: number[] = []
  for (let i = 0; i <= 8; i++) pts.push(i * .1, 0, 4 - (8 - i) ** 2 * .04)
  for (let x = 1; x <= 30; x++) pts.push(x, 0, 4)
  for (let i = 8; i >= 0; i--) pts.push(31 - i * .1, 0, 4 - (8 - i) ** 2 * .04)
  const thin = simplifyFinishPass(Float64Array.from(pts), .025)
  expect(Array.from(thin.filter((_, i) => i % 3 === 2)).filter(z => z === 4).length).toBe(2)
})

// WO-1 waterline: a level loop thins in XY, but a chord may cut toward the
// material (inside this CCW boss, material on the left) by at most 0.005 mm.
it('thins a level loop one-sided against the material', async () => {
  const { simplifyLevelPass } = await import('../../cam3d/strategies/simplifyLevelPass')
  const n = 2000, xy = new Float64Array(2 * n)
  for (let i = 0; i < n; i++) { xy[2 * i] = 10 * Math.cos(2 * Math.PI * i / n); xy[2 * i + 1] = 10 * Math.sin(2 * Math.PI * i / n) }
  const thin = simplifyLevelPass(xy, true, .025, false)
  const m = thin.length / 2
  expect(m).toBeLessThan(n / 10)
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m, mx = (thin[2 * i] + thin[2 * j]) / 2, my = (thin[2 * i + 1] + thin[2 * j + 1]) / 2
    expect(10 - Math.hypot(mx, my)).toBeLessThanOrEqual(.005 + 1e-9)
  }
})
