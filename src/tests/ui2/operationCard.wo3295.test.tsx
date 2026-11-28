// @vitest-environment jsdom
//
// WO-3295 (UI M2 W2-2a): one Operation card, drawn from the parameter schema, for every 2D
// operation type and the machine actions. Creating and editing are the same card: the Toolpath
// ribbon's type grid runs `operation.create.<type>`, the card opens on a new operation with the
// dialog's starting values, Create stores it; a selected operation shows the same card, and each
// edit is stored at once (marked outdated, one undo step). The sections follow spec 6.4, the
// header pill gives the state with its reason, and a selected move has its own Move card. The
// stored results match today's editors in operationParity.wo3295.test.ts.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Operation, PhysicalStock, Setup, Tool } from '../../types'
import { openSectionWith, resetOneOpenSections, shown } from '../support/oneOpenSection'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const { allSchemas, collectSchemas, schemaFor } = await import('../../lib/opschema/schemas')
const { defineOpSchema, opSchema } = await import('../../lib/opschema')
const { resolveMessage } = await import('../../notices')
const { buildPatternSmartHeightIntent } = await import('../../lib/cam/smartHeights')
const { defaultHeightIntent } = await import('../../lib/cam/heightIntent')
const { defaultHeights, defaultLinking, defaultPasses } = await import('../../kernel/parameterDefaults')
const card = await import('../../ui2/operation-card')
const { registration } = await import('../../ui2/operation-card/registration')
const { createCommandRegistry } = await import('../../commands/registry')

const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit',
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } },
  position: { x: 0, y: 0, z: 0 } } as PhysicalStock
const shank = { fluteLength: 25, shankDiameter: 6, overallLength: 60, numberOfFlutes: 2 }
const tools = {
  flat: { ...shank, id: 'flat', name: '6 mm flat', type: 'flat_end_mill', diameter: 6,
    feedsAndSpeeds: { default: { feedRate: 1200, plungeRate: 400, spindleSpeed: 12000 } } },
  drill: { ...shank, id: 'drill', name: '5 mm drill', type: 'drill', diameter: 5, angleFromAxisDeg: 59 },
  vbit: { ...shank, id: 'vbit', name: 'V-bit 60', type: 'v_bit', diameter: 6, angleFromAxisDeg: 30, tipDiameter: 0 },
} as unknown as Record<string, Tool>
const square = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }]
const circle = (cx: number, cy: number, r: number) => Array.from({ length: 48 }, (_, i) => ({ x: cx + r * Math.cos(i * Math.PI / 24), y: cy + r * Math.sin(i * Math.PI / 24) }))
const part = { id: 'part-1', name: 'Part.svg', filename: 'Part.svg', loaded: true, type: 'curves_2d', format: 'svg', stockId: stock.id,
  boundingBox: stock.bounds, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  loops: [
    { id: 'sq', closed: true, type: 'contour', area: 400, points: square(10, 10, 20) },
    { id: 'hole', closed: true, type: 'circle', area: Math.PI * 16, points: circle(60, 40, 4), circle: { cx: 60, cy: 40, r: 4 } },
  ] } as unknown as ImportedGeometry

