// Owner ruling 11-03 4:39 PM (Bore card, "Land it"): "make sure our helix starts from the logical smart
// height above stock which exists at the point it is starting the operation ... calculate based on
// current stock at that time, not the original stock." The Bore entry reads the remaining stock
// the store puts on every 2D request (entryMaterialOf -> entryStartZ), so a top already faced
// down by an earlier operation lowers the helix start with it.
import { describe, expect, it } from 'vitest'
import { buildBoreToolpath } from '../../lib/cam/bore2d'
import type { StockState } from '../../lib/cam/stockState'
import type { BoreWorkerPayload, LoopData } from '../../lib/cam/types'
import type { Tool, ToolpathMove } from '../../types'

const TOP = 21

function circleLoop(dia: number, n = 96): LoopData {
  const points = []
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI
    points.push({ x: (dia / 2) * Math.cos(a), y: (dia / 2) * Math.sin(a) })
  }
  return { id: 'b1', closed: true, type: 'contour', points }
}

/** A 100 x 100 mm block whose top an earlier operation left at `z`. */
function facedStock(z: number): StockState {
  const nx = 100, ny = 100
  return {
    schemaVersion: 1, representation: 'z-dexel',
    bounds: { minX: -50, minY: -50, minZ: 0, maxX: 50, maxY: 50, maxZ: z },
    requestedResolutionMm: 1, resolutionMm: 1, warnings: [], nx, ny, bottomZ: 0,
    topZ: new Float32Array(nx * ny).fill(z),
  }
}

function bore(remainingStock?: StockState): ToolpathMove[] {
  const payload = {
    opId: 'op', setupId: 'su',
    params: { geometryId: 'g1', loopIds: [], direction: 'climb', sortStrategy: 'by_x',
      geometrySource: 'loop', heightReference: 'geometry_face', planeOffset: 0 },
    heights: { clearanceHeight: TOP + 10, clearanceHeightMode: 'absolute', retractHeight: TOP + 5,
      feedHeight: TOP + 2, topHeight: TOP, topHeightMode: 'absolute', bottomHeight: 0, bottomHeightMode: 'absolute' },
    passes: { stepdown: 2, stepover: 0.7, stockToLeave: 0.1, floorStockToLeave: 0, finishPasses: 1, springPasses: 0, overlapMm: 0 },
    linking: { entryType: 'ramp_helical', rampAngle: 3, rampLength: 0, leadInRadius: 0, leadOutRadius: 0,
      },
    tool: { id: 't1', name: 'D6 flat', type: 'flat_end_mill', diameter: 6, fluteLength: 25, shankDiameter: 6,
      overallLength: 60, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
      feedsAndSpeeds: { default: { rpm: 10000, feedRate: 300, plungeRate: 100, rampFeedrate: 180,
        finishFeedrate: 250, depthOfCut: 2, stepover: 2.1 } } } as Tool,
    loops: [circleLoop(14)], wcsOrigin: { x: 0, y: 0, z: 0 },
    ...(remainingStock ? { remainingStock } : {}),
  } as unknown as BoreWorkerPayload
  return buildBoreToolpath(payload)
}

/** Z where the first helix starts: the move that carries the tool to its first helix arc. */
function helixStartZ(moves: ToolpathMove[]): number {
  const i = moves.findIndex(m => m.role === 'helix')
  expect(i).toBeGreaterThan(0)
  return moves[i - 1].z
}

describe('Bore helix starts above the stock as it is when the operation starts', () => {
  it('fresh block: 1 mm above Top', () => {
    expect(helixStartZ(bore())).toBeCloseTo(TOP + 1, 3)
  })

  it('top already faced to 18: 1 mm above 18, not above the original 21', () => {
    expect(helixStartZ(bore(facedStock(18)))).toBeCloseTo(19, 3)
  })
})
