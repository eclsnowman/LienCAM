import { describe, it, expect } from 'vitest'
import { buildDrillToolpath } from '../../lib/cam/drill2d'
import { estimateRuntimeMs } from '../../lib/cam/runtime'
import type { DrillParams, DrillWorkerPayload, LoopData } from '../../lib/cam/types'
import type { Tool, HeightParams, PassParams, LinkingParams, ToolpathMove } from '../../types'

// WO-1886: a G83 peck cycle must RAPID back down to a small clearance above the
// previous peck depth and then feed only that clearance plus the next peck.
// Before the fix the re-approach was a plunge-RATE feed from the retract plane
// all the way down to just above the previous depth, so every peck crawled the
// whole drilled depth at plunge feed.

const PECK_DEPTH = 5
const TOP_Z = 0
const BOTTOM_Z = -20          // 20 mm deep hole, 5 mm pecks -> 4 pecks
const FEED_Z = 0.5            // = TOP_Z + clearance, so the first entry feed is peck + clearance
const RETRACT_Z = 5
const CLEARANCE_Z = 10
const PLUNGE_RATE = 150
const FEED_RATE = 600

function makeTool(): Tool {
  return {
    id: 't1', name: 'drill 5', type: 'drill',
    diameter: 5, fluteLength: 30, shankDiameter: 5, overallLength: 60,
    numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
    feedsAndSpeeds: { default: { rpm: 8000, feedRate: FEED_RATE, plungeRate: PLUNGE_RATE, depthOfCut: 5, stepover: 2 } },
  } as Tool
}

const heights: HeightParams = {
  clearanceHeight: CLEARANCE_Z, clearanceHeightMode: 'absolute',
  retractHeight: RETRACT_Z, feedHeight: FEED_Z,
  topHeight: TOP_Z, topHeightMode: 'absolute',
  bottomHeight: BOTTOM_Z, bottomHeightMode: 'absolute',
}

const passes: PassParams = { stepdown: 5, stepover: 2, stockToLeave: 0, finishPasses: 0, springPasses: 0 }
const linking: LinkingParams = {
  entryType: 'plunge', rampAngle: 3, rampLength: 0, leadInRadius: 0, leadOutRadius: 0,

}

// One square loop centred on the origin — drill works off the loop centroid.
const LOOPS: LoopData[] = [{
  id: 'h1', closed: true, type: 'contour', points: [
    { x: -2, y: -2 }, { x: 2, y: -2 }, { x: 2, y: 2 }, { x: -2, y: 2 },
  ],
}]

function makeParams(over: Partial<DrillParams> = {}): DrillParams {
  return {
    geometryId: 'g1', loopIds: [], cycleType: 'peck', peckDepth: PECK_DEPTH,
    chipBreakRetract: 1, dwell: 0, retractMode: 'retract', sortStrategy: 'none',
    ...over,
  }
}

function build(params = makeParams()): ToolpathMove[] {
  const payload: DrillWorkerPayload = {
    opId: 'op', setupId: 'su', params, heights, passes, linking,
    tool: makeTool(), loops: LOOPS, wcsOrigin: { x: 0, y: 0, z: 0 },
  }
  return buildDrillToolpath(payload)
}

