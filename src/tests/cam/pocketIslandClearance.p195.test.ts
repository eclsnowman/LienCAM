import { expect, it } from 'vitest'
import { protectIslandAllowance } from '../../lib/cam/pocketLinking'

it('certifies finite segments and arcs at the allowance boundary without a sampling cutoff', () => {
  const island = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]
  const check = protectIslandAllowance([island], 3.5)!
  // Only one nanometre beyond the 3.495 mm limit: recursive proof used to
  // reject this safe line and the quarter circle around the island corner.
  const r = 3.495001
  expect(check({ x: 0, y: -3.495 }, { x: 10, y: -3.495 })).toBe(true)
  expect(check({ x: 0, y: -r }, { x: 10, y: -r })).toBe(true)
  expect(check({ x: -r, y: 0 }, { x: 0, y: -r }, { cx: 0, cy: 0, cw: false })).toBe(true)
  expect(check({ x: 0, y: -r }, { x: -r, y: 0 }, { cx: 0, cy: 0, cw: true })).toBe(true)
  // Clear endpoints alone cannot certify a crossing line, an inward-bowing
  // arc (interior normal minimum), or a full circle too close to a corner.
  expect(check({ x: -5, y: 5 }, { x: 15, y: 5 })).toBe(false)
  expect(check({ x: 5, y: 5 }, { x: 6, y: 5 })).toBe(false)
  expect(check({ x: -5, y: -5 }, { x: 15, y: -5 }, { cx: 5, cy: -5, cw: true })).toBe(false)
  expect(check({ x: -5, y: 5 }, { x: -5, y: 5 }, { cx: 5, cy: 5, cw: false })).toBe(false)
})
