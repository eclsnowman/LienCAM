// @vitest-environment jsdom
//
// M3 B11 round 6 (new-user audit items 1 and 12): a new user can rough a block, and the card's
// words say what was picked and where the heights come from.
// - 2D Adaptive with Boundary = Stock on a block with a pocket is refused by the stock-roughing
//   engine ("incomplete_target_evidence ... no proven common prismatic roughing deck"). The card says
//   it in plain words, names what works (Adaptive rough, Clear all stock) and has the one button
//   that opens it on the part. The engine's refusal is unchanged; only its words are the card's.
// - A new Adaptive rough on the setup's one solid roughs the whole part: the solid is picked and
//   the scope is Clear all stock.
// - Pick words: a picked face names itself and its depth ("Top face · Z 0", "Pocket floor · Z -19"),
//   not "Pocket floor" plus a bare count; with no outlines to choose, the card says so instead of a
//   list holding only "Choose geometry".
// - "How was this calculated" says what each plane comes from, not only "Worked out".
// - The first Pocket in a setup is Pocket 1, whatever ran before it.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Layer2D, Loop2D, Operation, PhysicalStock, Setup, Tool } from '../../types'
import type { ResolvedHeightPlanV2 } from '../../lib/cam/smartHeights/types'
import { shown } from '../support/oneOpenSection'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card')
const { textFor } = await import('../../i18n')
const toolpaths = await import('../../store/slices/toolpaths')
const heights = await import('../../ui2/operation-card/heights')

const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 80, y: 60, z: 20 }, size: { x: 80, y: 60, z: 20 }, center: { x: 40, y: 30, z: 10 } }
const stock = { id: 'stock-1', name: 'Auto Stock 1', mode: 'explicit', bounds: box, position: { x: 0, y: 0, z: 0 } } as unknown as PhysicalStock
const flat = { id: 'flat', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, fluteLength: 25, shankDiameter: 6, overallLength: 60,
  numberOfFlutes: 2, feedsAndSpeeds: { default: { feedRate: 1200, plungeRate: 400, rpm: 12000 } } } as unknown as Tool
const solid = (id: string, name: string) => ({ id, name, filename: `${name}.step`, loaded: true, type: 'brep', format: 'step', stockId: stock.id,
  boundingBox: box, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }) as unknown as ImportedGeometry
const square = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }]

function seed(geometry: ImportedGeometry[], operations: Operation[] = []) {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations,
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 20 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  // a face derive lands one face layer with outlines on the solid, as deriveBrepLayer does
  const deriveBrepLayer = vi.fn(async (geoId: string, _kind: string, args: { faceIndex?: number }) => {
    const z = args.faceIndex === 1 ? 20 : 1
    const layer = { id: `face-${args.faceIndex}`, name: `Face ${args.faceIndex}`, color: '#888888', visible: true, derived: true,
      frame: 'geometry_local', projectionPlane: { origin: { x: 0, y: 0, z }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, normal: { x: 0, y: 0, z: 1 } } } as Layer2D
    const loops = [
      { id: `${geoId}:f${args.faceIndex}-outer`, closed: true, type: 'contour', area: 4800, layerId: layer.id, points: square(0, 0, 60) },
      { id: `${geoId}:f${args.faceIndex}-hole`, closed: true, type: 'hole', area: 400, layerId: layer.id, points: square(20, 20, 20) },
    ] as Loop2D[]
    useCamStore.setState(s => ({ project: { ...s.project, geometry: s.project.geometry.map(g => g.id === geoId
      ? { ...g, layers2d: [...(g.layers2d ?? []), layer], loops: [...(g.loops ?? []), ...loops] } : g) } }))
  })
  useCamStore.setState({ toolLibrary: [flat], computeOperationToolpath: vi.fn(), deriveBrepLayer: deriveBrepLayer as never,
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry } })
}

// the stock-roughing engine's own refusal for a block whose pocket sits below its top
const refusal = () => String(textFor('console-and-operator-messages')('index156' as never, {
  value1: 'incomplete_target_evidence', value2: "Target 'block' has no proven common prismatic roughing deck.",
}))

