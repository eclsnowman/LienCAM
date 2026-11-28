// @vitest-environment jsdom
//
// WO-3380 (workflow review C-01/C-02/C-03, the main patch): three wrong outputs on a flat drawing
// through the released app's own routes.
//  C-02: a new Face over a stock holding only a DXF/SVG has no model top; it took the setup's
//        default end (WCS -5), which faced a flat import's whole 5 mm blank away. It now skims.
//  C-03: a new Drill on a flat drawing took every closed loop: the outline's centre, and one
//        centre twice where two circles share it. It now starts on the round holes, one per
//        centre, and the editor says when the drill is larger than a picked hole.
//  C-01: Find holes landed a holes layer, bumped the part's loop revision and made an operation
//        already picked on that part read as stale; a failed operation then failed the ones
//        after it. A picked feature now stays the same while its own content is unchanged, and a
//        failed operation cuts nothing.
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildContourSmartHeightIntent, deriveContourFeatureBindings } from '../../lib/cam/smartHeights'
import type {
  HeightIntentV1, ImportedGeometry, Layer2D, Loop2D, Operation, PhysicalStock, Project, Setup, Tool,
} from '../../types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return memory.size }, clear: () => memory.clear(),
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => memory.set(key, String(value)),
  removeItem: (key: string) => memory.delete(key),
  key: (index: number) => Array.from(memory.keys())[index] ?? null,
} })

const { NewOperationModal } = await import('../../components/modals/NewOperationModal')
const { useCamStore, FACE_SKIM_MM } = await import('../../store')
const { buildOperationStockInputs } = await import('../../store/operationStockInputs')
const HOLES_MODULE = '../../lib/project/flatDrillHoles'
// loaded by name so the file still runs (and fails at its assertions) where the reader is absent
const pure = await import(/* @vite-ignore */ HOLES_MODULE).catch(() => ({})) as typeof import('../../lib/project/flatDrillHoles')
const preview = useCamStore.getState().previewOperationSmartHeightPlan

const box = (zMin: number, zMax: number, x = 100, y = 80) => ({ min: { x: 0, y: 0, z: zMin }, max: { x, y, z: zMax },
  size: { x, y, z: zMax - zMin }, center: { x: x / 2, y: y / 2, z: (zMin + zMax) / 2 } })
// a flat import's blank: the drawing at Z 0, the stock 5 mm below it
const stock = { id: 'stock-3380', name: 'Stock 1', mode: 'explicit', bounds: box(-5, 0), position: { x: 0, y: 0, z: -5 } } as unknown as PhysicalStock
const shank = { fluteLength: 30, shankDiameter: 6, overallLength: 60, numberOfFlutes: 2,
  feedsAndSpeeds: { default: { rpm: 3000, feedRate: 150, plungeRate: 150, depthOfCut: 5, stepover: 0 } } }
const mill = { ...shank, id: 'mill12', name: 'Face mill 12mm', type: 'flat_end_mill', diameter: 12 } as unknown as Tool
const drill6 = { ...shank, id: 'drill6', name: '6 mm drill', type: 'drill', diameter: 6, angleFromAxisDeg: 59 } as unknown as Tool
const drill5 = { ...shank, id: 'drill5', name: '5 mm drill', type: 'drill', diameter: 5, angleFromAxisDeg: 59 } as unknown as Tool

// a DXF or SVG circle arrives as a polyline (the review saw 21-57 lines a hole)
const ring = (cx: number, cy: number, r: number, n = 24) => Array.from({ length: n }, (_, i) =>
  ({ x: cx + r * Math.cos(2 * Math.PI * i / n), y: cy + r * Math.sin(2 * Math.PI * i / n) }))
