// @vitest-environment jsdom
//
// P1-127 (from the P1-126 measurement): a Chamfer computed with a sharp-edged MODELED BODY handed
// that body to the reach trim as the part, and the trim took the whole loop away - the body still
// holds the corner the chamfer removes. WO-1941 already kept the body out for a picked edge chain.
//
// Routes an operator can reach, measured through the real store, the real chamfer engine and the
// real reach trim the production worker applies (the harness is chamferModelEdge.wo1941's):
//   - the Chamfer card itself never offers the body and refuses a draft or edit naming it;
//   - the full editor IS reachable (a stored 3D operation's Faces Edit opens it), and its Type can
//     turn that operation into a Chamfer of the body's Section loop on the Stock top datum. Before
//     this fix that Chamfer cut 0 mm of its 160 mm loop; now every Chamfer leaves the body out of
//     the trim, as the edge-chain Chamfer does, and the whole loop is cut;
//   - the body's own modeled chamfer filled "From the model" cuts its whole loop, moves unchanged.
// Walls and floors: the trim now gets exactly what the edge-chain and sketch Chamfers get (stock,
// remaining stock, workholding), so the wall/floor cases of chamferBesideWall.p7-19 cover it.


import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, Fragment } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type {
  ImportedGeometry, ModelItemPlacementRecord, Operation, Setup,
} from '../../types'
import type { ChamferWorkerPayload } from '../../lib/cam/types'
import { typedMock } from '../support/typedMock'

// The clamp of the obstacle scene is a workholding STL; its bytes come from this map.
const stlBytes = vi.hoisted(() => new Map<string, ArrayBuffer>())
vi.mock('../../lib/stlCache', async (importOriginal) => typedMock<typeof import('../../lib/stlCache')>({
  ...await importOriginal<typeof import('../../lib/stlCache')>(),
  loadCachedSTL: vi.fn(async (id: string) => stlBytes.get(id) ?? null),
}))

