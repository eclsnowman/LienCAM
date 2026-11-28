// @vitest-environment jsdom
//
// G10 (in-view editing audit, 11-04; Architect YES 11-05): Adaptive 3D's Material source and its
// WCS band on the operation card, with no second height path. The card's plan is the window's
// height draft and the store builds it with the window's adaptive3dCreateAuthority.
// The Architect's conditions, each tested here:
// - Create and edit an Adaptive 3D through the window and through the card, for each material
//   policy the window offers, the band with its Top and Bottom set: the stored operation is the
//   same, and its G-code is the same bytes through all five shipping posts.
// - A stored Adaptive 3D nobody edits on the card is not re-authored: opening it on the card, or
//   reading its rows, leaves the stored operation as it was (the corpus programs are held to the
//   same bytes in src/tests/post/cardReauthorParity.wo3388.test.ts).
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ImportedGeometry, Operation, PhysicalStock, ResolvedHeightSnapshotV1, Setup, Tool, ToolpathMove } from '../../types'
import { smartHeightPlanFixture } from '../helpers/smartHeightPlanFixture'
import { stampGenerationCurrent } from '../post/helpers'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    removeItem: (k: string) => { mem.delete(k) },
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  } satisfies Storage,
})

const { NewOperationModal } = await import('../../components/modals/NewOperationModal')
const { useCamStore } = await import('../../store')
const { defaultHeightIntent } = await import('../../lib/cam/heightIntent')
const card = await import('../../ui2/operation-card')
const { editStoredHeightPlan, editStoredOperation, reauthorsOnCard } = await import('../../store/slices/toolpaths')
const { readValues: readValuesOf } = await import('../../lib/opschema')
const { schema3dFor } = await import('../../lib/opschema/schemas/3d')
const { BUILT_IN_DIALECTS, postProject } = await import('../../lib/post')

const SETUP_ID = 'setup-1'
const GEO_ID = 'geo-solid-1'
const TOOL_ID = 'tool-flat-6'

const tool = {
  id: TOOL_ID, name: 'Flat 6mm', type: 'flat_end_mill', diameter: 6, toolNumber: 1,
  fluteLength: 20, shankDiameter: 6, overallLength: 60, numberOfFlutes: 2,
  feedsAndSpeeds: { default: { feedRate: 1200, plungeRate: 400, rpm: 12000, stepover: 2.4 } },
} as unknown as Tool

const snapshot: ResolvedHeightSnapshotV1 = {
  version: 1,
  wcs: { clearance: 15, retract: 12, feed: 10.5, top: 10, bottom: 2 },
  machine: { clearance: 15, retract: 12, feed: 10.5, top: 10, bottom: 2 },
  intent: defaultHeightIntent(),
  dependencyIds: [GEO_ID],
}

const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit',
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 12 }, size: { x: 20, y: 20, z: 12 }, center: { x: 10, y: 10, z: 6 } },
  position: { x: 0, y: 0, z: 0 } } as PhysicalStock

const solid = {
  id: GEO_ID, name: 'Widget', type: 'mesh', format: 'stl', loaded: true, stockId: stock.id,
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 10 } },
} as unknown as ImportedGeometry

