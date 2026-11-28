// @vitest-environment jsdom
//
// Workflow review C-03: a Drill on a flat drawing (DXF, SVG, sketch) took every closed loop as a
// hole. It drilled the middle of the plate's outline, drilled twice where two circles share a
// centre, and put a 6 mm drill in 5.05 mm holes with no word. Now a Drill on a flat drawing takes
// its round loops only, one per centre (the smaller circle), shows them by size like Find holes, and
// says when the drill is larger than a picked hole (it still drills: rule 11).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Loop2D, PhysicalStock, Setup, Tool } from '../../types'
import { shown } from '../support/oneOpenSection'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const card = { ...(await import('../../ui2/operation-card')), ...(await import('../../ui2/operation-card/createTarget')) }
const slice = await import('../../store/slices/toolpaths')
const { NewOperationModal } = await import('../../components/modals/NewOperationModal')
const HOLES_MODULE = '../../lib/project/flatDrillHoles'
const pure = await import(/* @vite-ignore */ HOLES_MODULE).catch(() => ({})) as typeof import('../../lib/project/flatDrillHoles')

const box = { min: { x: 0, y: 0, z: -5 }, max: { x: 100, y: 80, z: 0 }, size: { x: 100, y: 80, z: 5 }, center: { x: 50, y: 40, z: -2.5 } }
const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit', bounds: box, position: { x: 0, y: 0, z: -5 } } as unknown as PhysicalStock
const shank = { fluteLength: 30, shankDiameter: 6, overallLength: 60, numberOfFlutes: 2,
  feedsAndSpeeds: { default: { rpm: 3000, feedRate: 150, plungeRate: 150, depthOfCut: 5, stepover: 0 } } }
const drill6 = { ...shank, id: 'drill6', name: '6 mm drill', type: 'drill', diameter: 6, angleFromAxisDeg: 59 } as unknown as Tool
const drill5 = { ...shank, id: 'drill5', name: '5 mm drill', type: 'drill', diameter: 5, angleFromAxisDeg: 59 } as unknown as Tool

// a DXF circle arrives as a polyline (the review saw 21-57 lines a hole)
const ring = (cx: number, cy: number, r: number, n = 24) => Array.from({ length: n }, (_, i) => ({ x: cx + r * Math.cos(2 * Math.PI * i / n), y: cy + r * Math.sin(2 * Math.PI * i / n) }))
const loop = (id: string, points: { x: number; y: number }[]) => ({ id, closed: true, type: 'contour', layerId: '0', area: 0, points }) as Loop2D
const LOOPS = [
  // the plate's outline: a rounded-corner rectangle, not a hole
  loop('outline', [{ x: 5, y: 5 }, { x: 95, y: 5 }, { x: 95, y: 75 }, { x: 5, y: 75 }]),
  // four 5.05 mm holes
  loop('h1', ring(15, 15, 2.525)), loop('h2', ring(85, 15, 2.525)), loop('h3', ring(85, 65, 2.525)), loop('h4', ring(15, 65, 2.525, 40)),
  // a counterbore: two circles on one centre; the drill goes through the 10 mm one
  loop('bore-outer', ring(50, 40, 8, 48)), loop('bore-inner', ring(50, 40, 5, 32)),
  // a square cut-out, whose 4 corners also sit on a circle
  loop('square', [{ x: 30, y: 30 }, { x: 36, y: 30 }, { x: 36, y: 36 }, { x: 30, y: 36 }]),
]
const plate = { id: 'plate', name: 'Plate', filename: 'Plate.dxf', loaded: true, type: 'curves_2d', format: 'dxf', stockId: stock.id,
  boundingBox: { min: { x: 5, y: 5, z: 0 }, max: { x: 95, y: 75, z: 0 }, size: { x: 90, y: 70, z: 0 }, center: { x: 50, y: 40, z: 0 } },
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loops: LOOPS } as unknown as ImportedGeometry
const HOLE_IDS = ['h1', 'h2', 'h3', 'h4', 'bore-inner']

function seed(tools: Tool[]) {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
  } as unknown as Setup
  useCamStore.setState({ toolLibrary: tools, computeOperationToolpath: vi.fn(),
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry: [plate] } })
}
const draft = () => card.useOperationCreateTarget.getState()!.draft
const picked = () => ((draft().params ?? {}) as { loopIds?: string[] }).loopIds ?? []

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  card.cancelOperationCreate()
})
afterEach(() => cleanup())

