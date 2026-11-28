// @vitest-environment jsdom
//
// WO-3388 follow-up slice 2: the card's Find holes works on a modelled part (one made in the Model
// workspace) as the New Operation window's Detect holes does on it (deriveBrepLayer 'holes'): the
// holes the drill fits are picked and the part is the Drill's source. Picking single holes in the
// view stays on a STEP solid, as in the window. The fixtures are M3 B11's (operationCardDrillHoles).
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
// a modelled body carries its body reference (a model part without one is a flat drawing)
const plate = { id: 'plate', name: 'plate', filename: 'plate', loaded: true, type: 'model', format: 'model', stockId: stock.id,
  modelBody: { ref: { bodyId: 'F1', lineageId: 'F1', stableIds: [] } },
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

const vp = {
  setLoopPickMode: vi.fn(),
  setPickedLoops: vi.fn(), setBrepPickMode: vi.fn(), setPickedBrepSelections: vi.fn(), setSelectedPart: vi.fn(), setOperationFocus: vi.fn(),
}
const draft = () => card.useOperationCreateTarget.getState()?.draft
const loopIds = () => ((draft()?.params ?? {}) as { loopIds?: string[] }).loopIds ?? []
const selectIn = (testId: string) => shown(testId).querySelector('select')!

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
  ;(window as unknown as Record<string, unknown>).__cncViewport = vp
  seed()
})
afterEach(() => {
  cleanup()
  delete (window as unknown as Record<string, unknown>).__cncViewport
})

describe('WO-3388 slice 2: Find holes on a modelled part', () => {
  // picture review on #447: a modelled part's holes are picked in the view too (more than one way
  // in), as a STEP solid's are
  it('finds the holes the drill fits and makes the part the source, and picks them in the view', async () => {
    openDrillCard()
    await findHoles()
    expect([...loopIds()].sort()).toEqual([...fives].sort())
    expect((draft()?.params as { geometryId?: string }).geometryId).toBe('plate')
    expect(selectIn('operation-card-geometry-select').value).toBe('plate')
    const pick = await waitFor(() => {
      const el = screen.queryByTestId('operation-card-hole-pick-start')
      expect(el, 'Pick in view beside Find holes').not.toBeNull()
      return el
    })
    fireEvent.click(pick!.querySelector('button') ?? pick!)
    expect(vp.setLoopPickMode).toHaveBeenCalledWith(expect.any(Function), 'plate')
  })
})
