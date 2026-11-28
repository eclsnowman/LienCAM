// P1-129 (owner 11-25 21:35Z): a V-bit chamfer cutting full depth into material no earlier operation
// removed (holes not pocketed/bored first) is FLAGGED: the V tip has ~zero surface speed. The cut is
// never changed. Runs the REAL toolpath worker in-process (its build, trim and link proof) on a plate
// with two 10 mm holes, chamfered with the default Chamfer and the starter 6 mm 90 deg V-bit.
import { describe, expect, it, vi } from 'vitest'
import type { ChamferWorkerPayload, LoopData, WorkerRequestMsg, WorkerResponseMsg } from '../../lib/cam/types'
import type { Tool, ToolpathMove } from '../../types'
import { defaultChamferParams, defaultHeights, defaultLinking, defaultPasses } from '../../kernel/parameterDefaults'
import { DEFAULT_CLEARANCE_ALLOWANCE_MM } from '../../lib/cam/holderClearanceGate'
import { createStockState, type StockState } from '../../lib/cam/stockState'
import type { ChamferTipIntoStock } from '../../lib/cam/chamferTipStock'
import { tipIntoStockText } from '../../ui2/operation-card/tipIntoStockHint'
import type { ImportedGeometry, Operation } from '../../types'
import { typedMock } from '../support/typedMock'

// The reading can be switched off, to prove the moves are the same with and without it.
const reading = vi.hoisted(() => ({ off: false }))
vi.mock('../../lib/cam/chamferTipStock', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../lib/cam/chamferTipStock')>()
  return typedMock<typeof import('../../lib/cam/chamferTipStock')>({
    ...real,
    chamferTipIntoStock: input => (reading.off ? undefined : real.chamferTipIntoStock(input)),
  })
})

const responses: WorkerResponseMsg[] = []
const worker = {
  postMessage: (message: WorkerResponseMsg) => { responses.push(message) },
  onmessage: null as null | ((event: { data: WorkerRequestMsg }) => Promise<void>),
}
;(globalThis as { self?: unknown }).self = worker
await import('../../lib/cam/toolpathWorker')

const TOP = 10
const BLOCK = { min: { x: 0, y: 0, z: 0 }, max: { x: 60, y: 40, z: TOP } }
const HOLES = [{ id: 'hole-a', cx: 15, cy: 20 }, { id: 'hole-b', cx: 45, cy: 20 }]
const R = 5

function circle(cx: number, cy: number, r: number, n = 72) {
  return Array.from({ length: n }, (_, k) => ({ x: cx + r * Math.cos(2 * Math.PI * k / n), y: cy + r * Math.sin(2 * Math.PI * k / n) }))
}
const OUTLINE = { id: 'outline', closed: true, type: 'contour', points: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }] }
const LOOPS: LoopData[] = [OUTLINE, ...HOLES.map(h => ({ id: h.id, closed: true, type: 'hole', points: circle(h.cx, h.cy, R) }))]

/** The plate as an earlier operation left it: the listed holes bored through (to Z 0), the rest standing. */
function boredStock(bored: readonly string[]): StockState {
  const stock = createStockState({ minX: 0, minY: 0, minZ: 0, maxX: 60, maxY: 40, maxZ: TOP }, 0.2)
  for (let j = 0; j < stock.ny; j++) for (let i = 0; i < stock.nx; i++) {
    const x = stock.bounds.minX + (i + 0.5) * stock.resolutionMm
    const y = stock.bounds.minY + (j + 0.5) * stock.resolutionMm
    const open = HOLES.some(h => bored.includes(h.id) && Math.hypot(x - h.cx, y - h.cy) <= R)
    stock.topZ[j * stock.nx + i] = open ? 0 : TOP
  }
  return stock
}

const VBIT: Tool = {
  id: 'vbit', name: '6 mm 90 deg V-bit', type: 'v_bit',
  diameter: 6, shankDiameter: 6, fluteLength: 3, overallLength: 38, numberOfFlutes: 1,
  cornerRadius: 0, angleFromAxisDeg: 45, material: 'carbide', coating: 'none', notes: '',
  cutHand: 'right',
  feedsAndSpeeds: { default: { rpm: 18000, feedRate: 1000, plungeRate: 300, depthOfCut: 1, stepover: 1 } },
}

interface Result { moves: ToolpathMove[]; notices: string[]; tipIntoStock?: ChamferTipIntoStock }

async function chamfer(loopIds: string[], earlier: { remainingStock?: StockState; noEarlierOperations?: boolean }, tipOffset = defaultChamferParams.tipOffset): Promise<Result> {
  const payload = {
    opId: 'op', setupId: 'setup', tool: VBIT,
    params: { ...defaultChamferParams, geometryId: 'plate', loopIds, tipOffset },
    heights: { ...defaultHeights, topHeight: TOP, topHeightMode: 'absolute', clearanceHeight: 30, retractHeight: 25, feedHeight: 15 },
    passes: defaultPasses,
    linking: defaultLinking,
    loops: LOOPS,
    wcsOrigin: { x: 0, y: 0, z: 0 },
    stockBlock: BLOCK,
    ...earlier,
    clearanceAllowanceMm: DEFAULT_CLEARANCE_ALLOWANCE_MM,
    entryEvidence: {
      frame: 'world', stockSource: 'loaded-stock-envelope', dispatch: { opId: 'op', setupId: 'setup' },
      workholding: { complete: true, omissions: [] },
    },
  } as unknown as ChamferWorkerPayload
  responses.length = 0
  await worker.onmessage!({ data: { type: 'COMPUTE_CHAMFER', payload } as unknown as WorkerRequestMsg })
  const done = responses.find(r => r.type === 'TOOLPATH_COMPLETE') as unknown as
    { moves: ToolpathMove[]; notices?: string[]; tipIntoStock?: ChamferTipIntoStock } | undefined
  if (!done) throw new Error(`no toolpath: ${JSON.stringify(responses.find(r => r.type === 'TOOLPATH_ERROR'))}`)
  return { moves: done.moves, notices: done.notices ?? [], tipIntoStock: done.tipIntoStock }
}