const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (key) => mem.get(key) ?? null,
  key: (index) => Array.from(mem.keys())[index] ?? null,
  removeItem: (key) => { mem.delete(key) },
  setItem: (key, value) => { mem.set(key, String(value)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

const { buildChamferToolpath } = await import('../../lib/cam/chamfer2d')
const {
  checkHolderClearanceForToolpath, operationLabelForRequestType, trimToolpathToToolReach, wantsToolReachTrim,
} = await import('../../lib/cam/holderClearanceGate')

/** toolpathWorker.ts's response path, verbatim in effect: build, then trim to
 *  the tool's reach when the request carries the part/clearance/workholding. */
function runLikeTheWorker(type: string, payload: ChamferWorkerPayload): unknown[] {
  const moves = buildChamferToolpath(payload)
  const p = payload as unknown as Record<string, never>
  if (wantsToolReachTrim(p)) {
    return [...trimToolpathToToolReach({
      operation: operationLabelForRequestType(type),
      moves, tool: payload.tool, holder: p.holder, stockBlock: p.stockBlock,
      clearancePart: p.clearancePart, remainingStock: p.remainingStock,
      noEarlierOperations: p.noEarlierOperations, clearanceAllowanceMm: p.clearanceAllowanceMm,
      workholding: p.workholding, wcsLabel: p.wcsLabel,
    }).moves]
  }
  const clearance = checkHolderClearanceForToolpath({
    operation: operationLabelForRequestType(type), moves, tool: payload.tool,
    holder: p.holder, stockBlock: p.stockBlock,
  })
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
    // The off-page post-process worker (store/toolpathPostprocess.ts): report
    // "cannot start a module worker" so it runs its own in-page fallback.
    if ('request' in data) {
      queueMicrotask(() => this.onerror?.({ preventDefault() {} }))
      return
    }
    workerRequests.push(data)
    let response: unknown
    try {
      const moves = data.type === 'COMPUTE_CHAMFER'
        ? runLikeTheWorker(data.type, data.payload)
        : [{ type: 'feed', x: 0, y: 0, z: -1, role: 'cut' }]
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
const { defaultHeightIntent } = await import('../../lib/cam/heightIntent')
const { MODEL_EDGE_PICK_VIEWPORT_CAPABILITY } = await import('../../store/modelEdgeChainBinding')

const MODEL_ID = 'modelbody:F1'
const SKETCH_ID = 'sketch-1'
const BODY_ID = 'F1'
const TOP_Z = 10
const OUTER_HALF = 20
const INNER_HALF = 5

const wedge = (a: string, b: string) => `(${[a, b].sort().join('∧')})`
const TOP_FACE = 'F1:BOX:zmax'
const SIDES = ['xmin', 'xmax', 'ymin', 'ymax']
const OUTER_EDGE_IDS = SIDES.map((s) => wedge(`F1:BOX:${s}`, TOP_FACE))
const INNER_EDGE_IDS = SIDES.map((s) => wedge(`F1:HOLE:${s}`, TOP_FACE))
const GROOVE_EDGE_IDS = ['a', 'b'].map((s) => wedge(`F1:GROOVE:${s}`, TOP_FACE))

interface Pt2 { x: number; y: number }
function squareCorners(halfSize: number): Pt2[] {
  return [
    { x: -halfSize, y: -halfSize }, { x: halfSize, y: -halfSize },
    { x: halfSize, y: halfSize }, { x: -halfSize, y: halfSize },
  ]
}
/** The open groove: (-15,10) -> (0,15) -> (15,10), two edges. */
const GROOVE: Pt2[] = [{ x: -15, y: 10 }, { x: 0, y: 15 }, { x: 15, y: 10 }]

function polylineEdges(pts: Pt2[], closed: boolean): number[][] {
  const count = closed ? pts.length : pts.length - 1
  return Array.from({ length: count }, (_, i) => {
    const a = pts[i], b = pts[(i + 1) % pts.length]
    return [a.x, a.y, TOP_Z, b.x, b.y, TOP_Z]
  })
}
function packEdges(entries: Array<{ id: string; polyline: number[] }>) {
  const edgePositions: number[] = []
  const edgeOffsets: number[] = [0]
  const edgeIds: string[] = []
  for (const entry of entries) {
    edgePositions.push(...entry.polyline)
    edgeOffsets.push(edgePositions.length / 3)
    edgeIds.push(entry.id)
  }
  return { edgePositions, edgeOffsets, edgeIds }
}
/** Walls plus a solid TOP face at TOP_Z: the part whose edges are chamfered. */
function wallMesh(halfSize: number) {
  const pts = squareCorners(halfSize)
  const positions: number[] = []
  const indices: number[] = []
  for (const p of pts) positions.push(p.x, p.y, 0, p.x, p.y, TOP_Z)
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length
    const b0 = 2 * i, t0 = 2 * i + 1, b1 = 2 * j, t1 = 2 * j + 1
    indices.push(b0, b1, t1, b0, t1, t0)
  }
  indices.push(1, 3, 5, 1, 5, 7, 0, 4, 2, 0, 6, 4)
  return { positions, indices }
}

const EDGE_TABLE = packEdges([
  ...polylineEdges(squareCorners(OUTER_HALF), true).map((polyline, i) => ({ id: OUTER_EDGE_IDS[i], polyline })),
  ...polylineEdges(squareCorners(INNER_HALF), true).map((polyline, i) => ({ id: INNER_EDGE_IDS[i], polyline })),
  ...polylineEdges(GROOVE, false).map((polyline, i) => ({ id: GROOVE_EDGE_IDS[i], polyline })),
])

const STOCK_ID = 'wo1941-stock'
const bbox = (min: [number, number, number], max: [number, number, number]) => ({
  min: { x: min[0], y: min[1], z: min[2] }, max: { x: max[0], y: max[1], z: max[2] },
  size: { x: max[0] - min[0], y: max[1] - min[1], z: max[2] - min[2] },
  center: { x: (min[0] + max[0]) / 2, y: (min[1] + max[1]) / 2, z: (min[2] + max[2]) / 2 },
})

function modelBody(): ImportedGeometry {
  const mesh = wallMesh(OUTER_HALF)
  return {
    id: MODEL_ID, name: 'Model F1', type: 'model', format: 'model', filename: 'Model F1', loaded: true,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    boundingBox: bbox([-OUTER_HALF, -OUTER_HALF, 0], [OUTER_HALF, OUTER_HALF, TOP_Z]),
    modelItemId: 'legacy',
    stockId: STOCK_ID,
    modelBody: {
      ref: { bodyId: BODY_ID, stableIds: [TOP_FACE], version: 1 },
      display: {
        positions: mesh.positions, normals: [], indices: mesh.indices,
        edgePositions: EDGE_TABLE.edgePositions, edgeOffsets: EDGE_TABLE.edgeOffsets,
        bbox: { min: [-OUTER_HALF, -OUTER_HALF, 0], max: [OUTER_HALF, OUTER_HALF, TOP_Z] },
        faceIds: [TOP_FACE],
        triFace: new Array(mesh.indices.length / 3).fill(0),
        edgeIds: EDGE_TABLE.edgeIds,
      },
    },
  } as unknown as ImportedGeometry
}

/** The SAME square drawn as a sketch: a flat curves_2d part placed ON the
 *  body's top (Z 10), so its "geometry face" datum is the plane the picked
 *  edges lie on - the like-for-like sketch a chamfer of those edges needs. */
function sketch(): ImportedGeometry {
  return {
    id: SKETCH_ID, name: 'Sketch of the edges', filename: 'sketch.dxf',
    type: 'curves_2d', format: 'dxf', loaded: true,
    position: { x: 0, y: 0, z: TOP_Z }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: bbox([-INNER_HALF, -INNER_HALF, 0], [INNER_HALF, INNER_HALF, 0]),
    stockId: STOCK_ID,
    loops: [{
      id: 'sketch-square', layerId: 'sketch-layer', closed: true, type: 'contour',
      points: squareCorners(INNER_HALF), area: (2 * INNER_HALF) ** 2,
    }],
    layers2d: [{ id: 'sketch-layer', name: 'Sketch', color: '#fff', visible: true }],
  } as unknown as ImportedGeometry
}

function seedProject() {
  const setup = {
    id: 'setup-1', name: 'Setup 1',
    wcs: {
      id: 'wcs-1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      stockId: STOCK_ID,
    },
    defaultHeightIntent: {
      ...defaultHeightIntent(),
      clearance: { reference: 'retract', offset: 22, provenance: 'user' },
    },
    stock: {
      type: 'rectangular', width: 100, height: 100, depth: 10,
      offsetX: 2, offsetY: 2, offsetZTop: 0, offsetZBottom: 0, material: 'al',
    },
    operations: [], notes: '',
  } as unknown as Setup
  const modelItemPlacements: ModelItemPlacementRecord[] = [
    { modelItemId: 'legacy', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } },
  ]
  const current = useCamStore.getState()
  useCamStore.setState({
    project: {
      ...current.project,
      geometry: [modelBody(), sketch()],
      stocks: [{
        id: STOCK_ID, name: 'Stock', mode: 'explicit' as const,
        bounds: bbox([-50, -50, 0], [50, 50, TOP_Z]),
        position: { x: -50, y: -50, z: 0 },
      }],
      setups: [setup], activeSetupId: setup.id, modelItemPlacements,
    },
    toolLibrary: [{
      id: 'chamfer-90', name: 'CHAMFER90', type: 'chamfer_mill', diameter: 6,
      tipDiameter: 0, angleFromAxisDeg: 45,
      fluteLength: 10, shankDiameter: 6, overallLength: 50, numberOfFlutes: 2,
    } as never],
  })
}

type PickCallback = (
  sel: { geoId: string; kind: 'face' | 'edge'; index: number; isModelEdge?: boolean },
  nowSelected: boolean,
) => void
let capturedPickCallback: PickCallback | null = null

function stubViewport() {
  capturedPickCallback = null
  ;(window as unknown as Record<string, unknown>).__cncViewport = {
    clearScene: vi.fn(),
    rebuildStock: vi.fn(),
    setPartPickMode: vi.fn(),
    setSelectedPart: vi.fn(),
    setPickedLoops: vi.fn(),
    setPickedBrepSelections: vi.fn(),
    setBrepPickMode: vi.fn((kind: string | null, cb?: PickCallback | null) => {
      capturedPickCallback = kind !== null && cb ? cb : null
    }),
    [MODEL_EDGE_PICK_VIEWPORT_CAPABILITY]: () => true,
  }
}

beforeEach(() => {
  workerRequests = []
  act(() => { useCamStore.getState().newProject() })
  stubViewport()
})
afterEach(() => {
  cleanup()
  delete (window as unknown as Record<string, unknown>).__cncViewport
})

function openWizard(opLabel: string, geoId: string) {
  render(createElement(NewOperationModal))
  act(() => { useCamStore.getState().openModal('new-operation') })
  fireEvent.click(screen.getByText(opLabel))
  fireEvent.click(screen.getByText('Geometry'))
  fireEvent.change(screen.getByTestId('op-geometry-select'), { target: { value: geoId } })
}
function pickEdges(ids: readonly string[]) {
  fireEvent.click(screen.getByTestId('model-pick-edges'))
  expect(capturedPickCallback).not.toBeNull()
  for (const id of ids) {
    const index = EDGE_TABLE.edgeIds.indexOf(id)
    act(() => { capturedPickCallback!({ geoId: MODEL_ID, kind: 'edge', index, isModelEdge: true }, true) })
  }
  fireEvent.click(screen.getByTestId('model-edges-done'))
}
function createButton(): HTMLButtonElement {
  return screen.getByTestId('op-create') as HTMLButtonElement
}
const ops = (): Operation[] => useCamStore.getState().project.setups[0].operations
async function waitReady(opId: string): Promise<Operation> {
  await waitFor(() => {
    const op = ops().find((o) => o.id === opId)!
    expect(op.status, `errorMessage: ${op.errorMessage}`).toBe('ready')
  })
  return ops().find((o) => o.id === opId)!
}
function chamferRequestFor(opId: string): CapturedRequest {
  const request = [...workerRequests].reverse().find((r) => r.payload.opId === opId)
  expect(request, `no toolpath worker request for ${opId}`).toBeTruthy()
  expect(request!.type).toBe('COMPUTE_CHAMFER')
  return request!
}
const key = (x: number, y: number) => `${x.toFixed(3)},${y.toFixed(3)}`
/** Every XY the engine CUTS through (feed moves with role 'cut'). */
function cutXY(moves: readonly Move[]): Set<string> {
  return new Set(
    moves.filter((m) => m.type === 'feed' && m.role === 'cut' && m.x !== undefined && m.y !== undefined)
      .map((m) => key(m.x!, m.y!)),
  )
}
function toolpathOf(op: Operation): Move[] {
  return (op.toolpathMoves ?? []) as unknown as Move[]
}


const toolpaths = await import('../../store/slices/toolpaths')
const { SECTION_TYPES } = await import('../../ui2/operation-card/section')
const { OperationPropertiesCard } = await import('../../ui2/operation-card/OperationCard')
const { NewOperationHost } = await import('../../ui2/shell/hosts')

function cutLengthMm(moves: readonly Move[]): number {
  let len = 0
  let prev: Move | undefined
  for (const m of moves) {
    if (prev && m.type === 'feed' && m.role === 'cut' && m.x !== undefined && prev.x !== undefined) {
      len += Math.hypot(m.x - prev.x!, m.y! - prev.y!)
    }
    if (m.x !== undefined) prev = m
  }
  return len
}

const SECTION_LAYER = 'p1-127-section'
/** What Section at Z lands on the body: its 40x40 outline at `z`. */
function landSection(z: number): string {
  act(() => {
    useCamStore.getState().appendGeometryProjection(MODEL_ID, [{
      id: 'sec-outer', points: squareCorners(OUTER_HALF), closed: true, type: 'contour', layerId: SECTION_LAYER, area: 1600,
    } as never], {
      id: SECTION_LAYER, name: 'Section', color: '#888', visible: true, derived: true, frame: 'geometry_local',
      projectionPlane: { origin: { x: 0, y: 0, z }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, normal: { x: 0, y: 0, z: 1 } },
    } as never)
  })
  const loops = useCamStore.getState().project.geometry.find(g => g.id === MODEL_ID)!.loops ?? []
  expect(loops).toHaveLength(1)
  return loops[0].id
}
/** The body with a 1 mm x 45 deg chamfer modeled on its outer top edge. */
function chamferTheBodyModel() {
  const rings: Array<[number, number]> = [[OUTER_HALF, 0], [OUTER_HALF, TOP_Z - 1], [OUTER_HALF - 1, TOP_Z]]
  const positions: number[] = []
  const indices: number[] = []
  const start: number[] = []
  for (const [h, z] of rings) {
    start.push(positions.length / 3)
    for (const c of squareCorners(h)) positions.push(c.x, c.y, z)
  }
  for (let r = 0; r + 1 < rings.length; r++) {
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      const a = start[r] + i, b = start[r] + j, c = start[r + 1] + j, d = start[r + 1] + i
      indices.push(a, b, c, a, c, d)
    }
  }
  const b0 = start[0], t0 = start[rings.length - 1]
  indices.push(b0, b0 + 2, b0 + 1, b0, b0 + 3, b0 + 2, t0, t0 + 1, t0 + 2, t0, t0 + 2, t0 + 3)
  useCamStore.setState(st => ({ project: { ...st.project, geometry: st.project.geometry.map(g => g.id !== MODEL_ID ? g : {
    ...g, modelBody: { ...g.modelBody!, display: { ...g.modelBody!.display!, positions, indices, triFace: new Array(indices.length / 3).fill(0) } },
  } as ImportedGeometry) } }))
}
/** The full editor's Tool and Heights tabs: the chamfer mill, then the datum (if given). */
function toolAndDatum(datum?: string) {
  fireEvent.click(screen.getAllByText('Tool')[0])
  fireEvent.click(screen.getByText('CHAMFER90'))
  fireEvent.click(screen.getAllByText('Heights')[0])
  if (datum) fireEvent.change(screen.getByTestId('chamfer-ref-plane'), { target: { value: datum } })
}
async function saveWhenReady() {
  await waitFor(() => expect(createButton().disabled, createButton().getAttribute('data-tooltip') ?? '').toBe(false), { timeout: 10_000 })
  await act(async () => { fireEvent.click(createButton()) })
}
/** The whole 4 x 40 mm loop, just outside the edge, with nothing sent to the trim as the part. */
function expectWholeLoop(opId: string) {
  const request = chamferRequestFor(opId)
  expect('clearancePart' in (request.payload as object), 'the body went to the reach trim as the part').toBe(false)
  expect((request.payload as unknown as { stockBlock?: unknown }).stockBlock).toBeTruthy()
  const moves = toolpathOf(ops().find(o => o.id === opId)!)
  expect(cutLengthMm(moves), 'cut length, mm').toBeGreaterThanOrEqual(8 * OUTER_HALF)
  const cuts = [...cutXY(moves)].map(k => k.split(',').map(Number))
  for (const [axis, sign] of [[0, 1], [0, -1], [1, 1], [1, -1]]) {
    expect(cuts.filter(p => sign * p[axis] >= OUTER_HALF && sign * p[axis] < OUTER_HALF + 3).length, `side ${axis} ${sign}`).toBeGreaterThan(0)
  }
}

describe('P1-127: a Chamfer the full editor makes of a modeled body cuts its whole loop', () => {
  it('a stored Parallel card: Faces Edit -> Type 2D Chamfer -> the body\'s Section loop on Stock top -> Save cuts all 160 mm (was 0)', async () => {
    seedProject()
    landSection(TOP_Z - 0.5)
    useCamStore.setState({ toolLibrary: [...useCamStore.getState().toolLibrary, { id: 'flat6', name: 'Flat6', type: 'flat_end_mill',
      diameter: 6, fluteLength: 10, shankDiameter: 6, overallLength: 50, numberOfFlutes: 2 } as never] })
    let draft = toolpaths.newOperationDraft('setup-1', 'parallel_3d')
    draft = toolpaths.editDraftValue(draft, 'toolId', 'flat6')
    draft = toolpaths.editDraftValue(draft, 'geometrySelections', [MODEL_ID] as never)
    const made = toolpaths.buildOperationFromDraft('setup-1', draft, 'p1127-parallel')
    act(() => {
      useCamStore.getState().addOperation('setup-1', made.op)
      useCamStore.getState().setActiveOperation('p1127-parallel')
    })
    render(createElement(Fragment, null, createElement(NewOperationHost), createElement(OperationPropertiesCard)))
    fireEvent.click(screen.getAllByText('Geometry')[0])
    fireEvent.click(screen.getByTestId('operation-card-faces-edit'))
    expect(useCamStore.getState().activeModal).toBe('edit-operation')
    fireEvent.click(screen.getByText('Type & Name'))
    fireEvent.click(screen.getByText('2D Chamfer'))
    fireEvent.click(screen.getAllByText('Geometry')[0])
    fireEvent.change(screen.getByTestId('op-geometry-select'), { target: { value: MODEL_ID } })
    fireEvent.click(screen.getByRole('button', { name: /All loops/ }))
    toolAndDatum('stock_top')
    await saveWhenReady()
    const op = await waitReady('p1127-parallel')
    expect(op.type).toBe('chamfer')
    expect((op.params as { geometryId?: string }).geometryId).toBe(MODEL_ID)
    expect(op.modelReferences?.some(r => r.role === 'edge-chain') ?? false).toBe(false)
    expectWholeLoop(op.id)
    // the sharp edge's bevel: 1 mm wide, under the stock top (Z 10). P7-21 (owner card 11-25): a new
    // Chamfer picks its tip offset; the request carries the 6 mm 90 deg bit's target, 0.9 mm (this
    // file's stand-in worker builds at the requested value, without the real worker's search).
    const zs = new Set(toolpathOf(op).filter(m => m.type === 'feed' && m.role === 'cut').map(m => m.z!.toFixed(3)))
    expect([...zs]).toEqual([(TOP_Z - 1.9).toFixed(3)])
  })

  it('the same Chamfer in the window: the Section loop on Stock top cuts the whole loop', async () => {
    seedProject()
    landSection(TOP_Z - 0.5)
    openWizard('2D Chamfer', MODEL_ID)
    fireEvent.click(screen.getByRole('button', { name: /All loops/ }))
    toolAndDatum('stock_top')
    await saveWhenReady()
    await waitFor(() => expect(ops()).toHaveLength(1))
    const op = await waitReady(ops()[0].id)
    expectWholeLoop(op.id)
  })

  it('the body\'s own modeled chamfer, filled From the model, cuts its whole loop', async () => {
    seedProject()
    chamferTheBodyModel()
    landSection(TOP_Z - 1.5)
    openWizard('2D Chamfer', MODEL_ID)
    await waitFor(() => expect(screen.getByTestId('chamfer-from-model-all')).toBeTruthy())
    fireEvent.click(screen.getByTestId('chamfer-from-model-all'))
    toolAndDatum()
    await saveWhenReady()
    await waitFor(() => expect(ops()).toHaveLength(1))
    const op = await waitReady(ops()[0].id)
    expect((op.params as { modeledChamfer?: unknown }).modeledChamfer).toBeTruthy()
    expectWholeLoop(op.id)
  })

  it('the trim gets what the edge-chain Chamfer of the same edges gets (so the wall/floor cases cover it)', async () => {
    seedProject()
    landSection(TOP_Z - 0.5)
    openWizard('2D Chamfer', MODEL_ID)
    fireEvent.click(screen.getByRole('button', { name: /All loops/ }))
    toolAndDatum('stock_top')
    await saveWhenReady()
    await waitFor(() => expect(ops()).toHaveLength(1))
    const section = chamferRequestFor((await waitReady(ops()[0].id)).id).payload as unknown as Record<string, unknown>
    // the same edges picked as a chain, in the same fresh scene (no earlier operation either)
    cleanup()
    act(() => { useCamStore.getState().newProject() })
    stubViewport()
    seedProject()
    landSection(TOP_Z - 0.5)
    openWizard('2D Chamfer', MODEL_ID)
    pickEdges(OUTER_EDGE_IDS)
    toolAndDatum('stock_top')
    await saveWhenReady()
    await waitFor(() => expect(ops()).toHaveLength(1))
    const chain = chamferRequestFor((await waitReady(ops()[0].id)).id).payload as unknown as Record<string, unknown>
    const TRIM_KEYS = ['clearancePart', 'remainingStock', 'noEarlierOperations', 'stockBlock', 'holder', 'workholding', 'clearanceAllowanceMm', 'wcsLabel']
    for (const k of TRIM_KEYS) expect(JSON.stringify(section[k]), k).toBe(JSON.stringify(chain[k]))
  })
})

const chamferDraft = (loopIds: string[]) => {
  let draft = toolpaths.newOperationDraft('setup-1', 'chamfer')
  draft = toolpaths.editDraftValue(draft, 'toolId', 'chamfer-90')
  draft = toolpaths.editDraftValue(draft, 'params.geometryId', MODEL_ID)
  draft = toolpaths.editDraftValue(draft, 'params.heightReference', 'stock_top')
  return toolpaths.withDraftLoops(draft, loopIds)
}
const chamferCount = () => useCamStore.getState().project.setups[0].operations.filter(o => o.type === 'chamfer').length

describe('P1-127: the Chamfer card itself never takes the modeled body', () => {
  beforeEach(() => { seedProject() })
  it('the card never offers a modeled body as a Chamfer source, even with Section loops landed on it', () => {
    const ids = (type: string) => toolpaths.geometryChoices(type).map(c => c.id)
    expect(ids('chamfer')).toEqual([SKETCH_ID])
    landSection(TOP_Z - 0.5)
    expect(ids('chamfer')).toEqual([SKETCH_ID])
    // control: the profile types that take a Section are offered the body once it has loops
    expect(ids('contour_2d')).toContain(MODEL_ID)
    expect(ids('pocket_2d')).toContain(MODEL_ID)
  })

  it('a Chamfer card has no Section at Z and starts on no source', () => {
    expect(SECTION_TYPES.has('chamfer')).toBe(false)
    const draft = toolpaths.newOperationDraft('setup-1', 'chamfer') as { params?: { geometryId?: unknown } }
    expect(draft.params?.geometryId ?? '').toBe('')
  })

  it('a Chamfer is authored on its card, so its edit never opens the New Operation window', () => {
    expect(toolpaths.reauthorsOnCard('chamfer')).toBe(true)
  })

  it('a draft that names the body anyway is refused at Create and nothing is computed', () => {
    const loopId = landSection(TOP_Z - 0.5)
    for (const loops of [[loopId], []]) {
      const result = toolpaths.createFromDraft('setup-1', chamferDraft(loops))
      expect(result.ok, JSON.stringify(result)).toBe(false)
      expect(chamferCount()).toBe(0)
    }
    const named = toolpaths.createFromDraft('setup-1', chamferDraft([loopId]))
    expect(named.ok ? '' : named.reason).toMatch(/no longer exists in the selected geometry scope/)
  })

  it('control: the same Chamfer drawn on the sketch is stored', () => {
    let draft = toolpaths.newOperationDraft('setup-1', 'chamfer')
    draft = toolpaths.editDraftValue(draft, 'toolId', 'chamfer-90')
    draft = toolpaths.editDraftValue(draft, 'params.geometryId', SKETCH_ID)
    const result = toolpaths.createFromDraft('setup-1', draft)
    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect(chamferCount()).toBe(1)
  })

  it('a stored Chamfer moved onto the body on its card is refused and keeps its sketch source', () => {
    const loopId = landSection(TOP_Z - 0.5)
    let draft = toolpaths.newOperationDraft('setup-1', 'chamfer')
    draft = toolpaths.editDraftValue(draft, 'toolId', 'chamfer-90')
    draft = toolpaths.editDraftValue(draft, 'params.geometryId', SKETCH_ID)
    const made = toolpaths.createFromDraft('setup-1', draft)
    expect(made.ok).toBe(true)
    const id = (made as { id: string }).id
    const stored = () => useCamStore.getState().project.setups[0].operations.find(o => o.id === id)!
    const refused = toolpaths.editStoredOperation('setup-1', id, 'params.geometryId', MODEL_ID)
    expect(refused ?? '').not.toBe('')
    expect((stored().params as { geometryId?: string }).geometryId).toBe(SKETCH_ID)
    expect(toolpaths.editStoredLoops('setup-1', id, [loopId])).toMatch(/no longer exists in the selected geometry scope/)
    expect((stored().params as { geometryId?: string }).geometryId).toBe(SKETCH_ID)
  })
})

// ── Codex 11-25: the body-source route with real obstacles ───────────────────
// The body now carries a boss standing 1 mm in from its -Y edge (X -10..10, Y -19..-9, up to Z 20),
// the stock is 20 tall, and an EARLIER operation (a 6 mm flat, replayed by the store into the
// remaining stock) has cut the top down to Z 10 around the boss and the floor beside the block
// down to Z 0. A toe clamp stands on that floor beyond the +Y edge (X 0..10, Z 0..14).
// The Chamfer of the body's Section loop at the edge (Z 10) must keep its cone 0.25 mm off the boss
// wall, stop only that stretch, never go below its own depth, and cut the rest. A clamp in the cone's
// reach is refused with no motion, exactly as the edge-chain Chamfer refuses it (clear-space entry,
// profileEntry.ts proveProfileWorkholding).
// Before the fix the body went to the trim as the part and nothing was cut.
const BOSS = { minX: -10, maxX: 10, minY: -19, maxY: -9, minZ: TOP_Z, maxZ: 2 * TOP_Z }
type Rect3 = { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }
/** Off the path: 5.5 mm from the cone's axis, past its 3 mm radius and the 0.25 mm Shank clearance. */
const CLAMP_CLEAR: Rect3 = { minX: 0, maxX: 10, minY: 26, maxY: 30, minZ: 0, maxZ: 14 }
/** In the path: 2.5 mm from the cone's axis, inside its 3 mm radius at the clamp's top. */
const CLAMP_IN_REACH: Rect3 = { minX: 0, maxX: 10, minY: 23, maxY: 27, minZ: 0, maxZ: 14 }
const rectGap = (b: { minX: number; maxX: number; minY: number; maxY: number }, x: number, y: number) =>
  Math.hypot(Math.max(b.minX - x, 0, x - b.maxX), Math.max(b.minY - y, 0, y - b.maxY))

function boxStl(size: { x: number; y: number; z: number }): ArrayBuffer {
  const c = (i: number) => ({ x: 100 + (i & 1 ? size.x : 0), y: 50 + (i & 2 ? size.y : 0), z: 7 + (i & 4 ? size.z : 0) })
  const tris = [0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5]
  const buffer = new ArrayBuffer(84 + 50 * tris.length / 3)
  const view = new DataView(buffer)
  view.setUint32(80, tris.length / 3, true)
  for (let t = 0; t < tris.length / 3; t++) for (let v = 0; v < 3; v++) {
    const q = c(tris[t * 3 + v])
    view.setFloat32(84 + 50 * t + 12 + v * 12, q.x, true)
    view.setFloat32(84 + 50 * t + 16 + v * 12, q.y, true)
    view.setFloat32(84 + 50 * t + 20 + v * 12, q.z, true)
  }
  return buffer
}

/** A 6 mm flat's earlier result: rows 2 mm apart at Z `z`, fed only where `ok` holds for the centre. */
function rasterMoves(z: number, ok: (x: number, y: number) => boolean): Move[] {
  const moves: Move[] = []
  for (let y = -50; y <= 50; y += 2) {
    let run: number[] = []
    const flush = () => {
      if (run.length > 1) moves.push(
        { type: 'rapid', x: run[0], y, z: 30 }, { type: 'feed', x: run[0], y, z, role: 'plunge' } as Move,
        { type: 'feed', x: run[run.length - 1], y, z, role: 'cut' }, { type: 'rapid', x: run[run.length - 1], y, z: 30 })
      run = []
    }
    for (let x = -50; x <= 50; x += 1) { if (ok(x, y)) run.push(x); else flush() }
    flush()
  }
  return moves
}

function obstacleScene(CLAMP: Rect3) {
  seedProject()
  const block = wallMesh(OUTER_HALF)
  const positions = [...block.positions]
  const indices = [...block.indices]
  const b0 = positions.length / 3
  for (let i = 0; i < 8; i++) positions.push(i & 1 ? BOSS.maxX : BOSS.minX, i & 2 ? BOSS.maxY : BOSS.minY, i & 4 ? BOSS.maxZ : BOSS.minZ)
  for (const t of [0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5]) indices.push(b0 + t)
  stlBytes.set('toe-clamp', boxStl({ x: CLAMP.maxX - CLAMP.minX, y: CLAMP.maxY - CLAMP.minY, z: CLAMP.maxZ - CLAMP.minZ }))
  const clamp = {
    id: 'toe-clamp', name: 'Toe clamp', filename: 'clamp.stl', type: 'mesh', format: 'stl', loaded: true, workholding: true,
    boundingBox: bbox([-(CLAMP.maxX - CLAMP.minX) / 2, -(CLAMP.maxY - CLAMP.minY) / 2, 0], [(CLAMP.maxX - CLAMP.minX) / 2, (CLAMP.maxY - CLAMP.minY) / 2, CLAMP.maxZ]),
    position: { x: (CLAMP.minX + CLAMP.maxX) / 2, y: (CLAMP.minY + CLAMP.maxY) / 2, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  } as unknown as ImportedGeometry
  useCamStore.setState(st => ({
    project: {
      ...st.project,
      geometry: [...st.project.geometry.map(g => g.id !== MODEL_ID ? g : {
        ...g, boundingBox: bbox([-OUTER_HALF, -OUTER_HALF, 0], [OUTER_HALF, OUTER_HALF, BOSS.maxZ]),
        modelBody: { ...g.modelBody!, display: { ...g.modelBody!.display!, positions, indices,
          bbox: { min: [-OUTER_HALF, -OUTER_HALF, 0], max: [OUTER_HALF, OUTER_HALF, BOSS.maxZ] },
          triFace: new Array(indices.length / 3).fill(0) } },
      } as ImportedGeometry), clamp],
      stocks: (st.project.stocks ?? []).map(k => ({ ...k, bounds: bbox([-50, -50, 0], [50, 50, BOSS.maxZ]) })),
      // the work origin on the block's top, so the Chamfer's datum (WCS plane) is the edge's Z 10
      setups: st.project.setups.map(su => ({ ...su, wcs: { ...su.wcs, origin: { x: 0, y: 0, z: TOP_Z } }, stock: { ...su.stock, depth: BOSS.maxZ } } as Setup)),
    },
    toolLibrary: [...st.toolLibrary, { id: 'flat6', name: 'Flat6', type: 'flat_end_mill', diameter: 6, fluteLength: 25,
      shankDiameter: 6, overallLength: 60, numberOfFlutes: 2 } as never],
  }))
  // the earlier operation, already computed: top to Z 10 around the boss, floor beside the block to Z 0
  const earlier = [
    ...rasterMoves(TOP_Z, (x, y) => rectGap(BOSS, x, y) >= 3),
    ...rasterMoves(0, (x, y) => Math.max(Math.abs(x), Math.abs(y)) >= OUTER_HALF + 3),
  ]
  let draft = toolpaths.newOperationDraft('setup-1', 'pocket_2d')
  draft = toolpaths.editDraftValue(draft, 'toolId', 'flat6')
  draft = toolpaths.editDraftValue(draft, 'params.geometryId', SKETCH_ID)
  const made = toolpaths.buildOperationFromDraft('setup-1', draft, 'p1127-earlier')
  act(() => {
    useCamStore.getState().addOperation('setup-1', { ...made.op, enabled: true, status: 'ready', toolpathMoves: earlier as never } as Operation)
  })
  landSection(TOP_Z)
}

describe('P1-127: the body-source Chamfer keeps off walls, floors and clamps (Codex 11-25)', () => {
  it('earlier operation replayed, boss 1 mm in, clamp nearby: only the boss stretch stops, the rest is cut', async () => {
    const CLAMP = CLAMP_CLEAR
    obstacleScene(CLAMP)
    openWizard('2D Chamfer', MODEL_ID)
    fireEvent.click(screen.getByRole('button', { name: /All loops/ }))
    toolAndDatum('wcs_plane')
    await saveWhenReady()
    const chamferOp = () => ops().find(o => o.type === 'chamfer')!
    await waitFor(() => expect(chamferOp()).toBeTruthy())
    const op = await waitReady(chamferOp().id)
    const payload = chamferRequestFor(op.id).payload as unknown as Record<string, unknown>
    expect('clearancePart' in payload, 'the body went to the trim as the part').toBe(false)
    // the earlier operation, replayed: the boss stands, the top is at Z 10, the floor beside is at Z 0
    const rest = payload.remainingStock as { topZ: ArrayLike<number>; nx: number; resolutionMm: number; bounds: { minX: number; minY: number } }
    expect(rest, 'remaining stock sent to the trim').toBeTruthy()
    const topAt = (x: number, y: number) => rest.topZ[Math.floor((y - rest.bounds.minY) / rest.resolutionMm) * rest.nx + Math.floor((x - rest.bounds.minX) / rest.resolutionMm)]
    expect(topAt(0, -14)).toBeCloseTo(BOSS.maxZ, 3)
    expect(topAt(0, 0)).toBeCloseTo(TOP_Z, 3)
    expect(topAt(-30, 0)).toBeCloseTo(0, 3)
    expect(payload.noEarlierOperations).toBeUndefined()
    expect(Array.isArray(payload.workholding) && (payload.workholding as unknown[]).length, 'clamp sent to the trim').toBeTruthy()

    const moves = toolpathOf(op)
    // every point the cone's axis cuts along, sampled every 0.25 mm along each cut move
    const cuts: Move[] = []
    let from: Move | undefined
    for (const m of moves) {
      if (m.type === 'feed' && m.role === 'cut' && m.x !== undefined && from) {
        const steps = Math.max(1, Math.ceil(Math.hypot(m.x - from.x!, m.y! - from.y!) / 0.25))
        for (let k = 0; k <= steps; k++) cuts.push({ type: 'feed', role: 'cut',
          x: from.x! + (m.x - from.x!) * k / steps, y: from.y! + (m.y! - from.y!) * k / steps, z: from.z! + (m.z! - from.z!) * k / steps })
      }
      if (m.x !== undefined) from = m
    }
    // P7-21: the new Chamfer asks for its tip offset target, 0.9 mm (the stand-in worker builds at it)
    expect((payload.params as { tipOffset?: number }).tipOffset).toBe(0.9)
    const tipZ = TOP_Z - 1.9
    // never below its own depth: the floor beside the block is 8.1 mm under the tip
    expect(new Set(cuts.map(m => m.z!.toFixed(3)))).toEqual(new Set([tipZ.toFixed(3)]))
    // the cone (90 deg, 6 mm, 10 mm flute) at the boss's foot and at the clamp's top
    const radiusAt = (z: number) => Math.min(3, Math.max(0, z - tipZ))
    const bossGap = Math.min(...cuts.map(m => rectGap(BOSS, m.x!, m.y!) - radiusAt(BOSS.minZ)))
    const clampGap = Math.min(...cuts.map(m => rectGap(CLAMP, m.x!, m.y!) - radiusAt(CLAMP.maxZ)))
    console.log(`P1-127 obstacles: cut ${cutLengthMm(moves).toFixed(1)} mm of 160, boss gap ${bossGap.toFixed(3)} mm, clamp gap ${clampGap.toFixed(3)} mm`)
    expect(bossGap, 'cone to boss wall, mm').toBeGreaterThanOrEqual(0.25 - 0.01)
    expect(clampGap, 'cone to clamp, mm').toBeGreaterThanOrEqual(0.25 - 0.01)
    // the rest of the loop is cut: the +X, +Y and -X sides whole, the -Y side either side of the boss
    const along = (axis: 'x' | 'y', at: number, from: number, to: number) => cuts.some(m =>
      Math.abs((axis === 'x' ? m.x! : m.y!) - at) < 3 && (axis === 'x' ? m.y! : m.x!) >= from && (axis === 'x' ? m.y! : m.x!) <= to)
    expect(along('x', OUTER_HALF + 0.5, -15, 15), '+X side').toBe(true)
    expect(along('y', OUTER_HALF + 0.5, -15, 15), '+Y side').toBe(true)
    expect(along('y', -OUTER_HALF - 0.5, -20, -15), '-Y side, -X of the boss').toBe(true)
    expect(along('y', -OUTER_HALF - 0.5, 15, 20), '-Y side, +X of the boss').toBe(true)
    expect(along('x', -OUTER_HALF - 0.5, -15, 15), '-X side').toBe(true)
    // the boss stretch (20 mm plus the cone's reach each side) is all that stops
    expect(cutLengthMm(moves), 'cut length, mm').toBeGreaterThanOrEqual(120)
    expect(cutLengthMm(moves), 'cut length, mm').toBeLessThan(150)
  })

  it('a clamp in the cone\'s reach: refused with no motion, the same as the edge-chain Chamfer', async () => {
    const run = async (chain: boolean) => {
      cleanup()
      act(() => { useCamStore.getState().newProject() })
      stubViewport()
      workerRequests = []
      obstacleScene(CLAMP_IN_REACH)
      openWizard('2D Chamfer', MODEL_ID)
      if (chain) pickEdges(OUTER_EDGE_IDS)
      else fireEvent.click(screen.getByRole('button', { name: /All loops/ }))
      toolAndDatum('wcs_plane')
      await saveWhenReady()
      const chamferOp = () => ops().find(o => o.type === 'chamfer')
      await waitFor(() => expect(chamferOp()?.status).toBe('error'))
      expect('clearancePart' in (chamferRequestFor(chamferOp()!.id).payload as object)).toBe(false)
      return { message: chamferOp()!.errorMessage, moves: chamferOp()!.toolpathMoves?.length ?? 0 }
    }
    const body = await run(false)
    const chain = await run(true)
    expect(body.message).toMatch(/clearance from workholding\/other parts is collision; no motion was published/)
    expect(body).toEqual(chain)
    expect(body.moves).toBe(0)
  })
})