function setup(operations: Operation[]): Setup {
  return { id: SETUP_ID, name: 'Setup 1', notes: '', operations,
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 12 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
}

function seed(operations: Operation[] = []): void {
  act(() => {
    useCamStore.setState((s) => ({
      toolLibrary: [tool],
      computeOperationToolpath: vi.fn(),
      previewOperationSmartHeightPlan: vi.fn(async (_setupId: string, operation: Operation) => smartHeightPlanFixture(operation, snapshot)),
      project: { ...s.project, geometry: [solid], stocks: [stock], setups: [setup(operations)], activeSetupId: SETUP_ID },
      viewer: { ...s.viewer, selectedGeometryId: null, selectedStockId: null, selectedNestId: null },
    } as never))
  })
}

const ops = () => useCamStore.getState().project.setups[0].operations
const last = () => ops()[ops().length - 1]

interface Policy { readonly mode: 'current_material' | 'initial_stock' | 'bounded_band'; readonly top?: number; readonly bottom?: number }
const POLICIES: readonly Policy[] = [
  { mode: 'current_material' },
  { mode: 'initial_stock' },
  { mode: 'bounded_band', top: -1.5, bottom: -7.25 },
]
const label = (p: Policy) => p.mode === 'bounded_band' ? `bounded_band ${p.top} to ${p.bottom}` : p.mode

/** The window's Material source and band, as a person sets them on its Heights tab. */
async function windowPolicy(p: Policy): Promise<void> {
  fireEvent.click(screen.getByText('Heights'))
  const select = await screen.findByTestId('adaptive3d-material-source')
  fireEvent.change(select, { target: { value: p.mode } })
  if (p.mode !== 'bounded_band') return
  const [top, bottom] = [...screen.getByTestId('adaptive3d-bounded-band').querySelectorAll('input')]
  for (const [input, value] of [[top, p.top!], [bottom, p.bottom!]] as const) {
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: String(value) } })
    fireEvent.blur(input)
  }
}

async function windowSave(): Promise<void> {
  await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByTestId('op-create'))
}

/** A new Adaptive 3D made in the window. */
async function windowCreate(p: Policy): Promise<Operation> {
  render(createElement(NewOperationModal))
  act(() => { useCamStore.getState().openModal('new-operation') })
  fireEvent.click(screen.getByText('Adaptive Rough (3D)'))
  fireEvent.click(screen.getByText('Tool'))
  fireEvent.click(screen.getByText('Flat 6mm'))
  await windowPolicy(p)
  await windowSave()
  cleanup()
  return last()
}

/** A new Adaptive 3D made on the card, its rows edited in the order the card shows them. */
function cardCreate(p: Policy): Operation {
  act(() => card.requestOperationCreate('adaptive_3d'))
  let t = card.useOperationCreateTarget.getState()!
  t = card.editDraft(t, 'toolId', TOOL_ID)
  t = card.editDraft(t, 'geometrySelections', GEO_ID as never)
  t = card.editDraft(t, 'heightPlan.mode', p.mode)
  if (p.mode === 'bounded_band') {
    t = card.editDraft(t, 'heightPlan.topWcsMm', p.top!)
    t = card.editDraft(t, 'heightPlan.bottomWcsMm', p.bottom!)
  }
  const made = card.createFromDraft(t)
  expect(made, label(p)).toMatchObject({ ok: true })
  card.cancelOperationCreate()
  return last()
}

/** Each stored field as its saved bytes (the card's create lists the operation's fields in another
 *  order, an older card create's own; each field's bytes are the same). */
const FIELDS = ['type', 'enabled', 'toolId', 'geometrySelections', 'heights', 'passes', 'linking', 'feedrateOverride', 'params', 'smartHeight'] as const
const bytesOf = (op: Operation) => Object.fromEntries(FIELDS.map(k => [k, JSON.stringify(op[k])]))

/** The stored operation, less what names it (its id, and a name that counts the operations). */
const stored = (op: Operation) => {
  const { id: _id, name: _name, ...rest } = structuredClone(op) as Operation & Record<string, unknown>
  return JSON.parse(JSON.stringify(rest)) as unknown
}

/** One square pass at the operation's own floor, from its own clearance (machine Z, as the
 *  saved-toolpath check reads it). */
