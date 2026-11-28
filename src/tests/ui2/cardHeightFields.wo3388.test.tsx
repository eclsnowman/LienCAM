// @vitest-environment jsdom
// WO-3388 slice 6: the card has the height fields the New Operation window kept for itself, so the
// Full editor is no longer needed for them:
// - Chamfer, Engrave and V-carve: the Reference plane and its Z offset.
// - Engrave: Flat depth or Follow the surface.
// - Thread Mill: the external thread's reference (top or base), the Z offset and the thread depth.
// Each case makes the operation through the real New Operation window (its Heights tab) and the
// same operation through the card with the same inputs, and compares what they stored. A stored
// operation edited on the card re-authors to what a new one with the same values stores.
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Operation, PhysicalStock, ResolvedHeightSnapshotV1, Setup, Tool } from '../../types'
import { smartHeightPlanFixture } from '../helpers/smartHeightPlanFixture'
import { openSection, shown } from '../support/oneOpenSection'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { NewOperationModal } = await import('../../components/modals/NewOperationModal')
const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card')
const { editStoredOperation, geometryChoices } = await import('../../store/slices/toolpaths')
const { ENGRAVE_DEPTH_KEY } = await import('../../lib/opschema/schemas/2d/engrave')
const { defaultHeightIntent } = await import('../../lib/cam/heightIntent')

const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit',
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } },
  position: { x: 0, y: 0, z: 0 } } as PhysicalStock
const shank = { fluteLength: 25, shankDiameter: 6, overallLength: 60, numberOfFlutes: 2 }
const tools = {
  flat: { ...shank, id: 'flat', name: '6 mm flat', type: 'flat_end_mill', diameter: 6 },
  vbit: { ...shank, id: 'vbit', name: 'V-bit 60', type: 'v_bit', diameter: 6, angleFromAxisDeg: 30, tipDiameter: 0 },
  thread: { ...shank, id: 'thread', name: 'Thread mill', type: 'thread_mill', diameter: 4 },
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

const snapshot: ResolvedHeightSnapshotV1 = {
  version: 1,
  wcs: { clearance: 15, retract: 12, feed: 10.5, top: 10, bottom: 2 },
  machine: { clearance: 15, retract: 12, feed: 10.5, top: 10, bottom: 2 },
  intent: defaultHeightIntent(),
  dependencyIds: [],
}

function seed() {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 20 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  act(() => useCamStore.setState(s => ({ toolLibrary: Object.values(tools), computeOperationToolpath: vi.fn(),
    project: { ...s.project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry: [part] } })))
}
const ops = () => useCamStore.getState().project.setups[0].operations
const stored = () => ops().at(-1)!
const comparable = (op: Operation) => {
  const { id: _id, ...rest } = JSON.parse(JSON.stringify(op)) as Operation
  return rest
}

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  act(() => useCamStore.getState().closeModal())
  act(() => card.cancelOperationCreate())
  seed()
})
afterEach(cleanup)

/** One window step, and the same value on the card. */
type Step =
  | { readonly kind: 'reference'; readonly value: string }
  | { readonly kind: 'offset'; readonly value: number }
  | { readonly kind: 'threadKind'; readonly value: 'internal' | 'external' }
  | { readonly kind: 'threadReference'; readonly value: 'top' | 'base' }
  | { readonly kind: 'threadDepth'; readonly value: number }
  | { readonly kind: 'engraveDepth'; readonly value: number }
  | { readonly kind: 'followSurface' }
interface Case {
  readonly name: string
  readonly type: string
  /** The window's type card. */
  readonly label: string
  readonly tool: keyof typeof tools
  readonly steps: readonly Step[]
}
const CASES: readonly Case[] = [
  { name: 'Chamfer on the stock top, 1.5 mm below', type: 'chamfer', label: '2D Chamfer', tool: 'vbit',
    steps: [{ kind: 'reference', value: 'stock_top' }, { kind: 'offset', value: -1.5 }] },
  { name: 'Engrave from the WCS plane, 0.5 mm below', type: 'engrave', label: 'Engrave', tool: 'flat',
    steps: [{ kind: 'reference', value: 'wcs_plane' }, { kind: 'offset', value: -0.5 }, { kind: 'engraveDepth', value: 0.5 }] },
  { name: 'Engrave following the surface', type: 'engrave', label: 'Engrave', tool: 'flat',
    steps: [{ kind: 'engraveDepth', value: 0.5 }, { kind: 'followSurface' }] },
  { name: 'V-carve from the part face, 0.3 mm below', type: 'vcarve', label: 'V-Carve', tool: 'vbit',
    steps: [{ kind: 'reference', value: 'geometry_face' }, { kind: 'offset', value: -0.3 }] },
  { name: 'internal Thread Mill, 0.5 mm offset, 6 mm deep', type: 'thread_mill', label: 'Thread Mill', tool: 'thread',
    steps: [{ kind: 'offset', value: 0.5 }, { kind: 'threadDepth', value: 6 }] },
  { name: 'external Thread Mill from its base, 6 mm up', type: 'thread_mill', label: 'Thread Mill', tool: 'thread',
    steps: [{ kind: 'threadKind', value: 'external' }, { kind: 'threadReference', value: 'base' }, { kind: 'offset', value: 0.2 }, { kind: 'threadDepth', value: 6 }] },
]

