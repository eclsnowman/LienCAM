// @vitest-environment jsdom
//
// WO-3388 slice 3 (Architect OK, 2026-11-04, with conditions): the Operation card's picks on a
// modelled part store the same durable model references as the New Operation window's Save.
//   1. Parity: for the same picks, the card's Create and the window's Save store deep-equal
//      `modelReferences`, for every role the card writes (the machining-boundary face on Contour,
//      Pocket and 2D Adaptive; the drill targets its Find holes binds).
//   2. Guard: a reference whose part (modelItemId or bodyId) is not the operation's source is not
//      kept, and a boundary turned to Stock clears it, on a new operation and on a stored one.
// The modelled part is CAM-BINDING Stage 5's two-face fixture (NewOperationModalMachiningBoundary).
// The hole recognizer needs the kernel's replay, so it answers a fixed set of hole faces here, the
// same for both surfaces.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Layer2D, Loop2D, ModelItemPlacementRecord, PhysicalStock, Setup, Tool } from '../../types'
import type { ModelReference } from '../../lib/cam/types'
import { DERIVED_STOCK_ID } from '../../store/migrateHierarchy'
import { typedMock } from '../support/typedMock'
import { openSection, shown } from '../support/oneOpenSection'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return memory.size }, key: (i: number) => [...memory.keys()][i] ?? null,
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, String(v)),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })
if (typeof globalThis.Worker === 'undefined') {
  class WorkerStub { postMessage() {} terminate() {} addEventListener() {} removeEventListener() {} }
  Object.defineProperty(globalThis, 'Worker', { value: WorkerStub, configurable: true })
}

// the hole faces the recognizer reports, for the window and the card alike
const { HOLE_FACES } = vi.hoisted(() => ({ HOLE_FACES: [['H_wall_1', 'H_floor_1'], ['H_wall_2', 'H_floor_1']] }))
vi.mock('../../lib/cam/modelBodyHoleRecognition', async (importOriginal) => typedMock<typeof import('../../lib/cam/modelBodyHoleRecognition')>({
  ...await importOriginal<typeof import('../../lib/cam/modelBodyHoleRecognition')>(),
  recognizeModelBodyHoles: vi.fn(async () => []),
}))
vi.mock('../../lib/cam/modelBodyDerive', async (importOriginal) => typedMock<typeof import('../../lib/cam/modelBodyDerive')>({
  ...await importOriginal<typeof import('../../lib/cam/modelBodyDerive')>(),
  deriveModelBodyDrillTargets: vi.fn(() => ({ targets: HOLE_FACES.map(faceIds => ({ faceIds })) }) as never),
}))
vi.mock('../../doc/documentHolder', async (importOriginal) => typedMock<typeof import('../../doc/documentHolder')>({
  ...await importOriginal<typeof import('../../doc/documentHolder')>(),
  ensureDocumentArchiveHydrated: vi.fn(async () => undefined) as never,
}))

const { NewOperationModal } = await import('../../components/modals/NewOperationModal')
const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card')
const { editStoredOperation } = await import('../../store/slices/toolpaths')
const { defaultHeightIntent } = await import('../../lib/cam/heightIntent')

const F1 = 'modelbody:F1'
const F2 = 'modelbody:F2'

function rectCap(w: number, h: number, z: number) {
  const pts = [{ x: 0, y: 0 }, { x: 0, y: h }, { x: w, y: h }, { x: w, y: 0 }]
  return { positions: pts.flatMap(p => [p.x, p.y, z]), indices: [0, 1, 2, 0, 2, 3] }
}
function modelPart(id: string, bodyId: string, faces: [string, string], x: number): ImportedGeometry {
  const parts = [rectCap(5, 5, 0), rectCap(20, 20, 10)]
  const positions: number[] = []; const indices: number[] = []; const triFace: number[] = []
  parts.forEach((p, f) => {
    const base = positions.length / 3
    positions.push(...p.positions)
    indices.push(...p.indices.map(i => i + base))
    for (let t = 0; t < p.indices.length / 3; t++) triFace.push(f)
  })
  return {
    id, name: `Model ${bodyId}`, type: 'model', format: 'model', filename: `Model ${bodyId}`, loaded: true,
    position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 10 } },
    stockId: DERIVED_STOCK_ID, stockIdLocked: true, modelItemId: 'legacy',
    modelBody: {
      ref: { bodyId, stableIds: [...faces], version: 1 },
      display: { positions, normals: [], indices, edgePositions: [], edgeOffsets: [], bbox: { min: [0, 0, 0], max: [20, 20, 10] }, faceIds: [...faces], triFace },
    },
  } as unknown as ImportedGeometry
}

