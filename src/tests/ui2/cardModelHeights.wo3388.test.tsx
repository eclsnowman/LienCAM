// @vitest-environment jsdom
//
// WO-3388 slice 3, the Architect's hold on #463 (2026-11-04), test 1: on a modelled part the card
// passes the part's own row to the Contour and Drill height authority, as the window does
// (its sources are project.geometry.filter(id), where the stage-1 sources leave a modelled part
// out). For the same picks, the card's Create and the window's Save store a deep-equal Smart
// Height, and the two operations generate (the real toolpath worker, in process) and post the
// same G-code on GRBL and UCCNC.
// - Contour: a face picked on the part (CAM-BINDING Stage 5's two-face part).
// - Drill: the hole found on the part (the Model kernel's recognizer answer injected, WO-3169's shape).
// Bore: the card makes a Bore on a modelled part only with Find bores, which is slice 4; slice 4
// carries its own card vs window Bore G-code test. Here a Bore is held by test 2
// (cardSourceHeights.wo3388): every Bore on a non-empty source builds the team head's formula.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, ModelItemPlacementRecord, Operation, PhysicalStock, Setup, Tool } from '../../types'
import type { WorkerRequestMsg, WorkerResponseMsg } from '../../lib/cam/types'
import { DERIVED_STOCK_ID } from '../../store/migrateHierarchy'
import { GRBL_CONFIG, UCCNC_CONFIG, postProject } from '../../lib/post'
import { setModelBodyFaceSnapshotReader, setModelBodyHoleRecognizer } from '../../lib/cam/modelBodyHoleRecognition'
import { openSectionWith, shown } from '../support/oneOpenSection'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return memory.size }, key: (i: number) => [...memory.keys()][i] ?? null,
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, String(v)),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { NewOperationModal } = await import('../../components/modals/NewOperationModal')
const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card')
const { defaultHeightIntent } = await import('../../lib/cam/heightIntent')

// ---- the real toolpath worker, in process (camBindingStage5's harness) ----
type WorkerSelf = { postMessage: (m: WorkerResponseMsg) => void; onmessage: ((e: { data: WorkerRequestMsg }) => Promise<void>) | null }
let workerSelf: WorkerSelf
let activeShim: { onmessage: ((e: { data: WorkerResponseMsg }) => void) | null } | null = null
const originalSelf = (globalThis as { self?: unknown }).self
const OrigWorker = (globalThis as { Worker?: unknown }).Worker
beforeAll(async () => {
  ;(globalThis as { self?: unknown }).self = { postMessage: (m: WorkerResponseMsg) => { activeShim?.onmessage?.({ data: m }) }, onmessage: null, location: globalThis.location }
  await import('../../lib/cam/toolpathWorker')
  workerSelf = (globalThis as unknown as { self: WorkerSelf }).self
  ;(globalThis as { Worker?: unknown }).Worker = class {
    onmessage: ((e: { data: WorkerResponseMsg }) => void) | null = null
    onerror: ((e: unknown) => void) | null = null
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the shim answers on the Worker that asked
    postMessage(data: WorkerRequestMsg): void { activeShim = this; void workerSelf.onmessage!({ data }) }
    terminate(): void { activeShim = null }
  }
})
afterAll(() => {
  ;(globalThis as { self?: unknown }).self = originalSelf
  ;(globalThis as { Worker?: unknown }).Worker = OrigWorker
})

