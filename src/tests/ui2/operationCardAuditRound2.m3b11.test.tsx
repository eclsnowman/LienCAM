// @vitest-environment jsdom
//
// M3 B11 round 7 (new-user audit round 2, items A1, A4, A5, A7, 12): the card says what went wrong
// in plain words and what to do next, and does not let a picked floor quietly cut into the part.
// - A1: the 3D Rough engine's engagement-cap stop ("side-entry path exceeded the sustained engagement
//   cap ...") reads in plain words with the settings to change. The engine is not changed.
// - A4: a face pick on a tilted face (a chamfer) says the face is tilted, not the derive's own text.
// - A5: a Contour on a picked floor whose outline lies inside the part, cut on its outside, would cut
//   into the part's walls: the card warns, and one click cuts inside instead.
// - A7: the field help "?" is not a Tab stop; Tab goes from one field to the next.
// - 12: a picked floor's depth is the plan's bottom (what the cut uses), the same as Heights.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Layer2D, Loop2D, Operation, PhysicalStock, Setup, Tool } from '../../types'
import type { ResolvedHeightPlanV2 } from '../../lib/cam/smartHeights/types'
import { resetOneOpenSections, shown } from '../support/oneOpenSection'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card')

const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } }
const stock = { id: 'stock-1', name: 'Auto Stock 1', mode: 'explicit', bounds: box, position: { x: 0, y: 0, z: 0 } } as unknown as PhysicalStock
const flat = { id: 'flat', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, fluteLength: 25, shankDiameter: 6, overallLength: 60,
  numberOfFlutes: 2, feedsAndSpeeds: { default: { feedRate: 1200, plungeRate: 400, rpm: 12000 } } } as unknown as Tool
const tray = { id: 'tray', name: 'tray', filename: 'tray.step', loaded: true, type: 'brep', format: 'step', stockId: stock.id,
  boundingBox: box, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } } as unknown as ImportedGeometry
const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
// face 3: a compartment floor inside the tray; face 5: the tray's bottom, its whole outline;
// face 537: a chamfer, tilted 45 degrees (the derive refuses it in its own words)
const FACES: Record<number, { z: number; outline: { x: number; y: number }[] }> = {
  3: { z: 2, outline: rect(60, 10, 90, 40) },
  5: { z: 0, outline: rect(0, 0, 100, 80) },
}
const TILTED = 'face 537 is planar but its normal (z component -0.707107) is not parallel to +/-Z; v1 derives loops only on world-XY machining planes'

function seed() {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [] as Operation[],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 20 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  const deriveBrepLayer = vi.fn(async (geoId: string, _kind: string, args: { faceIndex?: number }) => {
    const face = FACES[args.faceIndex ?? -1]
    if (!face) throw new Error(TILTED)
    const layer = { id: `face-${args.faceIndex}`, name: `Face ${args.faceIndex}`, color: '#888888', visible: true, derived: true,
      frame: 'geometry_local', projectionPlane: { origin: { x: 0, y: 0, z: face.z }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, normal: { x: 0, y: 0, z: 1 } } } as Layer2D
    const loop = { id: `${geoId}:f${args.faceIndex}`, closed: true, type: 'contour', area: 900, layerId: layer.id, points: face.outline } as Loop2D
    useCamStore.setState(s => ({ project: { ...s.project, geometry: s.project.geometry.map(g => g.id === geoId
      ? { ...g, layers2d: [...(g.layers2d ?? []), layer], loops: [...(g.loops ?? []), loop] } : g) } }))
  })
  useCamStore.setState({ toolLibrary: [flat], computeOperationToolpath: vi.fn(), deriveBrepLayer: deriveBrepLayer as never,
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry: [tray] } })
}

type Pick = { geoId: string; index: number; surfaceType?: number }
let armedWith: ((sel: Pick, nowSelected: boolean) => void) | null = null
const vp = {
  setBrepPickMode: vi.fn((kind: string | null, cb?: ((sel: Pick, on: boolean) => void) | null) => { armedWith = kind ? cb ?? null : null }),
  setPickedBrepSelections: vi.fn(), setPickedLoops: vi.fn(), setSelectedPart: vi.fn(), setOperationFocus: vi.fn(),
}
const params = () => (card.useOperationCreateTarget.getState()?.draft.params ?? {}) as Record<string, unknown>

async function pickFace(opType: string, index: number) {
  act(() => card.requestOperationCreate(opType))
  render(<card.OperationCreateCard />)
  fireEvent.click(shown('operation-card-face-pick-start'))
  await act(async () => { armedWith!({ geoId: 'tray', index, surfaceType: 0 }, true) })
}

beforeEach(() => {
  resetOneOpenSections()
  act(() => useCamStore.getState().newProject())
  card.cancelOperationCreate()
  armedWith = null
  ;(window as unknown as Record<string, unknown>).__cncViewport = vp
  seed()
})
afterEach(() => { cleanup(); delete (window as unknown as Record<string, unknown>).__cncViewport })

