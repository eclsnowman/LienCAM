import { describe, expect, it } from 'vitest'
import { isOutAndBackDetour, rideMetric, rideSample } from '../fixtures/WO-2787/detourDetector.js'

const ride = { type: 'loopback', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 5, y: 10 }] }
const cut = { type: 'cut', points: [{ x: 4, y: 10 }, { x: 5, y: 10 }] }

describe('Owner 2026-11-08 C10a: detour classification follows the emitted join', () => {
  it('does not jump across the curved lead to invent a reversal at a later cut', () => {
    const lead = { type: 'lead', points: [{ x: 5, y: 10 }, { x: 4, y: 10 }, { x: 3, y: 9 }, { x: 4, y: 10 }] }
    const sample = rideSample([ride, lead, cut], 0)
    expect(isOutAndBackDetour(rideMetric(sample))).toBe(false)
    expect(sample.nextCutHead).toEqual(cut.points)
    expect(sample.points).toEqual([...ride.points, ...lead.points])
  })

  it('still detects the same return when it actually reverses into the cut', () => {
    expect(isOutAndBackDetour(rideMetric(rideSample([ride, cut], 0)))).toBe(true)
  })

  it('still detects a reversal at the cut after a fed lead', () => {
    const lead = { type: 'lead', points: [{ x: 5, y: 10 }, { x: 4, y: 10 }] }
    const reversal = { type: 'cut', points: [{ x: 4, y: 10 }, { x: 5, y: 10 }] }
    expect(isOutAndBackDetour(rideMetric(rideSample([ride, lead, reversal], 0)))).toBe(true)
  })
})