const tools = [
  { id: 't1', name: 'EM6', type: 'flat_end_mill', diameter: 6, fluteLength: 20, shankDiameter: 6, overallLength: 50, numberOfFlutes: 2 },
  { id: 'd3', name: 'DR3', type: 'drill', diameter: 3, angleFromAxisDeg: 59, fluteLength: 20, shankDiameter: 3, overallLength: 50, numberOfFlutes: 2 },
] as unknown as Tool[]

/** Two holes on F1 that the drill fits, as Detect holes / Find holes land them. */
function holesLanding() {
  return vi.fn(async (geoId: string, kind: string) => {
    if (kind !== 'holes') throw new Error(`unexpected derive ${kind}`)
    const layer = { id: 'holes-1', name: 'Holes', color: '#0ff', visible: true, derived: true,
      holes: [5, 15].map((cx, i) => ({ center: [cx, 10], diameter: 3, topZ: 10, bottomZ: 0, through: true, loopId: `h${i}` })) } as unknown as Layer2D
    const loops = [5, 15].map((cx, i) => ({ id: `h${i}`, closed: true, type: 'circle', area: Math.PI * 2.25, layerId: layer.id,
      points: Array.from({ length: 16 }, (_, k) => ({ x: cx + 1.5 * Math.cos(k * Math.PI / 8), y: 10 + 1.5 * Math.sin(k * Math.PI / 8) })),
      circle: { cx, cy: 10, r: 1.5 } })) as unknown as Loop2D[]
    useCamStore.setState(s => ({ project: { ...s.project, geometry: s.project.geometry.map(g => g.id === geoId
      ? { ...g, layers2d: [...(g.layers2d ?? []), layer], loops: [...(g.loops ?? []), ...loops] } : g) } }))
  })
}

function seed() {
  const stock = {
    id: DERIVED_STOCK_ID, name: 'Auto Stock 1', mode: 'explicit', position: { x: -5, y: -5, z: 0 },
    bounds: { min: { x: -5, y: -5, z: 0 }, max: { x: 105, y: 25, z: 12 }, size: { x: 110, y: 30, z: 12 }, center: { x: 50, y: 10, z: 6 } },
  } as unknown as PhysicalStock
  const setup = {
    id: 'setup-1', name: 'Setup 1', stock: null, operations: [], notes: '',
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 }, stockId: DERIVED_STOCK_ID },
    defaultHeightIntent: { ...defaultHeightIntent(), clearance: { reference: 'retract', offset: 22, provenance: 'user' } },
  } as unknown as Setup
  const modelItemPlacements: ModelItemPlacementRecord[] = [{ modelItemId: 'legacy', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }]
  useCamStore.setState({
    toolLibrary: tools, computeOperationToolpath: vi.fn() as never, deriveBrepLayer: holesLanding() as never,
    project: { ...useCamStore.getState().project, geometry: [modelPart(F1, 'F1', ['F_bottom', 'F_top'], 0), modelPart(F2, 'F2', ['G_bottom', 'G_top'], 60)],
      stocks: [stock], setups: [setup], activeSetupId: setup.id, modelItemPlacements },
  })
}

type Pick = (sel: { geoId: string; kind: 'face'; index: number; isModelFace?: boolean }, nowSelected?: boolean) => void
let armed: Pick | null = null
beforeEach(() => {
  act(() => { useCamStore.getState().newProject() })
  armed = null
  ;(window as unknown as Record<string, unknown>).__cncViewport = {
    clearScene: vi.fn(), rebuildStock: vi.fn(), setPartPickMode: vi.fn(), setSelectedPart: vi.fn(), setOperationFocus: vi.fn(),
    setPickedBrepSelections: vi.fn(), setPickedLoops: vi.fn(), setLoopPickMode: vi.fn(),
    setBrepPickMode: vi.fn((kind: string | null, cb?: Pick | null) => { armed = kind !== null && cb ? cb : null }),
  }
  seed()
})
afterEach(() => {
  cleanup()
  act(() => card.cancelOperationCreate())
  delete (window as unknown as Record<string, unknown>).__cncViewport
})

