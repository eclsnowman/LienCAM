// @vitest-environment jsdom
//
// M3 B11 round 2: the Operation card picks a floor on the part itself (M1's Regions chip, "Pocket
// floor"), and a picked floor reads as worked out everywhere it is summed up.
// - "Pick on part" arms a one-face pick in the viewport; the face's outline lands on the solid
//   (deriveBrepLayer, the full editor's call), the solid becomes the source and the chip names
//   the face. A curved face says so and stays armed. With no imported solid the row is not shown.
// - The shared height inspector's headline and Bottom row read Smart for a picked floor or face
//   (the policy keeps the pick as user-owned bookkeeping) and User override for a typed depth.
// - Round 3: the Geometry summary of a picked floor reads "1 pocket region", as M1 does.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Layer2D, Loop2D, PhysicalStock, Setup, Tool } from '../../types'
import type { ResolvedHeightPlanV2 } from '../../lib/cam/smartHeights/types'
import { openSectionWith, resetOneOpenSections } from '../support/oneOpenSection'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card')
const { ResolvedHeightPlanInspector } = await import('../../components/cam/ResolvedHeightPlanInspector')
const { planeSetBy } = await import('../../ui2/operation-card/heights')

const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit',
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } },
  position: { x: 0, y: 0, z: 0 } } as PhysicalStock
const flat = { id: 'flat', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, fluteLength: 25, shankDiameter: 6, overallLength: 60,
  numberOfFlutes: 2, feedsAndSpeeds: { default: { feedRate: 1200, plungeRate: 400, rpm: 12000 } } } as unknown as Tool
const square = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }]
const tray = { id: 'tray', name: 'Tray', filename: 'Tray.step', loaded: true, type: 'brep', format: 'step', stockId: stock.id,
  boundingBox: stock.bounds, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } } as unknown as ImportedGeometry

function seed(geometry: ImportedGeometry[]) {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 20 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  // the derive lands one face layer with one loop on the solid, as the store's deriveBrepLayer does
  const deriveBrepLayer = vi.fn(async (geoId: string, _kind: string, args: { faceIndex?: number }) => {
    const layer = { id: `face-${args.faceIndex}`, name: `Face ${args.faceIndex}`, color: '#888888', visible: true, derived: true,
      frame: 'geometry_local', projectionPlane: { origin: { x: 0, y: 0, z: 1 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, normal: { x: 0, y: 0, z: 1 } } } as Layer2D
    const loop = { id: `${geoId}:floor-${args.faceIndex}`, closed: true, type: 'contour', area: 900, layerId: layer.id, points: square(5, 5, 30) } as Loop2D
    useCamStore.setState(s => ({ project: { ...s.project, geometry: s.project.geometry.map(g => g.id === geoId
      ? { ...g, layers2d: [...(g.layers2d ?? []), layer], loops: [...(g.loops ?? []), loop] } : g) } }))
  })
  useCamStore.setState({ toolLibrary: [flat], computeOperationToolpath: vi.fn(), deriveBrepLayer: deriveBrepLayer as never,
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry } })
  return deriveBrepLayer
}

type Pick = { geoId: string; index: number; surfaceType?: number; isModelFace?: boolean }
let armedWith: ((sel: Pick, nowSelected: boolean) => void) | null = null
const vp = {
  setBrepPickMode: vi.fn((kind: string | null, cb?: ((sel: Pick, on: boolean) => void) | null) => { armedWith = kind ? cb ?? null : null }),
  setPickedBrepSelections: vi.fn(), setPickedLoops: vi.fn(), setSelectedPart: vi.fn(),
}
const draft = () => card.useOperationCreateTarget.getState()?.draft
const params = () => (draft()?.params ?? {}) as Record<string, unknown>

beforeEach(() => {
  resetOneOpenSections()
  act(() => useCamStore.getState().newProject())
  card.cancelOperationCreate()
  armedWith = null
  ;(window as unknown as Record<string, unknown>).__cncViewport = vp
})
afterEach(() => { cleanup(); delete (window as unknown as Record<string, unknown>).__cncViewport })

