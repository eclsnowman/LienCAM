// @vitest-environment jsdom
//
// M3 B11: the Operation card on a first run (first-time-user review findings 2, 4 and 9).
// - The Toolpath ribbon's type press opens the card on that type (Pocket opened as Contour).
// - An empty Tool library is not a dead end: the card adds a starter set or one New tool and picks
//   it; with one tool in the library a new operation starts on it.
// - The card says why Create waits in its own words (no dialog tabs, no "Smart Height").
// - The Heights summary, figure and "How was this calculated" show the planes the operation cuts
//   at (its height plan), not its authoring seed, and follow an edit.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Operation, PhysicalStock, Setup, Tool } from '../../types'
import type { ResolvedHeightPlanV2 } from '../../lib/cam/smartHeights/types'
import { openSection, resetOneOpenSections } from '../support/oneOpenSection'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card')
// a module this round adds: without it the tests below fail at their assertions, not at the import
const PLAIN_REASON = '../../ui2/operation-card/plainReason'
const { plainReason } = await import(/* @vite-ignore */ PLAIN_REASON).catch(() => ({ plainReason: undefined })) as
  { plainReason: ((message: string | undefined) => string | undefined) | undefined }
const { textFor } = await import('../../i18n')
const { registration: toolpath } = await import('../../ui2/toolpath/registration')
const { registration: operationCard } = await import('../../ui2/operation-card/registration')
const { createCommandRegistry } = await import('../../commands/registry')

const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit',
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } },
  position: { x: 0, y: 0, z: 0 } } as PhysicalStock
const flat = { id: 'flat', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, fluteLength: 25, shankDiameter: 6, overallLength: 60,
  numberOfFlutes: 2, feedsAndSpeeds: { default: { feedRate: 1200, plungeRate: 400, rpm: 12000 } } } as unknown as Tool
const square = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }]
const part = { id: 'part-1', name: 'Part.svg', filename: 'Part.svg', loaded: true, type: 'curves_2d', format: 'svg', stockId: stock.id,
  boundingBox: stock.bounds, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  loops: [{ id: 'sq', closed: true, type: 'contour', area: 400, points: square(10, 10, 20) }] } as unknown as ImportedGeometry

function seed(toolLibrary: Tool[]) {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 20 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  useCamStore.setState({ toolLibrary, computeOperationToolpath: vi.fn(),
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry: [part] } })
}
const draft = () => card.useOperationCreateTarget.getState()?.draft

beforeEach(() => {
  resetOneOpenSections()
  act(() => useCamStore.getState().newProject())
  card.cancelOperationCreate()
})
afterEach(cleanup)

describe('M3 B11 the ribbon type press', () => {
  it('opens the Operation card on the pressed type, for every type the card creates', async () => {
    seed([flat])
    const group = toolpath.ribbonGroups!.find(g => g.id === 'toolpath-2d')!
    const pocket = group.actions.find(a => a.id === 'new-pocket_2d')!
    expect(pocket.commandId).toBe('operation.create.pocket2d')
    const registry = createCommandRegistry()
    for (const spec of operationCard.commands ?? []) registry.register(spec)
    await act(async () => { await registry.run(pocket.commandId!, { workspace: 'toolpath' }) })
    expect(card.useOperationCreateTarget.getState()?.opType).toBe('pocket_2d')
    expect(useCamStore.getState().activeModal).not.toBe('new-operation')
    // every 2D and 3D press names its own type's command; review C-05 (repinned): Pattern too, the
    // card now creates it (the window it opened has no Pattern)
    for (const g of toolpath.ribbonGroups!.filter(r => r.id === 'toolpath-2d' || r.id === 'toolpath-3d')) {
      for (const a of g.actions.filter(x => x.id.startsWith('new-'))) {
        const type = a.id.slice(4)
        expect(a.commandId).toBe(card.createCommandId(type))
      }
    }
  })
})