const loop = (id: string, points: { x: number; y: number }[]) => ({ id, closed: true, type: 'contour', layerId: '0', area: 0, points }) as Loop2D
const LOOPS = [
  // the plate's outline: not a hole
  loop('outline', [{ x: 5, y: 5 }, { x: 95, y: 5 }, { x: 95, y: 75 }, { x: 5, y: 75 }]),
  // four 5.05 mm holes
  loop('h1', ring(15, 15, 2.525)), loop('h2', ring(85, 15, 2.525)), loop('h3', ring(85, 65, 2.525)), loop('h4', ring(15, 65, 2.525, 40)),
  // a counterbore: two circles on one centre; the drill goes through the 10 mm one
  loop('bore-outer', ring(50, 40, 8, 48)), loop('bore-inner', ring(50, 40, 5, 32)),
  // a square cut-out, whose 4 corners also sit on a circle
  loop('square', [{ x: 30, y: 30 }, { x: 36, y: 30 }, { x: 36, y: 36 }, { x: 30, y: 36 }]),
]
const HOLE_IDS = ['h1', 'h2', 'h3', 'h4', 'bore-inner']
const plate = { id: 'plate', name: 'Plate', filename: 'Plate.dxf', loaded: true, type: 'curves_2d', format: 'dxf', stockId: stock.id,
  boundingBox: { min: { x: 5, y: 5, z: 0 }, max: { x: 95, y: 75, z: 0 }, size: { x: 90, y: 70, z: 0 }, center: { x: 50, y: 40, z: 0 } },
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loops: LOOPS } as unknown as ImportedGeometry

function seedFlat(tools: Tool[], originZ = 0, geometry: ImportedGeometry[] = [plate]) {
  const setup = { id: 'setup-3380', name: 'Setup 1', notes: '', operations: [], stock: null,
    wcs: { id: 'wcs-3380', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: originZ },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
  } as unknown as Setup
  act(() => useCamStore.setState({ toolLibrary: tools, previewOperationSmartHeightPlan: preview, computeOperationToolpath: vi.fn(),
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry } }))
}
const created = () => useCamStore.getState().project.setups[0].operations.at(-1)!

function openEditor(type: string, tool: Tool) {
  render(createElement(NewOperationModal))
  act(() => useCamStore.getState().openModal('new-operation'))
  fireEvent.click(screen.getByText(type))
  fireEvent.click(screen.getByText('Tool'))
  fireEvent.click(screen.getByText(tool.name))
}

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  act(() => useCamStore.getState().closeModal())
})
afterEach(cleanup)

describe('WO-3380 C-02 a new Face on a flat drawing skims the stock top (full editor)', () => {
  it.each([
    ['work zero on the stock top', 0, 0],
    ['work zero on the stock bottom', -5, 5],
  ])('%s: the Face ends just under the stock top, not at WCS -5', async (_label, originZ, stockTopWcs) => {
    seedFlat([mill], originZ)
    openEditor('2D Face', mill)
    const create = screen.getByTestId('op-create') as HTMLButtonElement
    await waitFor(() => expect(create.disabled).toBe(false))
    fireEvent.click(create)
    const face = created()
    expect(face.type).toBe('face')
    expect(face.smartHeight).toMatchObject({ kind: 'smart_v2', intent: {
      policy: { operationType: 'face', variant: 'explicit_depth' },
      machining: { end: { value: { kind: 'bounded_plane', plane: { reference: 'wcs_plane', offsetMm: stockTopWcs - FACE_SKIM_MM } } } },
    } })
    const plan = await preview('setup-3380', face)
    expect(plan.machining.materialStart.wcsMm).toBeCloseTo(stockTopWcs, 6)
    expect(plan.machining.physicalTarget?.wcsMm).toBeCloseTo(stockTopWcs - FACE_SKIM_MM, 6)
  })

  it('shows the skim as the Face\'s Target End in the editor', async () => {
    seedFlat([mill])
    openEditor('2D Face', mill)
    fireEvent.click(screen.getByText('Heights'))
    fireEvent.change(screen.getByTestId('face-height-mode'), { target: { value: 'explicit_depth' } })
    const field = await waitFor(() => screen.getByTestId('face-explicit-target').querySelector('input') as HTMLInputElement)
    expect(Number(field.value)).toBeCloseTo(-FACE_SKIM_MM, 6)
  })

  it('a stock holding no part keeps the setup\'s default end (unchanged)', async () => {
    seedFlat([mill], 0, [])
    openEditor('2D Face', mill)
    const create = screen.getByTestId('op-create') as HTMLButtonElement
    await waitFor(() => expect(create.disabled).toBe(false))
    fireEvent.click(create)
    expect(created().smartHeight).toMatchObject({ intent: { machining: { end: { value: { plane: { offsetMm: -5 } } } } } })
  })
})

