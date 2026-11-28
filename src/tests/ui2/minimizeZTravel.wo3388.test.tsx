// @vitest-environment jsdom
// WO-3388 step 1: the card has the New Operation window's Minimize Z travel (its Heights tab), on
// every type that window offers: on by default, off stores off, as the window stores it.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, PhysicalStock, Setup, Tool } from '../../types'
import { openSection, shown } from '../support/oneOpenSection'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card')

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
const selectIn = (testId: string) => shown(testId).querySelector('select')!
const select = (testId: string, value: string) => fireEvent.change(selectIn(testId), { target: { value } })
/** Opens every folded section (Linking and Feeds start folded, as in M1). */
function openSections() {
  for (let i = 0; i < 8; i++) {
    const folded = document.querySelectorAll<HTMLButtonElement>('.kit-section-header[aria-expanded="false"]')
    if (folded.length === 0) return
    act(() => folded[0].click())
  }
}


beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  seed()
  card.cancelOperationCreate()
})
afterEach(cleanup)

const minZ = () => { openSection('opschema-group-heights'); return screen.getByRole('checkbox', { name: 'Minimize Z travel' }) as HTMLInputElement }
const CUTTING = ['contour_2d', 'pocket_2d', 'drill', 'bore', 'chamfer', 'face', 'engrave', 'vcarve', 'adaptive_clearing_2d', 'thread_mill',
  'parallel_3d', 'waterline_3d', 'scallop_3d', 'pencil_3d', 'steep_shallow_3d', 'adaptive_3d']

describe('WO-3388 Minimize Z travel on the card', () => {
  it('every type the New Operation window offers shows it in Heights, on by default', () => {
    for (const type of CUTTING) {
      act(() => card.requestOperationCreate(type))
      const view = render(<card.OperationCreateCard />)
      openSections()
      expect(minZ().checked, type).toBe(true)
      expect(minZ().closest('[data-kit="Section"]')?.querySelector('.kit-section-caption')?.textContent, type).toBe('Heights')
      view.unmount()
      card.cancelOperationCreate()
    }
  })

  it('off on a new operation stores it off, as the window does; on a stored one, an edit turns it back on', async () => {
    act(() => card.requestOperationCreate('drill'))
    render(<card.OperationCreateCard />)
    select('operation-card-tool-select', 'drill')
    select('operation-card-geometry-select', 'part-1')
    openSections()
    fireEvent.click(minZ())
    expect(card.useOperationCreateTarget.getState()!.draft.heights).toMatchObject({ minimizeZTravel: false })
    await waitFor(() => expect(screen.queryByTestId('operation-card-create-reason')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(ops()[0].heights.minimizeZTravel).toBe(false)
    cleanup()
    render(<card.OperationPropertiesCard />)
    openSections()
    expect(minZ().checked).toBe(false)
    fireEvent.click(minZ())
    expect(ops()[0].heights.minimizeZTravel).toBe(true)
  })
})