// ---- Stage 5's two-face modelled part (the Contour) ----
function rectCap(w: number, h: number, z: number) {
  const pts = [{ x: 0, y: 0 }, { x: 0, y: h }, { x: w, y: h }, { x: w, y: 0 }]
  return { positions: pts.flatMap(p => [p.x, p.y, z]), indices: [0, 1, 2, 0, 2, 3] }
}
function capPart(): ImportedGeometry {
  const parts = [rectCap(5, 5, 0), rectCap(20, 20, 10)]
  const positions: number[] = []; const indices: number[] = []; const triFace: number[] = []
  parts.forEach((p, f) => {
    const base = positions.length / 3
    positions.push(...p.positions)
    indices.push(...p.indices.map(i => i + base))
    for (let t = 0; t < p.indices.length / 3; t++) triFace.push(f)
  })
  return {
    id: 'modelbody:F1', name: 'Model F1', type: 'model', format: 'model', filename: 'Model F1', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 10 } },
    stockId: DERIVED_STOCK_ID, stockIdLocked: true, modelItemId: 'legacy',
    modelBody: {
      ref: { bodyId: 'F1', stableIds: ['F_bottom', 'F_top'], version: 1 },
      display: { positions, normals: [], indices, edgePositions: [], edgeOffsets: [], bbox: { min: [0, 0, 0], max: [20, 20, 10] }, faceIds: ['F_bottom', 'F_top'], triFace },
    },
  } as unknown as ImportedGeometry
}
const em6 = { id: 't1', name: 'EM6', type: 'flat_end_mill', diameter: 6, fluteLength: 20, shankDiameter: 6, overallLength: 50, numberOfFlutes: 2,
  feedsAndSpeeds: { default: { rpm: 10000, feedRate: 600, plungeRate: 200, depthOfCut: 2, stepover: 3 } } } as unknown as Tool
function seedCapPart() {
  const stock = { id: DERIVED_STOCK_ID, name: 'Auto Stock 1', mode: 'explicit', position: { x: -5, y: -5, z: 0 },
    bounds: { min: { x: -5, y: -5, z: 0 }, max: { x: 25, y: 25, z: 12 }, size: { x: 30, y: 30, z: 12 }, center: { x: 10, y: 10, z: 6 } } } as unknown as PhysicalStock
  const setup = {
    id: 'setup-1', name: 'Setup 1', stock: null, operations: [], notes: '',
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 }, stockId: DERIVED_STOCK_ID },
    defaultHeightIntent: { ...defaultHeightIntent(), clearance: { reference: 'retract', offset: 22, provenance: 'user' } },
  } as unknown as Setup
  const placements: ModelItemPlacementRecord[] = [{ modelItemId: 'legacy', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }]
  useCamStore.setState(s => ({ toolLibrary: [em6], project: { ...s.project, geometry: [capPart()], stocks: [stock], setups: [setup], activeSetupId: setup.id, modelItemPlacements: placements } }))
}

// ---- WO-3169's two-hole modelled part (the Drill) ----
const drill8 = { id: 'drill8', name: 'DR8', type: 'drill', diameter: 8, angleFromAxisDeg: 59, fluteLength: 30, shankDiameter: 8, overallLength: 60, numberOfFlutes: 2,
  feedsAndSpeeds: { default: { rpm: 3000, feedRate: 150, plungeRate: 150, depthOfCut: 5, stepover: 0 } } } as unknown as Tool
/** The same part with one 8 mm through hole at (10, 10), as the Model kernel's recognizer
 *  reports it (WO-3169's verdict shape), placed where it was drawn. */
const HOLE = [{ featureKey: 'hole:10:10:10:0:0:1:10', featureClass: 'throughHole', removable: true, effect: 'add', faceIds: ['H_wall'], neighbourIds: [],
  params: { diameter: 8, depth: 10, axisX: 0, axisY: 0, axisZ: 1, centerX: 10, centerY: 10, centerZ: 10 } }]
function seedHolePart() {
  seedCapPart()
  setModelBodyHoleRecognizer(async () => structuredClone(HOLE) as never)
  setModelBodyFaceSnapshotReader(async () => ({ type: 'cylinder', centroid: [10, 10, 5], normal: [1, 0, 0], area: 80 * Math.PI, axis: [0, 0, 1], axisPoint: [10, 10, 0], radius: 4 }) as never)
  useCamStore.setState({ toolLibrary: [drill8] })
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
})
afterEach(() => {
  cleanup()
  act(() => card.cancelOperationCreate())
  setModelBodyHoleRecognizer(null)
  setModelBodyFaceSnapshotReader(null)
  delete (window as unknown as Record<string, unknown>).__cncViewport
})

