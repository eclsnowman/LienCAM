// @vitest-environment jsdom
//
// WO-3388 follow-up slice 4: Section at Z on the card, as the New Operation window's "From 3D model"
// block takes it on a STEP solid or a modelled part: the store's deriveBrepLayer('section') lands
// the cross-section, whose closed loops become the Pocket's boundary on that part. The Z starts in
// the middle of the part's range, as in the window. Fixtures: M3 B11's plate (operationCardDrillHoles).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Layer2D, Loop2D, PhysicalStock, Setup, Tool } from '../../types'
import { shown } from '../support/oneOpenSection'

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
const rect = [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 80 }, { x: 0, y: 80 }]
// the plate as the blind user had it: one face outline already derived on it (for another operation)
const faceLayer = { id: 'face-1', name: 'Face 1', color: '#888', visible: true, derived: true, frame: 'geometry_local',
  projectionPlane: { origin: { x: 0, y: 0, z: 15 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, normal: { x: 0, y: 0, z: 1 } } } as Layer2D
const outline = { id: 'outline', closed: true, type: 'contour', area: 9600, layerId: 'face-1', points: rect } as Loop2D
const plate = { id: 'plate', name: 'plate', filename: 'plate', loaded: true, type: 'model', format: 'model', stockId: stock.id,
  boundingBox: box, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, layers2d: [faceLayer], loops: [outline] } as unknown as ImportedGeometry

let derive: ReturnType<typeof vi.fn> | undefined
function seed() {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 15 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  const deriveBrepLayer = vi.fn(async (geoId: string, kind: string, args?: { z?: number }) => {
    const z = args?.z
    if (kind !== 'section') throw new Error(`unexpected derive ${kind}`)
    const layer = { id: `section-${z}`, name: 'Section', color: '#0ff', visible: true, derived: true } as unknown as Layer2D
    const loops = [{ id: `sec-${z}`, closed: true, type: 'contour', area: 9600, layerId: layer.id, points: rect }] as unknown as Loop2D[]
    useCamStore.setState(s => ({ project: { ...s.project, geometry: s.project.geometry.map(g => g.id === geoId
      ? { ...g, layers2d: [...(g.layers2d ?? []), layer], loops: [...(g.loops ?? []), ...loops] } : g) } }))
  })
  derive = deriveBrepLayer
  useCamStore.setState({ toolLibrary: [drill5], computeOperationToolpath: vi.fn(), deriveBrepLayer: deriveBrepLayer as never,
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry: [plate] } })
}

const vp = {
  setLoopPickMode: vi.fn(),
  setPickedLoops: vi.fn(), setBrepPickMode: vi.fn(), setPickedBrepSelections: vi.fn(), setSelectedPart: vi.fn(), setOperationFocus: vi.fn(),
}
const draft = () => card.useOperationCreateTarget.getState()?.draft
const loopIds = () => ((draft()?.params ?? {}) as { loopIds?: string[] }).loopIds ?? []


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

describe('WO-3388 slice 4: Section at Z on the card', () => {
  for (const type of ['brep', 'model'] as const) {
    it(`a Pocket takes the section of a ${type === 'brep' ? 'STEP solid' : 'modelled part'} as its boundary`, async () => {
      useCamStore.setState(s => ({ project: { ...s.project, geometry: s.project.geometry.map(g => ({ ...g, type })) } }) as never)
      act(() => card.requestOperationCreate('pocket_2d'))
      render(<card.OperationCreateCard />)
      const row = shown('operation-card-section')
      expect(row.querySelector('input')!.value).toContain('7.5')
      await act(async () => { fireEvent.click(within(screen.getByTestId('operation-card-section-take')).queryByRole('button') ?? screen.getByTestId('operation-card-section-take')) })
      await waitFor(() => expect(loopIds()).toEqual(['sec-7.5']))
      expect(derive).toHaveBeenCalledWith('plate', 'section', { z: 7.5 })
      expect((draft()?.params as { geometryId?: string }).geometryId).toBe('plate')
    })
  }

  it('a Drill has no section (it takes holes)', () => {
    act(() => card.requestOperationCreate('drill'))
    render(<card.OperationCreateCard />)
    expect(screen.queryByTestId('operation-card-section')).toBeNull()
  })
})
