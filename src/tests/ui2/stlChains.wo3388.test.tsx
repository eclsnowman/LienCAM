// @vitest-environment jsdom
// WO-3388 step 3: an STL is a source for a Contour, Pocket or 2D Adaptive clearing on the card, as
// in the New Operation window: choosing it loads its edge chains (the store's loadMeshEdgeChains),
// then its closed chains are picked like any other loops. Follow-up slice 1: an STL chosen for a
// Drill or Bore has its holes detected (loadMeshFeatureTargets), each drilled to its own floor, as
// the window does (WO-2859). A load that fails says why on the card.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, PhysicalStock, Setup, Tool } from '../../types'
import { shown } from '../support/oneOpenSection'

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
const selectIn = (testId: string) => shown(testId).querySelector('select')!
const select = (testId: string, value: string) => fireEvent.change(selectIn(testId), { target: { value } })


const stl = { id: 'stl-1', name: 'Plate.stl', filename: 'Plate.stl', loaded: true, type: 'mesh', format: 'stl', stockId: stock.id,
  boundingBox: stock.bounds, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loops: [] } as unknown as ImportedGeometry
const chain = { id: 'mec:0', closed: true, type: 'contour', area: 900, points: square(20, 20, 30) }
const load = vi.fn(async (id: string) => {
  useCamStore.setState(s => ({ project: { ...s.project, geometry: s.project.geometry.map(g => (g.id === id ? { ...g, loops: [chain] } : g)) } }) as never)
  return [chain]
})

const hole = { id: 'mfh:0', closed: true, type: 'circle', area: Math.PI * 9, points: circle(50, 50, 3), circle: { cx: 50, cy: 50, r: 3 } }
const holes = vi.fn(async (id: string) => {
  useCamStore.setState(s => ({ project: { ...s.project, geometry: s.project.geometry.map(g => (g.id === id ? { ...g, loops: [hole] } : g)) } }) as never)
  return { holes: [hole], floors: [] }
})

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  seed()
  load.mockClear()
  holes.mockClear()
  useCamStore.setState(s => ({ loadMeshEdgeChains: load as never, loadMeshFeatureTargets: holes as never, project: { ...s.project, geometry: [part, stl] } }))
  card.cancelOperationCreate()
})
afterEach(cleanup)

describe('WO-3388 an STL as a 2D source on the card', () => {
  it('a new Pocket lists the STL, loads its chains on choosing it and picks the closed one', async () => {
    act(() => card.requestOperationCreate('pocket_2d'))
    render(<card.OperationCreateCard />)
    select('operation-card-tool-select', 'flat')
    const options = [...selectIn('operation-card-geometry-select').options].map(o => o.value)
    expect(options).toContain('stl-1')
    select('operation-card-geometry-select', 'stl-1')
    expect(load).toHaveBeenCalledWith('stl-1')
    await waitFor(() => expect(card.useOperationCreateTarget.getState()!.draft.params).toMatchObject({ geometryId: 'stl-1' }))
    await waitFor(() => expect(screen.queryByTestId('operation-card-chains')).toBeNull())
    expect(screen.getByTestId('operation-card-loop-count').textContent).toBe('1')
  })

  // the per-hole floors come from the detection's hole layer, which this stand-in does not carry;
  // the plan picks them through the same detected-feature binding the window's save uses
  it('a new Drill lists the STL and detects its holes on choosing it, and drills every hole found', async () => {
    act(() => card.requestOperationCreate('drill'))
    render(<card.OperationCreateCard />)
    select('operation-card-tool-select', 'drill')
    expect([...selectIn('operation-card-geometry-select').options].map(o => o.value)).toContain('stl-1')
    select('operation-card-geometry-select', 'stl-1')
    expect(holes).toHaveBeenCalledWith('stl-1')
    expect(load).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByTestId('operation-card-chains')).toBeNull())
    const made = card.createFromDraft(card.useOperationCreateTarget.getState()!)
    expect(made).toMatchObject({ ok: true })
    const op = useCamStore.getState().project.setups[0].operations[0]
    expect(op.geometrySelections).toEqual(['mfh:0'])
    expect(op.params).toMatchObject({ geometryId: 'stl-1', loopIds: ['mfh:0'] })
  })

  it('a load that fails says why under the source', async () => {
    load.mockImplementationOnce(async () => { throw new Error('Plate.stl has no closed edges.') })
    act(() => card.requestOperationCreate('contour_2d'))
    render(<card.OperationCreateCard />)
    select('operation-card-geometry-select', 'stl-1')
    await waitFor(() => expect(screen.getByTestId('operation-card-chains').textContent).toBe('Plate.stl has no closed edges.'))
  })
})
