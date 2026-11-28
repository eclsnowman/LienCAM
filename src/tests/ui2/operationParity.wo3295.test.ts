import { editOperationField } from '../support/newUiOperation'
// @vitest-environment jsdom
//
// WO-3295 (UI M2 W2-2a): the Operation card stores what today's editors store. For each 2D type,
// one case creates the operation through the real New Operation dialog and the same operation
// through the card with the same inputs (tool, source, every loop), and compares what they stored.
// The Smart Height comes from the one create-time builder both call (src/store/slices/
// toolpaths.ts); the Drill and Parallel cases pin the stored heights and height plan. Then one
// edit per 2D type through the real Properties panel and the same edit through the card.
// Design parts D4: on a 2D part the card's profile family also stores the 2D part's Top/Bottom
// Height rows, which the dialog does not; those cases compare without them.
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Operation, PhysicalStock, ResolvedHeightSnapshotV1, Setup, Tool } from '../../types'
import { smartHeightPlanFixture } from '../helpers/smartHeightPlanFixture'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { NewOperationModal } = await import('../../components/modals/NewOperationModal')
const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card')
const { draftReadiness, editStoredOperation, geometryChoices, openNewOperationDialog } = await import('../../store/slices/toolpaths')
const { ENGRAVE_DEPTH_KEY } = await import('../../lib/opschema/schemas/2d/engrave')
const { defaultHeightIntent } = await import('../../lib/cam/heightIntent')

const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit',
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } },
  position: { x: 0, y: 0, z: 0 } } as PhysicalStock
const shank = { fluteLength: 25, shankDiameter: 6, overallLength: 60, numberOfFlutes: 2 }
const tools = {
  flat: { ...shank, id: 'flat', name: '6 mm flat', type: 'flat_end_mill', diameter: 6 },
  drill: { ...shank, id: 'drill', name: '5 mm drill', type: 'drill', diameter: 5, angleFromAxisDeg: 59 },
  vbit: { ...shank, id: 'vbit', name: 'V-bit 60', type: 'v_bit', diameter: 6, angleFromAxisDeg: 30, tipDiameter: 0 },
  thread: { ...shank, id: 'thread', name: 'Thread mill', type: 'thread_mill', diameter: 4 },
  ball: { ...shank, id: 'ball', name: 'Ball 6mm', type: 'ball_end_mill', diameter: 6 },
} as unknown as Record<string, Tool>
const square = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }]
const circle = (cx: number, cy: number, r: number) => Array.from({ length: 48 }, (_, i) => ({ x: cx + r * Math.cos(i * Math.PI / 24), y: cy + r * Math.sin(i * Math.PI / 24) }))
const part = { id: 'part-1', name: 'Part.svg', filename: 'Part.svg', loaded: true, type: 'curves_2d', format: 'svg', stockId: stock.id,
  boundingBox: stock.bounds, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  layers2d: [{ id: 'L1', name: 'Layer', color: '#00e5ff', visible: true }],
  loops: [
    { id: 'sq', closed: true, type: 'contour', area: 400, layerId: 'L1', points: square(10, 10, 20) },
    { id: 'hole', closed: true, type: 'circle', area: Math.PI * 16, layerId: 'L1', points: circle(60, 40, 4), circle: { cx: 60, cy: 40, r: 4 } },
  ] } as unknown as ImportedGeometry
const solid = { id: 'solid-1', name: 'Widget', type: 'mesh', format: 'stl', loaded: true, stockId: stock.id,
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 10 } } } as unknown as ImportedGeometry

/** A resolved height plan for the 3D dialog, which waits on one before Create (WO-3307's). */
const snapshot: ResolvedHeightSnapshotV1 = {
  version: 1,
  wcs: { clearance: 15, retract: 12, feed: 10.5, top: 10, bottom: 2 },
  machine: { clearance: 15, retract: 12, feed: 10.5, top: 10, bottom: 2 },
  intent: defaultHeightIntent(),
  dependencyIds: [solid.id],
}

