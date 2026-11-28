// Beta QA 11-27: Find holes lands each hole as a lone circle typed 'contour'. A Chamfer read that
// as an outside profile and cut a groove 0.9 mm OUTSIDE every hole, 1.9 mm deep in the face, and its
// tip warning then named holes a Drill had already drilled. A circle a hole scan proved is chamfered
// from inside: the tip runs in the drilled hole, and only the undrilled holes are named.
import { describe, expect, it } from 'vitest'
import type { ChamferWorkerPayload, LoopData, WorkerRequestMsg, WorkerResponseMsg } from '../../lib/cam/types'
import type { ImportedGeometry, Operation, Tool, ToolpathMove } from '../../types'
import { defaultChamferParams, defaultHeights, defaultLinking, defaultPasses } from '../../kernel/parameterDefaults'
import { DEFAULT_CLEARANCE_ALLOWANCE_MM } from '../../lib/cam/holderClearanceGate'
import { remainingStockBefore } from '../../store/toolReachInputs'
import { chamferLoopType, holeFeatureLoopIds } from '../../lib/project/holeFeatureLoops'
import type { ChamferTipIntoStock } from '../../lib/cam/chamferTipStock'
import { tipIntoStockText } from '../../ui2/operation-card/tipIntoStockHint'

const responses: WorkerResponseMsg[] = []
const worker = {
  postMessage: (message: WorkerResponseMsg) => { responses.push(message) },
  onmessage: null as null | ((event: { data: WorkerRequestMsg }) => Promise<void>),
}
;(globalThis as { self?: unknown }).self = worker
await import('../../lib/cam/toolpathWorker')

const TOP = 10
const BLOCK = { min: { x: 0, y: 0, z: 0 }, max: { x: 60, y: 40, z: TOP } }
const R = 3
const HOLES = [{ id: 'g~drilled', cx: 15, cy: 20 }, { id: 'g~undrilled', cx: 45, cy: 20 }]
const circle = (cx: number, cy: number) =>
  Array.from({ length: 64 }, (_, k) => ({ x: cx + R * Math.cos(2 * Math.PI * k / 64), y: cy + R * Math.sin(2 * Math.PI * k / 64) }))
// exactly what Find holes lands: CCW circles typed 'contour', each linked from the layer's holes
const GEOMETRY = {
  id: 'g',
  loops: HOLES.map(h => ({ id: h.id, closed: true, type: 'contour', layerId: 'scan', area: Math.PI * R * R, points: circle(h.cx, h.cy) })),
  layers2d: [{ id: 'scan', holes: HOLES.map(h => ({ center: [h.cx, h.cy], diameter: 2 * R, topZ: TOP, loopId: h.id })) }],
} as unknown as ImportedGeometry

const DRILL: Tool = {
  id: 'drill', name: '6 mm drill', type: 'drill', diameter: 6, shankDiameter: 6, fluteLength: 30, overallLength: 62,
  numberOfFlutes: 2, cornerRadius: 0, angleFromAxisDeg: 59, material: 'carbide', coating: 'none', notes: '', cutHand: 'right',
  feedsAndSpeeds: { default: { rpm: 10000, feedRate: 150, plungeRate: 150, depthOfCut: 6, stepover: 0 } },
}
const VBIT: Tool = {
  id: 'vbit', name: '6 mm 90 deg V-bit', type: 'v_bit', diameter: 6, shankDiameter: 6, fluteLength: 3, overallLength: 38,
  numberOfFlutes: 1, cornerRadius: 0, angleFromAxisDeg: 45, material: 'carbide', coating: 'none', notes: '', cutHand: 'right',
  feedsAndSpeeds: { default: { rpm: 18000, feedRate: 1000, plungeRate: 300, depthOfCut: 1, stepover: 1 } },
}

/** The Drill's moves on the first hole only, through the plate. */
const drillMoves: ToolpathMove[] = [
  { type: 'rapid', x: 15, y: 20, z: 30, role: 'rapid' },
  { type: 'rapid', x: 15, y: 20, z: 11, role: 'rapid' },
  { type: 'feed', x: 15, y: 20, z: -2.3, role: 'plunge' },
  { type: 'rapid', x: 15, y: 20, z: 30, role: 'rapid' },
] as ToolpathMove[]