describe('M3 B11 the card picks a floor on the part', () => {
  it('arms a face pick, lands the face on the solid and names it Pocket floor in the chip', async () => {
    const derive = seed([tray])
    act(() => card.requestOperationCreate('pocket_2d'))
    render(<card.OperationCreateCard />)
    openSectionWith('operation-card-face-pick-start')
    const start = screen.queryByTestId('operation-card-face-pick-start')
    expect(start, 'Pick on part sits in the Geometry row').not.toBeNull()
    fireEvent.click(start!)
    expect(armedWith, 'the viewport face pick is armed').not.toBeNull()
    expect(screen.getByTestId('operation-card-face-pick').textContent).toContain('Pick a face')
    await act(async () => { armedWith!({ geoId: 'tray', index: 7, surfaceType: 0 }, true) })
    await waitFor(() => expect(params().geometryId).toBe('tray'))
    expect(derive).toHaveBeenCalledWith('tray', 'face', { faceIndex: 7 })
    expect(params().loopIds).toEqual(['tray:floor-7'])
    // the face is the bottom of cut, as the full editor's face pick sets it (WCS zero at Z 20)
    expect(draft()?.heights).toMatchObject({ bottomHeightMode: 'selected_face', selectedFaceZ: 1, bottomHeight: -19 })
    // round 6: the chip names the face and its depth (no bare loop count beside it)
    expect(screen.getByTestId('operation-card-geometry-name').textContent).toMatch(/^Pocket floor · Z [-−]19$/)
    expect(screen.queryByTestId('operation-card-loop-count')).toBeNull()
    // round 3: the Geometry summary says what M1 says, one pocket region, not the part's name
    expect(screen.getByTestId('opschema-group-geometry').textContent).toContain('1 pocket region')
    expect(screen.getByTestId('opschema-group-geometry').textContent).not.toContain('Tray ·')
    expect(vp.setBrepPickMode).toHaveBeenLastCalledWith(null)
    expect(screen.getByTestId('operation-card-face-pick').getAttribute('data-armed')).toBe('no')
  })

  it('says a curved face is curved and stays armed for another click', async () => {
    const derive = seed([tray])
    act(() => card.requestOperationCreate('adaptive_clearing_2d'))
    render(<card.OperationCreateCard />)
    openSectionWith('operation-card-face-pick-start')
    const start = screen.queryByTestId('operation-card-face-pick-start')
    expect(start, 'Pick on part sits in the Geometry row').not.toBeNull()
    fireEvent.click(start!)
    await act(async () => { armedWith!({ geoId: 'tray', index: 3, surfaceType: 1 }, true) })
    expect(screen.getByTestId('operation-card-face-pick-note').textContent).toBe('That surface is curved. Pick a flat planar face.')
    expect(derive).not.toHaveBeenCalled()
    expect(screen.getByTestId('operation-card-face-pick').getAttribute('data-armed')).toBe('yes')
    fireEvent.click(screen.getByTestId('operation-card-face-pick-cancel'))
    expect(vp.setBrepPickMode).toHaveBeenLastCalledWith(null)
  })

  it('shows no pick when no imported solid is loaded, and none for a type that takes no floor', () => {
    seed([])
    act(() => card.requestOperationCreate('pocket_2d'))
    const view = render(<card.OperationCreateCard />)
    expect(screen.queryByTestId('operation-card-face-pick-start')).toBeNull()
    view.unmount()
    seed([tray])
    act(() => card.requestOperationCreate('engrave'))
    render(<card.OperationCreateCard />)
    expect(screen.queryByTestId('operation-card-face-pick-start')).toBeNull()
  })
})

describe('M3 B11 a picked floor is worked out, a typed depth is the person\'s', () => {
  const component = (wcsMm: number, kind: 'operation_policy' | 'user_override' = 'operation_policy') =>
    ({ wcsMm, machineMm: wcsMm + 20, owner: { kind }, proofNodeIds: [] })
  const plan = (variant: string) => ({
    version: 2, policyVersion: 1, policy: { operationType: 'pocket_2d', variant }, revision: {},
    safety: { clearance: component(15), retract: component(5), feed: component(1) },
    // the planar policy owns its end as the person's for every geometry variant
    machining: { materialStart: component(0), physicalTarget: component(-19, 'user_override'), cutterCenterEnd: component(-19, 'user_override') },
    evidenceGraph: [], dependencyFingerprints: [], warnings: [],
  }) as unknown as ResolvedHeightPlanV2

  it('the shared inspector headline reads Smart for a picked floor and User override for a typed depth', () => {
    const floor = render(<ResolvedHeightPlanInspector plan={plan('geometry_floor')} />)
    expect(floor.container.querySelector('summary')?.textContent).toMatch(/^Smart recommendation:/)
    floor.unmount()
    const typed = render(<ResolvedHeightPlanInspector plan={plan('explicit_depth')} />)
    expect(typed.container.querySelector('summary')?.textContent).toMatch(/^User override:/)
  })

  it('the shared inspector\'s Bottom row badge reads Smart for a picked floor and User Override for a typed depth', () => {
    const badge = (variant: string) => {
      const view = render(<ResolvedHeightPlanInspector plan={plan(variant)} defaultOpen />)
      const text = view.getByTestId('resolved-height-bottom-primary').textContent ?? ''
      view.unmount()
      return text
    }
    const floor = badge('geometry_floor')
    expect(floor).toContain('Smart')
    expect(floor).not.toContain('User Override')
    expect(badge('explicit_depth')).toContain('User Override')
  })

  it('the card says Worked out for a picked floor and Set by you for a typed depth', () => {
    expect(planeSetBy(plan('geometry_floor'), 'bottom')).toBe('worked')
    expect(planeSetBy(plan('explicit_depth'), 'bottom')).toBe('person')
  })
})
