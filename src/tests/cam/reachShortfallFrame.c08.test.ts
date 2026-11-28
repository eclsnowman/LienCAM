// C-08 (11-03 workflow review): "Stopped short" only when the depth asked was not reached, and
// said in the operation's own WCS. The store-level proof (real worker, origin moved) is in
// src/tests/store/toolReachFromTheApp.wo1571.test.ts.
import { describe, expect, it } from 'vitest'
import { isDepthShort, reachShortfallInWcs, REACH_DEPTH_TOLERANCE_MM } from '../../lib/cam/reachShortfallFrame'
import { reachShortfallMessage } from '../../components/cam/ReachShortfallNotice'

describe('C-08: the reach shortfall the operation shows', () => {
  it('moves into the WCS by the work origin Z (the review plate: world 11.25 of 11 with the origin at 19)', () => {
    expect(reachShortfallInWcs({ reachedZ: 11.25, askedZ: 11, uncutMm: 5448.1 }, 19)).toEqual({ reachedZ: -7.75, askedZ: -8, uncutMm: 5448.1 })
    const same = { reachedZ: 2, askedZ: 2, uncutMm: 4 }
    expect(reachShortfallInWcs(same, 0)).toBe(same)
  })

  it('is short only above the asked depth by more than the tolerance', () => {
    expect(isDepthShort({ reachedZ: -7.75, askedZ: -8, uncutMm: 1 })).toBe(true)
    expect(isDepthShort({ reachedZ: -3, askedZ: -3, uncutMm: 4 })).toBe(false)
    expect(isDepthShort({ reachedZ: -3 + REACH_DEPTH_TOLERANCE_MM / 2, askedZ: -3, uncutMm: 4 })).toBe(false)
  })

  it('says Stopped short with the depths when short, else one plain line about the path left uncut', () => {
    expect(reachShortfallMessage({ reachedZ: -7.75, askedZ: -8, uncutMm: 5448.1 })).toBe(
      'Stopped short: reached Z -7.75 of Z -8 asked - 5448.1 mm of cutting path left uncut; a tool with a longer reach cuts the rest.')
    expect(reachShortfallMessage({ reachedZ: -3, askedZ: -3, uncutMm: 4 })).toBe('4.0 mm of path left uncut where the tool would rub.')
  })
})
