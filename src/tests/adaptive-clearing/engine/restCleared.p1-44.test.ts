// P1-44 (WO-3251): a 2D Adaptive after an earlier operation plans no pass through the material that
// operation already took out to this Adaptive's floor. Pocket and Contour drop such passes after
// the fact (restAir2d, WO-1888); Adaptive's passes are joined by fed links, so that rule found
// nothing to drop. The engine now starts its walk with that air cleared (restCleared).
//
// Fixture: a 40 x 30 mm pocket 4 mm deep. "Earlier operation": the remaining stock has the middle
// emptied to the floor and a 3 mm band left standing along every wall.
import { beforeAll, describe, expect, it } from 'vitest'
import { buildAdaptiveClearingToolpath } from '../../../lib/cam/adaptiveClearing2d/engine'
import { ensureEngineClipperReady } from '../../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import type { ACWorkerPayload, LoopData } from '../../../lib/cam/types'
import type { StockState } from '../../../lib/cam/stockState'
import type { Tool, ToolpathMove } from '../../../types'
import { replayEarlierResult, stockCutterOf } from '../../../store/toolReachInputs'

const tool = {
  id: 't1', name: 'flat 3.175', type: 'flat_end_mill', diameter: 3.175, fluteLength: 12, shankDiameter: 3.175, overallLength: 38,
  numberOfFlutes: 1, material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: { rpm: 18000, feedRate: 1200, plungeRate: 300, rampFeedrate: 610, depthOfCut: 2, stepover: 0.78 } },
} as unknown as Tool
const pocket: LoopData = { id: 'P', closed: true, type: 'contour', points: [
  { x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 },
] }
const payload = (remainingStock?: StockState): ACWorkerPayload => ({
  opId: 'op1', setupId: 's1',
  params: { geometryId: 'g1', loopIds: [], stepDistance: 0.78, thetaMax: Math.PI / 3, climb: false, rampAngle: 3, completionTolerance: 1,
    helixDiameter: 90, tolerance: 0.05, integralWallFollow: true, integralWallFollowLengthFactor: 2, wallCleanupAsWeGo: true, loopbackFilletPct: 25 },
  heights: { clearanceHeight: 15, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 1, topHeight: 0, topHeightMode: 'absolute', bottomHeight: -4, bottomHeightMode: 'absolute' },
  passes: { stepdown: 2, stepover: 0.78, stockToLeave: 0, finishPasses: 0, springPasses: 0 },
  linking: { entryType: 'ramp_helical', rampAngle: 3, rampLength: 10, leadInRadius: 0, leadOutRadius: 0 },
  tool, loops: [pocket], wcsOrigin: { x: 0, y: 0, z: 0 },
  ...(remainingStock ? { remainingStock } : {}),
} as unknown as ACWorkerPayload)

const CELL = 0.2
/** Stock 50 x 40 x 10 round the pocket; columns whose centre lies more than `band` inside the
 *  pocket walls are cut down to `floorZ`. */
function remaining(band: number, floorZ: number): StockState {
  const bounds = { minX: -5, minY: -5, minZ: -10, maxX: 45, maxY: 35, maxZ: 0 }
  const nx = Math.round((bounds.maxX - bounds.minX) / CELL), ny = Math.round((bounds.maxY - bounds.minY) / CELL)
  const topZ = new Float32Array(nx * ny).fill(0)
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = bounds.minX + (i + 0.5) * CELL, y = bounds.minY + (j + 0.5) * CELL
    if (x > band && x < 40 - band && y > band && y < 30 - band) topZ[j * nx + i] = floorZ
  }
  return { schemaVersion: 1, representation: 'z-dexel', bounds, requestedResolutionMm: CELL, resolutionMm: CELL,
    warnings: [], nx, ny, bottomZ: -10, topZ }
}
const fedMm = (moves: readonly ToolpathMove[]) => {
  let mm = 0
  for (let i = 1; i < moves.length; i++) {
    if (moves[i].type === 'rapid') continue
    const a = moves[i - 1], b = moves[i]
    mm += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
  }
  return mm
}
const after = (before: StockState, moves: readonly ToolpathMove[]) => {
  const { cutter, liftMm } = stockCutterOf(tool)!
  return replayEarlierResult({ before, moves, maxSagitta: 0.0005, liftMm, cutter })
}

beforeAll(async () => { await ensureEngineClipperReady() })

describe('P1-44 a second 2D Adaptive skips what an earlier operation emptied', () => {
  it('plans no pass through the emptied middle, and leaves the same material as the full program', { timeout: 300_000 }, async () => {
    const stock = remaining(3, -4)
    const full = await buildAdaptiveClearingToolpath(payload())
    const rest = await buildAdaptiveClearingToolpath(payload(stock))
    // Fewer fed millimetres: the middle (34 x 24 of 40 x 30) is not cut again.
    expect(fedMm(rest)).toBeLessThan(0.6 * fedMm(full))
    // Missing stock is not an option: every column the full program takes down, the rest
    // program takes down too (0.01 mm), and it never goes deeper. A square corner is reached only
    // by the cutter's rim, so which corner cells a rim grazes differs between the two paths: cells
    // within one cutter radius of a corner are compared to the pocket instead (never cut outside it).
    const a = after(stock, full).topZ, b = after(stock, rest).topZ
    const r = tool.diameter / 2
    let leftMore = 0, deeper = 0, outside = 0
    for (let k = 0; k < a.length; k++) {
      const x = -5 + (k % stock.nx + 0.5) * CELL, y = -5 + (Math.floor(k / stock.nx) + 0.5) * CELL
      if (x < 0 || x > 40 || y < 0 || y > 30) { if (b[k] < -0.01) outside++; continue }
      if (Math.min(x, 40 - x) < r && Math.min(y, 30 - y) < r) continue
      if (b[k] > a[k] + 0.01) leftMore++
      if (b[k] < a[k] - 0.01) deeper++
    }
    expect({ leftMore, deeper, outside }).toEqual({ leftMore: 0, deeper: 0, outside: 0 })
    expect(Math.min(...rest.map(m => m.z))).toBeGreaterThanOrEqual(-4 - 1e-9)
  })

  it('a floor an earlier operation left above this floor is cut again: the program is unchanged', { timeout: 300_000 }, async () => {
    const full = await buildAdaptiveClearingToolpath(payload())
    const allowance = await buildAdaptiveClearingToolpath(payload(remaining(3, -3.5)))
    expect(allowance).toEqual(full)
  })
})