const setupOf = () => useCamStore.getState().project.setups[0]
const theOp = () => setupOf().operations[0]
const clearOps = () => useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(x => ({ ...x, operations: [] })) } }))

/** The operation generated and posted: its Smart Height, and its program on each dialect (the
 *  operation's id, which differs between the two, is not in the program). */
async function generatedAndPosted(): Promise<{ op: Operation; programs: Record<string, string> }> {
  const setupId = setupOf().id
  await act(async () => { await useCamStore.getState().computeOperationToolpath(setupId, theOp().id) })
  const op = theOp()
  expect(op.status, op.errorMessage ?? '').toBe('ready')
  expect(op.toolpathMoves?.length ?? 0, 'the operation has motion').toBeGreaterThan(0)
  const programs: Record<string, string> = {}
  for (const dialect of [GRBL_CONFIG, UCCNC_CONFIG]) for (const arcs of [true, false]) {
    const state = useCamStore.getState()
    const project = structuredClone({ ...state.project, toolLibrary: state.toolLibrary })
    const posted = postProject(project, [project.setups[0]], { ...dialect, capabilities: { ...dialect.capabilities, arcs } },
      { mode: 'separate', pauseBetweenSetups: false, baseName: 'job', ext: 'nc' })
    expect(posted.ok, `${dialect.id}: ${posted.ok ? '' : posted.diagnostics.map(d => d.code).join(', ')}`).toBe(true)
    programs[`${dialect.id}-${arcs ? 'arcs' : 'lines'}`] = (posted.ok ? posted.files ?? [] : []).map(f => f.result.gcode).join('\n')
  }
  return { op, programs }
}

// ---- the window ----
function openWindow(typeLabel: string | undefined, geoId: string) {
  render(<NewOperationModal />)
  act(() => { useCamStore.getState().openModal('new-operation') })
  if (typeLabel) fireEvent.click(Array.from(document.querySelectorAll('.op-type-card')).find(c => c.textContent?.trim().startsWith(typeLabel))!)
  fireEvent.click(screen.getByText('Geometry'))
  fireEvent.change(screen.getByTestId('op-geometry-select'), { target: { value: geoId } })
}
async function windowSave(toolName: string) {
  fireEvent.click(screen.getByText('Tool'))
  fireEvent.click(screen.getByText(toolName))
  await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(false), { timeout: 10_000 })
  fireEvent.click(screen.getByTestId('op-create'))
  await waitFor(() => expect(setupOf().operations.length).toBe(1))
  cleanup()
  act(() => { useCamStore.getState().closeModal?.() })
}

// ---- the card ----
function openCard(type: string, toolId: string) {
  act(() => card.requestOperationCreate(type))
  render(<card.OperationCreateCard />)
  fireEvent.change(shown('operation-card-tool-select').querySelector('select')!, { target: { value: toolId } })
}
function cardCreate() {
  const target = card.useOperationCreateTarget.getState()!
  let result: ReturnType<typeof card.createFromDraft> | undefined
  act(() => { result = card.createFromDraft(target) })
  expect(result, 'the card creates the operation').toEqual({ ok: true, id: expect.any(String) })
  cleanup()
}
const press = (testId: string) => { const el = shown(testId); fireEvent.click(within(el).queryByRole('button') ?? el) }

