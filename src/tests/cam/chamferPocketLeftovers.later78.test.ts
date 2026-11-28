// LATER-78: Face, Pocket, then Chamfer - the order a shop runs it. A 1.5 mm flat
// pocketing the top of a step down to its face leaves a 0.75 mm radius of stock in
// each of the pocket's corners. Without the part model the Chamfer's reach trim
// cannot tell that leftover from a wall the part keeps, so it stopped the bevel at
// every corner (P1-128). The earlier Pocket says what the part is: its region is
// cleared to its floor, so stock over that floor inside it is waste the Chamfer may
// cut. A wall the part keeps - a boss beside the edge, the uncleared strip in front of
// it - still stops the cut with the Shank clearance kept (P1-126).
//
// Through the REAL toolpath worker (build, fit and tool-reach trim), as P7-19 does.
import { describe, expect, it } from 'vitest'
import type { ChamferWorkerPayload, LoopData, WorkerRequestMsg, WorkerResponseMsg } from '../../lib/cam/types'
import type { Tool, ToolpathMove } from '../../types'
import type { EarlierPocketCut } from '../../lib/cam/earlierCutRegions'
import { defaultChamferParams, defaultHeights, defaultLinking, defaultPasses } from '../../kernel/parameterDefaults'
import { DEFAULT_CLEARANCE_ALLOWANCE_MM } from '../../lib/cam/holderClearanceGate'
import { createStockState } from '../../lib/cam/stockState'

const responses: WorkerResponseMsg[] = []
const worker = {
  postMessage: (message: WorkerResponseMsg) => { responses.push(message) },
  onmessage: null as null | ((event: { data: WorkerRequestMsg }) => Promise<void>),
}
;(globalThis as { self?: unknown }).self = worker
await import('../../lib/cam/toolpathWorker')

const FACE = 10
const rect = (id: string, x0: number, y0: number, x1: number, y1: number, type: LoopData['type'] = 'contour'): LoopData =>
  ({ id, closed: true, type, points: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] })
const STEP = rect('step', 0, 0, 60, 40)

interface Box { x0: number; y0: number; x1: number; y1: number; top: number }
const inBox = (b: Box, x: number, y: number) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1

/** A 1.5 mm flat's corner leftovers (radius 0.75) in each rectangle, `height` over the face. */
function sliverAt(rects: readonly LoopData[], x: number, y: number): boolean {
  const r = 0.75
  return rects.some(loop => loop.points.some(c => {
    const ux = Math.abs(x - c.x), uy = Math.abs(y - c.y)
    const xs = loop.points.map(p => p.x), ys = loop.points.map(p => p.y)
    const inside = x >= Math.min(...xs) && x <= Math.max(...xs) && y >= Math.min(...ys) && y <= Math.max(...ys)
    return inside && ux < r && uy < r && Math.hypot(r - ux, r - uy) > r
  }))
}

/** What the earlier operations left: the step down to the face, slivers in the pocketed
 *  rectangles' corners, and any boxes the part keeps standing over the face. */
function remainingStock(pocketed: readonly LoopData[], sliverHeight: number, kept: readonly Box[] = []) {
  const stock = createStockState({ minX: -5, minY: -5, minZ: 0, maxX: 65, maxY: 45, maxZ: 20 }, 0.1)
  for (let j = 0; j < stock.ny; j++) for (let i = 0; i < stock.nx; i++) {
    const x = stock.bounds.minX + (i + 0.5) * stock.resolutionMm
    const y = stock.bounds.minY + (j + 0.5) * stock.resolutionMm
    const box = kept.find(b => inBox(b, x, y))
    stock.topZ[j * stock.nx + i] = box ? box.top
      : !(x >= 0 && x <= 60 && y >= 0 && y <= 40) ? 0
      : sliverAt(pocketed, x, y) ? FACE + sliverHeight
      : FACE
  }
  return stock
}

