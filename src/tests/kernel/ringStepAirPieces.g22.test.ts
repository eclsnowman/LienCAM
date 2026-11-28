// G22 (P4-3, TOOLPATH-SPEC LK9): a ring-step bridge that bites stock only near its ends flies
// its proved open-air middle at the fast traverse feed; a stretch under 2 mm keeps the cut feed.
import { describe, expect, it } from 'vitest'
import { ringStepAirPieces, STEADY_FEED_RUN_MM } from '../../kernel/linking/pocketLinker'
import type { LinearSweep } from '../../kernel/linking/runtime'

const piece = (x0: number, x1: number): LinearSweep => ({ x0, y0: 0, z0: -2, x1, y1: 0, z1: -2 })
/** A bridge of 0.25 mm pieces along X from 0 to `length`; stock stands where x < bite0 or x > bite1. */
const bridge = (length: number) => Array.from({ length: Math.round(length / .25) }, (_, k) => piece(k * .25, (k + 1) * .25))
const airBetween = (bite0: number, bite1: number) => (run: readonly LinearSweep[]) =>
  run.every(s => Math.min(s.x0, s.x1) >= bite0 && Math.max(s.x0, s.x1) <= bite1)

describe('ring-step bridge feeds (G22)', () => {
  it('a wholly proved bridge flies end to end', () => {
    expect(ringStepAirPieces(bridge(10), true).every(Boolean)).toBe(true)
  })

  it('no open-air proof (crossings off): every piece keeps the cutting feed', () => {
    expect(ringStepAirPieces(bridge(10), false).some(Boolean)).toBe(false)
  })

  it('a bridge that bites at both ends flies only its proved middle', () => {
    const sweeps = bridge(27), flies = ringStepAirPieces(sweeps, false, airBetween(1, 26))
    const flown = sweeps.filter((_, k) => flies[k])
    expect(Math.min(...flown.map(s => s.x0))).toBeGreaterThanOrEqual(1)
    expect(Math.max(...flown.map(s => s.x1))).toBeLessThanOrEqual(26)
    // The ends that bite keep the cutting feed.
    expect(flies[0]).toBe(false)
    expect(flies.at(-1)).toBe(false)
    expect(flown.reduce((s, q) => s + q.x1 - q.x0, 0)).toBeCloseTo(25, 6)
  })

  it('LK9: an open-air stretch shorter than 2 mm keeps the cutting feed', () => {
    expect(STEADY_FEED_RUN_MM).toBe(2)
    expect(ringStepAirPieces(bridge(6), false, airBetween(2, 3.75)).some(Boolean)).toBe(false)
    expect(ringStepAirPieces(bridge(6), false, airBetween(2, 4)).filter(Boolean).length).toBe(8)
  })

  it('a run whose pieces pass alone but not together (workholding over the stretch) keeps the cutting feed', () => {
    const proved = (run: readonly LinearSweep[]) => run.length === 1
    expect(ringStepAirPieces(bridge(10), false, proved).some(Boolean)).toBe(false)
  })
})
