// 2D Adaptive corner load (beta safety, 11-27). A machinist clears a plain 60 x 40 mm pocket with
// a 6 mm end mill at a 1.5 mm stepover. Today's path runs into each sharp inside corner taking
// about twice the normal chip over the last half millimetre (the last wall lap, the corner
// clean-up stub), at the full feed: the exact load measure read 3.0-3.3 mm on a 1.5 mm stepover.
// The corner load guard (lib/cam/adaptiveLoadGuard.ts) slows those spans.
//
// The end-to-end check reads the returned moves with its own replay (a full disc per 0.05 mm
// step on a 0.025 mm grid, not the guard's own measure): removed width x posted feed against
// stepover x cutting feed must stay under the 1.2 x ceiling everywhere on the finished level.

import { describe, expect, it } from 'vitest'
import type { HeightParams, LinkingParams, PassParams, Tool, ToolpathMove } from '../../types'
import type { ACWorkerPayload, LoopData, WorkerRequestMsg, WorkerResponseMsg } from '../../lib/cam/types'
import { defaultACParams } from '../../kernel/parameterDefaults'
import { guardAdaptiveCornerLoad, LOAD_GUARD_TRIGGER } from '../../lib/cam/adaptiveLoadGuard'
import { LOAD_FEED_FLOOR } from '../../kernel/estimators/loadFeed'

const feed = (x: number, y: number, f = 1200, role: ToolpathMove['role'] = 'cut'): ToolpathMove => ({ type: 'feed', x, y, z: -2, feed: f, role } as ToolpathMove)

describe('corner load guard, one cut', () => {
  // Stock above y = 0, plus a block from x = 20 down to y = -1.5. The cutter (r 3) runs along
  // y = -1.5: 1.5 mm wide up to x = 17, then 3 mm wide (twice the stepover) into the block.
  const stockAt = (x: number, y: number) => y >= 0 || (x >= 20 && y >= -1.5)
  const moves: ToolpathMove[] = [{ type: 'rapid', x: -5, y: -1.5, z: -2 } as ToolpathMove, feed(30, -1.5)]

  it('slows the doubled stretch to the normal load, and only it', () => {
    const before = guardAdaptiveCornerLoad(moves, { normalWidthMm: 1.5, cutFeedMmMin: 1200, toolDiameterMm: 6, stockAt: () => true })
    expect(before.stats.maxRatioBefore).toBeGreaterThan(2)   // every cell stock: a full slot reads as one
    const { moves: out, stats } = guardAdaptiveCornerLoad(moves, { normalWidthMm: 1.5, cutFeedMmMin: 1200, toolDiameterMm: 6, stockAt })
    expect(stats.maxRatioBefore).toBeGreaterThan(1.9)
    expect(stats.maxRatioAfter).toBeLessThanOrEqual(1.0 + 1e-9)
    // no point moves: the pieces lie on the one line and end where it ended
    for (const m of out.slice(1)) expect(m.y).toBe(-1.5)
    expect(out[out.length - 1]).toMatchObject({ x: 30, y: -1.5 })
    // full feed until 1.5 mm before the block bites (x = 20 - 3 = 17), half feed after
    const slowFrom = out.findIndex(m => m.feed !== undefined && m.feed < 1200)
    expect(out[slowFrom - 1].x).toBeGreaterThan(15)
    expect(out[slowFrom - 1].x).toBeLessThan(17)
    // the full-width stretch (and the 1.5 mm before it) posts half feed; the ramp-up between steps down
    out.slice(1).forEach((m, k) => { if (out[k].x >= 18.5) expect(m.feed, `piece from x ${out[k].x}`).toBe(600) })
    const posted = out.slice(slowFrom).map(m => m.feed!)
    expect(posted.every((f, k) => k === 0 || f <= posted[k - 1])).toBe(true)
    expect(Math.min(...out.filter(m => m.feed).map(m => m.feed!))).toBeGreaterThanOrEqual(LOAD_FEED_FLOOR * 1200)
  })

  it('leaves a cut at the normal width alone, and never raises a feed', () => {
    const steady = guardAdaptiveCornerLoad([moves[0], feed(15, -1.5, 900)], { normalWidthMm: 1.5, cutFeedMmMin: 1200, toolDiameterMm: 6, stockAt })
    expect(steady.moves).toEqual([moves[0], feed(15, -1.5, 900)])
    expect(steady.stats.maxRatioBefore).toBeLessThan(LOAD_GUARD_TRIGGER)
  })
})

// ── End to end through the real worker ──────────────────────────────────────

const TOOL: Tool = {
  id: 't6', name: '6 mm flat end mill', type: 'flat_end_mill',
  diameter: 6, fluteLength: 20, shankDiameter: 6, overallLength: 60, lengthBelowHolder: 40,
  numberOfFlutes: 3, material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: { rpm: 18000, feedRate: 1200, plungeRate: 300, rampFeedrate: 600, depthOfCut: 2, stepover: 1.5 } },
} as unknown as Tool