function seed(geometry: ImportedGeometry[] = [part], operations: Operation[] = []) {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations,
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 20 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  act(() => useCamStore.setState(s => ({ toolLibrary: Object.values(tools), computeOperationToolpath: vi.fn(),
    ...(geometry.includes(solid)
      ? { previewOperationSmartHeightPlan: vi.fn(async (_setupId: string, op: Operation) => smartHeightPlanFixture(op, snapshot)) }
      : {}),
    project: { ...s.project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry } })))
}
const stored = () => useCamStore.getState().project.setups[0].operations.at(-1)!
/** What both editors store, without the id each one mints. */
const comparable = (op: Operation) => {
  const { id: _id, ...rest } = JSON.parse(JSON.stringify(op)) as Operation
  return rest
}

/** Design parts D4: on a 2D part (the SVG here) the card's outline, pocket and 2D adaptive add
 *  the 2D part's Top/Bottom Height rows (stock top, through the stock bottom), which today's
 *  dialog does not; everything else is the same. Checks the card's rows, then compares without. */
const FLAT_ROWS = {
  top: { reference: 'stock_top', offsetMm: 0, owner: { kind: 'operation_policy' } },
  bottom: { reference: 'stock_bottom', offsetMm: -0.5, owner: { kind: 'operation_policy' } },
}
const withoutFlatRows = (op: Operation, fromCard: boolean) => {
  const rest = comparable(op) as Operation & { smartHeight?: { intent?: { planeOverrides?: unknown } } }
  const intent = rest.smartHeight?.intent
  if (!intent || !['contour_2d', 'pocket_2d', 'adaptive_clearing_2d'].includes(op.type)) return rest
  expect(intent.planeOverrides, fromCard ? 'the card adds the 2D-part rows' : 'the dialog adds none').toEqual(fromCard ? FLAT_ROWS : undefined)
  delete intent.planeOverrides
  return rest
}

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  act(() => useCamStore.getState().closeModal())
  act(() => card.cancelOperationCreate())
})
afterEach(cleanup)

interface CreateCase {
  readonly type: string
  /** The dialog's type card. */
  readonly label: string
  readonly tool: keyof typeof tools
}
const CREATE: readonly CreateCase[] = [
  { type: 'face', label: '2D Face', tool: 'flat' },
  { type: 'contour_2d', label: '2D Contour', tool: 'flat' },
  { type: 'pocket_2d', label: '2D Pocket', tool: 'flat' },
  { type: 'adaptive_clearing_2d', label: '2D Adaptive Clearing', tool: 'flat' },
  { type: 'drill', label: 'Drill', tool: 'drill' },
  { type: 'bore', label: 'Bore', tool: 'flat' },
  { type: 'thread_mill', label: 'Thread Mill', tool: 'thread' },
  { type: 'engrave', label: 'Engrave', tool: 'flat' },
  { type: 'vcarve', label: 'V-Carve', tool: 'vbit' },
  { type: 'chamfer', label: '2D Chamfer', tool: 'vbit' },
]
const ENGRAVE_DEPTH = 0.5

/** Creates through the real New Operation dialog: the type, the tool, the source and every loop
 *  (Face: the stock), an Engrave depth on the Heights tab; then Create once it is ready. */
