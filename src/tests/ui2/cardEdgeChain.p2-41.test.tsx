// @vitest-environment jsdom
//
// P2-41: the Operation card on a modelled part was a dead end for Chamfer (and Engrave, V-carve):
// with no sketch or DXF it said "Use Pick on part below", but showed no pick on the part, offered
// no modelled body and so never turned Create on. The card now has the New Operation window's edge
// pick (WO-1939/1940/1941): Pick on part, click the edges, Done. These tests drive the REAL card:
//   1. A Chamfer card picks the top-edge loop of a modelled part, Create turns on, and the stored
//      operation is the one the window's Save stores for the same picks (references, loops).
//   2. Generate (the real chamfer engine and the real tool-reach trim, as the worker runs them)
//      cuts the WHOLE loop: the picked chain keeps the part out of the trim (WO-1941), so the sharp
//      body never eats the bevel (the P1-127 cut-nothing route).
//   3. An open chain is refused by name at Done and nothing is bound; Engrave takes it open.
//   4. V-carve and Engrave bind a chain the same way and turn Create on.
//   5. The card never points at a control it does not show.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, ModelItemPlacementRecord, Operation, Setup } from '../../types'
import type { ChamferWorkerPayload } from '../../lib/cam/types'
import { openSection, shown } from '../support/oneOpenSection'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, key: (i: number) => [...mem.keys()][i] ?? null,
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, String(v)),
  removeItem: (k: string) => mem.delete(k), clear: () => mem.clear(),
} })

const { buildChamferToolpath } = await import('../../lib/cam/chamfer2d')
const { checkHolderClearanceForToolpath, operationLabelForRequestType, trimToolpathToToolReach, wantsToolReachTrim } =
  await import('../../lib/cam/holderClearanceGate')

/** toolpathWorker.ts's response path in effect: build, then trim to the tool's reach. */
function runLikeTheWorker(type: string, payload: ChamferWorkerPayload): unknown[] {
  const moves = buildChamferToolpath(payload)
  const p = payload as unknown as Record<string, never>
  if (wantsToolReachTrim(p)) {
    return [...trimToolpathToToolReach({
      operation: operationLabelForRequestType(type), moves, tool: payload.tool, holder: p.holder, stockBlock: p.stockBlock,
      clearancePart: p.clearancePart, remainingStock: p.remainingStock, noEarlierOperations: p.noEarlierOperations,
      clearanceAllowanceMm: p.clearanceAllowanceMm, workholding: p.workholding, wcsLabel: p.wcsLabel,
    }).moves]
  }
  const clearance = checkHolderClearanceForToolpath({ operation: operationLabelForRequestType(type), moves, tool: payload.tool, holder: p.holder, stockBlock: p.stockBlock })
  if (clearance.status === 'collision') throw new Error(clearance.message)
  return moves
}

interface Move { type: string; x?: number; y?: number; z?: number; role?: string }
interface CapturedRequest { type: string; payload: ChamferWorkerPayload & { opId: string } }
let workerRequests: CapturedRequest[] = []
class ChamferEngineWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  postMessage(data: CapturedRequest | { request: unknown }): void {
    if ('request' in data) { queueMicrotask(() => this.onerror?.({ preventDefault() {} })); return }
    workerRequests.push(data)
    let response: unknown
    try {
      const moves = data.type === 'COMPUTE_CHAMFER' ? runLikeTheWorker(data.type, data.payload) : [{ type: 'feed', x: 0, y: 0, z: -1, role: 'cut' }]
      response = { type: 'TOOLPATH_COMPLETE', opId: data.payload.opId, moves, computeTimeMs: 1 }
    } catch (err) {
      response = { type: 'TOOLPATH_ERROR', opId: data.payload.opId, message: (err as Error).message }
    }
    queueMicrotask(() => this.onmessage?.({ data: response }))
  }
  terminate(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
}
Object.defineProperty(globalThis, 'Worker', { value: ChamferEngineWorker, configurable: true })

const { NewOperationModal } = await import('../../components/modals/NewOperationModal')
const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card')
const { defaultHeightIntent } = await import('../../lib/cam/heightIntent')
const { MODEL_EDGE_PICK_VIEWPORT_CAPABILITY } = await import('../../store/modelEdgeChainBinding')

