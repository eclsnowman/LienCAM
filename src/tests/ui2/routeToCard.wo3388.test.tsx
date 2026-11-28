// @vitest-environment jsdom
// WO-3388 step 4: in the New UI a New operation or an operation Edit opens the Operation card, not
// the New Operation window, whichever way it is asked for (they all ask the store for the window);
// only an Edit on a field the card does not author (a 3D operation's faces or height plan) still opens
// the window. (WO-3388 slice 7: no card has a Full editor button any more.)
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, PhysicalStock, Setup, Tool } from '../../types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card')
const { NewOperationHost } = await import('../../ui2/shell/hosts')
const { startOperation } = await import('../../ui2/toolpath/actions')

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
const s = () => useCamStore.getState()
/** A stored Drill made through the card, not selected. */
function storedDrill(): string {
  act(() => card.requestOperationCreate('drill'))
  const made = card.createFromDraft(card.editDraft(card.editDraft(card.useOperationCreateTarget.getState()!, 'toolId', 'drill'), 'params.geometryId', 'part-1'))
  if (!made.ok) throw new Error('the Drill was not made')
  card.cancelOperationCreate()
  return made.id
}
const target = () => card.useOperationCreateTarget.getState()

beforeEach(() => {
  act(() => s().newProject())
  seed()
  card.cancelOperationCreate()
})
afterEach(() => { cleanup(); card.cancelOperationCreate() })

describe('WO-3388 every New UI way to the window opens the card', () => {
  it('a bare New operation (the + button, the setup row, the ribbon, the N key) opens the card on Contour', () => {
    render(<NewOperationHost />)
    act(() => s().openModal('new-operation'))
    expect(s().activeModal).toBeNull()
    expect(target()?.opType).toBe('contour_2d')
    expect(document.querySelector('.op-modal, [data-testid="new-operation-modal"]')).toBeNull()
  })

  it('New operation with an operation selected opens the card on its type', () => {
    const id = storedDrill()
    act(() => s().setActiveOperation(id))
    render(<NewOperationHost />)
    act(() => startOperation())
    expect(s().activeModal).toBeNull()
    expect(target()?.opType).toBe('drill')
  })

  it('an operation Edit (row, right-click) opens that operation in its card', () => {
    const id = storedDrill()
    act(() => s().setActiveOperation(null))
    render(<NewOperationHost />)
    act(() => s().openEditOperation('setup-1', id))
    expect(s().activeModal).toBeNull()
    expect(s().project.activeOperationId).toBe(id)
  })

  // Repinned by WO-3388 slice 7 (rule 7): the last Full editor buttons (Chamfer, Engrave, V-carve)
  // are gone, since the card now picks their Picked surface itself (Architect YES on the Face
  // precedent). The window route that stays is an Edit on a field the card does not author, which
  // asks through the same openFullEditor; this drives it directly, and no 2D card offers the button.
  it('an Edit the card does not author still opens the window, and the next ask routes to the card again', async () => {
    const { openFullEditor } = await import('../../ui2/operation-card/route')
    act(() => card.requestOperationCreate('chamfer'))
    render(<><NewOperationHost /><card.OperationCreateCard /></>)
    expect(screen.queryByRole('button', { name: 'Full editor' }), 'no Full editor on the card').toBeNull()
    act(() => { card.cancelOperationCreate(); openFullEditor(() => s().openModal('new-operation')) })
    expect(s().activeModal).toBe('new-operation')
    act(() => s().closeModal())
    act(() => s().openModal('new-operation'))
    expect(s().activeModal).toBeNull()
    expect(target()?.opType).toBe('contour_2d')
  })
})
