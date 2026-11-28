// Owner 2026-11-10 8:55 PM CT: say install; omit tightening instructions.
import { describe, expect, it } from 'vitest'
import { clampHoldText, toolChangeHoldText } from '../../lib/machine/holdCardText'

// Owner 2026-11-10, card #763: concise wording preserves the machine facts.
describe('hold instructions', () => {
  it('keeps the tool and resume action without a no-setter note when a setter exists', () => {
    expect(toolChangeHoldText(2, true, true)).toBe('Install T2. Continue measures it and resumes.')
  })
  it('explains measuring here only without a setter, and preserves manual RPM and direction', () => {
    expect(toolChangeHoldText(19, false, true, { rpm: 12000, direction: 'ccw' }))
      .toBe('Install T19. Continue measures here (no setter) and resumes.\nStart spindle: 12000 RPM CCW.')
  })
  it('describes the idle MDI action without promising a program resume', () => {
    expect(toolChangeHoldText(null, true, false)).toBe('Install the next tool. Continue measures it and applies its length.')
  })
  it('keeps the park name, clamps and material zero in two lines', () => {
    expect(clampHoldText('Park 1')).toBe('Fix the clamps; do not move the material or its zero.\nParked at "Park 1".')
  })
})