// ---- the WO-1941 body: a 40x40 block, 10 high; on its top a 10x10 inner border and an open groove ----
const MODEL_ID = 'modelbody:F1'
const TOP_Z = 10
const OUTER = 20
const INNER = 5
const wedge = (a: string, b: string) => `(${[a, b].sort().join('∧')})`
const TOP_FACE = 'F1:BOX:zmax'
const SIDES = ['xmin', 'xmax', 'ymin', 'ymax']
const OUTER_EDGES = SIDES.map(s => wedge(`F1:BOX:${s}`, TOP_FACE))
const INNER_EDGES = SIDES.map(s => wedge(`F1:HOLE:${s}`, TOP_FACE))
const GROOVE_EDGES = ['a', 'b'].map(s => wedge(`F1:GROOVE:${s}`, TOP_FACE))
interface Pt2 { x: number; y: number }
const square = (h: number): Pt2[] => [{ x: -h, y: -h }, { x: h, y: -h }, { x: h, y: h }, { x: -h, y: h }]
const GROOVE: Pt2[] = [{ x: -15, y: 10 }, { x: 0, y: 15 }, { x: 15, y: 10 }]
const segs = (pts: Pt2[], closed: boolean) => Array.from({ length: closed ? pts.length : pts.length - 1 }, (_, i) => {
  const a = pts[i], b = pts[(i + 1) % pts.length]
  return [a.x, a.y, TOP_Z, b.x, b.y, TOP_Z]
})
function pack(entries: Array<{ id: string; polyline: number[] }>) {
  const edgePositions: number[] = []; const edgeOffsets = [0]; const edgeIds: string[] = []
  for (const e of entries) { edgePositions.push(...e.polyline); edgeOffsets.push(edgePositions.length / 3); edgeIds.push(e.id) }
  return { edgePositions, edgeOffsets, edgeIds }
}
const EDGES = pack([
  ...segs(square(OUTER), true).map((polyline, i) => ({ id: OUTER_EDGES[i], polyline })),
  ...segs(square(INNER), true).map((polyline, i) => ({ id: INNER_EDGES[i], polyline })),
  ...segs(GROOVE, false).map((polyline, i) => ({ id: GROOVE_EDGES[i], polyline })),
])
function blockMesh(h: number) {
  const pts = square(h); const positions: number[] = []; const indices: number[] = []
  for (const p of pts) positions.push(p.x, p.y, 0, p.x, p.y, TOP_Z)
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length
    indices.push(2 * i, 2 * j, 2 * j + 1, 2 * i, 2 * j + 1, 2 * i + 1)
  }
  indices.push(1, 3, 5, 1, 5, 7, 0, 4, 2, 0, 6, 4)
  return { positions, indices }
}
const STOCK_ID = 'p241-stock'
const bbox = (min: [number, number, number], max: [number, number, number]) => ({
  min: { x: min[0], y: min[1], z: min[2] }, max: { x: max[0], y: max[1], z: max[2] },
  size: { x: max[0] - min[0], y: max[1] - min[1], z: max[2] - min[2] },
  center: { x: (min[0] + max[0]) / 2, y: (min[1] + max[1]) / 2, z: (min[2] + max[2]) / 2 },
})
function modelBody(withEdges = true): ImportedGeometry {
  const mesh = blockMesh(OUTER)
  return {
    id: MODEL_ID, name: 'Model F1', type: 'model', format: 'model', filename: 'Model F1', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: bbox([-OUTER, -OUTER, 0], [OUTER, OUTER, TOP_Z]), modelItemId: 'legacy', stockId: STOCK_ID,
    modelBody: {
      ref: { bodyId: 'F1', stableIds: [TOP_FACE], version: 1 },
      display: {
        positions: mesh.positions, normals: [], indices: mesh.indices,
        edgePositions: withEdges ? EDGES.edgePositions : [], edgeOffsets: withEdges ? EDGES.edgeOffsets : [],
        bbox: { min: [-OUTER, -OUTER, 0], max: [OUTER, OUTER, TOP_Z] }, faceIds: [TOP_FACE],
        triFace: new Array(mesh.indices.length / 3).fill(0), ...(withEdges ? { edgeIds: EDGES.edgeIds } : {}),
      },
    },
  } as unknown as ImportedGeometry
}