describe('WO-1886 peck re-approach returns at rapid, not plunge feed', () => {
  // D14: an explicit Peck is native G83 motion, as Auto's peck is: pecks of Q measured from R and
  // a rapid out to R after each. Spec E1 (owner 10-15: "We never want to slam a rapid into
  // material", Architect ruling 11-17): the rapid back down stops the peck re-approach clearance
  // (0.5 mm) above the depth reached, then feeds 0.5 mm + Q. Old value: a rapid onto the depth
  // reached (0 mm gap). WO-1886's point stands: no peck re-traces the drilled depth at plunge feed.
  it('re-approach is a rapid to 0.5 mm above the depth reached; no feed longer than one peck plus that gap', () => {
    const moves = build()

    // R = FEED_Z (0.5): 20.5 mm of travel from R in 5 mm pecks -> 5 plunge feeds.
    const plungeFeeds = moves.filter(m => m.role === 'plunge')
    expect(plungeFeeds.map(m => m.z)).toEqual([-4.5, -9.5, -14.5, -19.5, -20])

    let prev = moves[0]
    const plungeFeedLengths: number[] = []
    for (const m of moves.slice(1)) {
      if (m.type === 'feed' && m.role === 'plunge') plungeFeedLengths.push(Math.abs(m.z - prev.z))
      prev = m
    }
    expect(Math.max(...plungeFeedLengths)).toBeLessThanOrEqual(PECK_DEPTH + 0.5 + 1e-9)

    // After every peck but the last: a rapid out to R, then a rapid that ends 0.5 mm above the depth reached.
    plungeFeeds.slice(0, -1).forEach(p => {
      const i = moves.indexOf(p)
      expect(moves[i + 1]).toMatchObject({ type: 'rapid', z: FEED_Z })
      expect(moves[i + 2]).toMatchObject({ type: 'rapid', z: p.z + 0.5 })
      expect(moves[i + 3]).toMatchObject({ type: 'feed', role: 'plunge' })
    })
    // E1: no rapid ends at or below a depth the drill already reached.
    let deepest = Infinity
    for (const m of moves) {
      if (m.role === 'plunge') deepest = Math.min(deepest, m.z)
      else if (m.type === 'rapid') expect(m.z).toBeGreaterThan(deepest === Infinity ? -Infinity : deepest + 0.4)
    }

    // Hole depth, XY and final retract unchanged.
    const minZ = Math.min(...moves.filter(m => m.type === 'feed').map(m => m.z))
    expect(minZ).toBe(BOTTOM_Z)
    expect(moves.every(m => Math.abs(m.x) < 1e-9 && Math.abs(m.y) < 1e-9)).toBe(true)
    expect(moves[moves.length - 1].z).toBe(CLEARANCE_Z)
  })

  it('cycle-time estimate drops versus the old plunge-feed re-approach', () => {
    const moves = build()
    const after = estimateRuntimeMs(moves, 5000)

    // Old stream: same pecks but the re-approach is a plunge-RATE feed from the
    // retract plane down to previous depth + 1mm. Hand-built CONTROL, not
    // application truth — only here to make the acceptance-2 drop visible.
    const old: ToolpathMove[] = [
      { type: 'rapid', x: 0, y: 0, z: CLEARANCE_Z, role: 'rapid' },
      { type: 'feed', x: 0, y: 0, z: FEED_Z, feed: FEED_RATE, role: 'rapid' },
    ]
    let currentZ = TOP_Z
    for (let p = 0; p < 4; p++) {
      const targetZ = Math.max(BOTTOM_Z, currentZ - PECK_DEPTH)
      old.push({ type: 'feed', x: 0, y: 0, z: targetZ, feed: PLUNGE_RATE, role: 'plunge' })
      if (targetZ > BOTTOM_Z) {
        old.push({ type: 'rapid', x: 0, y: 0, z: RETRACT_Z, role: 'rapid' })
        old.push({ type: 'feed', x: 0, y: 0, z: currentZ + 1, feed: PLUNGE_RATE, role: 'plunge' })
      }
      currentZ = targetZ
    }
    old.push({ type: 'rapid', x: 0, y: 0, z: RETRACT_Z, role: 'rapid' })
    old.push({ type: 'rapid', x: 0, y: 0, z: CLEARANCE_Z, role: 'rapid' })
    const before = estimateRuntimeMs(old, 5000)

    console.log(`WO-1886 cycle estimate ms: before=${before.toFixed(1)} after=${after.toFixed(1)}`)
    expect(after).toBeLessThan(before)
  })

  it('final depth and XY are identical to a same-geometry simple cycle', () => {
    const peck = build()
    const simple = build(makeParams({ cycleType: 'simple' }))
    const minZ = (ms: ToolpathMove[]) => Math.min(...ms.filter(m => m.type === 'feed').map(m => m.z))
    expect(minZ(peck)).toBe(minZ(simple))
    expect(peck[peck.length - 1].z).toBe(simple[simple.length - 1].z)
  })
})
