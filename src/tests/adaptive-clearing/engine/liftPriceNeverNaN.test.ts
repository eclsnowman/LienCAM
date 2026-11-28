// Selector 11-14 (rc1): the lift price is relative (the lift and its cut, less staying down's
// continuation). It may be below zero when the lift skips work staying down must do; it is
// never NaN, an unenterable option always loses, and the 10% "about the same" window
// (spec L1, WO-3471) stays on the ride's side when the price is negative.
import { expect, it } from 'vitest'
import { liftWindowMs, relativeLiftMs } from '../../../lib/cam/adaptiveClearing2d/engine/repositionTime'

it('prices every lift as a number a ride can be compared with, and an unenterable option loses', () => {
  const flight = () => 300
  expect(relativeLiftMs(1000, 400, flight)).toBe(600)
  // gt_fix8, 100 mm/min finish: the lift lands past a 3 mm entry ride -- an honest saving
  expect(relativeLiftMs(11701.9, 12256.1, flight)).toBeCloseTo(-554.2, 1)
  expect(relativeLiftMs(Infinity, 400, flight)).toBe(Infinity) // the lift cannot enter: rides win
  expect(relativeLiftMs(1000, Infinity, flight)).toBe(-Infinity) // staying down cannot enter: the lift wins
  expect(relativeLiftMs(Infinity, Infinity, flight)).toBe(300) // a shared unenterable cut cancels
  expect(relativeLiftMs(Infinity, Infinity, () => NaN)).toBe(Infinity)
  expect(liftWindowMs(1000)).toBe(1000 * 1.1)
  expect(liftWindowMs(-500)).toBeCloseTo(-450, 9)
  expect(liftWindowMs(-500)).toBeGreaterThan(-500) // never tighter than the lift itself
  expect(liftWindowMs(Infinity)).toBe(Infinity)
  expect(Infinity <= liftWindowMs(Infinity) && Infinity < Infinity).toBe(false) // no Infinity tie
})
