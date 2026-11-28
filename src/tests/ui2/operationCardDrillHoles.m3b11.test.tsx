// @vitest-environment jsdom
//
// M3 B11 round 8 (new-user audit round 3, items P2, P3, P4, O5): drilling a plate's holes from the
// quick Drill card.
// - P2: the card finds the holes on the part ("Find holes"), shows them by size and picks single
//   holes clicked in the view; it never says "1 of 1 loops" while Create asks for a loop.
// - P3: Find holes ticks only the holes the drill fits (the 5 mm holes for a 5 mm drill, not the
//   16 mm bores), on the card and in the full editor's Detect holes.
// - P4: the card's Full editor starts with the tool and the holes the card had set. WO-3388 repin:
//   a Drill's card has no Full editor any more (no card keeps it since WO-3388 slice 7), so P4 now holds that Create stores the card's tool and holes itself.
// - O5: a tool whose type is set to Drill takes a drill's cutting data, not an end mill's.
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Layer2D, Loop2D, PhysicalStock, Setup, Tool } from '../../types'
import { openSection, shown } from '../support/oneOpenSection'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card')
const { NewOperationModal } = await import('../../components/modals/NewOperationModal')
const { ToolLibraryWindow } = await import('../../ui2/tool-library/ToolLibraryWindow')
const toolpaths = await import('../../store/slices/toolpaths')

const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 120, y: 80, z: 15 }, size: { x: 120, y: 80, z: 15 }, center: { x: 60, y: 40, z: 7.5 } }
const stock = { id: 'stock-1', name: 'Auto Stock 1', mode: 'explicit', bounds: box, position: { x: 0, y: 0, z: 0 } } as unknown as PhysicalStock
const shank = { fluteLength: 30, shankDiameter: 5, overallLength: 60, numberOfFlutes: 2 }
const drill5 = { ...shank, id: 'drill5', name: '5 mm drill', type: 'drill', diameter: 5, angleFromAxisDeg: 59,
  feedsAndSpeeds: { default: { rpm: 3000, feedRate: 150, plungeRate: 150, depthOfCut: 5, stepover: 0 } } } as unknown as Tool
const circle = (cx: number, cy: number, r: number) => Array.from({ length: 32 }, (_, i) => ({ x: cx + r * Math.cos(i * Math.PI / 16), y: cy + r * Math.sin(i * Math.PI / 16) }))
const rect = [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 80 }, { x: 0, y: 80 }]
// the plate as the blind user had it: one face outline already derived on it (for another operation)
const faceLayer = { id: 'face-1', name: 'Face 1', color: '#888', visible: true, derived: true, frame: 'geometry_local',
  projectionPlane: { origin: { x: 0, y: 0, z: 15 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, normal: { x: 0, y: 0, z: 1 } } } as Layer2D
const outline = { id: 'outline', closed: true, type: 'contour', area: 9600, layerId: 'face-1', points: rect } as Loop2D
const plate = { id: 'plate', name: 'plate', filename: 'plate.step', loaded: true, type: 'brep', format: 'step', stockId: stock.id,
  boundingBox: box, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, layers2d: [faceLayer], loops: [outline] } as unknown as ImportedGeometry
// twelve 5 mm holes and four 16 mm bores
const HOLES = [
  ...Array.from({ length: 12 }, (_, i) => ({ id: `h5-${i}`, cx: 10 + (i % 6) * 10, cy: 10 + Math.floor(i / 6) * 60, d: 5 })),
  ...Array.from({ length: 4 }, (_, i) => ({ id: `h16-${i}`, cx: 85 + (i % 2) * 20, cy: 25 + Math.floor(i / 2) * 30, d: 16 })),
]
const fives = HOLES.filter(h => h.d === 5).map(h => h.id)

function seed() {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 15 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  const deriveBrepLayer = vi.fn(async (geoId: string, kind: string) => {
    if (kind !== 'holes') throw new Error(`unexpected derive ${kind}`)
    const layer = { id: 'holes-1', name: 'Holes', color: '#0ff', visible: true, derived: true,
      holes: HOLES.map(h => ({ center: [h.cx, h.cy], diameter: h.d, topZ: 15, bottomZ: 0, through: true, loopId: h.id })) } as unknown as Layer2D
    const loops = HOLES.map(h => ({ id: h.id, closed: true, type: 'circle', area: Math.PI * (h.d / 2) ** 2, layerId: layer.id,
      points: circle(h.cx, h.cy, h.d / 2), circle: { cx: h.cx, cy: h.cy, r: h.d / 2 } })) as unknown as Loop2D[]
    useCamStore.setState(s => ({ project: { ...s.project, geometry: s.project.geometry.map(g => g.id === geoId
      ? { ...g, layers2d: [...(g.layers2d ?? []), layer], loops: [...(g.loops ?? []), ...loops] } : g) } }))
  })
  useCamStore.setState({ toolLibrary: [drill5], computeOperationToolpath: vi.fn(), deriveBrepLayer: deriveBrepLayer as never,
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry: [plate] } })
}