async function chamfer(loops: LoopData[]) {
  const remaining = remainingStockBefore([{ enabled: true, status: 'ready', operationType: 'drill', toolpathMoves: drillMoves, tool: DRILL }], BLOCK)
  const payload = {
    opId: 'op', setupId: 'setup', tool: VBIT,
    params: { ...defaultChamferParams, geometryId: 'g', loopIds: loops.map(l => l.id) },
    heights: { ...defaultHeights, topHeight: TOP, topHeightMode: 'absolute', clearanceHeight: 30, retractHeight: 25, feedHeight: 15 },
    passes: defaultPasses, linking: defaultLinking, loops, wcsOrigin: { x: 0, y: 0, z: 0 }, stockBlock: BLOCK,
    remainingStock: remaining!.stock, clearanceAllowanceMm: DEFAULT_CLEARANCE_ALLOWANCE_MM,
    entryEvidence: { frame: 'world', stockSource: 'prior-result-envelope', dispatch: { opId: 'op', setupId: 'setup' }, workholding: { complete: true, omissions: [] } },
  } as unknown as ChamferWorkerPayload
  responses.length = 0
  await worker.onmessage!({ data: { type: 'COMPUTE_CHAMFER', payload } as unknown as WorkerRequestMsg })
  const done = responses.find(r => r.type === 'TOOLPATH_COMPLETE') as unknown as { moves: ToolpathMove[]; tipIntoStock?: ChamferTipIntoStock } | undefined
  if (!done) throw new Error(`no toolpath: ${JSON.stringify(responses.find(r => r.type === 'TOOLPATH_ERROR'))}`)
  return done
}

/** Farthest a cutting move strays from the hole centre it is nearest. */
function farthestCutRadius(moves: readonly ToolpathMove[]): number {
  return Math.max(...moves.filter(m => m.type !== 'rapid' && m.z < TOP)
    .map(m => Math.min(...HOLES.map(h => Math.hypot(m.x - h.cx, m.y - h.cy)))))
}

describe('Chamfer on holes from Find holes', () => {
  const holeIds = holeFeatureLoopIds(GEOMETRY)
  const asDispatched = (): LoopData[] => GEOMETRY.loops!.map(l => ({ id: l.id, points: l.points, closed: true, type: chamferLoopType(l, holeIds) }))

  it('a scanned circle is a hole to the Chamfer; other loops keep their type', () => {
    expect([...holeIds]).toEqual(['g~drilled', 'g~undrilled'])
    expect(asDispatched().map(l => l.type)).toEqual(['hole', 'hole'])
    expect(chamferLoopType({ id: 'other', type: 'contour', closed: true }, holeIds)).toBe('contour')
  })

  it('cuts inside each hole and names only the hole no earlier operation drilled', async () => {
    const result = await chamfer(asDispatched())
    expect(farthestCutRadius(result.moves), 'tip stays inside the Ø6 holes').toBeLessThan(R)
    expect(result.tipIntoStock?.loopIds).toEqual(['g~undrilled'])
  })

  it('as the circles came before (typed contour) the groove ran outside the hole and both were named', async () => {
    const before = await chamfer(GEOMETRY.loops!.map(l => ({ id: l.id, points: l.points, closed: true, type: l.type })))
    expect(farthestCutRadius(before.moves)).toBeGreaterThan(R)
    expect(before.tipIntoStock?.loopIds).toEqual(['g~drilled', 'g~undrilled'])
  })

  it('the card names a scanned hole by its size', () => {
    const op = { type: 'chamfer', status: 'ready', params: { geometryId: 'g' }, tipIntoStock: { loopIds: ['g~undrilled'], uncutMm: 13 } } as unknown as Operation
    expect(tipIntoStockText(op, [GEOMETRY])).toMatch(/at Ø6(\.0+)? ?(mm)? hole\./)
  })
})
