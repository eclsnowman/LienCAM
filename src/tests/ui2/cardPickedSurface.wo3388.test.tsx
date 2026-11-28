// @vitest-environment jsdom
// WO-3388 slice 7: the card picks the window's Picked surface for a Chamfer, Engrave or V-carve, so
// none of them needs the Full editor (Architect YES on the Face precedent, on condition that Picked
// surface stays reachable).
// - The same face click, through the real New Operation window's datum pick and through the card's
//   Reference plane row, stores the same operation (params.referencePlaneGeo, the picked_plane
//   reference, its heights and its Smart Height). The viewport is a stub that hands each pick the
//   same face; the face's height comes from a stubbed derive.
// - The card refuses a face that gives no datum with the window's reason and stays armed, offers
//   Picked surface only when an imported solid is loaded, and re-picks a stored operation's surface.
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Operation, PhysicalStock, Setup, Tool } from '../../types'
import { typedMock } from '../support/typedMock'
import { shown } from '../support/oneOpenSection'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const FACE_Z = vi.hoisted(() => ({ value: 7.5 }))
vi.mock('../../lib/cam/geometry/occt/model/modelClient', async (importOriginal) => typedMock<typeof import('../../lib/cam/geometry/occt/model/modelClient')>({
  ...await importOriginal<typeof import('../../lib/cam/geometry/occt/model/modelClient')>(),
  deriveFaceLoops: vi.fn(async () => ({ z: FACE_Z.value, loops: [] }) as never),
}))

const { NewOperationModal } = await import('../../components/modals/NewOperationModal')
const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card')
const { geometryChoices } = await import('../../store/slices/toolpaths')
const { ENGRAVE_DEPTH_KEY } = await import('../../lib/opschema/schemas/2d/engrave')

const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit',
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } },
  position: { x: 0, y: 0, z: 0 } } as PhysicalStock
const shank = { fluteLength: 25, shankDiameter: 6, overallLength: 60, numberOfFlutes: 2 }
const tools = {
  flat: { ...shank, id: 'flat', name: '6 mm flat', type: 'flat_end_mill', diameter: 6 },
  vbit: { ...shank, id: 'vbit', name: 'V-bit 60', type: 'v_bit', diameter: 6, angleFromAxisDeg: 30, tipDiameter: 0 },
} as unknown as Record<string, Tool>
const square = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }]
const part = { id: 'part-1', name: 'Part.svg', filename: 'Part.svg', loaded: true, type: 'curves_2d', format: 'svg', stockId: stock.id,
  boundingBox: stock.bounds, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  layers2d: [{ id: 'L1', name: 'Layer', color: '#00e5ff', visible: true }],
  loops: [{ id: 'sq', closed: true, type: 'contour', area: 400, layerId: 'L1', points: square(10, 10, 20) }] } as unknown as ImportedGeometry
const solid = { id: 'brep-1', name: 'Block.step', filename: 'Block.step', loaded: true, type: 'brep', format: 'step', stockId: stock.id,
  boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 40, z: 10 } }, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  loops: [], layers2d: [] } as unknown as ImportedGeometry
const FACE = { geoId: solid.id, index: 3, surfaceType: 0 }

/** The viewport stub: a face pick armed by either surface gets `FACE` when `click` runs. */
let armedPick: ((sel: Record<string, unknown>, nowSelected: boolean) => void) | null = null
const click = async (sel: Record<string, unknown> = FACE) => {
  const pick = armedPick
  expect(pick, 'a face pick is armed').not.toBeNull()
  await act(async () => { pick!(sel, true); await new Promise(r => setTimeout(r, 0)) })
}
function stubViewport() {
  armedPick = null
  ;(window as unknown as Record<string, unknown>).__cncViewport = {
    setBrepPickMode: (kind: string | null, callback?: typeof armedPick) => { armedPick = kind ? callback ?? null : null },
    setPickedBrepSelections: () => {}, setPickedLoops: () => {},
    getSelectedGeometryId: () => null, selectGeometry: () => {},
  }
}

function seed(geometry: ImportedGeometry[] = [part, solid]) {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 20 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  act(() => useCamStore.setState(s => ({ toolLibrary: Object.values(tools), computeOperationToolpath: vi.fn(),
    project: { ...s.project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry } })))
}
const ops = () => useCamStore.getState().project.setups[0].operations
const stored = () => ops().at(-1)!
const comparable = (op: Operation) => {
  const { id: _id, ...rest } = JSON.parse(JSON.stringify(op)) as Operation
  return rest
}
function openSections() {
  for (let i = 0; i < 8; i++) {
    const folded = document.querySelectorAll<HTMLButtonElement>('.kit-section-header[aria-expanded="false"]')
    if (folded.length === 0) return
    act(() => folded[0].click())
  }
}

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  act(() => useCamStore.getState().closeModal())
  act(() => card.cancelOperationCreate())
  stubViewport()
  seed()
})
afterEach(cleanup)

interface Case { readonly type: string; readonly label: string; readonly tool: keyof typeof tools }
const CASES: readonly Case[] = [
  { type: 'chamfer', label: '2D Chamfer', tool: 'vbit' },
  { type: 'engrave', label: 'Engrave', tool: 'flat' },
  { type: 'vcarve', label: 'V-Carve', tool: 'vbit' },
]

/** The window: type, tool, the SVG part's loops, then Heights: Picked surface, Pick face on model,
 *  the face; an Engrave also takes a depth. Then Create. */