async function viaDialog(c: CreateCase): Promise<Operation> {
  render(createElement(NewOperationModal))
  act(() => useCamStore.getState().openModal('new-operation'))
  fireEvent.click(screen.getAllByText((t, el) => !!el?.classList.contains('op-type-name') && t.startsWith(c.label))[0])
  fireEvent.click(screen.getByText('Tool', { exact: true }))
  fireEvent.click(screen.getByText(tools[c.tool].name, { exact: true }))
  fireEvent.click(screen.getByRole('button', { name: 'Geometry' }))
  if (c.type === 'face') fireEvent.click(screen.getByRole('button', { name: /^Stock$/ }))
  else {
    fireEvent.change(screen.getByTestId('op-geometry-select'), { target: { value: part.id } })
    const all = screen.queryByRole('button', { name: /All loops/ })
    if (all) fireEvent.click(all)
  }
  if (c.type === 'engrave') {
    fireEvent.click(screen.getByText('Heights'))
    const input = screen.getByText('Engraving depth').closest('.op-field-row')!.querySelector('input')!
    fireEvent.change(input, { target: { value: String(ENGRAVE_DEPTH) } })
    fireEvent.blur(input)
  }
  await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled,
    screen.queryByTestId('op-create-reason')?.textContent ?? '').toBe(false), { timeout: 5000 })
  fireEvent.click(screen.getByTestId('op-create'))
  return stored()
}

/** The same inputs through the card. */
function viaCard(c: CreateCase): Operation {
  act(() => card.requestOperationCreate(c.type))
  let target = card.editDraft(card.useOperationCreateTarget.getState()!, 'toolId', String(tools[c.tool].id))
  if (c.type === 'face') target = card.editDraft(target, 'params.boundarySource', 'stock')
  else {
    target = card.editDraft(target, 'params.geometryId', part.id)
    const source = geometryChoices(c.type, target.values).find(g => g.id === part.id)!
    target = card.selectDraftLoops(target, source.loops.map(l => l.id))
  }
  if (c.type === 'engrave') target = card.editDraft(target, ENGRAVE_DEPTH_KEY, ENGRAVE_DEPTH)
  const made = card.createFromDraft(target)
  expect(made).toMatchObject({ ok: true })
  return stored()
}

describe('WO-3295 a new 2D operation from the card stores what the New Operation dialog stores', () => {
  for (const c of CREATE) {
    it(`${c.type}: the same operation for the same tool, source and loops`, async () => {
      seed()
      const fromDialog = await viaDialog(c)
      cleanup()
      act(() => useCamStore.getState().newProject())
      seed()
      const fromCard = viaCard(c)
      expect(withoutFlatRows(fromCard, true)).toEqual(withoutFlatRows(fromDialog, false))
    }, 60_000)
  }

  it('contour_2d: a strategy change before Create keeps the tool\'s stock to leave, as the dialog does', async () => {
    // dialog: the tool (R/8 = 0.38 seeded), then Roughing only, Cut at the line, Rough and finish each
    seed()
    render(createElement(NewOperationModal))
    act(() => useCamStore.getState().openModal('new-operation'))
    fireEvent.click(screen.getAllByText((t, el) => !!el?.classList.contains('op-type-name') && t.startsWith('2D Contour'))[0])
    fireEvent.click(screen.getByText('Tool', { exact: true }))
    fireEvent.click(screen.getByText(tools.flat.name, { exact: true }))
    fireEvent.click(screen.getByRole('button', { name: 'Geometry' }))
    fireEvent.change(screen.getByTestId('op-geometry-select'), { target: { value: part.id } })
    const all = screen.queryByRole('button', { name: /All loops/ })
    if (all) fireEvent.click(all)
    fireEvent.click(screen.getByText('Passes'))
    fireEvent.change(screen.getByTestId('contour-cutting-strategy'), { target: { value: 'roughing_only' } })
    fireEvent.change(screen.getByTestId('contour-cutting-strategy'), { target: { value: 'cut_at_geometry' } })
    fireEvent.change(screen.getByTestId('contour-cutting-strategy'), { target: { value: 'rough_finish_each' } })
    await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled,
      screen.queryByTestId('op-create-reason')?.textContent ?? '').toBe(false), { timeout: 5000 })
    fireEvent.click(screen.getByTestId('op-create'))
    const fromDialog = stored()
    cleanup()
    act(() => useCamStore.getState().newProject())
    seed()
    // card: the same steps
    act(() => card.requestOperationCreate('contour_2d'))
    let target = card.editDraft(card.useOperationCreateTarget.getState()!, 'toolId', 'flat')
    target = card.editDraft(target, 'contour.strategy', 'roughing_only')
    target = card.editDraft(target, 'contour.strategy', 'cut_at_geometry')
    target = card.editDraft(target, 'contour.strategy', 'rough_finish_each')
    target = card.editDraft(target, 'params.geometryId', part.id)
    target = card.selectDraftLoops(target, geometryChoices('contour_2d', target.values).find(g => g.id === part.id)!.loops.map(l => l.id))
    expect(card.createFromDraft(target)).toMatchObject({ ok: true })
    const fromCard = stored()
    expect(fromCard.passes).toMatchObject({ stockToLeave: 0.38, finishPasses: 1 })
    expect(withoutFlatRows(fromCard, true)).toEqual(withoutFlatRows(fromDialog, false))
  }, 60_000)

  it('contour_2d: a roughing strategy chosen before any tool leaves 0.3 mm on the wall, as the dialog seeds it', () => {
    seed()
    // review C-20 starts the card on a suited tool; this case is the one with no tool yet, so the
    // library holds none a Contour could start on
    act(() => useCamStore.setState({ toolLibrary: [] }))
    act(() => card.requestOperationCreate('contour_2d'))
    const target = card.editDraft(card.useOperationCreateTarget.getState()!, 'contour.strategy', 'roughing_only')
    expect(target.draft.passes).toMatchObject({ stockToLeave: 0.3, finishPasses: 0 })
    expect(target.values['contour.strategy']).toBe('roughing_only')
  })

  it('drill: the same heights and the same height plan (one create-time builder)', async () => {
    seed()
    const fromDialog = await viaDialog(CREATE.find(c => c.type === 'drill')!)
    cleanup()
    act(() => useCamStore.getState().newProject())
    seed()
    const fromCard = viaCard(CREATE.find(c => c.type === 'drill')!)
    expect(fromCard.smartHeight?.kind).toBe('smart_v2')
    expect(fromCard.smartHeight).toEqual(fromDialog.smartHeight)
    expect(fromCard.heights).toEqual(fromDialog.heights)
  }, 60_000)
})

