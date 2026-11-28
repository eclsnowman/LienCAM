import { expect, it } from 'vitest'
import { MOVED_RED_HOLDS, movedRedHoldFailures, reportMovedRedHold } from './movedRedHolds'

it('accepts only retained moved-red witnesses and demands retirement on recovery', () => {
  const hold = MOVED_RED_HOLDS['request-3-arrival']
  expect(movedRedHoldFailures(hold, hold.witnesses)).toEqual([])
  expect(movedRedHoldFailures(hold, [])).toEqual(['repaired: retire the P6 P1-105 hold'])
  const extra = [...hold.witnesses, [99, ...hold.witnesses[0].slice(1)]]
  expect(movedRedHoldFailures(hold, extra)[0]).toContain('unheld finding')
  expect(movedRedHoldFailures(hold, [[NaN, ...hold.witnesses[0].slice(1)]]).length).toBeGreaterThan(0)
  expect(() => reportMovedRedHold('not-allocated', [])).toThrow('Unknown moved-red hold')
})