type LoopPick = (loopId: string, nowSelected: boolean) => void
let loopPick: LoopPick | null = null
const vp = {
  setLoopPickMode: vi.fn((cb: LoopPick | null) => { loopPick = cb }),
  setPickedLoops: vi.fn(), setBrepPickMode: vi.fn(), setPickedBrepSelections: vi.fn(), setSelectedPart: vi.fn(), setOperationFocus: vi.fn(),
}
const draft = () => card.useOperationCreateTarget.getState()?.draft
const loopIds = () => ((draft()?.params ?? {}) as { loopIds?: string[] }).loopIds ?? []
const selectIn = (testId: string) => shown(testId).querySelector('select')!
/** The full editor's Geometry tab. */
const geometryTab = () => act(() => { fireEvent.click([...document.querySelectorAll<HTMLButtonElement>('.op-modal-tab')].find(b => /Geometry/.test(b.textContent ?? ''))!) })

function openDrillCard() {
  act(() => card.requestOperationCreate('drill'))
  render(<card.OperationCreateCard />)
  fireEvent.change(selectIn('operation-card-tool-select'), { target: { value: 'drill5' } })
}
async function findHoles() {
  openSection('opschema-group-geometry')
  const button = screen.queryByTestId('operation-card-find-holes')
  expect(button, 'a Find holes button on the Drill card').not.toBeNull()
  await act(async () => { fireEvent.click(within(button!).queryByRole('button') ?? button!) })
  await waitFor(() => expect(loopIds().length).toBeGreaterThan(0))
}

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  card.cancelOperationCreate()
  loopPick = null
  ;(window as unknown as Record<string, unknown>).__cncViewport = vp
  seed()
})
afterEach(() => {
  cleanup()
  delete (window as unknown as Record<string, unknown>).__cncViewport
  act(() => { useCamStore.setState({ activeModal: null }) })
})