type Pick = { geoId: string; index: number; surfaceType?: number }
let armedWith: ((sel: Pick, nowSelected: boolean) => void) | null = null
const vp = {
  setBrepPickMode: vi.fn((kind: string | null, cb?: ((sel: Pick, on: boolean) => void) | null) => { armedWith = kind ? cb ?? null : null }),
  setPickedBrepSelections: vi.fn(), setPickedLoops: vi.fn(), setSelectedPart: vi.fn(), setOperationFocus: vi.fn(),
}
const live = () => card.useOperationCreateTarget.getState()
const params = () => (live()?.draft.params ?? {}) as Record<string, unknown>

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  card.cancelOperationCreate()
  armedWith = null
  ;(window as unknown as Record<string, unknown>).__cncViewport = vp
})
afterEach(() => { cleanup(); delete (window as unknown as Record<string, unknown>).__cncViewport })

describe('M3 B11 a new user can rough a block', () => {
  it('says the stock-roughing refusal in plain words and opens the rough that works in one click', async () => {
    seed([solid('block', 'block')])
    useCamStore.setState({ previewOperationSmartHeightPlan: vi.fn(async () => { throw new Error(refusal()) }) as never })
    act(() => card.requestOperationCreate('adaptive_clearing_2d'))
    act(() => card.useOperationCreateTarget.setState(card.editDraft(live()!, 'params.boundarySource', 'stock'), true))
    render(<card.OperationCreateCard />)
    const reason = await screen.findByTestId('operation-card-create-reason')
    await waitFor(() => expect(reason.textContent).not.toMatch(/Working out/))
    expect(reason.textContent, 'no engine words').not.toContain('incomplete_target_evidence')
    expect(reason.textContent).not.toContain('prismatic')
    expect(reason.textContent).toContain('Adaptive rough')
    expect(reason.textContent).toContain('Clear all stock')
    const next = screen.queryByTestId('operation-card-whole-rough')
    expect(next, 'one button to the rough that works').not.toBeNull()
    fireEvent.click(next!)
    expect(live()?.opType).toBe('adaptive_3d')
    expect(live()?.draft.geometrySelections).toEqual(['block'])
    expect(params().useStockBoundary).toBe(true)
  })

  it('a new Adaptive rough on the setup\'s one solid roughs the whole part', () => {
    seed([solid('block', 'block')])
    act(() => card.requestOperationCreate('adaptive_3d'))
    expect(live()?.draft.geometrySelections, 'the one solid is picked').toEqual(['block'])
    expect(params().useStockBoundary, 'Clear all stock').toBe(true)
    // with two solids the person picks; the scope still clears all stock
    seed([solid('a', 'A'), solid('b', 'B')])
    act(() => card.requestOperationCreate('adaptive_3d'))
    expect(live()?.draft.geometrySelections ?? []).toEqual([])
    expect(params().useStockBoundary).toBe(true)
  })

  it('the first Pocket in a setup is Pocket 1, whatever ran before it', () => {
    seed([solid('block', 'block')], [{ id: 'op-a', name: 'Adaptive Clearing 1', type: 'adaptive_clearing_2d' } as unknown as Operation])
    act(() => card.requestOperationCreate('pocket_2d'))
    expect(live()?.draft.name).toBe('Pocket 1')
    seed([solid('block', 'block')], [{ id: 'op-p', name: 'Pocket 1', type: 'pocket_2d' } as unknown as Operation])
    act(() => card.requestOperationCreate('pocket_2d'))
    expect(live()?.draft.name).toBe('Pocket 2')
  })
})

