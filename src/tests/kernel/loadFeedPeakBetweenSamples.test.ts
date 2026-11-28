// T7 M02 (medallion 3D Rough 2, Architect 11-18): the load pass read engagement only at its sample points, one per
// sample step from each move's start, so a short peak between two samples was missed: a lead-in arc whose samples read
// 2.33 and 2.38 mm against a 2.40 mm stepover held its full feed through a 2.69 mm (T7: 3.0 mm) bite. A step whose
// either end is near the normal width is now re-read at its midpoint.
import { describe, expect, it } from 'vitest'
import { scaleFeedsToLoad, type LoadProbe } from '../../kernel/estimators/loadFeed'
import type { ToolpathMove } from '../../types'

const NORMAL = 2.4, FEED = 800, DIA = 6, SAMPLE = 0.25

/** A near-limit cut (2.3 mm, 0.96 x the stepover) with an optional narrow peak between the samples at 0.5 and 0.75. */
const probeWith = (peak: number): LoadProbe => ({
  measure: (x) => (x > 0.58 && x < 0.67 ? peak : 2.3),
  remove: () => {},
})

const run = (probe: LoadProbe) => scaleFeedsToLoad([
  { type: 'rapid', x: 0, y: 0, z: 0 },
  { type: 'feed', x: 1, y: 0, z: 0, feed: FEED, role: 'lead_in' },
] as ToolpathMove[], probe, { normalWidthMm: NORMAL, cutFeedMmMin: FEED, toolDiameterMm: DIA, sampleMm: SAMPLE })

describe('load pass: a peak between two samples', () => {
  it('slows a lead-in whose bite peaks above the stepover between its samples', () => {
    const { moves, stats } = run(probeWith(3.0))
    expect(stats.maxWidthRatio).toBeCloseTo(3.0 / NORMAL, 6)
    expect(Math.min(...moves.slice(1).map(m => m.feed ?? FEED))).toBeLessThan(FEED)
  })

  it('leaves a cut that stays within the stepover at its own feed', () => {
    const { moves, stats } = run(probeWith(2.3))
    expect(stats.maxWidthRatio).toBeLessThanOrEqual(1)
    expect(moves.slice(1).every(m => m.feed === FEED)).toBe(true)
  })
})