describe('WO-3380 C-03 the holes of a flat drawing (pure)', () => {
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

describe('WO-3380 C-03 a new Drill on a flat drawing (full editor)', () => {
  async function drillOnPlate(tool: Tool) {
    openEditor('Drill', tool)
    fireEvent.click(screen.getByText('Geometry'))
    fireEvent.change(screen.getByTestId('op-geometry-select'), { target: { value: 'plate' } })
  }

  it('starts on the round holes, one per centre, and stores only those', async () => {
    seedFlat([drill6])
    await drillOnPlate(drill6)
    const create = screen.getByTestId('op-create') as HTMLButtonElement
    await waitFor(() => expect(create.disabled, create.getAttribute('data-tooltip') ?? '').toBe(false))
    fireEvent.click(create)
    const drill = created()
    expect(drill.type).toBe('drill')
    expect([...(drill.params as { loopIds: string[] }).loopIds].sort(), 'never the outline, never one centre twice')
      .toEqual([...HOLE_IDS].sort())
  })

  it('says when the drill is larger than a picked hole, and not when it fits', async () => {
    seedFlat([drill6, drill5])
    await drillOnPlate(drill6)
    await waitFor(() => expect(screen.getByTestId('drill-size-notice').textContent)
      .toBe('Drill 6 mm is larger than this 5.05 mm hole'))
    fireEvent.click(screen.getByText('Tool'))
    fireEvent.click(screen.getByText(drill5.name))
    await waitFor(() => expect(screen.queryByTestId('drill-size-notice')).toBeNull())
  })
})

// --- C-01: a STEP part with a picked Contour face, then Find holes on the same part ---
const safetyIntent: Pick<HeightIntentV1, 'clearance' | 'retract' | 'feed'> = {
  clearance: { reference: 'wcs_plane', offset: 30, provenance: 'user' },
  retract: { reference: 'wcs_plane', offset: 25, provenance: 'user' },
  feed: { reference: 'wcs_plane', offset: 22, provenance: 'user' },
}
const solidStock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit', bounds: box(0, 20), position: { x: 0, y: 0, z: 0 } } as unknown as PhysicalStock
const mill6 = { ...shank, id: 'tool-1', name: '6 mm end mill', type: 'flat_end_mill', diameter: 6 } as unknown as Tool
function part(): ImportedGeometry {
  return {
    id: 'part-1', name: 'Part 1', filename: 'part.step', type: 'brep', format: 'step',
    boundingBox: { ...box(0, 10, 60, 50), min: { x: 10, y: 10, z: 0 } },
    position: { x: 10, y: 10, z: 2 }, rotation: { x: 0, y: 0, z: 0 },
    loaded: true, stockId: solidStock.id, loopsVersion: 3,
    loops: [{ id: 'boss-high', layerId: 'cylinders', points: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 0, y: 5 }], closed: true, type: 'contour', area: 12.5 }],
    layers2d: [{ id: 'cylinders', name: 'Cylinders', color: '#fff', visible: true, frame: 'geometry_local',
      cylinders: [{ center: [2, 2], diameter: 5, topZ: 10, bottomZ: 4, through: false, kind: 'boss', loopId: 'boss-high' }] }],
  } as unknown as ImportedGeometry
}
function contourOn(geometry: ImportedGeometry): Operation {
  const derived = deriveContourFeatureBindings([geometry], ['boss-high'])
  if (!derived.ok) throw new Error(derived.refusals[0].message)
  return {
    id: 'contour-1', name: 'Contour 1', type: 'contour_2d', enabled: true, status: 'pending', toolId: mill6.id,
    geometrySelections: ['boss-high'],
    heights: { clearanceHeight: -999, clearanceHeightMode: 'absolute', retractHeight: -999, feedHeight: -999,
      topHeight: -999, topHeightMode: 'absolute', bottomHeight: -999, bottomHeightMode: 'absolute' },
    smartHeight: { kind: 'smart_v2', intent: buildContourSmartHeightIntent({ setupId: 'setup-1', safetyIntent,
      mode: 'selected_feature', features: derived.bindings.map(binding => binding.feature) }) },
    passes: { stepdown: 2, stepover: 2, stockToLeave: 0, floorStockToLeave: 0.5, finishPasses: 1, springPasses: 0 },
    linking: { entryType: 'plunge', rampAngle: 0, rampLength: 0, leadInRadius: 0, leadOutRadius: 0, },
    params: { geometryId: geometry.id, loopIds: ['boss-high'], side: 'outer', direction: 'climb', tabs: false },
  } as unknown as Operation
}
function loadSolid(geometry: ImportedGeometry, operations: Operation[]) {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations,
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 }, stockId: solidStock.id,
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
    stock: { type: 'rectangular', width: 100, height: 80, depth: 20, offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum' },
  } as unknown as Setup
  act(() => useCamStore.setState(state => ({ toolLibrary: [mill6], computeOperationToolpath: vi.fn(),
    project: { ...state.project, geometry: [geometry], stocks: [solidStock], setups: [setup], activeSetupId: setup.id,
      sceneStock: { mode: 'fixed', autoOffsetXY: 0, autoOffsetZTop: 0, fixedWidth: 100, fixedHeight: 80, fixedDepth: 20, fixedStocks: [] } } as Project })))
}
/** Find holes: the store lands a holes layer on the same part (its real landing action). */
function landHolesLayer() {
  const holes = { id: 'holes-1', name: 'Holes (1)', color: '#0ff', visible: true, derived: true, frame: 'geometry_local',
    holes: [{ center: [30, 30], diameter: 6, topZ: 10, bottomZ: 0, through: true, loopId: 'h1' }] } as unknown as Layer2D
  act(() => useCamStore.getState().appendGeometryProjection('part-1',
    [{ id: 'h1', closed: true, type: 'hole', area: 28.3, layerId: holes.id, points: ring(30, 30, 3) } as Loop2D], holes))
}

