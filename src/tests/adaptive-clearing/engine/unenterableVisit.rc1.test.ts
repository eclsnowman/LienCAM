// rc1 blocker (spec E2/E4, S1): an Adaptive re-entry with no fitting helix or
// ramp skips ONLY its own visit, and a lifted landing into area this level has
// already cut is a descent into an existing void, not an unenterable plunge.
import { beforeAll, describe, expect, it } from 'vitest'
import { ensureEngineClipperReady } from '../../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import { emitFeature, prepareEntryRamps, type EmitContext } from '../../../lib/cam/adaptiveClearing2d/engine/emit'
import { withOperatorNotices } from '../../../lib/cam/adaptiveClearing2d/engine/operatorNotices'
import { processFeature, type AdaptivePass, type FeatureResult, type FinishApproach } from '../../../lib/cam/adaptiveClearing2d/engine/processFeature'
import { readFileSync } from 'node:fs'
import type { RepositionTimeModel } from '../../../lib/cam/adaptiveClearing2d/engine/repositionTime'

// The WO-460 gap fixtures and timing model, read here directly: an exported test may not import
// the private evidence tree (WO-2454).
function loadFixture(fix: number) {
  const raw = JSON.parse(readFileSync(`test_fixtures/adaptive-clearing/spirals/_cmp/_gt/gt_fix${fix}.json`, 'utf8'))
  return {
    boundary: (raw.boundary as number[][]).map(([x, y]) => ({ x, y })),
    holes: ((raw.islands ?? []) as number[][][]).map(island => island.map(([x, y]) => ({ x, y }))),
    helixDiameter: (raw.helix?.diameter ?? 3) as number,
    name: raw.name as string,
  }
}
function gapOrderTimeFor(direction: 'climb' | 'conventional'): RepositionTimeModel {
  return {
    ctx: {
      heights: { clearanceZ: 10, retractZ: 5, feedZ: 1, topZ: 0, bottomZ: -6 },
      feeds: { feedRate: 1000, plungeRate: 300, rampRate: 600, leadInRate: 1000,
        leadOutRate: 1000, fastTraverseRate: 5000, finishRate: 1000 },
      stepdown: 2, helixAngleDeg: 3, millingDirection: direction,
    },
    rapidRate: 5000,
  }
}

const ctx: EmitContext = {
  heights: { clearanceZ: 15, retractZ: 5, feedZ: 1, topZ: 0, bottomZ: -2 },
  feeds: { feedRate: 1000, plungeRate: 300, rampRate: 450, leadInRate: 1000, leadOutRate: 1000, fastTraverseRate: 5000, finishRate: 1000 },
  stepdown: 2,
  helixAngleDeg: 3,
}
const p = (x: number, y: number) => ({ x, y })
const approachesFor = (result: FeatureResult) => (i: number): FinishApproach | undefined => {
  let ordinal = -1
  for (let k = 0; k <= i; k++) if (result.passes[k].type === 'finish') ordinal++
  return result.finishApproaches?.[ordinal]
}

describe('rc1: an unenterable Adaptive visit skips only itself', () => {
  beforeAll(async () => { await ensureEngineClipperReady() })

  it('keeps every pass and the finish on SquareIsland and BootL, both directions', () => {
    // gt_fix2 = SquareIsland, gt_fix5 = BootL (WO-460 gap fixtures).
    for (const fix of [2, 5]) for (const direction of ['conventional', 'climb'] as const) {
      const fixture = loadFixture(fix)
      const warn = console.warn
      console.warn = () => {}
      let result: FeatureResult
      try {
        result = processFeature({ boundary: fixture.boundary, holes: fixture.holes }, {
          gapOrderTime: gapOrderTimeFor(direction), toolRadius: 2, stepOver: 0.4, tolerance: 0.1,
          helixDiameter: fixture.helixDiameter, stockToLeave: 0.5, integralWallFollow: true,
          wallCleanupAsWeGo: true, loopbackFilletPct: 25, wallFinish: true, millingDirection: direction,
        })
      } finally { console.warn = warn }
      const label = `${fixture.name} ${direction}`
      const prepared = prepareEntryRamps(result.passes, gapOrderTimeFor(direction).ctx, approachesFor(result), false)
      expect(prepared.unenterable, label).toBe(false)
      expect(prepared.passes, label).toHaveLength(result.passes.length)
      expect(result.passes.at(-1)?.type, label).toBe('finish')
      const notices: string[] = []
      withOperatorNotices(message => notices.push(message), () => emitFeature(result, gapOrderTimeFor(direction).ctx))
      expect(notices, label).toEqual([])
    }
  }, 180_000)

  it('skips an island-only visit and resumes the next lifted visit from where the tool stands', () => {
    const passes: AdaptivePass[] = [
      { type: 'entry', point: p(0, 0), radius: 2, mode: 'helix' },
      { type: 'cut', points: [p(1, 0), p(5, 0)] },
      // Visit with no clear landing, no helix and no ramp room: not cut.
      { type: 'link', points: [p(5, 0), p(40, 40)], jumpType: 2 },
      { type: 'lead', points: [p(40, 40), p(41, 40)] },
      { type: 'cut', points: [p(41, 40), p(44, 40)] },
      // The next visit lands in proved air and must still run.
      { type: 'link', points: [p(44, 40), p(10, 0)], jumpType: 2, clearAirLanding: true, microLift: { z: 1, empty: true } },
      { type: 'cut', points: [p(10, 0), p(14, 0)] },
      { type: 'finish', points: [p(0, -3), p(15, -3), p(15, 3), p(0, 3), p(0, -3)] },
    ]
    const finish: FinishApproach = { tier: 'retract', descent: p(0, -3), clearAirLanding: true, reason: 'test' }
    const notices: string[] = []
    const prepared = withOperatorNotices(message => notices.push(message),
      () => prepareEntryRamps(passes, ctx, i => passes[i].type === 'finish' ? finish : undefined))
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatch(/^Entry switched: Helix chosen; skipped at X40\.0 Y40\.0 - no room for the helix; no room for a helix or ramp/)
    expect(prepared.unenterable).toBe(true)
    expect(prepared.passes.map(pass => pass.type)).toEqual(['entry', 'cut', 'link', 'cut', 'finish'])
    const resume = prepared.passes[2] as Extract<AdaptivePass, { type: 'link' }>
    // It rises where the tool really stands (end of the first cut), at clearance.
    expect(resume.points).toEqual([p(5, 0), p(10, 0)])
    expect(resume.microLift).toBeUndefined()
    expect(resume.clearAirLanding).toBe(true)
    // Emission runs the kept visits and the lap, and never goes to the skipped one.
    const feature: FeatureResult = {
      startPoint: p(0, 0), entries: [], passes, finishApproaches: [finish], cleared: [], cutRegion: [], residual: [],
      stats: { passes: 0, points: 0, cacheHits: 0, cacheMisses: 0, residualArea: 0, residualMaxInscribedR: 0 },
    }
    const moves = withOperatorNotices(() => {}, () => emitFeature(feature, ctx))
    expect(moves.some(move => move.x >= 40)).toBe(false)
    expect(moves.some(move => move.x === 14 && move.z === -2)).toBe(true)
    expect(moves.some(move => move.role === 'finish' || move.x === 15)).toBe(true)
  })
})