describe('C-03 the holes of a flat drawing (pure)', () => {
  it('round loops only, one per centre (the smaller), no outline and no square', () => {
    expect(typeof pure.flatDrillHoles, 'flatDrillHoles exists').toBe('function')
    const holes = pure.flatDrillHoles(LOOPS)
    expect(holes.map(h => h.loopId).sort()).toEqual([...HOLE_IDS].sort())
    expect(holes.find(h => h.loopId === 'h1')!.diameter).toBeCloseTo(5.05, 2)
  })

  it('a round outline that holds holes is not a hole; its own centre bore is', () => {
    expect(typeof pure.flatDrillHoles, 'flatDrillHoles exists').toBe('function')
    const flange = [loop('rim', ring(0, 0, 40, 96)), loop('centre', ring(0, 0, 6)), loop('bolt', ring(30, 0, 3))]
    expect(pure.flatDrillHoles(flange).map(h => h.loopId).sort()).toEqual(['bolt', 'centre'])
  })
})

describe('C-03 a Drill on a flat drawing', () => {
  it('starts on the round holes, one per centre, and stores only those', () => {
    seed([drill6])
    act(() => card.requestOperationCreate('drill'))
    act(() => card.editLiveDraft('params.geometryId', 'plate'))
    expect([...picked()].sort()).toEqual([...HOLE_IDS].sort())
    const op = slice.previewOperation('setup-1', draft())
    expect([...((op.params as { loopIds: string[] }).loopIds)].sort(), 'never the outline, never one centre twice').toEqual([...HOLE_IDS].sort())
  })

  it('with no pick it still drills only the holes', () => {
    seed([drill6])
    act(() => card.requestOperationCreate('drill'))
    act(() => card.editLiveDraft('params.geometryId', 'plate'))
    act(() => card.selectLiveDraftLoops([]))
    const d = { ...draft(), userClearedLoops: false }
    const op = slice.previewOperation('setup-1', d)
    expect([...((op.params as { loopIds: string[] }).loopIds)].sort()).toEqual([...HOLE_IDS].sort())
  })

  it('shows the holes by size and says when the drill is larger than a picked hole', () => {
    seed([drill6, drill5])
    act(() => card.requestOperationCreate('drill'))
    render(<card.OperationCreateCard />)
    act(() => card.editLiveDraft('params.geometryId', 'plate'))
    act(() => card.editLiveDraft('toolId', 'drill6'))
    expect(shown('operation-card-hole-group-5.05')).not.toBeNull()
    expect(screen.getByTestId('operation-card-hole-group-10')).not.toBeNull()
    expect(screen.queryByTestId('operation-card-find-holes'), 'nothing to find on a drawing').toBeNull()
    // Owner 11-25: a sign on the too-small holes' row, its words (and the fix) on hover
    expect(screen.getByTestId('operation-card-drill-too-big-5.05').getAttribute('data-tooltip')).toBe('The 6 mm drill is larger than these 5.05 mm holes: choose a smaller drill.')
    expect(screen.queryByTestId('operation-card-drill-too-big-10')).toBeNull()
    const drawn = screen.getByTestId('operation-card-holes').cloneNode(true) as HTMLElement
    drawn.querySelectorAll('.kit-sign-words').forEach(n => n.remove())
    expect(drawn.textContent, 'no sentence drawn under the holes').not.toMatch(/larger than/)
    act(() => card.editLiveDraft('toolId', 'drill5'))
    expect(screen.queryByTestId('operation-card-drill-too-big-5.05')).toBeNull()
  })

  it('the full editor starts on the same holes', async () => {
    seed([drill6])
    render(<NewOperationModal />)
    act(() => slice.openNewOperationDialog('drill', { toolId: 'drill6' }))
    await waitFor(() => expect(useCamStore.getState().activeModal).toBe('new-operation'))
    act(() => { fireEvent.click([...document.querySelectorAll<HTMLButtonElement>('.op-modal-tab')].find(b => /Geometry/.test(b.textContent ?? ''))!) })
    const select = await waitFor(() => screen.getByTestId('op-geometry-select') as HTMLSelectElement)
    act(() => { fireEvent.change(select, { target: { value: 'plate' } }) })
    await waitFor(() => expect(document.body.textContent).toMatch(/5 selected/))
  })
})