async function viaWindow(c: Case): Promise<Operation> {
  render(createElement(NewOperationModal))
  act(() => useCamStore.getState().openModal('new-operation'))
  fireEvent.click(screen.getAllByText((t, el) => !!el?.classList.contains('op-type-name') && t.startsWith(c.label))[0])
  fireEvent.click(screen.getByText('Tool', { exact: true }))
  fireEvent.click(screen.getByText(tools[c.tool].name, { exact: true }))
  fireEvent.click(screen.getByRole('button', { name: 'Geometry' }))
  fireEvent.change(screen.getByTestId('op-geometry-select'), { target: { value: part.id } })
  const all = screen.queryByRole('button', { name: /All loops/ })
  if (all) fireEvent.click(all)
  fireEvent.click(screen.getByText('Heights'))
  const select = screen.getByTestId(c.type === 'chamfer' ? 'chamfer-ref-plane' : 'ref-plane-select')
  fireEvent.change(select.querySelector('select') ?? select, { target: { value: 'picked_plane' } })
  fireEvent.click(screen.getByTestId('pick-datum-face'))
  await click()
  await waitFor(() => expect(screen.getByTestId('pick-datum-readout').textContent).toContain('WCS Z'))
  if (c.type === 'engrave') {
    const input = screen.getByText('Engraving depth').closest('.op-field-row')!.querySelector('input')!
    fireEvent.change(input, { target: { value: '0.5' } })
    fireEvent.blur(input)
  }
  await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled,
    screen.queryByTestId('op-create-reason')?.textContent ?? '').toBe(false), { timeout: 5000 })
  fireEvent.click(screen.getByTestId('op-create'))
  return stored()
}

/** The card: the same inputs, and the face picked from its Reference plane row. */
async function viaCard(c: Case): Promise<Operation> {
  act(() => card.requestOperationCreate(c.type))
  let target = card.editDraft(card.useOperationCreateTarget.getState()!, 'toolId', String(tools[c.tool].id))
  target = card.editDraft(target, 'params.geometryId', part.id)
  const source = geometryChoices(c.type, target.values).find(g => g.id === part.id)!
  target = card.selectDraftLoops(target, source.loops.map(l => l.id))
  if (c.type === 'engrave') target = card.editDraft(target, ENGRAVE_DEPTH_KEY, 0.5)
  act(() => card.useOperationCreateTarget.setState(target, true))
  render(<card.OperationCreateCard />)
  openSections()
  fireEvent.change(shown('opschema-params.heightReference').querySelector('select')!, { target: { value: 'picked_plane' } })
  await click()
  await waitFor(() => expect(screen.getByTestId('operation-card-datum-readout').textContent).toBe('Picked surface, WCS Z -12.5 mm'))
  const made = card.createFromDraft(card.useOperationCreateTarget.getState()!)
  expect(made, `${c.type}: ${JSON.stringify(made)}`).toMatchObject({ ok: true })
  act(() => card.cancelOperationCreate())
  return stored()
}

describe('WO-3388 slice 7: Picked surface from the card stores what the window\'s datum pick stores', () => {
  for (const c of CASES) {
    it(`${c.type}: the same face, the same operation`, async () => {
      const fromWindow = await viaWindow(c)
      expect(fromWindow.params).toMatchObject({ heightReference: 'picked_plane', referencePlaneGeo: { geoId: solid.id, faceIndex: 3, localZ: 7.5 } })
      cleanup()
      act(() => useCamStore.getState().newProject())
      stubViewport()
      seed()
      const fromCard = await viaCard(c)
      expect(comparable(fromCard)).toEqual(comparable(fromWindow))
    }, 60_000)
  }
})

describe('WO-3388 slice 7: the card\'s Picked surface', () => {
  it('refuses a curved face with the window\'s reason and stays armed; a flat one then lands', async () => {
    act(() => card.requestOperationCreate('chamfer'))
    render(<card.OperationCreateCard />)
    openSections()
    fireEvent.click(shown('operation-card-datum-pick-start'))
    await click({ ...FACE, surfaceType: 1 })
    expect(screen.getByTestId('operation-card-datum-pick-note').textContent).toContain('That surface is curved')
    expect(card.useOperationCreateTarget.getState()!.values['params.heightReference'], 'unchanged until a face lands').not.toBe('picked_plane')
    await click()
    expect(card.useOperationCreateTarget.getState()!.values['params.heightReference']).toBe('picked_plane')
    expect(screen.queryByTestId('operation-card-datum-pick-note')).toBeNull()
  })

  it('offers Picked surface only when an imported solid is loaded', () => {
    seed([part])
    act(() => card.requestOperationCreate('vcarve'))
    render(<card.OperationCreateCard />)
    openSections()
    const options = [...shown('opschema-params.heightReference').querySelectorAll('option')].map(o => o.value)
    expect(options).not.toContain('picked_plane')
    expect(screen.queryByTestId('operation-card-datum-pick-start')).toBeNull()
  })

  it('a stored operation re-picks its surface on the card and re-authors', async () => {
    await viaCard(CASES[0])
    cleanup()
    const before = stored()
    FACE_Z.value = 4
    act(() => useCamStore.getState().setActiveOperation(before.id))
    render(<card.OperationPropertiesCard />)
    openSections()
    fireEvent.click(shown('operation-card-datum-pick-start'))
    await click({ ...FACE, index: 5 })
    const after = stored()
    expect(after.params).toMatchObject({ heightReference: 'picked_plane', referencePlaneGeo: { geoId: solid.id, faceIndex: 5, localZ: 4 } })
    // the formula names the picked surface; its height is read from the stored face when it resolves
    expect(JSON.stringify(after.smartHeight), 'the formula measures from the picked surface').toContain('picked_surface')
    expect(after.status).toBe('pending')
    FACE_Z.value = 7.5
  })
})