function movesFor(op: Operation): ToolpathMove[] {
  const { clearance, feed, bottom } = op.resolvedHeights!.machine
  const z = Math.max(bottom, feed - 1)
  return [
    { type: 'rapid', x: 2, y: 2, z: clearance },
    { type: 'rapid', x: 2, y: 2, z: feed },
    { type: 'linear', x: 2, y: 2, z, feedRate: 400 },
    { type: 'linear', x: 18, y: 2, z, feedRate: 1200 },
    { type: 'linear', x: 18, y: 18, z, feedRate: 1200 },
    { type: 'linear', x: 2, y: 18, z, feedRate: 1200 },
    { type: 'rapid', x: 2, y: 18, z: clearance },
  ] as unknown as ToolpathMove[]
}

/** The operation's program through each shipping post, with the same cut moves: what the post
 *  reads from the stored operation (its planes, feeds and formula) is all that can differ. */
function posted(op: Operation): string[] {
  const ready = { ...structuredClone(op), id: 'op-posted', name: 'Adaptive', status: 'ready', toolpathMoves: [] } as Operation
  const state = useCamStore.getState()
  const project = { ...state.project, setups: [setup([ready])], toolLibrary: state.toolLibrary }
  stampGenerationCurrent(project as never, project.setups[0], ready, tool)
  ready.toolpathMoves = movesFor(ready)
  return BUILT_IN_DIALECTS.filter(d => d.builtin !== false).map(dialect => {
    const out = postProject(project as never, project.setups, dialect, { mode: 'separate', pauseBetweenSetups: false, baseName: 'g10', ext: 'nc' })
    return `${dialect.id}\n${out.ok ? (out.files ?? []).map(f => f.result.gcode).join('\n') : `REFUSED ${out.diagnostics.map(d => d.code).join(',')}`}`
  })
}

afterEach(() => { cleanup(); card.cancelOperationCreate() })
beforeEach(() => {
  act(() => { useCamStore.getState().newProject() })
  act(() => { useCamStore.getState().closeModal() })
  seed()
})