describe('WO-3295 a new 3D operation from the card has the dialog\'s heights', () => {
  it('parallel_3d: the same heights and the same height plan (one create-time builder)', async () => {
    seed([solid])
    render(createElement(NewOperationModal))
    act(() => useCamStore.getState().openModal('new-operation'))
    fireEvent.click(screen.getByText('Parallel Finish (3D)'))
    fireEvent.click(screen.getByText('Tool', { exact: true }))
    fireEvent.click(screen.getByText(tools.ball.name, { exact: true }))
    await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled,
      screen.queryByTestId('op-create-reason')?.textContent ?? '').toBe(false), { timeout: 5000 })
    fireEvent.click(screen.getByTestId('op-create'))
    const fromDialog = stored()
    cleanup()
    act(() => useCamStore.getState().newProject())
    seed([solid])
    act(() => card.requestOperationCreate('parallel_3d'))
    let target = card.editDraft(card.useOperationCreateTarget.getState()!, 'toolId', 'ball')
    // the one solid is the default source, as in the dialog; Create waits for the resolved
    // height plan, and for a solid when none is picked
    expect(target.draft.geometrySelections).toEqual([solid.id])
    const resolved = { state: 'resolved' } as const
    expect(draftReadiness('setup-1', target.draft, { state: 'loading' }).canCreate).toBe(false)
    expect(draftReadiness('setup-1', target.draft, resolved).canCreate).toBe(true)
    expect(draftReadiness('setup-1', card.editDraft(target, 'geometrySelections', '').draft, resolved))
      .toEqual({ canCreate: false, message: 'Go to the Geometry tab and select a 3D solid to finish' })
    target = card.editDraft(target, 'geometrySelections', solid.id)
    expect(card.createFromDraft(target)).toMatchObject({ ok: true })
    const fromCard = stored()
    expect(fromCard.smartHeight?.kind).toBe('smart_v2')
    expect(fromCard.smartHeight).toEqual(fromDialog.smartHeight)
    expect(fromCard.heights).toEqual(fromDialog.heights)
    expect(fromCard.geometrySelections).toEqual(fromDialog.geometrySelections)
    // review C-24 (b202142f58): the card names a 3D operation as the ribbon names its type, so the
    // button pressed, the card and the tree say the same word; the classic dialog keeps "3D Finish"
    expect(fromDialog.name).toBe('3D Finish 1')
    expect(fromCard.name).toBe('Parallel 1')
  }, 60_000)
})


