// WO-3269: the kernel thread-mill helix honours the entry feed. Today's helical-arc builder
// (src/lib/cam/threadHelix.ts generateHelixArcs) feeds its first, positioning move at
// `entryFeed` when given, else at `feed`; every later move keeps the cutting feed. The
// kernel's `helixArcs` does the same. Today's dense builder ignores `entryFeed`, and so does
// the kernel's `threadHelix`.

import { describe, expect, it } from 'vitest'
import * as todayThread from '../../lib/cam/threadHelix'
import * as kernel from '../../kernel/entry'

// Thread Mill's shape (src/lib/cam/threadmill2d.ts): helix feed 120 beside entryFeed 300.
const threadMillSpec = {
  cx: 10, cy: -5, radius: 4.2, pitch: 1.5, bottomZ: -12, topZ: -3,
  dir: -1 as const, feed: 120, entryFeed: 300, startAngle: 0.7,
}

describe('WO-3269 kernel helixArcs entry feed', () => {
  it('feeds the first (positioning) move at entryFeed and every later move at the cutting feed', () => {
    const moves = kernel.helixArcs(threadMillSpec)
    expect(moves.length).toBeGreaterThan(2)
    expect(moves[0].feed).toBe(300)
    expect(moves.slice(1).map(m => m.feed)).toEqual(moves.slice(1).map(() => 120))
  })

  it('equals today\'s generateHelixArcs with entryFeed, ascending and descending', () => {
    for (const descend of [false, true]) {
      const spec = { ...threadMillSpec, descend }
      expect(kernel.helixArcs(spec)).toEqual(todayThread.generateHelixArcs(spec))
    }
  })

  it('feeds the first move at feed when no entryFeed is given (Bore\'s calls)', () => {
    const { entryFeed: _unused, ...bore } = threadMillSpec
    const moves = kernel.helixArcs(bore)
    expect(moves[0].feed).toBe(120)
    expect(moves.every(m => m.feed === 120)).toBe(true)
    expect(moves).toEqual(todayThread.generateHelixArcs(bore))
  })

  it('leaves the dense threadHelix as today\'s generateThreadHelix, which ignores entryFeed', () => {
    const moves = kernel.threadHelix(threadMillSpec)
    expect(moves.every(m => m.feed === 120)).toBe(true)
    expect(moves).toEqual(todayThread.generateThreadHelix(threadMillSpec))
  })
})