function seed(withEdges = true) {
  const setup = {
    id: 'setup-1', name: 'Setup 1',
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 }, stockId: STOCK_ID },
    defaultHeightIntent: { ...defaultHeightIntent(), clearance: { reference: 'retract', offset: 22, provenance: 'user' } },
    stock: { type: 'rectangular', width: 100, height: 100, depth: 10, offsetX: 2, offsetY: 2, offsetZTop: 0, offsetZBottom: 0, material: 'al' },
    operations: [], notes: '',
  } as unknown as Setup
  const modelItemPlacements: ModelItemPlacementRecord[] = [{ modelItemId: 'legacy', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }]
  useCamStore.setState({
    project: { ...useCamStore.getState().project, geometry: [modelBody(withEdges)],
      stocks: [{ id: STOCK_ID, name: 'Stock', mode: 'explicit' as const, bounds: bbox([-50, -50, 0], [50, 50, TOP_Z]), position: { x: -50, y: -50, z: 0 } }],
      setups: [setup], activeSetupId: setup.id, modelItemPlacements },
    toolLibrary: [
      { id: 'chamfer-90', name: 'CHAMFER90', type: 'chamfer_mill', diameter: 6, tipDiameter: 0, angleFromAxisDeg: 45, fluteLength: 10, shankDiameter: 6, overallLength: 50, numberOfFlutes: 2 },
      { id: 'vbit-90', name: 'VBIT90', type: 'v_bit', diameter: 6, tipDiameter: 0, angleFromAxisDeg: 45, fluteLength: 10, shankDiameter: 6, overallLength: 50, numberOfFlutes: 2 },
    ] as never,
  })
}

type PickCallback = (sel: { geoId: string; kind: 'face' | 'edge'; index: number; isModelEdge?: boolean }, nowSelected: boolean) => void
let armed: PickCallback | null = null
let pickMode: string | null = null
beforeEach(() => {
  workerRequests = []
  act(() => { useCamStore.getState().newProject() })
  armed = null; pickMode = null
  ;(window as unknown as Record<string, unknown>).__cncViewport = {
    clearScene: vi.fn(), rebuildStock: vi.fn(), setPartPickMode: vi.fn(), setSelectedPart: vi.fn(), setOperationFocus: vi.fn(),
    setPickedLoops: vi.fn(), setPickedBrepSelections: vi.fn(), setLoopPickMode: vi.fn(),
    setBrepPickMode: vi.fn((kind: string | null, cb?: PickCallback | null) => { pickMode = kind; armed = kind !== null && cb ? cb : null }),
    [MODEL_EDGE_PICK_VIEWPORT_CAPABILITY]: () => true,
  }
})
afterEach(() => {
  cleanup()
  act(() => card.cancelOperationCreate())
  delete (window as unknown as Record<string, unknown>).__cncViewport
})

const press = (testId: string) => { const el = shown(testId); fireEvent.click(within(el).queryByRole('button') ?? el) }
const clickEdge = (id: string, on = true) => act(() => { armed!({ geoId: MODEL_ID, kind: 'edge', index: EDGES.edgeIds.indexOf(id), isModelEdge: true }, on) })
const ops = (): Operation[] => useCamStore.getState().project.setups[0].operations
const draft = () => card.useOperationCreateTarget.getState()!.draft

function openCard(type: string, tool: string) {
  act(() => card.requestOperationCreate(type))
  render(<card.OperationCreateCard />)
  fireEvent.change(shown('operation-card-tool-select').querySelector('select')!, { target: { value: tool } })
}
function cardPickEdges(ids: readonly string[]) {
  openSection('opschema-group-geometry')
  press('operation-card-edge-pick-start')
  expect(pickMode, 'the card arms the edge pick in the view').toBe('edge')
  for (const id of ids) clickEdge(id)
  expect(screen.getByTestId('operation-card-edge-pick-count').textContent).toBe(`Pick edges (${ids.length})`)
  press('operation-card-edge-pick-done')
}
async function createOn() {
  await waitFor(() => expect(screen.queryByTestId('operation-card-create-reason')?.textContent ?? null).toBeNull(), { timeout: 20_000 })
}
function cardCreate(): Operation {
  let result: ReturnType<typeof card.createFromDraft> | undefined
  act(() => { result = card.createFromDraft(card.useOperationCreateTarget.getState()!) })
  expect(result).toEqual({ ok: true, id: expect.any(String) })
  return ops()[ops().length - 1]
}
async function generate(opId: string): Promise<Operation> {
  await act(async () => { await useCamStore.getState().computeOperationToolpath('setup-1', opId) })
  await waitFor(() => {
    const op = ops().find(o => o.id === opId)!
    expect(op.status, `errorMessage: ${op.errorMessage}`).toBe('ready')
  })
  return ops().find(o => o.id === opId)!
}
const key = (x: number, y: number) => `${x.toFixed(3)},${y.toFixed(3)}`

