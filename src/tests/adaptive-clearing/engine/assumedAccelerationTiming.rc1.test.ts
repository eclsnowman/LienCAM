// rc1 (regen #1084): since #1053 a machine that states no acceleration carries the shared
// assumed default (assumedAccelerationAxes). That default prices links; it must not reorder the
// adaptive engine's levels and returns. Priced through it, Full Suite 3D Rough 1 (GRBL sample
// router, no stated acceleration) took 14 lifts instead of 7, air 15.8 -> 29.4 s, cycle 308 -> 321 s.
// An assumed acceleration is still an unknown one: the engine's reposition time stays
// distance / feed under the axis velocity caps, as before #1053 (WO-3452 "unknown stays unknown").
import { describe, expect, it } from 'vitest'
import { estimatePassesMs, estimateRepositionMs } from '../../../lib/cam/adaptiveClearing2d/engine/repositionTime'
import type { EmitContext } from '../../../lib/cam/adaptiveClearing2d/engine/emit'
import { resolveFeedrates } from '../../../lib/cam/feedrates'
import { machineCutTimeMotion } from '../../../lib/simulation/machineCutTimeMotion'
import type { MachineConfig, Tool } from '../../../types'

const FAST = 5000
const tool = { name: 't', feedsAndSpeeds: { default: { feedRate: 1000, plungeRate: 300, fastTraverseFeedrate: 5000, finishFeedrate: 1000 } } } as unknown as Tool
const ctx: EmitContext = {
  heights: { clearanceZ: 10, retractZ: 5, feedZ: 1, topZ: 0, bottomZ: -1 },
  feeds: resolveFeedrates(tool, undefined, FAST), stepdown: 1, helixAngleDeg: 3,
}
const caps = { x: 5000, y: 5000, z: 1000 }
const a = { x: 0, y: 0 }, b = { x: 20, y: 0 }
const ride = (motion: ReturnType<typeof machineCutTimeMotion>) =>
  estimatePassesMs([{ type: 'wallfollow', points: [a, b] }], a, { ctx, rapidRate: FAST, motion, maxVelocityMmMin: caps })

describe('adaptive reposition timing with an assumed acceleration', () => {
  it('prices like a machine with no acceleration, not with the assumed default', () => {
    // The GRBL sample router of the shipped examples: no controller definition, so no acceleration.
    const assumed = machineCutTimeMotion({ controller: 'grbl' } as MachineConfig)
    expect(assumed?.assumedAccelerationAxes).toEqual(['X', 'Y', 'Z'])
    // 20 mm at the 1000 mm/min cutting feed: distance / feed, no acceleration ramps.
    expect(ride(assumed)).toBeCloseTo(ride(null), 6)
    expect(ride(null)).toBeCloseTo(20 / 1000 * 60000, 6)
    // A machine that states its acceleration keeps the acceleration model (slower than d/f).
    const stated = { ...assumed!, assumedAccelerationAxes: undefined }
    expect(ride(stated)).toBeGreaterThan(ride(null) + 1)
    // Architect 11-14 (wo2694(d)): the hop choice between two wall pieces, stay down at the cutting
    // feed or hop at the fast feed, keeps the assumed acceleration, so a short hop is not priced as
    // if the machine reached 5000 mm/min at once (the posted F flipped 95 times against 11).
    const hop = (motion: ReturnType<typeof machineCutTimeMotion>) =>
      estimateRepositionMs({ kind: 'wallfollow', points: [a, b] }, { ctx, rapidRate: FAST, motion, maxVelocityMmMin: caps })
    expect(hop(assumed)).toBeCloseTo(hop(stated), 6)
    expect(hop(assumed)).toBeGreaterThan(hop(null) + 1)
    // The production 2D model uses that same price for a complete continuation,
    // including the competing flight. Legacy/3D models keep their prior default.
    const production = { ctx, rapidRate: FAST, motion: assumed, maxVelocityMmMin: caps, planarStockProof: true as const }
    expect(estimatePassesMs([{ type: 'wallfollow', points: [a, b] }], a, production)).toBeCloseTo(hop(assumed), 6)
  })
})