describe('WO-3388 slice 3: on a modelled part the card builds the window\'s heights and G-code', () => {
  it('Contour on a face picked on the part', async () => {
    seedCapPart()
    openWindow(undefined, 'modelbody:F1')
    fireEvent.click(screen.getByTestId('machining-boundary-pick'))
    act(() => { armed!({ geoId: 'modelbody:F1', kind: 'face', index: 1, isModelFace: true }, true) })
    await waitFor(() => expect(screen.getByTestId('machining-boundary-readout').textContent).toContain('Model F1'))
    await windowSave('EM6')
    const fromWindow = await generatedAndPosted()
    clearOps()

    openCard('contour_2d', 't1')
    press('operation-card-face-pick-start')
    act(() => { armed!({ geoId: 'modelbody:F1', kind: 'face', index: 1, isModelFace: true }, true) })
    cardCreate()
    const fromCard = await generatedAndPosted()

    expect(fromCard.op.smartHeight, 'the same Smart Height').toEqual(fromWindow.op.smartHeight)
    expect(fromCard.op.modelReferences).toEqual(fromWindow.op.modelReferences)
    expect(Object.keys(fromCard.programs)).toEqual(['grbl-arcs', 'grbl-lines', 'uccnc-arcs', 'uccnc-lines'])
    for (const [name, text] of Object.entries(fromCard.programs)) expect(text, `${name}: the same G-code`).toBe(fromWindow.programs[name])
  }, 60_000)

  it('Drill on the holes found on the part', async () => {
    seedHolePart()
    openWindow('Drill', 'modelbody:F1')
    await act(async () => { fireEvent.click(screen.getByTestId('brep-detect-holes')) })
    await waitFor(() => expect(useCamStore.getState().project.geometry[0].layers2d?.length ?? 0).toBeGreaterThan(0))
    await windowSave('DR8')
    const fromWindow = await generatedAndPosted()
    clearOps()
    // the card finds the holes again on the same part (its own scan lands its own layer)
    useCamStore.setState(s => ({ project: { ...s.project, geometry: [capPart()] } }))

    openCard('drill', 'drill8')
    act(() => { card.useOperationCreateTarget.setState(card.editDraft(card.useOperationCreateTarget.getState()!, 'params.geometryId', 'modelbody:F1'), true) })
    openSectionWith('operation-card-find-holes')
    await act(async () => { press('operation-card-find-holes') })
    await waitFor(() => expect((card.useOperationCreateTarget.getState()?.draft.modelReferences as unknown[] | undefined)?.length).toBe(1))
    cardCreate()
    const fromCard = await generatedAndPosted()

    expect(fromCard.op.smartHeight, 'the same Smart Height').toEqual(fromWindow.op.smartHeight)
    expect(fromCard.op.modelReferences).toEqual(fromWindow.op.modelReferences)
    for (const [name, text] of Object.entries(fromCard.programs)) expect(text, `${name}: the same G-code`).toBe(fromWindow.programs[name])
    // the through hole starts the window's 0.5 mm Break through (WO-2516); the draft's mark of the
    // person's own value is never stored
    expect((fromCard.op.params as { breakthroughMm?: number }).breakthroughMm).toBe(0.5)
    expect(Object.keys(fromCard.op)).not.toContain('breakthroughByUser')
  }, 60_000)

  it('Drill: the person\'s own Break through stays, as in the window', async () => {
    seedHolePart()
    openCard('drill', 'drill8')
    act(() => { card.useOperationCreateTarget.setState(card.editDraft(card.useOperationCreateTarget.getState()!, 'params.geometryId', 'modelbody:F1'), true) })
    openSectionWith('operation-card-find-holes')
    await act(async () => { press('operation-card-find-holes') })
    await waitFor(() => expect((card.useOperationCreateTarget.getState()!.draft.params as { breakthroughMm?: number }).breakthroughMm).toBe(0.5))
    act(() => { card.useOperationCreateTarget.setState(card.editDraft(card.useOperationCreateTarget.getState()!, 'params.breakthroughMm', 0), true) })
    act(() => { card.useOperationCreateTarget.setState(card.editDraft(card.useOperationCreateTarget.getState()!, 'passes.stepdown', 3), true) })
    expect((card.useOperationCreateTarget.getState()!.draft.params as { breakthroughMm?: number }).breakthroughMm).toBe(0)
    cardCreate()
    expect((theOp().params as { breakthroughMm?: number }).breakthroughMm).toBe(0)
    expect(Object.keys(theOp())).not.toContain('breakthroughByUser')
  }, 60_000)
})