/** 12.7 mm 90 deg V-bit on a 6.35 mm shank, the cone up its whole flute (P1-126's wide bit). */
const vbit: Tool = {
  id: 'vbit127', name: '12.7 mm 90 deg V-bit', type: 'v_bit', diameter: 12.7, shankDiameter: 6.35,
  fluteLength: 6.35, overallLength: 50, numberOfFlutes: 1, cornerRadius: 0, angleFromAxisDeg: 45,
  material: 'carbide', coating: 'none', notes: '', cutHand: 'right',
  feedsAndSpeeds: { default: { rpm: 18000, feedRate: 1000, plungeRate: 300, depthOfCut: 1, stepover: 1 } },
}

interface Result { moves: ToolpathMove[]; notices: string[]; uncutMm?: number; blocker?: string }

async function chamfer(stock: ReturnType<typeof remainingStock>, earlierPockets?: EarlierPocketCut[]): Promise<Result> {
  const payload = {
    opId: 'op', setupId: 'setup', tool: vbit,
    params: { ...defaultChamferParams, geometryId: 'g', loopIds: ['step'], loopSides: { step: 'outer' }, tipOffset: 0.5 },
    heights: { ...defaultHeights, topHeight: FACE, topHeightMode: 'absolute', clearanceHeight: 30, retractHeight: 25, feedHeight: 15 },
    passes: defaultPasses, linking: defaultLinking, loops: [STEP],
    wcsOrigin: { x: 0, y: 0, z: 0 },
    stockBlock: { min: { x: -5, y: -5, z: 0 }, max: { x: 65, y: 45, z: 20 } },
    remainingStock: stock,
    ...(earlierPockets ? { earlierPockets } : {}),
    clearanceAllowanceMm: DEFAULT_CLEARANCE_ALLOWANCE_MM,
    entryEvidence: {
      frame: 'world', stockSource: 'loaded-stock-envelope', dispatch: { opId: 'op', setupId: 'setup' },
      workholding: { complete: true, omissions: [] },
    },
  } as unknown as ChamferWorkerPayload
  responses.length = 0
  await worker.onmessage!({ data: { type: 'COMPUTE_CHAMFER', payload } as unknown as WorkerRequestMsg })
  const done = responses.find(r => r.type === 'TOOLPATH_COMPLETE') as unknown as
    { moves: ToolpathMove[]; notices?: string[]; reachShortfall?: { uncutMm: number; blocker?: string } } | undefined
  if (!done) throw new Error(`no toolpath: ${JSON.stringify(responses.find(r => r.type === 'TOOLPATH_ERROR'))}`)
  return { moves: done.moves, notices: done.notices ?? [], uncutMm: done.reachShortfall?.uncutMm, blocker: done.reachShortfall?.blocker }
}

const cutLength = (moves: readonly ToolpathMove[]) => moves.reduce((sum, m, i) =>
  i > 0 && m.type !== 'rapid' && m.role === 'cut' ? sum + Math.hypot(m.x - moves[i - 1].x, m.y - moves[i - 1].y) : sum, 0)

/** Deepest the cone or shank reaches into a box over the whole program (negative = gap). */
function deepestInto(moves: readonly ToolpathMove[], b: Box): number {
  let worst = Number.NEGATIVE_INFINITY
  const at = (x: number, y: number, z: number) => {
    const toBox = Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.y0 - y, 0, y - b.y1))
    for (let h = Math.max(0, FACE - z); z + h <= b.top; h += 0.05) {
      const radius = h < vbit.fluteLength ? Math.min(vbit.diameter / 2, h) : vbit.shankDiameter! / 2
      worst = Math.max(worst, radius - toBox)
    }
  }
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], c = moves[i]
    const n = Math.max(1, Math.ceil(Math.hypot(c.x - a.x, c.y - a.y, c.z - a.z) / 0.1))
    for (let k = 0; k <= n; k++) at(a.x + (c.x - a.x) * k / n, a.y + (c.y - a.y) * k / n, a.z + (c.z - a.z) * k / n)
  }
  return worst
}

const pocketOf = (loops: LoopData[], floorZ = FACE): EarlierPocketCut => ({ loops, loopIds: loops.map(l => l.id), floorZ })