describe('M3 B11 the quick Drill card drills the holes in a part', () => {
  it('P2: choosing the solid never shows "1 of 1 loops" while Create asks for a loop', () => {
    openDrillCard()
    fireEvent.change(selectIn('operation-card-geometry-select'), { target: { value: 'plate' } })
    const reason = screen.queryByTestId('operation-card-create-reason')?.textContent ?? ''
    const count = screen.queryByTestId('operation-card-loop-count')?.textContent
    // the solid's one loop is a face outline, not a hole: none is picked, and the chip says so
    expect(reason, 'Create still waits for the holes').toMatch(/loop|hole|Geometry/i)
    expect(count, 'the chip counts what Create counts').toBe('0')
  })

  it('P2/P3: Find holes picks the holes a 5 mm drill fits, and shows the holes by size', async () => {
    openDrillCard()
    await findHoles()
    expect(draft()?.params).toMatchObject({ geometryId: 'plate' })
    expect([...loopIds()].sort()).toEqual([...fives].sort())
    const five = screen.getByRole('checkbox', { name: 'Ø5 mm × 12' })
    const sixteen = screen.getByRole('checkbox', { name: 'Ø16 mm × 4' })
    expect((five as HTMLInputElement).checked).toBe(true)
    expect((sixteen as HTMLInputElement).checked).toBe(false)
    await waitFor(() => expect(screen.queryByTestId('operation-card-create-reason')?.textContent ?? '').not.toMatch(/at least one loop/i))
    // a size switched on adds those holes
    fireEvent.click(sixteen)
    expect(loopIds()).toHaveLength(16)
  })

  it('rule 11: holes found, none the drill fits - the card says so instead of picking nothing silently', async () => {
    const drill8 = { ...drill5, id: 'drill8', name: '8 mm drill', diameter: 8 } as Tool
    useCamStore.setState({ toolLibrary: [drill5, drill8] })
    act(() => card.requestOperationCreate('drill'))
    render(<card.OperationCreateCard />)
    fireEvent.change(selectIn('operation-card-tool-select'), { target: { value: 'drill8' } })
    const button = shown('operation-card-find-holes')
    await act(async () => { fireEvent.click(within(button).queryByRole('button') ?? button) })
    await waitFor(() => expect(screen.queryByTestId('operation-card-holes-note')).not.toBeNull())
    expect(screen.getByTestId('operation-card-holes-note').textContent).toBe(
      'Holes found (Ø5 mm, Ø16 mm), but none matches the 8 mm drill - tick a size below or choose a matching drill.')
    expect(loopIds()).toEqual([])
    // the sizes stay listed to tick
    expect(screen.getByRole('checkbox', { name: 'Ø5 mm × 12' })).not.toBeNull()
  })

  it('P2: a hole clicked in the view is added, and a click on anything else changes nothing', async () => {
    openDrillCard()
    await findHoles()
    fireEvent.click(screen.getByTestId('operation-card-hole-pick-start').querySelector('button') ?? screen.getByTestId('operation-card-hole-pick-start'))
    expect(vp.setLoopPickMode).toHaveBeenCalledWith(expect.any(Function), 'plate')
    act(() => loopPick!('h16-2', true))
    expect(loopIds()).toContain('h16-2')
    expect(loopIds()).toHaveLength(13)
    act(() => loopPick!('outline', true))
    expect(loopIds()).not.toContain('outline')
    act(() => loopPick!('h5-0', false))
    expect(loopIds()).not.toContain('h5-0')
  })

  it('P4: the Drill card has no Full editor, and Create stores the card\'s tool and holes', async () => {
    openDrillCard()
    await findHoles()
    expect(screen.queryByRole('button', { name: 'Full editor' })).toBeNull()
    const picked = [...loopIds()]
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Create' })) })
    const made = useCamStore.getState().project.setups[0].operations.at(-1)
    expect(made?.type).toBe('drill')
    expect(made?.toolId, 'the tool came along').toBe('drill5')
    expect([...made!.geometrySelections].sort(), 'the holes came along').toEqual(picked.sort())
  })

  it('P3: the full editor\'s Detect holes ticks only the holes the drill fits', async () => {
    render(createElement(NewOperationModal))
    act(() => toolpaths.openNewOperationDialog('drill', { toolId: 'drill5', geometryId: 'plate', loopIds: [] }))
    geometryTab()
    const detect = await waitFor(() => {
      const button = document.querySelector<HTMLButtonElement>('[data-testid="brep-detect-holes"]')
      expect(button, 'Detect holes on the chosen solid').not.toBeNull()
      return button!
    })
    await act(async () => { fireEvent.click(detect) })
    await waitFor(() => expect(document.body.textContent).toMatch(/12 selected/))
  })

  it('P3: a hole fits a drill of its own size only', () => {
    expect(typeof toolpaths.holesForDrill, 'one hole-fit rule for the card and the full editor').toBe('function')
    const holes = [{ loopId: 'a', diameter: 5 }, { loopId: 'b', diameter: 5.1 }, { loopId: 'c', diameter: 16 }, { loopId: 'd', diameter: 4.2 }]
    expect(toolpaths.holesForDrill(holes, 5)).toEqual(['a', 'b'])
    expect(toolpaths.holesForDrill(holes, undefined)).toEqual(['a', 'b', 'c', 'd'])
  })
})

describe('M3 B11 a tool set to Drill gets a drill\'s cutting data (O5)', () => {
  it('a new 5 mm tool turned into a drill runs slow and feeds as a drill, and back again as a cutter', () => {
    useCamStore.setState({ toolLibrary: [] })
    act(() => { useCamStore.setState({ activeModal: 'tool-library' }) })
    render(<ToolLibraryWindow />)
    act(() => { fireEvent.click(screen.getByTestId('tl-empty-new')) })
    act(() => { fireEvent.click(within(screen.getByTestId('tl-section-cutting')).getAllByRole('button')[0]) })
    const value = (id: string) => Number((screen.getByTestId(id).querySelector('input') ?? screen.getByTestId(id) as HTMLInputElement).value.replace(/[^\d.]/g, ''))
    const endMillFeed = value('tl-f-feed')
    act(() => { fireEvent.change(selectIn('tl-f-type'), { target: { value: 'drill' } }) })
    expect(value('tl-f-rpm'), 'a drill turns slowly').toBeLessThanOrEqual(3000)
    expect(value('tl-f-feed'), 'and feeds slowly').toBeLessThan(endMillFeed)
    act(() => { fireEvent.change(selectIn('tl-f-type'), { target: { value: 'flat_end_mill' } }) })
    expect(value('tl-f-feed'), 'a cutter again').toBe(endMillFeed)
  })
})
