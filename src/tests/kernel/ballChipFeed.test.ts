import { describe, expect, it } from 'vitest'
import { raiseBallFinishFeedsToChip } from '../../lib/cam/ballChipFeed'
import { CHIP_FEED_CAP } from '../../kernel/estimators/chipFeed'
import type { Operation, Tool, ToolpathMove } from '../../types'

// Spec FD9/FD10 (DRAFT): a 6 mm ball at 10000 rpm, 2 flutes, 1000 mm/min: fz 0.05 mm.
const tool = { type: 'ball_end_mill', diameter: 6, numberOfFlutes: 2, feedsAndSpeeds: { default: { rpm: 10000, feedRate: 1000, plungeRate: 300 } } } as unknown as Tool
const op = { params: { stepover: 0.5 } } as unknown as Operation
const box = { minX: 0, minY: -10, minZ: -10, maxX: 40, maxY: 10, maxZ: 0 }
const pass = (z: number): ToolpathMove[] => [
  { type: 'rapid', x: 0, y: 0, z: 5 }, { type: 'feed', x: 0, y: 0, z, feed: 300, role: 'plunge' },
  ...Array.from({ length: 20 }, (_, k) => ({ type: 'feed', x: 2 * (k + 1), y: 0, z, feed: 1000 } as ToolpathMove)),
]

describe('ball chip-feed pass', () => {
  it('raises a skim toward the programmed chip, leaves a full-depth cut and the plunge alone', () => {
    const skim = raiseBallFinishFeedsToChip({ moves: pass(-0.02), tool, op, remaining: undefined, stockBounds: box, enabled: true })
    const feeds = skim.moves.slice(2).map(m => m.feed)
    // A 0.02 mm skim cuts at D_eff/D ~ 0.04 of fz: each 2 mm move is a held run, so all take the cap.
    expect(feeds.every(f => f === 1000 * CHIP_FEED_CAP)).toBe(true)
    expect(skim.moves[1].feed).toBe(300)
    const deep = raiseBallFinishFeedsToChip({ moves: pass(-3), tool, op, remaining: undefined, stockBounds: box, enabled: true })
    expect(deep.moves.slice(2).every(m => m.feed === 1000)).toBe(true)
    expect(deep.stats?.raisedMm).toBe(0)
    // Architect 11-13 gate: the multiplier is capped at 3, and a raise never posts above the machine's feed ceiling.
    expect(CHIP_FEED_CAP).toBe(3)
    const slow = raiseBallFinishFeedsToChip({ moves: pass(-0.02), tool, op, remaining: undefined, stockBounds: box, enabled: true, maxFeedMmMin: 2200 })
    expect(Math.max(...slow.moves.slice(2).map(m => m.feed ?? 0))).toBeLessThanOrEqual(2200)
    expect(slow.moves.slice(2).every(m => m.feed === 2000)).toBe(true)
    // A steep move's Z speed (feed x dz / length) stays under the Z ceiling.
    const steep: ToolpathMove[] = [{ type: 'rapid', x: 0, y: 0, z: 5 }, { type: 'feed', x: 0, y: 0, z: 0, feed: 300, role: 'plunge' },
      ...Array.from({ length: 10 }, (_, k) => ({ type: 'feed', x: 0.5 * (k + 1), y: 0, z: -0.005 - 0.0 * k, feed: 1000 } as ToolpathMove)),
      // Architect 11-14: a raised move must touch material, so the steep move cuts (it no longer climbs into air).
      { type: 'feed', x: 7, y: 0, z: -0.3, feed: 1000 }]
    const zcap = raiseBallFinishFeedsToChip({ moves: steep, tool, op, remaining: undefined, stockBounds: box, enabled: true, maxZFeedMmMin: 200 })
    const last = zcap.moves.at(-1)!, prev = zcap.moves.at(-2)!
    const len = Math.hypot(last.x - prev.x, last.y - prev.y, last.z - prev.z)
    expect(last.feed! * Math.abs(last.z - prev.z) / len).toBeLessThanOrEqual(200 + 1)
    const free = raiseBallFinishFeedsToChip({ moves: steep, tool, op, remaining: undefined, stockBounds: box, enabled: true })
    expect(free.moves.at(-1)!.feed! * Math.abs(last.z - prev.z) / len).toBeGreaterThan(200)
  })

  it('is off unless enabled, and never raises a move that touches no material (Architect 11-14, rc1)', () => {
    const off = raiseBallFinishFeedsToChip({ moves: pass(-0.02), tool, op, remaining: undefined, stockBounds: box })
    expect(off.moves.slice(1).map(m => m.feed)).toEqual(pass(-0.02).slice(1).map(m => m.feed))
    const air = raiseBallFinishFeedsToChip({ moves: pass(1), tool, op, remaining: undefined, stockBounds: box, enabled: true })
    expect(air.moves.slice(2).every(m => m.feed === 1000)).toBe(true)
  })
})