describe('M3 B11 tools on a first run', () => {
  it('offers the starter set and New tool when the library is empty, and picks the tool that suits the type', () => {
    seed([])
    act(() => card.requestOperationCreate('pocket_2d'))
    render(<card.OperationCreateCard />)
    expect(screen.queryByTestId('operation-card-no-tools'), 'the empty library offers tools in the card').not.toBeNull()
    expect(screen.queryByTestId('operation-card-tool-select')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add starter tools' }))
    const tools = useCamStore.getState().toolLibrary
    expect(tools.map(t => [t.toolNumber, t.type, t.diameter])).toEqual([
      [1, 'flat_end_mill', 6], [2, 'flat_end_mill', 3], [3, 'ball_end_mill', 6], [4, 'v_bit', 6], [5, 'drill', 6],
    ])
    expect(draft()?.toolId).toBe(tools[0].id)
    expect(screen.getByTestId('operation-card-tool-select')).toBeTruthy()
    // a V-carve made after it starts on the V-bit only when it is the sole tool; with the set it is picked by hand
    act(() => card.cancelOperationCreate())
  })

  it('picks the V-bit for a V-carve and the drill for a Drill when the starter set is added from them', () => {
    for (const [type, want] of [['vcarve', 'v_bit'], ['drill', 'drill'], ['parallel_3d', 'ball_end_mill']] as const) {
      act(() => useCamStore.getState().newProject())
      seed([])
      act(() => card.requestOperationCreate(type))
      expect(card.addToolsForLiveDraft, 'the card adds tools to a new operation').toBeTypeOf('function')
      act(() => card.addToolsForLiveDraft([
        { type: 'flat_end_mill', diameter: 6, flutes: 2 }, { type: 'ball_end_mill', diameter: 6, flutes: 2 },
        { type: 'v_bit', diameter: 6, flutes: 1 }, { type: 'drill', diameter: 6, flutes: 2 },
      ]))
      const picked = useCamStore.getState().toolLibrary.find(t => t.id === draft()?.toolId)
      expect(picked?.type).toBe(want)
    }
  })

  it('makes one New tool in the card and picks it', () => {
    seed([])
    act(() => card.requestOperationCreate('contour_2d'))
    render(<card.OperationCreateCard />)
    const newTool = screen.queryByRole('button', { name: 'New tool' })
    expect(newTool, 'the Tool row has New tool').not.toBeNull()
    fireEvent.click(newTool!)
    const form = screen.getByTestId('operation-card-new-tool-form')
    const diameter = within(screen.getByTestId('operation-card-new-tool-diameter')).queryByRole('textbox') ?? screen.getByTestId('operation-card-new-tool-diameter')
    fireEvent.change(diameter, { target: { value: '3' } })
    fireEvent.keyDown(diameter, { key: 'Enter' })
    fireEvent.click(within(form).getByRole('button', { name: 'Add tool' }))
    const tools = useCamStore.getState().toolLibrary
    expect(tools).toHaveLength(1)
    expect(tools[0]).toMatchObject({ type: 'flat_end_mill', diameter: 3, numberOfFlutes: 2, toolNumber: 1, name: '3 mm flat end mill' })
    expect(draft()?.toolId).toBe(tools[0].id)
    expect(screen.queryByTestId('operation-card-new-tool-form')).toBeNull()
  })

  it('starts a new operation on the only tool in the library', () => {
    seed([flat])
    act(() => card.requestOperationCreate('pocket_2d'))
    expect(draft()?.toolId).toBe('flat')
    // and the tool's seeds come with it, as a pick of it would (a Pocket's 35% stepover)
    expect((draft()?.passes as { stepover: number }).stepover).toBeCloseTo(2.1)
    act(() => card.requestOperationCreate('operator_stop'))
    expect(draft()?.toolId).toBeUndefined()
  })
})

describe('M3 B11 the card says why Create waits in its own words', () => {
  it('names the card section, never the dialog tabs or the height engine', () => {
    seed([])
    act(() => card.requestOperationCreate('pocket_2d'))
    render(<card.OperationCreateCard />)
    const reason = screen.getByTestId('operation-card-create-reason').textContent ?? ''
    expect(reason).toBe('Pick a tool under Tool')
    expect(plainReason, 'the card has its own words for the dialog reasons').toBeTypeOf('function')
    const dialog = textFor('cam-operations-new-operation')
    const said = (key: string, p?: Record<string, string>) => plainReason!(String(dialog(`NewOperationModalBody.${key}` as never, p as never)))
    expect(said('Height_preflight_not_resolved')).toBe('Pick what to cut under Geometry; the heights follow from it')
    expect(said('Select_one_geometry_and_loop_to_resolve_its', { p1: 'the explicit target plane' })).toBe('Pick what to cut under Geometry; the heights follow from it')
    expect(said('Go_to_the_Geometry_tab_and_select_a_3D')).toBe('Pick the part to machine under Geometry')
    expect(said('Smart_geometry_bound_roughing_requires_one_selected_boundary_geometry')).toBe('Pick what to cut under Geometry; the heights follow from it')
    for (const text of [reason, said('Height_preflight_running')!]) expect(text).not.toMatch(/tab|Smart Height/)
    // a reason the card has no words for is shown as it is
    expect(plainReason!('The stock is too small')).toBe('The stock is too small')
  })
})

describe('M3 B11 the Heights the card shows are the heights the operation cuts at', () => {
  const component = (wcsMm: number, kind: 'operation_policy' | 'user_override' = 'operation_policy') =>
    ({ wcsMm, machineMm: wcsMm + 25, owner: { kind }, proofNodeIds: [] })
  const plan = (bottom: number) => ({
    version: 2, policyVersion: 1, policy: { operationType: 'pocket_2d', variant: 'explicit_depth' }, revision: {},
    safety: { clearance: component(15), retract: component(5), feed: component(1) },
    // a picked floor: the target is the person's pick (user-owned bookkeeping), the end is worked out
    machining: { materialStart: component(0), physicalTarget: component(bottom, 'user_override'), cutterCenterEnd: component(bottom) },
    evidenceGraph: [], dependencyFingerprints: [], warnings: [],
  }) as unknown as ResolvedHeightPlanV2

  function storedPocket(): Operation {
    act(() => card.requestOperationCreate('pocket_2d'))
    let target = card.useOperationCreateTarget.getState()!
    target = card.editDraft(target, 'params.geometryId', 'part-1')
    const made = card.createFromDraft(target)
    if (!made.ok) throw new Error(made.reason)
    // the authoring seed says -42; the plan (what the cut uses) says -24
    act(() => useCamStore.getState().updateOperation('setup-1', made.id, { heights: { ...useCamStore.getState().project.setups[0].operations[0].heights, bottomHeight: -42 } }))
    act(() => useCamStore.getState().setActiveOperation(made.id))
    return useCamStore.getState().project.setups[0].operations[0]
  }

  it('sums up, draws and explains the planned bottom, and follows an edit', async () => {
    seed([flat])
    let bottom = -24
    const preview = vi.fn(() => Promise.resolve(plan(bottom)))
    useCamStore.setState({ previewOperationSmartHeightPlan: preview as never })
    const op = storedPocket()
    render(<card.OperationPropertiesCard />)
    openSection('opschema-group-heights')
    const heights = screen.getByTestId('opschema-group-heights')
    await waitFor(() => expect(heights.textContent).toContain('top 0 · bottom -24'))
    const figure = within(heights).getByTestId('operation-card-height-figure')
    expect(figure.textContent).toContain('-24.0')
    expect(figure.textContent).not.toContain('-42')
    fireEvent.click(within(heights).getByTestId('operation-card-how'))
    const row = within(heights).getByTestId('operation-card-how-bottom')
    expect(row.textContent).toContain('-24')
    // a picked floor is worked out from the pick, as the full editor's Bottom row says (no "User override")
    expect(row.textContent).toContain('Worked out')
    expect(within(heights).getByTestId('operation-card-how-rows').textContent).not.toMatch(/override/i)
    // an edit re-resolves the plan, and the summary follows it
    bottom = -5
    act(() => useCamStore.getState().updateOperation('setup-1', op.id, { passes: { ...op.passes, stepdown: 1 } }))
    await waitFor(() => expect(heights.textContent).toContain('top 0 · bottom -5'))
  })

  it('reads the planes the last generation used when no plan can be worked out now', async () => {
    seed([flat])
    useCamStore.setState({ previewOperationSmartHeightPlan: (() => Promise.reject(new Error('no plan'))) as never })
    const op = storedPocket()
    act(() => useCamStore.getState().updateOperation('setup-1', op.id, {
      resolvedHeights: { version: 1, wcs: { clearance: 15, retract: 5, feed: 1, top: 0, bottom: -24 }, machine: { clearance: 40, retract: 30, feed: 26, top: 25, bottom: 1 }, intent: {} as never, dependencyIds: [] },
    }))
    render(<card.OperationPropertiesCard />)
    const heights = screen.getByTestId('opschema-group-heights')
    await waitFor(() => expect(heights.textContent).toContain('top 0 · bottom -24'))
  })
})

describe('M3 B11 the Tool library with no tool chosen', () => {
  it('heads one card "Tool"; the centre names the empty choice instead of repeating it', async () => {
    const { ToolLibraryWindow } = await import('../../ui2/tool-library')
    useCamStore.setState({ toolLibrary: [], activeModal: 'tool-library', confirmDialog: null })
    render(<ToolLibraryWindow />)
    const titles = [...document.querySelectorAll('[data-testid="tool-library-window"] .kit-card-title')].map(n => n.textContent)
    expect(titles.filter(t => t === 'Tool')).toHaveLength(1)
    expect(within(screen.getByTestId('tl-centre')).getByText('No tool selected')).toBeTruthy()
    // the prompt and New tool stay in the Tool card, once
    expect(screen.getAllByText('Select a tool or make a new one.')).toHaveLength(1)
  })
})
