// F2 (TOOLPATH-CORE seam 4 Fit, lever 1): the finishing fit thins a finish's cut runs within half the tolerance and
// bounds every kept chord's cut-in at FINISH_FIT_SHARE x tolerance, checked against the SURFACE (the op's own
// probe), not against the samples. Analytic surfaces with an exact probe: every kept chord is judged at 1000 points.
import { describe, expect, it } from 'vitest'
import { FINISH_FIT_SHARE, fitFinishFeedRuns } from '../../cam3d/rough/smoothPath'
import { FINISH_CHORD_BELOW_MM, SIMPLIFY_SHARE_OF_TOLERANCE, thinIrFeedRuns } from '../../cam3d/strategies/simplifyFinishPass'

type M = { t: 'feed' | 'rapid'; x: number; y: number; z: number; f?: number; role?: string }
const TOL = 0.05

/** A convex dome row: the ball-tip height of a sphere of radius 20 seen along y = 0. */
const dome = (x: number) => Math.sqrt(Math.max(0, 400 - x * x)) - 17
/** A 3 mm ball dropped onto a 2 mm ramp step (50 degrees, sharp concave and convex kinks): the exact tip height,
 * max over the profile of part(u) - r + sqrt(r^2 - (u - x)^2), on a 0.0005 mm profile grid (probe and judge agree). */
const stepPart = (u: number) => Math.min(2, Math.max(0, u * Math.tan(50 * Math.PI / 180)))
const step = (x: number) => {
  let z = -Infinity
  for (let u = x - 1.5; u <= x + 1.5; u += 0.0005) z = Math.max(z, stepPart(u) - 1.5 + Math.sqrt(Math.max(0, 2.25 - (u - x) * (u - x))))
  return z
}

function row(surface: (x: number) => number, x0: number, x1: number, dx: number, y = 0): M[] {
  const out: M[] = [{ t: 'rapid', x: x0, y, z: 10 }, { t: 'feed', x: x0, y, z: surface(x0), f: 800, role: 'plunge' }]
  for (let x = x0 + dx; x <= x1 + 1e-9; x += dx) out.push({ t: 'feed', x, y, z: surface(x), f: 1000, role: 'cut' })
  return out
}
const probe = (surface: (x: number) => number) => async (xy: Float64Array) => {
  const z = new Float64Array(xy.length / 2)
  for (let i = 0; i < z.length; i++) z[i] = surface(xy[2 * i])
  return z
}
/** Worst cut-in (surface above chord) over every consecutive pair of kept cut points, judged at 1000 probes each. */
function worstCutIn(moves: readonly M[], surface: (x: number) => number): number {
  let worst = -Infinity
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    if (b.role !== 'cut') continue
    for (let q = 1; q < 1000; q++) {
      const t = q / 1000, x = a.x + t * (b.x - a.x)
      worst = Math.max(worst, surface(x) - (a.z + t * (b.z - a.z)))
    }
  }
  return worst
}