// the window's Save for the same picks (WO-1941's own steps)
async function windowChamfer(ids: readonly string[]): Promise<Operation> {
  render(<NewOperationModal />)
  act(() => { useCamStore.getState().openModal('new-operation') })
  fireEvent.click(screen.getByText('2D Chamfer'))
  fireEvent.click(screen.getByText('Geometry'))
  fireEvent.change(screen.getByTestId('op-geometry-select'), { target: { value: MODEL_ID } })
  fireEvent.click(screen.getByTestId('model-pick-edges'))
  for (const id of ids) clickEdge(id)
  fireEvent.click(screen.getByTestId('model-edges-done'))
  fireEvent.click(screen.getByText('Tool'))
  fireEvent.click(screen.getByText('CHAMFER90'))
  const create = () => screen.getByTestId('op-create') as HTMLButtonElement
  await waitFor(() => expect(create().disabled, create().getAttribute('data-tooltip') ?? '').toBe(false), { timeout: 20_000 })
  fireEvent.click(create())
  await waitFor(() => expect(ops().length).toBe(1))
  const op = ops()[0]
  cleanup()
  act(() => { useCamStore.getState().closeModal?.() })
  return op
}

describe('P2-41: a Chamfer card picks the edge loop of a modelled part', () => {
  it('Pick on part binds the top-edge loop, Create turns on, and Create stores what the window stores', async () => {
    seed()
    const fromWindow = await windowChamfer(OUTER_EDGES)
    useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(x => ({ ...x, operations: [] })) } }))

    openCard('chamfer', 'chamfer-90')
    openSection('opschema-group-geometry')
    // before: the note points at the pick the card now shows
    expect(screen.getByTestId('operation-card-geometry-none').textContent).toContain('Pick on part')
    expect(screen.getByTestId('operation-card-edge-pick')).toBeTruthy()
    cardPickEdges(OUTER_EDGES)
    expect(pickMode, 'Done ends the pick').toBeNull()
    expect((draft().params as Record<string, unknown>).geometryId).toBe(MODEL_ID)
    expect(screen.getByTestId('operation-card-geometry-name').textContent).toBe('Model F1')
    expect(screen.getByTestId('operation-card-loop-count').textContent).toBe('1')
    expect(screen.queryByTestId('operation-card-geometry-none')).toBeNull()
    await createOn()
    const created = cardCreate()
    expect(created.type).toBe('chamfer')
    expect(created.modelReferences).toEqual(fromWindow.modelReferences)
    expect(created.modelReferences).toEqual([{ bodyId: 'F1', modelItemId: 'legacy', stableIds: OUTER_EDGES, role: 'edge-chain' }])
    expect((created.params as unknown as { loopIds: string[] }).loopIds).toEqual((fromWindow.params as unknown as { loopIds: string[] }).loopIds)
    expect((created.params as unknown as { geometryId: string }).geometryId).toBe(MODEL_ID)
    expect(created.geometrySelections).toEqual(fromWindow.geometrySelections)
  }, 60_000) // WO-2745: a hang guard, never a speed limit

  it('Generate cuts the whole loop: the sharp part is kept out of the reach trim (no cut-nothing)', async () => {
    seed()
    openCard('chamfer', 'chamfer-90')
    cardPickEdges(OUTER_EDGES)
    await createOn()
    const op = await generate(cardCreate().id)
    const request = [...workerRequests].reverse().find(r => r.payload.opId === op.id)!
    expect(request.type).toBe('COMPUTE_CHAMFER')
    // WO-1941: the picked chain hands no part to the trim (the body holds the corner it bevels)
    expect((request.payload as unknown as Record<string, unknown>).clearancePart).toBeUndefined()
    const sent = (request.payload.loops as unknown as Array<{ closed: boolean; points: Pt2[] }>).filter(l => l.closed)
    expect(sent).toHaveLength(1)
    const xs = sent[0].points.map(p => p.x)
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(2 * OUTER, 3)
    const cuts = ((op.toolpathMoves ?? []) as unknown as Move[]).filter(m => m.type === 'feed' && m.role === 'cut')
    expect(cuts.length).toBeGreaterThan(0)
    // the whole loop: every side of the 40x40 top edge is cut along its full length. A new Chamfer
    // picks its tip offset (P7, the owner 11-25): 0.9 mm for this 6 mm 90 deg bit (the engaged band starts
    // at 30% of the radius) and nothing beside the edge stops it, so the path rides 0.9 mm outside
    // the edge with the tip 0.9 mm below the default 1 mm chamfer.
    const tipOffset = 0.9
    expect((op.params as unknown as { tipOffsetAuto?: boolean }).tipOffsetAuto).toBe(true)
    const off = OUTER + tipOffset
    const onSide = (m: Move) => Math.abs(Math.abs(m.x!) - off) < 0.05 || Math.abs(Math.abs(m.y!) - off) < 0.05
    expect(cuts.every(onSide), 'every cut rides the picked loop').toBe(true)
    for (const c of square(off)) {
      expect(cuts.some(m => Math.hypot(m.x! - c.x, m.y! - c.y) < 0.05), `corner ${key(c.x, c.y)}`).toBe(true)
    }
    // the lap starts where the ramp lands (the move before the first cut) and closes past it
    const moves = (op.toolpathMoves ?? []) as unknown as Move[]
    const lap = [moves[moves.indexOf(cuts[0]) - 1], ...cuts]
    let length = 0
    for (let i = 1; i < lap.length; i++) length += Math.hypot(lap[i].x! - lap[i - 1].x!, lap[i].y! - lap[i - 1].y!)
    expect(length).toBeGreaterThanOrEqual(8 * off - 0.01)
    expect(cuts.every(m => Math.abs(m.z! - (TOP_Z - 1 - tipOffset)) < 0.01), 'the tip rides 1 mm + the tip offset below the top').toBe(true)
  }, 60_000)

  it('an open chain is refused by name at Done; nothing is bound and Create stays off', async () => {
    seed()
    openCard('chamfer', 'chamfer-90')
    cardPickEdges(GROOVE_EDGES)
    expect(pickMode, 'the pick stays armed for another try').toBe('edge')
    expect(screen.getByTestId('operation-card-edge-pick-note').getAttribute('data-tooltip') ?? screen.getByTestId('operation-card-edge-pick-note').textContent)
      .toMatch(/closed/)
    expect(draft().modelReferences).toBeUndefined()
    expect((draft().params as Record<string, unknown>).geometryId ?? '').toBe('')
    press('operation-card-edge-pick-cancel')
    expect(pickMode).toBeNull()
  }, 60_000)

  it('a second click takes an edge off; an edge on nothing modelled is refused', () => {
    seed()
    openCard('chamfer', 'chamfer-90')
    openSection('opschema-group-geometry')
    press('operation-card-edge-pick-start')
    clickEdge(OUTER_EDGES[0]); clickEdge(OUTER_EDGES[1]); clickEdge(OUTER_EDGES[1], false)
    expect(screen.getByTestId('operation-card-edge-pick-count').textContent).toBe('Pick edges (1)')
    act(() => { armed!({ geoId: MODEL_ID, kind: 'edge', index: 0 }, true) })
    expect(screen.getByTestId('operation-card-edge-pick-note')).toBeTruthy()
    expect(screen.getByTestId('operation-card-edge-pick-count').textContent).toBe('Pick edges (1)')
  })
})

