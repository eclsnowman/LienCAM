// P1-T2 (Architect 11-12, M02): a short slow run the load pass cuts, slower than both sides,
// must not rise to the faster feed when that feed would overload it. It holds its slow feed on
// into the next run instead, so the run is at least 2 mm long: no F change on a run under 2 mm,
// and the load stays at the normal cut. Medallion 3D Rough 2: the finishing ride along the box
// edge ends in an acute corner region, and only its last 0.5 mm reads 4 to 5 mm wide.
import { describe, expect, it } from 'vitest'
import { LOAD_FEED_FLOOR, LOAD_FEED_MIN_RUN_MM, scaleFeedsToLoad, type LoadProbe } from '../../kernel/estimators/loadFeed'
import type { ToolpathMove } from '../../types'

const NORMAL = 2, FEED = 1000, DIA = 1

// A light cut (half the normal width) with a short strip at the end of the first move: 5 mm
// wide, 2.5 x the normal cut. The cut around the strip is real material, so the hold lands in
// a cut; spec FD3 forbids holding a slow feed into air (zero engagement).
const probe: LoadProbe = {
  measure: (x) => (x > 9.5 && x <= 10 ? 5 : 1),
  remove: () => {},
}

function runs(moves: ToolpathMove[]) {
  const out: { feed: number; length: number }[] = []
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    if (b.type === 'rapid' || b.feed === undefined) continue
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
    const last = out[out.length - 1]
    if (last && last.feed === b.feed) last.length += length
    else out.push({ feed: b.feed, length })
  }
  return out
}

describe('load pass: short slow run under the 2 mm rule', () => {
  it('holds the slow feed for 2 mm instead of rising into an overload', () => {
    const moves: ToolpathMove[] = [
      { type: 'rapid', x: 0, y: 0, z: 0 },
      { type: 'feed', x: 10, y: 0, z: 0, feed: FEED, role: 'cut' },
      { type: 'feed', x: 20, y: 0, z: 0, feed: FEED, role: 'cut' },
    ]
    const { moves: after } = scaleFeedsToLoad(moves, probe, {
      normalWidthMm: NORMAL, cutFeedMmMin: FEED, toolDiameterMm: DIA, sampleMm: 0.25,
    })
    const r = runs(after)
    // Full feed, one slow run, full feed: one F change down and one back up.
    expect(r.map(x => x.feed)).toEqual([FEED, FEED / 2, FEED])
    expect(r[1].length).toBeGreaterThanOrEqual(LOAD_FEED_MIN_RUN_MM)
    // The slow run starts in the strip (one probe sample in), and the path is unchanged.
    const firstSlow = after.findIndex(m => m.feed === FEED / 2)
    expect(after[firstSlow - 1].x).toBeGreaterThanOrEqual(9.5)
    expect(after[firstSlow - 1].x).toBeLessThan(10)
    expect(after[after.length - 1]).toMatchObject({ x: 20, y: 0, z: 0 })
    for (const m of after) expect(m.y).toBe(0)
  })
})

// Owner 11-13 (sharp inside tips): the last stretch into a tip narrower than the cutter is slowed
// to fit, below the floor, only over the last 2 mm. Medallion 3D Rough 2: a 6 mm cutter reads
// 5.7 mm wide over the last millimetre into a 26 degree corner, then the path turns back out.
describe('load pass: sharp inside tip', () => {
  const TIP_DIA = 6, TIP_NORMAL = 2.4
  const tipProbe: LoadProbe = {
    // Wide only on the way in: the way back out runs along cut wall.
    measure: (x, _y, _z, dx) => (dx > 0 && x > 9 ? 5.7 : 1),
    remove: () => {},
  }
  // Architect 11-14 (FD1): the tip feed is clamped at the floor; a tip that needs less is a path fix.
  it('holds the last 2 mm into the tip at the floor, never below it', () => {
    const moves: ToolpathMove[] = [
      { type: 'rapid', x: 0, y: 0, z: 0 },
      { type: 'feed', x: 10, y: 0, z: 0, feed: FEED, role: 'cut' },
      { type: 'feed', x: 0, y: 1, z: 0, feed: FEED, role: 'cut' },
    ]
    const { moves: after, stats } = scaleFeedsToLoad(moves, tipProbe, {
      normalWidthMm: TIP_NORMAL, cutFeedMmMin: FEED, toolDiameterMm: TIP_DIA, sampleMm: 0.25,
    })
    expect(stats.tipSlowed).toBe(0)
    expect(Math.min(...runs(after).map(r => r.feed))).toBe(FEED * LOAD_FEED_FLOOR)
    // The same full-width strip with no turn out of it is not a tip: it stays at the floor.
    const straight = scaleFeedsToLoad([moves[0], moves[1], { type: 'feed', x: 20, y: 0, z: 0, feed: FEED, role: 'cut' }],
      { measure: (x) => (x > 9 && x <= 10 ? 5.7 : 1), remove: () => {} },
      { normalWidthMm: TIP_NORMAL, cutFeedMmMin: FEED, toolDiameterMm: TIP_DIA, sampleMm: 0.25 })
    expect(straight.stats.tipSlowed).toBe(0)
    // A square (90 degree) ring corner is a corner, not a tip (toe clamps pocket, 11-13 lock).
    const square = scaleFeedsToLoad([moves[0], moves[1], { type: 'feed', x: 10, y: 5, z: 0, feed: FEED, role: 'cut' }], tipProbe,
      { normalWidthMm: TIP_NORMAL, cutFeedMmMin: FEED, toolDiameterMm: TIP_DIA, sampleMm: 0.25 })
    expect(square.stats.tipSlowed).toBe(0)
  })
})