async function withoutReading<T>(run: () => Promise<T>): Promise<T> {
  reading.off = true
  try { return await run() } finally { reading.off = false }
}

const tipLine = (notices: readonly string[]) => notices.filter(n => /tip cuts full depth into uncut material/.test(n))

describe('P1-129: Chamfer tip into material no earlier operation removed', () => {
  it('first operation, holes never cut: both holes flagged, one console line, moves unchanged', async () => {
    const result = await chamfer(['hole-a', 'hole-b'], { noEarlierOperations: true })
    expect(result.tipIntoStock?.loopIds).toEqual(['hole-a', 'hole-b'])
    // about the whole tip circle of each hole (r = 5 - 0.5 tip shift): 2 x 2 pi 4.5 = 56.5 mm
    expect(result.tipIntoStock!.uncutMm).toBeGreaterThan(50)
    expect(tipLine(result.notices)).toEqual([expect.stringMatching(/at 2 edges \(\d+(\.\d)? mm\)/)])
    const plain = await withoutReading(() => chamfer(['hole-a', 'hole-b'], { noEarlierOperations: true }))
    expect(plain.tipIntoStock).toBeUndefined()
    expect(result.moves).toEqual(plain.moves)
  })

  it('after a bore of both holes: no warning, no line, moves unchanged', async () => {
    const earlier = { remainingStock: boredStock(['hole-a', 'hole-b']) }
    const result = await chamfer(['hole-a', 'hole-b'], earlier)
    expect(result.tipIntoStock).toBeUndefined()
    expect(tipLine(result.notices)).toEqual([])
    const plain = await withoutReading(() => chamfer(['hole-a', 'hole-b'], earlier))
    expect(result.moves).toEqual(plain.moves)
  })

  it('only one hole bored: only the other is named', async () => {
    const result = await chamfer(['hole-a', 'hole-b'], { remainingStock: boredStock(['hole-a']) })
    expect(result.tipIntoStock?.loopIds).toEqual(['hole-b'])
    expect(tipLine(result.notices)).toHaveLength(1)
  })

  it('tip offset 0 (tip on the edge) on bored holes: not flagged; on uncut holes: flagged', async () => {
    expect((await chamfer(['hole-a', 'hole-b'], { remainingStock: boredStock(['hole-a', 'hole-b']) }, 0)).tipIntoStock).toBeUndefined()
    expect((await chamfer(['hole-a', 'hole-b'], { noEarlierOperations: true }, 0)).tipIntoStock?.loopIds).toEqual(['hole-a', 'hole-b'])
  })

  it('earlier operations exist but none could be replayed: nothing is claimed', async () => {
    const result = await chamfer(['hole-a', 'hole-b'], {})
    expect(result.tipIntoStock).toBeUndefined()
  })

  it('outside edge with the stock already at the outline: not flagged; stock wider than the part and uncut: flagged', async () => {
    // stock = the plate: the tip runs outside it, in air
    expect((await chamfer(['outline'], { noEarlierOperations: true })).tipIntoStock).toBeUndefined()
    // stock 5 mm bigger all round, nothing cut yet: the tip runs in that margin
    const wide = createStockState({ minX: -5, minY: -5, minZ: 0, maxX: 65, maxY: 45, maxZ: TOP }, 0.2)
    wide.topZ.fill(TOP)
    // a replay that changed nothing is still what the earlier operations left
    const result = await chamfer(['outline'], { remainingStock: wide })
    expect(result.tipIntoStock?.loopIds).toEqual(['outline'])
  })
})

describe('P1-129: the card sign names the holes', () => {
  const geometry = [{ id: 'plate', loops: LOOPS.map(l => ({ ...l, layerId: 'l', area: 1 })) }] as unknown as ImportedGeometry[]
  const op = (patch: Partial<Operation>) => ({
    type: 'chamfer', status: 'ready', params: { geometryId: 'plate' },
    tipIntoStock: { loopIds: ['hole-a', 'hole-b'], uncutMm: 56.5 }, ...patch,
  }) as Operation

  it('same-size holes are counted, named by size', () => {
    expect(tipIntoStockText(op({}), geometry)).toMatch(/at Ø10(\.0+)? ?(mm)? hole × 2\./)
  })

  it('a named loop is named', () => {
    const named = [{ id: 'plate', loops: LOOPS.map(l => ({ ...l, name: l.id === 'hole-b' ? 'Dowel' : undefined })) }] as unknown as ImportedGeometry[]
    expect(tipIntoStockText(op({}), named)).toMatch(/hole, Dowel\./)
  })

  it('no sign unless a ready Chamfer has the reading', () => {
    expect(tipIntoStockText(op({ status: 'outdated' as Operation['status'] }), geometry)).toBeNull()
    expect(tipIntoStockText(op({ tipIntoStock: undefined }), geometry)).toBeNull()
    expect(tipIntoStockText(op({ type: 'contour_2d' }), geometry)).toBeNull()
  })
})