describe('LATER-78: Chamfer after a Pocket cuts the Pocket\'s corner leftovers', () => {
  it('leftovers 1 mm over the face in the pocketed top\'s corners: the whole edge is cut, as on a clean top', async () => {
    const control = await chamfer(remainingStock([], 0))
    const stopped = await chamfer(remainingStock([STEP], 1))
    const result = await chamfer(remainingStock([STEP], 1), [pocketOf([STEP])])
    console.log(`LATER-78 corners: no part model uncut ${stopped.uncutMm?.toFixed(1)} mm; with the Pocket uncut ${result.uncutMm?.toFixed(1)} mm, ` +
      `cut ${cutLength(result.moves).toFixed(1)} of ${cutLength(control.moves).toFixed(1)} mm`)
    // Without the Pocket's outline the corners still stop the cut (P1-126's safe side).
    expect(stopped.blocker).toBe('fit')
    expect(result.uncutMm).toBeUndefined()
    expect(result.notices.some(n => /left uncut/.test(n))).toBe(false)
    expect(cutLength(result.moves)).toBeCloseTo(cutLength(control.moves), 6)
  })

  it('the strip scene: pockets beside a 1 mm boss and the flush strip in front of it - corners cut, boss stretch still stopped', async () => {
    // P1-128's in-app scene on the step: three pockets leave a boss (20..40 x 0.5..22) and
    // the 0.5 mm strip in front of it standing 1 mm over the face.
    const left = rect('pa', 0, 0, 20, 40), right = rect('pb', 40, 0, 60, 40), back = rect('pc', 20, 22, 40, 40)
    const boss: Box = { x0: 20, y0: 0.5, x1: 40, y1: 22, top: FACE + 1 }
    const strip: Box = { x0: 20, y0: 0, x1: 40, y1: 22, top: FACE + 1 }
    const stock = remainingStock([left, right, back], 1, [strip])
    const before = await chamfer(stock)
    const result = await chamfer(stock, [pocketOf([left, right, back])])
    const reach = deepestInto(result.moves, boss)
    console.log(`LATER-78 strip: uncut ${before.uncutMm?.toFixed(1)} -> ${result.uncutMm?.toFixed(1)} mm (${result.blocker}); ` +
      `closest approach to the boss ${(-reach).toFixed(3)} mm`)
    expect(reach).toBeLessThanOrEqual(-(DEFAULT_CLEARANCE_ALLOWANCE_MM - 0.02))
    expect(result.blocker).toBe('fit')
    // Only the boss stretch: 20 mm of boss and the 12.7 mm cone's clearance past each end.
    expect(result.uncutMm!).toBeLessThan(20 + 2 * 9)
    expect(before.uncutMm! - result.uncutMm!).toBeGreaterThan(10)
  })

  it('a leftover taller than the chamfer cuts (3 mm over the face) still stops the cut', async () => {
    const result = await chamfer(remainingStock([STEP], 3), [pocketOf([STEP])])
    expect(result.blocker).toBe('fit')
  })

  it('a pocket whose floor stands 1 mm over the face keeps that 1 mm: leftovers up to it still stop the cut', async () => {
    const result = await chamfer(remainingStock([STEP], 1), [pocketOf([STEP], FACE + 1)])
    expect(result.blocker).toBe('fit')
  })

  it('an island the pocket kept out stays a wall: a 1 mm boss picked as the pocket\'s island stops the cut', async () => {
    const boss: Box = { x0: 20, y0: 0.5, x1: 40, y1: 22, top: FACE + 1 }
    const island = rect('island', 20, 0.5, 40, 22, 'hole')
    const result = await chamfer(remainingStock([], 0, [boss]), [pocketOf([STEP, island])])
    const reach = deepestInto(result.moves, boss)
    expect(reach).toBeLessThanOrEqual(-(DEFAULT_CLEARANCE_ALLOWANCE_MM - 0.02))
    expect(result.blocker).toBe('fit')
  })
})