const numberIn = (labelText: string) => screen.getByText(labelText, { exact: true }).closest('.op-field-row')!.querySelector('input')!
function typeIn(input: HTMLInputElement, value: number) {
  fireEvent.change(input, { target: { value: String(value) } })
  fireEvent.blur(input)
}

/** Through the real New Operation window: the type, the tool, the source and every loop, then the
 *  steps (thread kind on its Geometry tab, the rest on its Heights tab), then Create. */
async function viaWindow(c: Case): Promise<Operation> {
  // Follow the surface on this SVG part has no solid under it: the window's live plan preview
  // refuses, so the preview is a resolved fixture here (the Smart Height stored is the builder's)
  if (c.steps.some(s => s.kind === 'followSurface')) {
    act(() => useCamStore.setState({ previewOperationSmartHeightPlan: vi.fn(async (_setupId: string, op: Operation) => smartHeightPlanFixture(op, snapshot)) }))
  }
  render(createElement(NewOperationModal))
  act(() => useCamStore.getState().openModal('new-operation'))
  fireEvent.click(screen.getAllByText((t, el) => !!el?.classList.contains('op-type-name') && t.startsWith(c.label))[0])
  fireEvent.click(screen.getByText('Tool', { exact: true }))
  fireEvent.click(screen.getByText(tools[c.tool].name, { exact: true }))
  fireEvent.click(screen.getByRole('button', { name: 'Geometry' }))
  fireEvent.change(screen.getByTestId('op-geometry-select'), { target: { value: part.id } })
  const all = screen.queryByRole('button', { name: /All loops/ })
  if (all) fireEvent.click(all)
  for (const s of c.steps.filter(s => s.kind === 'threadKind')) {
    fireEvent.click(screen.getByRole('button', { name: 'Passes' }))
    fireEvent.change(screen.getByTestId('thread-kind'), { target: { value: s.value } })
  }
  fireEvent.click(screen.getByText('Heights'))
  for (const s of c.steps) {
    if (s.kind === 'reference') {
      const id = c.type === 'chamfer' ? 'chamfer-ref-plane' : 'ref-plane-select'
      fireEvent.change(screen.getByTestId(id).querySelector('select') ?? screen.getByTestId(id), { target: { value: s.value } })
    }
    if (s.kind === 'offset') typeIn(numberIn('Z offset from plane'), s.value)
    if (s.kind === 'threadReference') fireEvent.change(screen.getByTestId('thread-external-reference'), { target: { value: s.value } })
    if (s.kind === 'threadDepth') typeIn(numberIn('Thread depth'), s.value)
    if (s.kind === 'engraveDepth') typeIn(numberIn('Engraving depth'), s.value)
    if (s.kind === 'followSurface') fireEvent.click(screen.getByTestId('engrave-follow-surface'))
  }
  await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled,
    screen.queryByTestId('op-create-reason')?.textContent ?? '').toBe(false), { timeout: 5000 })
  fireEvent.click(screen.getByTestId('op-create'))
  return stored()
}