describe('M3 B11 the card says what was picked', () => {
  it('with no outlines to choose, says so instead of a list holding only Choose geometry', () => {
    seed([solid('block', 'block')])
    act(() => card.requestOperationCreate('pocket_2d'))
    render(<card.OperationCreateCard />)
    expect(screen.queryByTestId('operation-card-geometry-select')).toBeNull()
    expect(shown('operation-card-geometry-none').textContent).toContain('Pick on part')
  })

  it('a picked face names itself and its depth, so two picks read differently', async () => {
    seed([solid('block', 'block')])
    // round 7: the depth is the plan's bottom; here the plan cuts to the bottom the pick set
    const at = (wcsMm: number) => ({ wcsMm, machineMm: wcsMm + 20, owner: { kind: 'operation_policy' }, proofNodeIds: [] })
    useCamStore.setState({ previewOperationSmartHeightPlan: vi.fn(async (_setupId: string, op: Operation) => ({
      version: 2, policyVersion: 1, policy: { operationType: op.type, variant: 'geometry_floor' }, revision: {},
      safety: { clearance: at(15), retract: at(5), feed: at(1) },
      machining: { materialStart: at(0), cutterCenterEnd: at(op.heights.bottomHeight) },
      evidenceGraph: [], dependencyFingerprints: [], warnings: [] } as unknown as ResolvedHeightPlanV2)) as never })
    act(() => card.requestOperationCreate('pocket_2d'))
    render(<card.OperationCreateCard />)
    fireEvent.click(shown('operation-card-face-pick-start'))
    await act(async () => { armedWith!({ geoId: 'block', index: 7, surfaceType: 0 }, true) })
    await waitFor(() => expect(params().geometryId).toBe('block'))
    const name = () => screen.getByTestId('operation-card-geometry-name').textContent ?? ''
    await waitFor(() => expect(name()).toMatch(/^Pocket floor · Z [-−]19$/))
    expect(screen.queryByTestId('operation-card-loop-count'), 'no bare count beside the name').toBeNull()
    cleanup()
    act(() => card.cancelOperationCreate())
    act(() => card.requestOperationCreate('adaptive_clearing_2d'))
    render(<card.OperationCreateCard />)
    fireEvent.click(shown('operation-card-face-pick-start'))
    await act(async () => { armedWith!({ geoId: 'block', index: 1, surfaceType: 0 }, true) })
    await waitFor(() => expect(params().geometryId).toBe('block'))
    await waitFor(() => expect(name()).toMatch(/^Top face · Z 0$/))
    // the folded Geometry summary names the top face too, not "1 pocket region"
    expect(screen.getByTestId('opschema-group-geometry').querySelector('.kit-section-summary')?.textContent).toMatch(/^Top face · Z 0$/)
  })
})

describe('M3 B11 How was this calculated says from what', () => {
  const node = (id: string, role: string) => ({ id, kind: 'k', role, entityId: 'e', dependencyNodeIds: [], dependencyFingerprint: 'f' })
  const at = (wcsMm: number, kind: string, proofNodeIds: string[]) => ({ wcsMm, machineMm: wcsMm + 25, owner: { kind }, proofNodeIds })
  const plan = {
    version: 2, policyVersion: 1, policy: { operationType: 'adaptive_3d', variant: 'current_material' }, revision: {},
    safety: { clearance: at(15, 'setup', ['n1']), retract: at(5, 'setup', ['n1']), feed: at(5, 'user_override', ['n1']) },
    machining: { materialStart: at(0, 'operation_policy', ['n1']), cutterCenterEnd: at(-25, 'operation_policy', ['n2', 'n3']) },
    evidenceGraph: [node('n1', 'stock_top'), node('n2', 'target_artifact'), node('n3', 'cutter_end_allowance')],
    dependencyFingerprints: [], warnings: [],
  } as unknown as ResolvedHeightPlanV2

  it('names the setup default, the stock top, the part, or the person', () => {
    const note = (heights as Record<string, unknown>).planeNote as ((p: ResolvedHeightPlanV2, plane: string) => string) | undefined
    expect(note, 'a plane note in words').toBeTypeOf('function')
    expect(note!(plan, 'clearance')).toBe('Setup default, from the stock top')
    expect(note!(plan, 'feed')).toBe('Set by you')
    expect(note!(plan, 'top')).toBe('Worked out from the stock top')
    expect(note!(plan, 'bottom')).toBe('Worked out from the part\'s shape')
    expect(toolpaths.defaultOperationName).toBeTypeOf('function')
  })
})