describe('F2 finishing fit (Fit service)', () => {
  for (const [name, surface, x0, x1] of [['convex dome', dome, -9, 9], ['ball over a step', step, -5, 4]] as const) {
    it(`${name}: every kept chord stays within FINISH_FIT_SHARE x tolerance of the surface`, async () => {
      const input = row(surface, x0, x1, 0.05)
      const fitted = await fitFinishFeedRuns(input, TOL, probe(surface))
      expect(worstCutIn(fitted, surface)).toBeLessThanOrEqual(FINISH_FIT_SHARE * TOL + 1e-9)
      // Every kept point is an original input move (nothing is moved off the surface).
      const originals = new Set(input)
      for (const m of fitted) expect(originals.has(m)).toBe(true)
      // Order is kept and the ends are kept.
      const index = fitted.map(m => input.indexOf(m))
      for (let i = 1; i < index.length; i++) expect(index[i]).toBeGreaterThan(index[i - 1])
      expect(fitted.at(-1)).toBe(input.at(-1))
      // Fewer points than the old one-sided 0.005 mm cut-in bound kept.
      const old = thinIrFeedRuns(input, TOL * SIMPLIFY_SHARE_OF_TOLERANCE)
      expect(worstCutIn(old, surface)).toBeLessThanOrEqual(FINISH_CHORD_BELOW_MM + 1e-6)
      expect(fitted.length).toBeLessThan(old.length)
    })
  }

  it('checks the surface, not the samples: a dip between samples brings a sample back', async () => {
    // Samples 0.5 mm apart on a flat row; the true surface has a narrow 0.2 mm bump between two samples that the
    // samples alone never see. Judged only on the samples, the whole row would thin to one chord.
    const bump = (x: number) => Math.abs(x - 2.25) < 0.1 ? 0.2 : 0
    const input = row(() => 0, 0, 5, 0.5)
    const fitted = await fitFinishFeedRuns(input, TOL, probe(bump))
    const blind = await fitFinishFeedRuns(input, TOL, async xy => new Float64Array(xy.length / 2))
    expect(blind.filter(m => m.role === 'cut').length).toBe(1)
    expect(fitted.filter(m => m.role === 'cut').length).toBeGreaterThan(1)
    // The kept points bracket the bump.
    const xs = fitted.filter(m => m.role === 'cut').map(m => m.x)
    expect(xs).toContain(2)
    expect(xs).toContain(2.5)
  })

  it('a probe that judges nothing (-Infinity) never brings a sample back', async () => {
    const input = row(dome, -9, 9, 0.05)
    const unjudged = await fitFinishFeedRuns(input, TOL, async xy => new Float64Array(xy.length / 2).fill(-Infinity))
    const judged = await fitFinishFeedRuns(input, TOL, probe(dome))
    expect(unjudged.length).toBeLessThanOrEqual(judged.length)
  })

  it('never touches links, plunges, rapids, arcs or certified link geometry', async () => {
    const a = row(dome, -9, -1, 0.05), b = row(dome, 1, 9, 0.05, 2)
    const link: M[] = [
      { t: 'feed', x: -1, y: 0.5, z: dome(-1), f: 1000, role: 'link' },
      { t: 'feed', x: 0, y: 1, z: dome(0), f: 1000, role: 'link' },
      { t: 'feed', x: 1, y: 1.5, z: dome(1), f: 1000, role: 'link' },
    ]
    const certified = [
      { t: 'feed' as const, x: 9, y: 2.5, z: dome(9), f: 1000, role: 'cut', preserveLinkGeometry: true as const },
      { t: 'feed' as const, x: 9, y: 2.6, z: dome(9), f: 1000, role: 'cut', preserveLinkGeometry: true as const },
      { t: 'feed' as const, x: 9, y: 2.7, z: dome(9), f: 1000, role: 'cut', preserveLinkGeometry: true as const },
    ]
    const arc = { t: 'arc_cw' as 'feed', x: 9, y: 3, z: dome(9), f: 1000, role: 'cut' }
    const input: M[] = [...a, ...link, ...b, ...certified, arc]
    const fitted = await fitFinishFeedRuns(input, TOL, probe(dome))
    for (const m of [...link, ...certified, arc, ...input.filter(m => m.t === 'rapid' || m.role === 'plunge')]) expect(fitted).toContain(m)
  })

  it('drops a chord traced twice in a row (P -> Q -> P -> Q), keeps a single out-and-back and every point reached', async () => {
    // Plate-NEMA17 pencil at the centre bore dithers on its grid: A -> B -> A -> B. The second pass sweeps nothing new.
    const flat = () => 0
    const p = (x: number, y: number): M => ({ t: 'feed', x, y, z: 0, f: 1000, role: 'cut' })
    const S = p(0, 0), A = p(0, 2), B = p(2, 2), C = p(2, 0), D = p(4, 0), E = p(4, 3), F = p(6, 3), G = p(4, 5)
    const input: M[] = [{ t: 'rapid', x: 0, y: 0, z: 5 }, S, A, B, { ...A }, { ...B }, C, D, { ...C }, { ...D }, E, F, { ...E }, G]
    const fitted = await fitFinishFeedRuns(input, TOL, probe(flat))
    const key = (m: M) => `${m.x},${m.y},${m.z}`
    expect(fitted.map(key)).toEqual([input[0], S, A, B, C, D, E, F, E, G].map(key))
    expect(new Set(fitted.map(key))).toEqual(new Set(input.map(key)))
  })

  it('leaves a run of one move and an empty program alone', async () => {
    expect(await fitFinishFeedRuns([], TOL, probe(dome))).toEqual([])
    const one: M[] = [{ t: 'rapid', x: 0, y: 0, z: 5 }, { t: 'feed', x: 1, y: 0, z: 0, f: 1000, role: 'cut' }]
    expect(await fitFinishFeedRuns(one, TOL, probe(dome))).toEqual(one)
  })
})