describe('WO-3380 C-01 Find holes leaves the operations already picked on the part alone', () => {
  it('a Contour on a picked feature resolves to the same heights after Find holes', () => {
    const geometry = part()
    loadSolid(geometry, [contourOn(geometry)])
    const op = () => useCamStore.getState().project.setups[0].operations[0]
    const before = useCamStore.getState().previewContourSmartHeights('setup-1', op())
    landHolesLayer()
    expect(useCamStore.getState().project.geometry[0].loopsVersion, 'the part\'s loop revision moved').toBeGreaterThan(3)
    const after = useCamStore.getState().previewContourSmartHeights('setup-1', op())
    expect(after.wcs).toEqual(before.wcs)
  })

  it('a picked feature whose own outline changed is still caught as stale', () => {
    const geometry = part()
    loadSolid(geometry, [contourOn(geometry)])
    act(() => useCamStore.setState(s => ({ project: { ...s.project, geometry: s.project.geometry.map(g => ({
      ...g, loopsVersion: (g.loopsVersion ?? 0) + 1,
      loops: (g.loops ?? []).map(l => l.id === 'boss-high' ? { ...l, points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 0, y: 6 }] } : l) })) } })))
    expect(() => useCamStore.getState().previewContourSmartHeights('setup-1', useCamStore.getState().project.setups[0].operations[0]))
      .toThrow(/stale/)
  })

  it('a failed operation cuts nothing: it enters the material reading like a disabled one', () => {
    const failed = { id: 'c1', name: 'Contour 1', type: 'contour_2d', enabled: true, status: 'error', errorMessage: 'boom', toolId: mill6.id, params: {} } as unknown as Operation
    const face = { id: 'f1', name: 'Face 1', type: 'face', enabled: true, status: 'pending', toolId: mill6.id, params: {} } as unknown as Operation
    const setup = { id: 'setup-1', wcs: { zAxis: { x: 0, y: 0, z: 1 } }, operations: [failed, face] } as unknown as Setup
    const inputs = buildOperationStockInputs({
      epoch: 'e', project: useCamStore.getState().project, setup, toolLibrary: [mill6], stockId: solidStock.id,
      stockBounds: { min: box(0, 20).min, max: box(0, 20).max }, stockIdOf: () => solidStock.id, resultIsCurrent: () => true,
    } as never)
    const entry = inputs.operations.find(o => o.id === 'c1')!
    expect(entry.enabled, 'the failed op is skipped, not waited on').toBe(false)
    expect(entry.removal.status).toBe('missing')
  })
})