describe('M3 B11 audit round 2', () => {
  it('A1: the engine\'s engagement-cap stop reads in plain words with the settings to change', () => {
    const engine = 'adaptiveRough: side-entry path exceeded the sustained engagement cap: peak 114.0% of a full slot; ' +
      '898mm of 259244mm cutting path over the 75% cap (worst near X-45.7 Y64.3 Z-4.8)'
    const { reason } = card.operationState({ id: 'r', name: '3D Rough 1', type: 'adaptive_3d', status: 'error', errorMessage: engine } as unknown as Operation)
    expect(reason, 'no engine words').not.toMatch(/adaptiveRough|sustained engagement cap|full slot/)
    expect(reason).toContain('114%')
    expect(reason).toContain('X-45.7 Y64.3')
    expect(reason).toMatch(/Stepover ratio/)
    expect(reason).toMatch(/smaller tool/)
    expect(reason, 'no unproven scope advice').not.toMatch(/Around part/)
    // any other error passes through as the engine wrote it
    expect(card.operationState({ id: 'r', name: 'x', type: 'adaptive_3d', status: 'error', errorMessage: 'Tool not found' } as unknown as Operation).reason).toBe('Tool not found')
  })

  it('A4: a tilted face pick says the face is tilted, not the derive\'s own words', async () => {
    await pickFace('contour_2d', 537)
    const note = await screen.findByTestId('operation-card-face-pick-note')
    expect(note.textContent).not.toMatch(/normal|z component|v1 derives|face 537/)
    expect(note.textContent).toMatch(/tilted/)
    expect(screen.getByTestId('operation-card-face-pick').getAttribute('data-armed'), 'still armed for another click').toBe('yes')
  })

  it('A5: a Contour outside a floor that lies inside the part warns, and one click cuts inside', async () => {
    await pickFace('contour_2d', 3)
    await waitFor(() => expect(params().geometryId).toBe('tray'))
    // P4-143 (the owner 11-27, smart defaults from geometry): a floor inside the part starts Inside
    expect(params().side).toBe('inner')
    expect(screen.queryByTestId('operation-card-inside-warn')).toBeNull()
    // the person flips it to Outside: the warning, and one click puts it back inside
    const target = await import('../../ui2/operation-card/createTarget')
    act(() => target.editLiveDraft('params.side', 'outer'))
    await waitFor(() => expect(params().side).toBe('outer'))
    const warn = screen.queryByTestId('operation-card-inside-warn')
    expect(warn, 'a warning that this cuts into the part').not.toBeNull()
    // Owner 11-25: a sign with its words on hover, beside the button that fixes it
    const drawn = warn!.cloneNode(true) as HTMLElement
    drawn.querySelectorAll('.kit-sign-words').forEach(n => n.remove())
    expect(drawn.textContent, 'no sentence drawn on the card').not.toMatch(/into the part/)
    expect(screen.getByTestId('operation-card-inside-sign').getAttribute('data-tooltip')).toMatch(/into the part.*Cut inside/)
    fireEvent.click(screen.getByTestId('operation-card-cut-inside'))
    expect(params().side).toBe('inner')
    expect(screen.queryByTestId('operation-card-inside-warn')).toBeNull()
  })

  it('A5: the part\'s own outline cut outside gives no warning', async () => {
    await pickFace('contour_2d', 5)
    await waitFor(() => expect(params().geometryId).toBe('tray'))
    expect(screen.queryByTestId('operation-card-inside-warn')).toBeNull()
  })

  it('A7: the field help "?" is not a Tab stop', () => {
    act(() => card.requestOperationCreate('pocket_2d'))
    const { container } = render(<card.OperationCreateCard />)
    const glyphs = [...container.querySelectorAll<HTMLButtonElement>('.opschema-help')]
    expect(glyphs.length).toBeGreaterThan(0)
    for (const g of glyphs) expect(g.tabIndex, g.getAttribute('aria-label') ?? '').toBe(-1)
  })

  it('12: a picked floor\'s depth is the plan\'s bottom, the one Heights shows', async () => {
    const at = (wcsMm: number) => ({ wcsMm, machineMm: wcsMm + 20, owner: { kind: 'operation_policy' }, proofNodeIds: [] })
    const plan = { version: 2, policyVersion: 1, policy: { operationType: 'pocket_2d', variant: 'geometry_floor' }, revision: {},
      safety: { clearance: at(15), retract: at(5), feed: at(1) }, machining: { materialStart: at(0), cutterCenterEnd: at(-24) },
      evidenceGraph: [], dependencyFingerprints: [], warnings: [] } as unknown as ResolvedHeightPlanV2
    useCamStore.setState({ previewOperationSmartHeightPlan: vi.fn(async () => plan) as never })
    await pickFace('pocket_2d', 3)
    await waitFor(() => expect(params().geometryId).toBe('tray'))
    // the seed the pick wrote is -18 (face 2 above the part bottom, WCS zero at 20); the plan cuts to -24
    await waitFor(() => expect(screen.getByTestId('operation-card-geometry-name').textContent).toMatch(/^Pocket floor · Z [-−]24$/))
    expect(screen.getByTestId('opschema-group-heights').querySelector('.kit-section-summary')?.textContent).toMatch(/bottom [-−]24/)
  })
})