function seed() {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 20 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  useCamStore.setState({ toolLibrary: Object.values(tools), computeOperationToolpath: vi.fn(),
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry: [part] } })
}
const ops = () => useCamStore.getState().project.setups[0].operations
const setupOf = () => useCamStore.getState().project.setups[0]
const selectIn = (testId: string) => shown(testId).querySelector('select')!
const select = (testId: string, value: string) => fireEvent.change(selectIn(testId), { target: { value } })
/** Renames from the header's More menu, as M1 renames. */
function rename(name: string) {
  fireEvent.click(screen.getByRole('button', { name: 'More' }))
  fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
  const field = screen.getByRole('textbox', { name: 'Name' })
  fireEvent.change(field, { target: { value: name } })
  fireEvent.blur(field)
}
/** Type into a kit number field and commit it (the kit commits on Enter); #1288: its section opened first. */
function typeNumber(testId: string, value: string) {
  openSectionWith(testId)
  const input = within(screen.getByTestId(testId)).queryByRole('textbox') ?? screen.getByTestId(testId)
  fireEvent.change(input, { target: { value } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

beforeEach(() => {
  // #1288: each test starts the cards on their first section, as a fresh session does
  resetOneOpenSections()
  act(() => useCamStore.getState().newProject())
  seed()
  card.cancelOperationCreate()
})
afterEach(cleanup)

const TYPES_2D = ['face', 'contour_2d', 'pocket_2d', 'adaptive_clearing_2d', 'drill', 'bore', 'thread_mill', 'engrave', 'vcarve', 'chamfer', 'pattern']

describe('WO-3295 the schema list', () => {
  it('holds every 2D operation type and both machine actions', () => {
    for (const type of [...TYPES_2D, 'operator_stop', 'run_macro']) expect(schemaFor(type)?.opType, type).toBe(type)
  })

  it('picks up any schema a schema file declares, and nothing else', () => {
    const extra = defineOpSchema({ opType: 'probe_3d', params: [] })
    const found = collectSchemas({ './3d/probe.ts': { PROBE: extra, notASchema: { opType: 'fake', params: [] } } })
    expect([...found.keys()]).toEqual(['probe_3d'])
    expect(allSchemas().get('pocket_2d')).toBe(schemaFor('pocket_2d'))
  })

  it('has every word of every 2D schema in English, German, Spanish and French', async () => {
    const AREA = 'ui2-operation-card.wo3295'
    for (const lang of ['en', 'de', 'es', 'fr'] as const) {
      const words = (await import(`../../i18n/locales/${lang}/${AREA}.ts`)).default as Record<string, unknown>
      const lookup = (path: string) => path.split('.').reduce<unknown>((at, part) => (at as Record<string, unknown> | undefined)?.[part], words)
      for (const type of [...TYPES_2D, 'operator_stop', 'run_macro']) {
        for (const p of schemaFor(type)!.params) {
          const keys = [p.labelKey, ...(p.helpKey ? [p.helpKey] : []), ...(p.placeholderKey ? [p.placeholderKey] : []), ...(p.choices ?? []).map(c => c.labelKey)]
          for (const key of keys) {
            // the Pocket pilot's words live in the WO-3283 file
            if (!key.startsWith(`${AREA}:`)) { expect(resolveMessage(key), key).not.toBe(key); continue }
            expect(typeof lookup(key.slice(AREA.length + 1)), `${lang} ${key}`).toBe('string')
          }
        }
      }
    }
  })
})

describe('WO-3295 creating an operation from the card', () => {
  it('opens on a new operation of the chosen type and stores it on Create', async () => {
    act(() => card.requestOperationCreate('drill'))
    render(<card.OperationCreateCard />)
    expect(screen.queryByTestId('operation-card')?.getAttribute('data-mode')).toBe('create')
    // the name is in the header, as M1 shows it; it is renamed from the More menu
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull()
    expect(screen.getByTestId('operation-card').querySelector('.kit-card-title')?.textContent).toBe('Drill 1')
    select('operation-card-tool-select', 'drill')
    select('operation-card-geometry-select', 'part-1')
    // C-03 (workflow review) repin: a Drill on a drawing drills its round holes only, shown by size
    // like Find holes; the square loop is not a hole (it used to be drilled at its middle)
    expect(card.useOperationCreateTarget.getState()!.draft.params).toMatchObject({ loopIds: ['hole'] })
    expect(screen.getByTestId('operation-card-loop-count').textContent).toBe('1')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ø8 mm × 1' }))
    expect(card.useOperationCreateTarget.getState()!.draft.params).toMatchObject({ loopIds: [] })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ø8 mm × 1' }))
    select('opschema-params.cycleType', 'peck')
    typeNumber('opschema-params.peckDepth', '2')
    // Create waits for the height plan preview, as the dialog's Create does
    await waitFor(() => expect(screen.queryByTestId('operation-card-create-reason')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    const created = ops()[0]
    expect(created).toMatchObject({ type: 'drill', name: 'Drill 1', toolId: 'drill', status: 'pending',
      params: { geometryId: 'part-1', loopIds: ['hole'], cycleType: 'peck', peckDepth: 2 } })
    expect(created.smartHeight?.kind).toBe('smart_v2')
    expect(useCamStore.getState().project.activeOperationId).toBe(created.id)
    expect(card.useOperationCreateTarget.getState()).toBeNull()
  })

  it('says why Create cannot run yet, with the reason the dialog gives', () => {
    act(() => card.requestOperationCreate('pocket_2d'))
    render(<card.OperationCreateCard />)
    expect(screen.queryByTestId('operation-card')).not.toBeNull()
    // review C-20 starts the card on a suited tool; un-picking it is how the tool reason shows now
    select('operation-card-tool-select', '')
    const create = screen.getByRole('button', { name: 'Create' })
    expect(create.getAttribute('aria-disabled') ?? String((create as HTMLButtonElement).disabled)).toBe('true')
    expect(screen.getByTestId('operation-card-create-reason').textContent).toMatch(/tool/i)
    // rule 11 (WO-3388): the reason sits at the foot of the card body, next to Create, so a card
    // scrolled down to its fields still shows it (the body pins it there while the fields scroll)
    const why = screen.queryByTestId('operation-card-create-why')!
    expect(why, 'the reason\'s place at the foot of the card').not.toBeNull()
    expect(why.contains(screen.getByTestId('operation-card-create-reason'))).toBe(true)
    expect(why.parentElement?.lastElementChild, 'the last thing in the body, above Create').toBe(why)
    fireEvent.click(create)
    expect(ops()).toHaveLength(0)
  })

  it('has its sections in spec 6.4 order: Tool, Geometry, Heights, Passes, Linking, Feeds', () => {
    act(() => card.requestOperationCreate('pocket_2d'))
    render(<card.OperationCreateCard />)
    expect(screen.queryByTestId('operation-card')).not.toBeNull()
    select('operation-card-tool-select', 'flat')
    const groups = [...screen.getByTestId('operation-card').querySelectorAll('[data-testid^="opschema-group-"]')]
      .map(el => el.getAttribute('data-testid'))
    expect(groups.slice(0, 6)).toEqual(['opschema-group-tool', 'opschema-group-geometry', 'opschema-group-heights', 'opschema-group-passes',
      'opschema-group-linking', 'opschema-group-feeds'])
    // Linking and Feeds start folded, as in M1, each with its summary; the feeds sit in Feeds
    expect(screen.getByTestId('opschema-group-linking').getAttribute('data-open')).toBe('false')
    expect(screen.getByTestId('opschema-group-feeds').getAttribute('data-open')).toBe('false')
    expect(screen.getByTestId('opschema-group-feeds').querySelector('.kit-section-summary')?.textContent).toMatch(/plunge/)
    expect(screen.getByTestId('opschema-group-heights').querySelector('.kit-section-summary')?.textContent).toMatch(/^top .* · bottom /)
    expect((openSectionWith('operation-card-feeds'), within(screen.getByTestId('opschema-group-feeds')).getByTestId('operation-card-feeds'))).toBeTruthy()
    // the tool row shows the tool drawing
    openSectionWith('operation-card-tool-drawing')
    expect(within(screen.getByTestId('opschema-group-tool')).getByTestId('operation-card-tool-drawing')).toBeTruthy()
  })

  it('creates a machine action with its name and message', () => {
    act(() => card.requestOperationCreate('operator_stop'))
    render(<card.OperationCreateCard />)
    expect(screen.queryByTestId('operation-card')).not.toBeNull()
    rename('Flip part')
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: 'Turn the part over' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(setupOf().machineActions?.[0]).toMatchObject({ kind: 'operator_stop', name: 'Flip part', message: 'Turn the part over' })
  })

  it('names a shipped icon (WO-3286 set) for every operation and machine action in its header', async () => {
    const { UI2_ICON_IDS } = await import('../../components/icons/ui2')
    const types = [...TYPES_2D.filter(t => t !== 'pattern'), 'parallel_3d', 'waterline_3d', 'adaptive_3d', 'scallop_3d',
      'steep_shallow_3d', 'pencil_3d', 'operator_stop', 'run_macro']
    for (const type of types) {
      act(() => card.requestOperationCreate(type))
      const { container, unmount } = render(<card.OperationCreateCard />)
      expect(UI2_ICON_IDS, type).toContain(container.querySelector('.kit-icon')?.getAttribute('data-icon'))
      unmount()
    }
  })

  it('cancels without storing anything', () => {
    act(() => card.requestOperationCreate('face'))
    render(<card.OperationCreateCard />)
    expect(screen.queryByTestId('operation-card')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(ops()).toHaveLength(0)
    expect(card.useOperationCreateTarget.getState()).toBeNull()
  })
})

function storedDrill(extra: Partial<Operation> = {}): Operation {
  act(() => card.requestOperationCreate('drill'))
  const target = card.useOperationCreateTarget.getState()!
  let draft = card.editDraft(target, 'toolId', 'drill')
  draft = card.editDraft(draft, 'params.geometryId', 'part-1')
  draft = card.selectDraftLoops(draft, ['hole'])
  const made = card.createFromDraft(draft)
  expect(made).toMatchObject({ ok: true })
  if (!made.ok) return {} as Operation
  act(() => useCamStore.getState().updateOperation('setup-1', made.id, extra))
  act(() => card.cancelOperationCreate())
  act(() => useCamStore.getState().setActiveOperation(made.id))
  return ops().find(o => o.id === made.id)!
}

describe('WO-3295 editing a stored operation in the same card', () => {
  it('stores each edit at once, marks the operation outdated and undoes in one step', () => {
    storedDrill({ status: 'ready' })
    render(<card.OperationPropertiesCard />)
    expect(screen.queryByTestId('operation-card')?.getAttribute('data-mode')).toBe('edit')
    select('opschema-params.cycleType', 'peck')
    expect(ops()[0]).toMatchObject({ status: 'pending', params: { cycleType: 'peck' } })
    act(() => useCamStore.getState().undo())
    // Undo returns to the drill default, now Auto (spec section 7: deep holes peck).
    expect((ops()[0].params as { cycleType: string }).cycleType).toBe('auto')
  })

  // WO-3388 repin: a Drill's source authors its height plan on the card now (the store re-authors
  // it), so it is a pick field, not a value with Edit; and no card has a Full
  // editor since WO-3388 slice 7, a Drill's included
  it('shows the source of a stored Drill as a pick field, with no new refusal', () => {
    storedDrill()
    render(<card.OperationPropertiesCard />)
    expect(screen.queryByTestId('operation-card')).not.toBeNull()
    expect(screen.queryByTestId('operation-card-authoring-params.geometryId')).toBeNull()
    expect(selectIn('operation-card-geometry-select').value).toBe('part-1')
    expect(screen.queryByTestId('operation-card-reason')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Full editor' })).toBeNull()
  })

  it('stores a feed override seeded from the tool, as the quick-edit card does', () => {
    act(() => card.requestOperationCreate('pocket_2d'))
    let draft = card.editDraft(card.useOperationCreateTarget.getState()!, 'toolId', 'flat')
    draft = card.editDraft(draft, 'params.geometryId', 'part-1')
    draft = card.selectDraftLoops(draft, ['sq'])
    const made = card.createFromDraft(draft)
    expect(made).toMatchObject({ ok: true })
    if (!made.ok) return
    act(() => { card.cancelOperationCreate(); useCamStore.getState().setActiveOperation(made.id) })
    render(<card.OperationPropertiesCard />)
    expect(screen.queryByTestId('operation-card')).not.toBeNull()
    typeNumber('operation-card-feed-feedRate', '900')
    expect(ops()[0].feedrateOverride).toMatchObject({ enabled: true, feedRate: 900 })
  })

  it('edits a machine action in the card', () => {
    const id = useCamStore.getState().addMachineAction('setup-1', 'operator_stop')
    act(() => useCamStore.getState().setActiveOperation(id))
    render(<card.OperationPropertiesCard />)
    expect(screen.queryByTestId('operation-card')).not.toBeNull()
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: 'Check the clamps' } })
    fireEvent.blur(screen.getByRole('textbox', { name: 'Message' }))
    expect(setupOf().machineActions?.[0]).toMatchObject({ message: 'Check the clamps' })
  })

  it('draws a Pattern from its stored spec', () => {
    act(() => useCamStore.getState().addOperation('setup-1', {
      id: 'pat', name: 'Pattern 1', type: 'pattern', enabled: true, status: 'pending', toolId: 'flat', geometrySelections: [],
      heights: structuredClone(defaultHeights), passes: structuredClone(defaultPasses), linking: structuredClone(defaultLinking),
      smartHeight: { kind: 'smart_v2', intent: buildPatternSmartHeightIntent({
        setupId: 'setup-1', safetyIntent: defaultHeightIntent(), stockId: 'stock-1', depthMm: 0.2 }) },
      params: { geometryId: '', loopIds: [], spec: { version: 1, units: 'mm', anchor: 'wcs-origin', depth: 0.2,
        curves: [{ kind: 'preset', name: 'sine-raster', params: {} }] } },
    } as unknown as Operation))
    act(() => useCamStore.getState().setActiveOperation('pat'))
    render(<card.OperationPropertiesCard />)
    expect(screen.queryByTestId('operation-card')).not.toBeNull()
    expect(selectIn('opschema-pattern.preset').value).toBe('sine-raster')
  })
})

describe('WO-3295 the header pill and the Diagnostics section', () => {
  it.each([
    ['pending', {}, 'Outdated', null],
    ['error', { errorMessage: 'No closed loops to drill' }, 'Error', 'No closed loops to drill'],
  ] as const)('a %s operation shows its state and reason', (status, extra, pill, reason) => {
    storedDrill({ status, ...extra } as Partial<Operation>)
    render(<card.OperationPropertiesCard />)
    expect(screen.queryByTestId('operation-card')).not.toBeNull()
    expect(screen.getByTestId('operation-card-state').textContent).toBe(pill)
    if (reason) expect(screen.getByTestId('operation-card-reason').textContent).toContain(reason)
  })

  it('keeps nearby height planes distinguishable in the diagram', () => {
    storedDrill({ heights: { ...defaultHeights, topHeight: -0.955, bottomHeight: -1 } })
    render(<card.OperationPropertiesCard />)
    openSectionWith('operation-card-height-figure')
    const labels = [...document.querySelectorAll('.opcard-planes-value')].map(el => el.textContent)
    expect(labels).toContain('-0.955')
    expect(labels).toContain('-1.000')
  })

  it('shows the tool-reach "stopped short" note', () => {
    storedDrill({ status: 'ready', reachShortfall: { reachedZ: -3, askedZ: -5, uncutMm: 2 } } as Partial<Operation>)
    render(<card.OperationPropertiesCard />)
    expect(screen.queryByTestId('operation-card')).not.toBeNull()
    expect(screen.getByTestId('operation-card-state').textContent).toBe('Stopped short')
    expect(screen.getByTestId('operation-card-reason').textContent).toMatch(/2\.0/)
  })

  it('folds a Diagnostics section into an Adaptive clearing card only', () => {
    act(() => card.requestOperationCreate('adaptive_clearing_2d'))
    render(<card.OperationCreateCard />)
    expect(screen.queryByTestId('operation-card')).not.toBeNull()
    const diagnostics = screen.getByTestId('operation-card-diagnostics')
    expect(diagnostics.getAttribute('data-open')).toBe('false')
    cleanup()
    act(() => card.requestOperationCreate('pocket_2d'))
    render(<card.OperationCreateCard />)
    expect(screen.queryByTestId('operation-card')).not.toBeNull()
    expect(screen.queryByTestId('operation-card-diagnostics')).toBeNull()
  })
})

describe('WO-3295 field help, the Heights figure and the Move card', () => {
  it('puts the Engrave and V-carve field help on the labels as help glyphs', () => {
    for (const type of ['engrave', 'vcarve']) {
      act(() => card.requestOperationCreate(type))
      expect(card.useOperationCreateTarget.getState()).not.toBeNull()
      render(<card.OperationCreateCard />)
      const schema = schemaFor(type)!
      const values = card.useOperationCreateTarget.getState()!.values
      const withHelp = opSchema.visibleParams(schema, values).filter(p => p.helpKey && !p.advanced)
      expect(withHelp.length).toBeGreaterThan(0)
      for (const p of withHelp) expect(shown(`opschema-${p.key}-help`).getAttribute('aria-label')).toContain(resolveMessage(p.labelKey))
      cleanup()
    }
  })

  it('says which faces a 3D pass is aimed at: the whole part until faces are picked', () => {
    seed()
    act(() => card.requestOperationCreate('parallel_3d'))
    render(<card.OperationCreateCard />)
    openSectionWith('operation-card-faces')
    const faces = screen.queryByTestId('operation-card-faces')
    expect(faces).not.toBeNull()
    expect(faces!.textContent).toContain('Whole part')
    // a new operation has nothing to open in the full editor yet
    expect(screen.queryByTestId('operation-card-faces-edit')).toBeNull()
  })

  it('draws the height plan figure with its "How was this calculated" row', () => {
    storedDrill()
    render(<card.OperationPropertiesCard />)
    expect(screen.queryByTestId('operation-card')).not.toBeNull()
    openSectionWith('operation-card-height-figure')
    const heights = screen.getByTestId('opschema-group-heights')
    expect(within(heights).getByTestId('operation-card-height-figure')).toBeTruthy()
    expect(within(heights).getByText('How was this calculated')).toBeTruthy()
  })

  it('inspects a selected move in its own Move card', () => {
    storedDrill()
    act(() => useCamStore.setState(s => ({ viewer: { ...s.viewer, selectedMove: {
      operationId: ops()[0].id, moveIndex: 2, moveCount: 10, moveType: 'linear', role: 'cut',
      from: { x: 0, y: 0, z: 0 }, to: { x: 10, y: 0, z: 0 }, lengthMm: 10,
    } as never } })))
    render(<card.MoveCard />)
    expect(screen.queryByTestId('move-card')?.textContent).toContain('Move 3 of 10')
    fireEvent.click(screen.getByRole('button', { name: 'Go to operation' }))
    expect(useCamStore.getState().viewer.selectedMove).toBeNull()
  })
})

describe('WO-3295 registration', () => {
  it('registers the Properties cards and the create commands for the Toolpath workspace', async () => {
    const kinds = (registration.propertiesCards ?? []).map(c => `${String(c.workspace)}:${c.kind}`)
    expect(kinds).toEqual(expect.arrayContaining(['toolpath:operation-create', 'toolpath:operation', 'toolpath:move']))
    const ids = (registration.commands ?? []).map(c => c.id)
    // every 2D type; review C-05 (repinned): the card now creates a Pattern too (its own create command)
    expect(ids).toEqual(expect.arrayContaining(['operation.create', ...TYPES_2D.map(t => card.createCommandId(t))]))
    expect(ids).toEqual(expect.arrayContaining(['operation.create.threadMill', 'operation.create.adaptiveClearing2d', 'operation.create.operatorStop']))
    // the command registry takes every one of them (its id and place rules)
    const commands = createCommandRegistry()
    for (const spec of registration.commands!) commands.register(spec)
    expect(commands.list().map(c => c.id)).toEqual(expect.arrayContaining(ids))
    const pocket = registration.commands!.find(c => c.id === 'operation.create.pocket2d')!
    await pocket.run({ workspace: 'toolpath' })
    expect(card.useOperationCreateTarget.getState()?.opType).toBe('pocket_2d')
    const state = useCamStore.getState()
    expect(registration.propertiesCards!.find(c => c.kind === 'operation-create')!.matches(state)).toBe(true)
  })

  it('draws each card as the one card in the Properties slot, with its own header', () => {
    expect(registration.propertiesCards!.every(c => c.ownHeader === true)).toBe(true)
  })

  it('opens the 3D types through operation.create and their own commands, as the type grid runs them', async () => {
    const create = registration.commands!.find(c => c.id === 'operation.create')!
    await create.run({ workspace: 'toolpath', opType: 'parallel_3d' } as never)
    expect(card.useOperationCreateTarget.getState()?.opType).toBe('parallel_3d')
    act(() => card.cancelOperationCreate())
    const waterline = registration.commands!.find(c => c.id === 'operation.create.waterline3d')
    expect(waterline).toBeDefined()
    await waterline!.run({ workspace: 'toolpath' })
    expect(card.useOperationCreateTarget.getState()?.opType).toBe('waterline_3d')
  })

  // Repinned by WO-3388 slice 7 (rule 7): the Full editor stayed only where the window kept a height
  // choice the card could not author. Slice 6 brought Thread Mill's to the card and slice 7 the
  // Chamfer, Engrave and V-carve Picked surface (Architect YES on the Face precedent), so no 2D card
  // has the button; the window opening on the card's type with its carry went with it.
  it('no 2D card has a Full editor: every height choice the window had is on the card', () => {
    for (const type of ['pocket_2d', 'thread_mill', 'chamfer', 'engrave', 'vcarve']) {
      act(() => card.requestOperationCreate(type))
      const view = render(<card.OperationCreateCard />)
      expect(screen.queryByRole('button', { name: 'Full editor' }), type).toBeNull()
      view.unmount()
      act(() => card.cancelOperationCreate())
    }
  })
})

describe('Owner 11-07 shared Linking group', () => {
  it.each(['contour_2d', 'chamfer'])('%s orders the same fields and saves a size or Auto', async type => {
    act(() => card.requestOperationCreate(type as Operation['type']))
    render(<card.OperationCreateCard />)
    openSectionWith('opschema-linking.entryType-row')
    const group = screen.getByTestId('opschema-group-linking')
    // Read each row's actual labelled input/control, independently of declaration order.
    const rows = [...group.querySelectorAll('[data-testid$="-row"]')].slice(0,4)
    expect(rows.map(row=>row.getAttribute('data-testid'))).toEqual([
      'opschema-linking.entryType-row', 'opschema-linking.rampAngle-row',
      `opschema-${type==='contour_2d'?'passes':'params'}.overlapMm-row`, 'opschema-linking.leadInOutSizeMm-row',
    ])
    for(const [index,label] of ['Entry type','Ramp angle','Overlap','Lead-in/out size'].entries()) expect(rows[index].textContent).toContain(label)
    const size = within(screen.getByTestId('opschema-linking.leadInOutSizeMm')).getByRole('textbox') as HTMLInputElement
    expect(size.placeholder).toBe('Auto')
    typeNumber('opschema-linking.leadInOutSizeMm', '1.5')
    expect(Number(size.value)).toBe(1.5)
    expect((card.useOperationCreateTarget.getState()?.draft.linking as {leadInOutSizeMm:number}).leadInOutSizeMm).toBe(1.5)
    typeNumber('opschema-linking.leadInOutSizeMm', '')
    expect(size.value).toBe('')
    expect((card.useOperationCreateTarget.getState()?.draft.linking as {leadInOutSizeMm:null}).leadInOutSizeMm).toBeNull()
    const overlapKey = `${type==='contour_2d'?'passes':'params'}.overlapMm`
    typeNumber(`opschema-${overlapKey}`, '3')
    typeNumber(`opschema-${overlapKey}`, '')
    expect(Number(within(screen.getByTestId(`opschema-${overlapKey}`)).getByRole('textbox').getAttribute('value'))).toBe(0)
    fireEvent.click(within(screen.getByTestId('opschema-linking.entryType')).getByRole('radio', {name:'Plunge'}))
    expect(screen.queryByTestId('opschema-linking.rampAngle')).toBeNull()
    expect(document.querySelector('[data-testid^="opschema-advanced-"] [data-testid$="overlapMm-row"]')).toBeNull()
  })
})