describe('P2-41: Engrave and V-carve take the same pick', () => {
  it('V-carve binds the closed inner loop and Create turns on', async () => {
    seed()
    openCard('vcarve', 'vbit-90')
    cardPickEdges(INNER_EDGES)
    expect(draft().modelReferences).toEqual([{ bodyId: 'F1', modelItemId: 'legacy', stableIds: INNER_EDGES, role: 'edge-chain' }])
    await createOn()
    expect(cardCreate().modelReferences).toEqual([{ bodyId: 'F1', modelItemId: 'legacy', stableIds: INNER_EDGES, role: 'edge-chain' }])
  }, 60_000)

  it('Engrave follows the open groove and Create turns on', async () => {
    seed()
    openCard('engrave', 'vbit-90')
    cardPickEdges(GROOVE_EDGES)
    expect(screen.queryByTestId('operation-card-edge-pick-note')).toBeNull()
    expect(draft().modelReferences).toEqual([{ bodyId: 'F1', modelItemId: 'legacy', stableIds: GROOVE_EDGES, role: 'edge-chain' }])
    await createOn()
    const created = cardCreate()
    expect(created.geometrySelections?.length).toBe(1)
  }, 60_000)
})

describe('P2-41: the card never points at a control it does not show', () => {
  it('a part with no pickable edges: no pick, and the note does not point at one', () => {
    seed(false)
    for (const type of ['chamfer', 'engrave', 'vcarve']) {
      openCard(type, type === 'chamfer' ? 'chamfer-90' : 'vbit-90')
      openSection('opschema-group-geometry')
      expect(screen.queryByTestId('operation-card-edge-pick')).toBeNull()
      expect(screen.getByTestId('operation-card-geometry-none').textContent).toBe('No sketch or DXF outlines in this setup yet.')
      cleanup()
      act(() => card.cancelOperationCreate())
    }
  })
})