const CARD_KEY: Record<Exclude<Step['kind'], 'followSurface'>, string> = {
  reference: 'params.heightReference', offset: 'params.planeOffset', threadKind: 'params.threadKind',
  threadReference: 'params.externalReference', threadDepth: 'params.threadDepth', engraveDepth: ENGRAVE_DEPTH_KEY,
}
/** The same inputs through the card's draft. */
function viaCard(c: Case): Operation {
  act(() => card.requestOperationCreate(c.type))
  let target = card.editDraft(card.useOperationCreateTarget.getState()!, 'toolId', String(tools[c.tool].id))
  target = card.editDraft(target, 'params.geometryId', part.id)
  const source = geometryChoices(c.type, target.values).find(g => g.id === part.id)!
  target = card.selectDraftLoops(target, source.loops.map(l => l.id))
  for (const s of c.steps) {
    target = s.kind === 'followSurface'
      ? card.editDraft(target, 'heightPlan.followSurface', true)
      : card.editDraft(target, CARD_KEY[s.kind], s.value)
  }
  const made = card.createFromDraft(target)
  expect(made, c.name).toMatchObject({ ok: true })
  act(() => card.cancelOperationCreate())
  return stored()
}

describe('WO-3388 slice 6: the card\'s height fields store what the New Operation window stores', () => {
  for (const c of CASES) {
    it(`${c.type}: ${c.name}`, async () => {
      const fromWindow = await viaWindow(c)
      cleanup()
      act(() => useCamStore.getState().newProject())
      seed()
      const fromCard = viaCard(c)
      expect(comparable(fromCard)).toEqual(comparable(fromWindow))
    }, 60_000)
  }
})

/** Opens every folded section of the card. */
function openSections() {
  for (let i = 0; i < 8; i++) {
    const folded = document.querySelectorAll<HTMLButtonElement>('.kit-section-header[aria-expanded="false"]')
    if (folded.length === 0) return
    act(() => folded[0].click())
  }
}
const caption = (testId: string) => shown(testId).closest('[data-kit="Section"]')?.querySelector('.kit-section-caption')?.textContent

describe('WO-3388 slice 6: the card shows the fields in Heights, and a stored edit re-authors', () => {
  it('a new Chamfer, Engrave and V-carve show the Reference plane and Z offset; Engrave shows Follow the surface', () => {
    for (const type of ['chamfer', 'engrave', 'vcarve']) {
      act(() => card.requestOperationCreate(type))
      render(<card.OperationCreateCard />)
      openSections()
      expect(caption('opschema-params.heightReference'), type).toBe('Heights')
      expect(screen.getByTestId('opschema-params.heightReference-row').textContent, type).toContain('Reference plane')
      expect(screen.getByTestId('opschema-params.planeOffset-row').textContent, type).toContain('Z offset from plane')
      expect(screen.queryByTestId('opschema-heightPlan.followSurface') !== null, type).toBe(type === 'engrave')
      cleanup()
      act(() => card.cancelOperationCreate())
    }
  })

  it('a new Thread Mill shows the thread reference only for an external thread', () => {
    act(() => card.requestOperationCreate('thread_mill'))
    render(<card.OperationCreateCard />)
    openSections()
    expect(caption('opschema-params.threadDepth')).toBe('Heights')
    expect(screen.getByTestId('opschema-params.planeOffset')).toBeTruthy()
    expect(screen.queryByTestId('opschema-params.externalReference')).toBeNull()
    const kind = shown('opschema-params.threadKind-row')
    const select = kind.querySelector('select')
    if (select) fireEvent.change(select, { target: { value: 'external' } })
    else fireEvent.click(within(kind).getByRole('radio', { name: 'External' }))
    openSection('opschema-group-heights')
    expect(screen.getByTestId('opschema-params.externalReference')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Full editor' }), 'no window-only field is left: no Full editor').toBeNull()
  })

  for (const c of CASES) {
    it(`a stored ${c.type} edited on the card to "${c.name}" stores what a new one does`, () => {
      const made = viaCard(c)
      const wanted = comparable(made)
      act(() => useCamStore.getState().newProject())
      seed()
      // the same operation with the window's starting heights, then the steps as stored edits
      viaCard({ ...c, steps: c.steps.filter(s => s.kind === 'engraveDepth' || s.kind === 'threadKind') })
      const id = stored().id
      for (const s of c.steps.filter(s => s.kind !== 'engraveDepth' && s.kind !== 'threadKind')) {
        const refused = s.kind === 'followSurface'
          ? editStoredOperation('setup-1', id, 'heightPlan.followSurface', true)
          : editStoredOperation('setup-1', id, CARD_KEY[s.kind], s.value)
        expect(refused, `${c.name}: ${s.kind}`).toBeUndefined()
      }
      const after = comparable(stored()) as Operation & Record<string, unknown>
      expect(after.smartHeight, 'the same Smart Height').toEqual((wanted as Operation).smartHeight)
      expect(after.params, 'the same parameters').toEqual((wanted as Operation).params)
    })
  }
})
