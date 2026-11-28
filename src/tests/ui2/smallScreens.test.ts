// Small screens (Owner 11-11, card: "I do not want the combined tab unless the users super low res
// requires it. Only do it if required to avoid scroll bars."). Only a window under 800 screen px
// tall may combine panels, and only the lowest ones a column measures would scroll; the owner's
// 1680 x 979 is untouched.
import { describe, expect, it } from 'vitest'
import { controlMetrics } from '../../ui2/control/layout'
import { adjustedNeeds, nextTightLevel, stackAtLevel } from '../../ui2/control/columnTight'

describe('small screens', () => {
  it('panels share tabs only where a column would scroll, and only on a short window', () => {
    expect(controlMetrics(1366, 768, 0.8)).toMatchObject({ stack: 'none', fitStack: true })
    expect(controlMetrics(1680, 979, 1)).toMatchObject({ stack: 'none', fitStack: false })
    expect(stackAtLevel(['overrides', 'spindle', 'macros'], 1)).toEqual(['spindle', 'macros'])
    const needs = [{ need: 900, open: 500 }, { need: 700, open: 300 }]
    expect(nextTightLevel(1, adjustedNeeds(needs, 300), 781, 2)).toBe(0)
  })
})
