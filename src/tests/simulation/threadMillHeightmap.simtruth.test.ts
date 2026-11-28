// Sim Truth #4 (PR #1287): on Feature Tour's Thread Mill (D5, pitch 1.5, one
// tooth, shank D5, no neck) the voxel Simulate left the tooth's V at the hole
// floor while the 2.5D Simulate cut the floor flat. Two causes on the 2.5D side:
//  1. the panel's cfgToTool dropped the thread fields, so 2.5D carved a plain D5
//     cylinder - not the tool the voxel engine and the tool drawing use;
//  2. given the tooth, the heightmap kept every column taller than the tooth's
//     upper flank standing (the head "passes under"), although this tool's D5
//     shank starts right above the tooth and sweeps that metal away. A column
//     above a notch is clipped to where the body resumes, never kept whole.
import { describe, expect, it } from 'vitest'
import { HeightmapSimulator } from '../../lib/simulation/HeightmapSimulator'
import { buildToolProfile, tipOffsetAtRadius, undercutSolidFor, undercutBodyTopAtRadius, undercutBodyResumeAtRadius } from '../../lib/tool/toolProfile'
import { cfgToTool } from '../../components/simulation/SimulationPanel'
import type { Tool } from '../../types'

const FEATURE_TOUR_THREAD_MILL = {
  type: 'thread_mill', diameter: 5, shankDiameter: 5, fluteLength: 20, shoulderLength: 20, overallLength: 60,
  cornerRadius: 0, angleFromAxisDeg: 59, threadPitch: 1.5, threadTeethCount: 1, threadFormAngleDeg: 60,
}

describe('2.5D Simulate carves the thread mill the tool really is', () => {
  it('the 2.5D tool keeps the thread teeth', () => {
    const profile = buildToolProfile(cfgToTool(FEATURE_TOUR_THREAD_MILL))
    // Tip at the root radius, crest at mid-pitch: a V tooth, not a flat D5 end.
    expect(profile.vertices[0]).toEqual({ z: 0, r: expect.closeTo(1.201, 3) })
    expect(profile.vertices[1]).toEqual({ z: 0.75, r: 2.5 })
  })

  it('a column above the notch is cut down to where the shank resumes, the notch metal stays', () => {
    const profile = buildToolProfile(cfgToTool(FEATURE_TOUR_THREAD_MILL) as Tool)
    const solid = undercutSolidFor(profile, 2.5)!
    expect(solid).not.toBeNull()
    expect(undercutBodyResumeAtRadius(solid, 2.0)).toBeCloseTo(1.5, 9)
    expect(undercutBodyResumeAtRadius(solid, 1.0)).toBe(Infinity) // inside the root: one solid body
    const sim = new HeightmapSimulator(-10, -10, 20, 20, 0, -20, 0.1)
    const tip = -9
    sim.sweepMoveWithProfile(-8, 0, tip, 8, 0, tip, 2.5,
      d => tipOffsetAtRadius(profile, d), d => undercutBodyTopAtRadius(solid, d), d => undercutBodyResumeAtRadius(solid, d))
    const at = (x: number, y: number) => sim.heights[Math.floor((y + 10) / 0.1) * sim.nx + Math.floor((x + 10) / 0.1)]
    expect(at(0, 0.05)).toBeCloseTo(tip, 5)          // root: cut to the tip
    expect(at(0, 2.05)).toBeCloseTo(tip + 1.5, 5)    // flank band: the shank takes all above the notch
    expect(at(0, 2.05)).toBeLessThan(0)              // never left at stock top
    expect(at(0, 2.55)).toBeCloseTo(0, 5)            // outside the tool: untouched
  })
})