describe('G10: Adaptive 3D Material source and band on the card', () => {
  it('the card shows the window\'s three material sources and the band\'s Top and Bottom only for a band', () => {
    const schema = schema3dFor('adaptive_3d')!
    const decl = (key: string) => schema.params.find(p => p.key === key)
    expect(decl('heightPlan.mode')?.choices?.map(c => c.value)).toEqual(['current_material', 'initial_stock', 'bounded_band'])
    expect(decl('heightPlan.mode')?.group).toBe('heights')
    for (const key of ['heightPlan.topWcsMm', 'heightPlan.bottomWcsMm']) {
      expect(decl(key)?.visible?.({ 'heightPlan.mode': 'bounded_band' }), key).toBe(true)
      expect(decl(key)?.visible?.({ 'heightPlan.mode': 'current_material' }), key).toBe(false)
    }
    expect(reauthorsOnCard('adaptive_3d')).toBe(true)
  })

  it('the five shipping posts are the ones the programs go through', () => {
    expect(BUILT_IN_DIALECTS.filter(d => d.builtin !== false).map(d => d.id)).toHaveLength(5)
  })

  for (const p of POLICIES) {
    it(`create, ${label(p)}: the window and the card store the same operation and post the same bytes`, async () => {
      const fromWindow = await windowCreate(p)
      seed()
      const fromCard = cardCreate(p)
      expect((fromCard.smartHeight as { intent: { policy: { variant: string } } }).intent.policy.variant).toBe(p.mode)
      expect(stored(fromCard)).toEqual(stored(fromWindow))
      expect(bytesOf(fromCard)).toEqual(bytesOf(fromWindow))
      const a = posted(fromWindow), b = posted(fromCard)
      expect(a.every(t => !t.includes('REFUSED')), a.filter(t => t.includes('REFUSED')).join('; ')).toBe(true)
      expect(b).toEqual(a)
    })
  }

  for (const p of POLICIES) {
    for (const from of POLICIES.filter(q => q.mode !== p.mode)) {
      it(`edit ${label(from)} -> ${label(p)}: the window and the card store the same operation and post the same bytes`, async () => {
        const original = await windowCreate(from)
        const id = original.id
        // the window's edit
        render(createElement(NewOperationModal))
        act(() => useCamStore.getState().openEditOperation(SETUP_ID, id))
        await windowPolicy(p)
        await windowSave()
        cleanup()
        const fromWindow = ops().find(o => o.id === id)!
        // the card's edit of the same stored operation: one row, or the band's three as one step
        seed([original])
        const edits: [string, number | string][] = p.mode === 'bounded_band'
          ? [['heightPlan.mode', p.mode], ['heightPlan.topWcsMm', p.top!], ['heightPlan.bottomWcsMm', p.bottom!]]
          : [['heightPlan.mode', p.mode]]
        const refused = edits.length === 1 ? editStoredOperation(SETUP_ID, id, edits[0][0], edits[0][1]) : editStoredHeightPlan(SETUP_ID, id, edits)
        expect(refused).toBeUndefined()
        const fromCard = ops().find(o => o.id === id)!
        expect((fromCard.smartHeight as { intent: { policy: { variant: string } } }).intent.policy.variant).toBe(p.mode)
        expect(stored({ ...fromCard, status: fromWindow.status } as Operation)).toEqual(stored(fromWindow))
        expect(bytesOf(fromCard)).toEqual(bytesOf(fromWindow))
        const a = posted(fromWindow)
        expect(a.every(t => !t.includes('REFUSED')), a.filter(t => t.includes('REFUSED')).join('; ')).toBe(true)
        expect(posted(fromCard)).toEqual(a)
      })
    }
  }

  it('picking WCS band on a stored rough starts the band at the planes it cuts to now', async () => {
    const original = await windowCreate({ mode: 'current_material' })
    const cut = { ...original, resolvedHeights: { ...snapshot, wcs: { ...snapshot.wcs, top: 0, bottom: -29 } } } as Operation
    seed([cut])
    expect(editStoredOperation(SETUP_ID, cut.id, 'heightPlan.mode', 'bounded_band')).toBeUndefined()
    const values = readValuesOf(schema3dFor('adaptive_3d')!, ops()[0] as never)
    expect([values['heightPlan.mode'], values['heightPlan.topWcsMm'], values['heightPlan.bottomWcsMm']]).toEqual(['bounded_band', 0, -29])
  })

  it('a band with its Top below its Bottom is refused with the reason, and nothing changes', async () => {
    const original = await windowCreate({ mode: 'current_material' })
    seed([original])
    const history = useCamStore.getState().projectHistory.length
    const refused = editStoredHeightPlan(SETUP_ID, original.id, [['heightPlan.mode', 'bounded_band'], ['heightPlan.topWcsMm', -8], ['heightPlan.bottomWcsMm', -2]])
    expect(refused).toMatch(/Top must be greater than or equal to Bottom/)
    expect(stored(ops()[0])).toEqual(stored(original))
    expect(useCamStore.getState().projectHistory.length).toBe(history)
  })

  it('a stored Adaptive 3D nobody edits is not re-authored: its rows read its own formula and the operation stays', async () => {
    for (const p of POLICIES) {
      seed()
      const original = await windowCreate(p)
      const before = stored(original)
      seed([original])
      const history = useCamStore.getState().projectHistory.length
      const values = readValuesOf(schema3dFor('adaptive_3d')!, original as never)
      expect(values['heightPlan.mode'], label(p)).toBe(p.mode)
      if (p.mode === 'bounded_band') {
        expect(values['heightPlan.topWcsMm']).toBe(p.top)
        expect(values['heightPlan.bottomWcsMm']).toBe(p.bottom)
      }
      act(() => { useCamStore.getState().setActiveOperation(original.id) })
      render(createElement(card.OperationPropertiesCard))
      cleanup()
      expect(stored(ops()[0]), label(p)).toEqual(before)
      expect(useCamStore.getState().projectHistory.length).toBe(history)
    }
  })
})