interface EditCase {
  readonly type: string
  /** The Properties panel row and what the operator types or picks there. */
  readonly label: string
  readonly typed: string
  /** A control the panel draws as buttons (the thread mill's direction): clicked instead. */
  readonly button?: string
  /** The same edit on the card. */
  readonly key: string
  readonly value: number | string
}
const EDITS: readonly EditCase[] = [
  { type: 'face', label: 'Stepover', typed: '3', key: 'passes.stepover', value: 3 },
  { type: 'contour_2d', label: 'Cutting strategy', typed: 'roughing_only', key: 'contour.strategy', value: 'roughing_only' },
  { type: 'pocket_2d', label: 'Entry type', typed: 'plunge', key: 'linking.entryType', value: 'plunge' },
  { type: 'adaptive_clearing_2d', label: 'Stock to leave', typed: '0.5', key: 'passes.stockToLeave', value: 0.5 },
  { type: 'drill', label: 'Cycle', typed: 'peck', key: 'params.cycleType', value: 'peck' },
  { type: 'bore', label: 'Target diameter', typed: '9', key: 'params.targetDiameter', value: 9 },
  { type: 'thread_mill', label: 'Direction', typed: '', button: 'props-thread-direction-top-down', key: 'params.axialDirection', value: 'top-down' },
  { type: 'engrave', label: 'Shank clearance', typed: '2', key: 'params.clearanceAllowanceMm', value: 2 },
  { type: 'vcarve', label: 'Allowance', typed: '0.2', key: 'params.allowanceMm', value: 0.2 },
  { type: 'chamfer', label: 'Chamfer width', typed: '1.5', key: 'params.chamferWidth', value: 1.5 },
]
/** What the screen and the compute own, not the edit. */
const SCREEN_FIELDS = new Set(['status', 'toolpathMoves', 'computeTimeMs', 'estimatedCutTimeMs', 'resolvedHeights', 'generationFingerprint', 'errorMessage', 'diagnostics', 'outdatedReason'])
const edited = (op: Operation) => Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(op)) as Record<string, unknown>).filter(([k]) => !SCREEN_FIELDS.has(k)))

describe('WO-3295 an edit on the New UI card stores the declared value', () => {
  for (const c of EDITS) {
    it(`${c.type}: ${c.label} -> ${String(c.value)}`, () => {
      seed()
      const saved = viaCard(CREATE.find(k => k.type === c.type)!)
      const seedSaved = () => {
        act(() => useCamStore.getState().newProject())
        seed([part], [structuredClone(saved)])
        act(() => useCamStore.setState(s => ({ project: { ...s.project, activeOperationId: saved.id } })))
      }
      seedSaved()
      render(createElement(card.OperationPropertiesCard))
      editOperationField(c.type, c.key, c.value)
      const fromPanel = stored()
      expect(fromPanel, 'the panel stored nothing').not.toEqual(saved)
      cleanup()
      seedSaved()
      act(() => editStoredOperation('setup-1', saved.id, c.key, c.value))
      expect(edited(stored())).toEqual(edited(fromPanel))
    })
  }
})

describe('WO-3295 the card\'s full editor', () => {
  it('opens the New Operation dialog on the card\'s type', () => {
    seed()
    render(createElement(NewOperationModal))
    act(() => openNewOperationDialog('drill'))
    const active = document.querySelector('.op-type-card-active .op-type-name')
    expect(active?.textContent).toMatch(/Drill/)
  })
})