function pocketPayload(): ACWorkerPayload {
  const outer = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }]
  const loops: LoopData[] = [{ id: 'pocket~0', closed: true, type: 'contour', points: outer } as LoopData]
  const heights: HeightParams = {
    clearanceHeight: 15, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 1,
    topHeight: 0, topHeightMode: 'absolute', bottomHeight: -4, bottomHeightMode: 'absolute',
  }
  const passes: PassParams = { stepdown: 2, stepover: 1.5, stockToLeave: 0, floorStockToLeave: 0, finishPasses: 0, springPasses: 0 }
  const linking: LinkingParams = { entryType: 'ramp_helical', rampAngle: 3, rampLength: 10, leadInRadius: 0, leadOutRadius: 0 }
  return {
    opId: 'corner-load', setupId: 'setup',
    params: { ...defaultACParams, geometryId: 'pocket', loopIds: [], planeOffset: -4 },
    heights, passes, linking, tool: TOOL, loops, wcsOrigin: { x: 0, y: 0, z: 0 },
    stockBlock: { min: { x: -10, y: -10, z: -20 }, max: { x: 70, y: 50, z: 0 } },
  }
}

async function generate(payload: ACWorkerPayload): Promise<ToolpathMove[]> {
  let handler: ((e: MessageEvent<WorkerRequestMsg>) => Promise<void> | void) | undefined
  const posted: WorkerResponseMsg[] = []
  ;(globalThis as unknown as Record<string, unknown>).self = {
    set onmessage(fn: typeof handler) { handler = fn },
    postMessage: (m: WorkerResponseMsg) => { posted.push(m) },
  }
  await import('../../lib/cam/toolpathWorker')
  await handler!({ data: { type: 'COMPUTE_ADAPTIVE_CLEARING', payload } } as MessageEvent<WorkerRequestMsg>)
  const done = posted.find(r => r.type === 'TOOLPATH_COMPLETE') as { moves: ToolpathMove[] } | undefined
  if (!done) throw new Error(`no toolpath: ${JSON.stringify(posted.filter(r => r.type !== 'TOOLPATH_PROGRESS'))}`)
  return done.moves
}

/** The test's own reading: removed width x feed over the normal load, every 0.05 mm of
 *  horizontal cutting on the deepest level (a full disc per 0.025 mm on a 0.025 mm grid). */
function worstLoad(moves: readonly ToolpathMove[], r: number, normal: number, cutFeed: number) {
  const C = 0.025, x0 = -5, y0 = -5, nx = Math.ceil(70 / C), ny = Math.ceil(50 / C)
  const swept = new Uint8Array(nx * ny)
  const z = Math.min(...moves.filter(m => m.role === 'cut').map(m => m.z))
  const sweep = (px: number, py: number) => {
    let n = 0
    for (let j = Math.max(0, Math.floor((py - r - y0) / C)); j <= Math.min(ny - 1, Math.floor((py + r - y0) / C)); j++) {
      const dy = y0 + (j + 0.5) * C - py
      if (dy * dy > r * r) continue
      const w = Math.sqrt(r * r - dy * dy)
      for (let i = Math.max(0, Math.ceil((px - w - x0) / C - 0.5)); i <= Math.min(nx - 1, Math.floor((px + w - x0) / C - 0.5)); i++)
        if (!swept[j * nx + i]) { swept[j * nx + i] = 1; n++ }
    }
    return n * C * C
  }
  let worst = 0, at = { x: 0, y: 0 }, cutLength = 0
  let carried = 0, area = 0, maxFeed = 0
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    if (b.type === 'rapid' || Math.abs(a.z - z) > 1e-6 || Math.abs(b.z - z) > 1e-6) { carried = 0; area = 0; maxFeed = 0; continue }
    const L = Math.hypot(b.x - a.x, b.y - a.y)
    if (L < 1e-9) continue   // a zero-length move posts an F but moves nothing
    const n = Math.max(1, Math.ceil(L / C))
    const judged = b.role !== 'link' && b.role !== 'helix' && b.role !== 'ramp' && b.role !== 'plunge'
    for (let k = 1; k <= n; k++) {
      const px = a.x + ((b.x - a.x) * k) / n, py = a.y + ((b.y - a.y) * k) / n
      area += sweep(px, py); carried += L / n
      if (judged) maxFeed = Math.max(maxFeed, b.feed ?? cutFeed)
      if (carried >= 0.05) {
        if (judged && maxFeed > 0) {
          const ratio = (area / carried) * maxFeed / (normal * cutFeed)
          if (ratio > worst) { worst = ratio; at = { x: +px.toFixed(2), y: +py.toFixed(2) } }
          cutLength += carried
        }
        carried = 0; area = 0; maxFeed = 0
      }
    }
  }
  return { worst, at, cutLength }
}

describe('corner load guard, a plain pocket through the worker', () => {
  it('no step of the finished level cuts over 1.2 x the normal load (sharp corners included)', async () => {
    const moves = await generate(pocketPayload())
    const { worst, at, cutLength } = worstLoad(moves, 3, 1.5, 1200)
    expect(cutLength).toBeGreaterThan(500)
    expect(worst, `worst load at ${JSON.stringify(at)}`).toBeLessThanOrEqual(1.2)
  }, 120_000)
})