const clickTopFace = (geoId = F1) => act(() => { armed!({ geoId, kind: 'face', index: 1, isModelFace: true }, true) })
const storedOp = () => useCamStore.getState().project.setups[0].operations[0]
const selectIn = (testId: string) => shown(testId).querySelector('select')!

// ---- the window's Save (Stage 5's own steps) ----
const WINDOW_TYPE: Record<string, string> = { contour_2d: '2D Contour', pocket_2d: '2D Pocket', adaptive_clearing_2d: '2D Adaptive Clearing', drill: 'Drill' }
function openWindow(type: string) {
  render(<NewOperationModal />)
  act(() => { useCamStore.getState().openModal('new-operation') })
  if (type !== 'contour_2d') {
    fireEvent.click(screen.getByText('Type & Name'))
    fireEvent.click(screen.getByText(WINDOW_TYPE[type]))
  }
  fireEvent.click(screen.getByText('Geometry'))
  fireEvent.change(screen.getByTestId('op-geometry-select'), { target: { value: F1 } })
}
async function windowSave(tool: string): Promise<ModelReference[] | undefined> {
  fireEvent.click(screen.getByText('Tool'))
  fireEvent.click(screen.getByText(tool))
  await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(false), { timeout: 10_000 })
  fireEvent.click(screen.getByTestId('op-create'))
  await waitFor(() => expect(useCamStore.getState().project.setups[0].operations.length).toBe(1))
  const refs = storedOp().modelReferences
  cleanup()
  act(() => { useCamStore.getState().closeModal?.() })
  return refs
}
async function windowFacePick(type: string): Promise<ModelReference[] | undefined> {
  openWindow(type)
  fireEvent.click(screen.getByTestId('machining-boundary-pick'))
  clickTopFace()
  await waitFor(() => expect(screen.getByTestId('machining-boundary-readout').textContent).toContain('Model F1'))
  return windowSave('EM6')
}
async function windowDetectHoles(): Promise<ModelReference[] | undefined> {
  openWindow('drill')
  await act(async () => { fireEvent.click(screen.getByTestId('brep-detect-holes')) })
  await waitFor(() => expect(useCamStore.getState().project.geometry.find(g => g.id === F1)?.layers2d?.length).toBeGreaterThan(0))
  return windowSave('DR3')
}

// ---- the card's Create ----
function openCard(type: string, tool: string) {
  act(() => card.requestOperationCreate(type))
  render(<card.OperationCreateCard />)
  fireEvent.change(selectIn('operation-card-tool-select'), { target: { value: tool } })
}
async function cardCreate(): Promise<ModelReference[] | undefined> {
  const target = card.useOperationCreateTarget.getState()!
  let result: ReturnType<typeof card.createFromDraft> | undefined
  act(() => { result = card.createFromDraft(target) })
  expect(result, 'the card creates the operation').toEqual({ ok: true, id: expect.any(String) })
  const refs = storedOp().modelReferences
  cleanup()
  return refs
}
async function cardFacePick(type: string): Promise<ModelReference[] | undefined> {
  openCard(type, 't1')
  openSection('opschema-group-geometry')
  const start = screen.queryByTestId('operation-card-face-pick-start')
  expect(start, 'Pick on part on the card while a modelled part is loaded').not.toBeNull()
  fireEvent.click(within(start!).queryByRole('button') ?? start!)
  expect(armed, 'the card arms a face pick in the view').not.toBeNull()
  clickTopFace()
  return cardCreate()
}
async function cardFindHoles(): Promise<ModelReference[] | undefined> {
  openCard('drill', 'd3')
  act(() => { card.useOperationCreateTarget.setState(card.editDraft(card.useOperationCreateTarget.getState()!, 'params.geometryId', F1), true) })
  openSection('opschema-group-geometry')
  const find = await screen.findByTestId('operation-card-find-holes')
  await act(async () => { fireEvent.click(within(find).queryByRole('button') ?? find) })
  await waitFor(() => expect((card.useOperationCreateTarget.getState()?.draft.modelReferences as unknown[] | undefined)?.length).toBe(1))
  return cardCreate()
}
const resetOps = () => useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(x => ({ ...x, operations: [] })) } }))

