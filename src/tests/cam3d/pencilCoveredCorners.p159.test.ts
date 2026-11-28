// P1-59: a short Pencil piece that a longer pass already cuts is not cut again from the air.
// #1580 left H-pocket's eight 0.6 mm corner pieces as passes of their own: 9 retracts, 320 mm rapid.
import { describe, expect, it } from 'vitest'
import { dropCoveredShortPasses } from '../../cam3d/strategies/pencil/coveredShortPasses'
import { planChains } from '../benchmark/chainRunner'
import { chainsForTier } from '../benchmark/registry'
import { pathMetrics } from '../benchmark/metrics'

// The wall-floor loop's corner at (39, 11), as traced, and the corner piece the snap split off it.
const loop = new Float64Array([
  30, 11, 4, 38.9, 11, 4, 38.95, 11, 4, 39, 11, 4, 39, 11.05, 4, 39, 11.1, 4, 39, 20, 4,
])
const corner = new Float64Array([
  38.55, 11, 4, 38.9, 11, 4, 38.95, 11, 4, 38.967, 11.033, 4, 38.983, 11.067, 4, 39, 11.1, 4, 39, 11.25, 4,
])

describe('P1-59 covered short Pencil pieces', () => {
  it('drops a corner piece no longer than the cutter that the loop already cuts within tolerance', () => {
    expect(dropCoveredShortPasses([loop, corner], 2, 0.05)).toEqual([loop])
  })

  it('keeps a short piece that leaves the loop by more than the tolerance', () => {
    const off = corner.slice()
    off[9] = 38.8; off[10] = 11.2 // one sample 0.2 mm off the loop's corner
    expect(dropCoveredShortPasses([loop, off], 2, 0.05)).toEqual([loop, off])
  })

  it('keeps a piece at another height, a piece longer than the limit, and a piece with a missing height', () => {
    const higher = corner.map((v, i) => (i % 3 === 2 ? v + 0.5 : v))
    expect(dropCoveredShortPasses([loop, higher], 2, 0.05)).toHaveLength(2)
    expect(dropCoveredShortPasses([loop, corner], 0.5, 0.05)).toHaveLength(2)
    const hole = corner.slice()
    hole[5] = NaN
    expect(dropCoveredShortPasses([loop, hole], 2, 0.05)).toHaveLength(2)
  })

  it('never drops a longer pass, so whatever covers a dropped piece is still cut', () => {
    const shortOnly = [corner, corner.slice()]
    expect(dropCoveredShortPasses(shortOnly, 2, 0.05)).toHaveLength(2)
    expect(dropCoveredShortPasses([loop, loop.slice()], 2, 0.05)).toHaveLength(2)
  })

  it('H-pocket Pencil (benchmark/full) is back to 2 or fewer retracts and no more rapid than before #1580', async () => {
    const chain = chainsForTier('full').find(c => c.id === 'engagement-pocket-rest-pencil')!
    const [planned] = await planChains([chain])
    const moves = planned.steps.find(s => s.stepId === 'pencil-2-ball')!.moves
    // Before #1580: 2 retracts, 51.3 mm rapid. #1580: 9 and 319.7 mm.
    const metrics = pathMetrics(moves)
    expect(metrics.retracts).toBeLessThanOrEqual(2)
    expect(metrics.rapidDistanceMm).toBeLessThanOrEqual(51.3)
  }, 600_000)
})