describe('WO-3388 slice 3 (condition 1): the card stores the window\'s model references', () => {
  for (const type of ['contour_2d', 'pocket_2d', 'adaptive_clearing_2d']) {
    it(`${type}: a face picked on a modelled part (machining-boundary)`, async () => {
      const fromWindow = await windowFacePick(type)
      expect(fromWindow).toEqual([{ bodyId: 'F1', stableIds: ['F_top'], role: 'machining-boundary' }])
      resetOps()
      const fromCard = await cardFacePick(type)
      expect(fromCard).toEqual(fromWindow)
    }, 60_000) // WO-2745: a hang guard, never a speed limit (60 s is the floor)
  }

  it('drill: the holes found on a modelled part (drill-targets)', async () => {
    const fromWindow = await windowDetectHoles()
    expect(fromWindow).toEqual([{ bodyId: 'F1', stableIds: ['H_wall_1', 'H_floor_1', 'H_wall_2'], role: 'drill-targets' }])
    resetOps()
    const fromCard = await cardFindHoles()
    expect(fromCard).toEqual(fromWindow)
  }, 60_000) // WO-2745: a hang guard, never a speed limit (60 s is the floor)

  it('a face on another modelled part makes that part the source, with its own face', async () => {
    const fromCard = await (async () => {
      openCard('pocket_2d', 't1')
      fireEvent.click(within(shown('operation-card-face-pick-start')).queryByRole('button') ?? shown('operation-card-face-pick-start'))
      clickTopFace(F2)
      expect((card.useOperationCreateTarget.getState()!.draft.params as Record<string, unknown>).geometryId).toBe(F2)
      expect(screen.getByTestId('operation-card-geometry-name').textContent).toBe('Pocket floor')
      return cardCreate()
    })()
    expect(fromCard).toEqual([{ bodyId: 'F2', stableIds: ['G_top'], role: 'machining-boundary' }])
  })
})

describe('WO-3388 slice 3 (condition 2): no stale reference is kept', () => {
  const draftWith = (type: string, refs: ModelReference[], params: Record<string, unknown> = {}) => {
    act(() => card.requestOperationCreate(type))
    let target = card.useOperationCreateTarget.getState()!
    target = card.editDraft(target, 'toolId', 't1')
    target = card.editDraft(target, 'params.geometryId', F1)
    for (const [k, v] of Object.entries(params)) target = card.editDraft(target, k, v as never)
    return { ...target, draft: { ...target.draft, modelReferences: refs } }
  }
  const create = (target: ReturnType<typeof draftWith>) => {
    let result: ReturnType<typeof card.createFromDraft> | undefined
    act(() => { result = card.createFromDraft(target) })
    expect(result).toEqual({ ok: true, id: expect.any(String) })
    return storedOp()
  }
  const face = (over: Partial<ModelReference> = {}): ModelReference => ({ bodyId: 'F1', stableIds: ['F_top'], role: 'machining-boundary', ...over })

  it('keeps a reference on the source', () => {
    expect(create(draftWith('pocket_2d', [face()])).modelReferences).toEqual([face()])
  })
  it('drops a reference on another body (bodyId)', () => {
    expect(create(draftWith('pocket_2d', [face({ bodyId: 'F2' })])).modelReferences).toBeUndefined()
  })
  it('drops a reference on another Model Item (modelItemId)', () => {
    expect(create(draftWith('contour_2d', [face({ modelItemId: 'item-2' })])).modelReferences).toBeUndefined()
  })
  it('drops the face picked on F1 once the source is F2', () => {
    const target = draftWith('contour_2d', [face()])
    const moved = card.editDraft(target, 'params.geometryId', F2)
    expect(moved.draft.modelReferences, 'the draft still holds the F1 face').toEqual([face()])
    expect(create({ ...moved, draft: { ...moved.draft, modelReferences: [face()] } }).modelReferences).toBeUndefined()
  })
  for (const type of ['pocket_2d', 'adaptive_clearing_2d']) {
    it(`${type}: a Stock boundary keeps none`, () => {
      expect(create(draftWith(type, [face()], { 'params.boundarySource': 'stock' })).modelReferences).toBeUndefined()
    })
  }
  it('a stored Pocket turned to a Stock boundary on its card loses its face reference, and undo brings it back', () => {
    const op = create(draftWith('pocket_2d', [face()]))
    expect(op.modelReferences).toEqual([face()])
    let refused: string | undefined
    act(() => { refused = editStoredOperation('setup-1', op.id, 'params.boundarySource', 'stock') })
    expect(refused).toBeUndefined()
    expect(storedOp().modelReferences).toBeUndefined()
    act(() => { useCamStore.getState().undo() })
    expect(storedOp().modelReferences).toEqual([face()])
  })
})
