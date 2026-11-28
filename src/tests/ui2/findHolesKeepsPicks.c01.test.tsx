// @vitest-environment jsdom
//
// Workflow review C-01: on a STEP part, Contour (top face), then Face, then Drill with Find holes.
// Find holes lands a holes layer on the same part, which bumps the part's loop revision
// (loopsVersion). The Contour's picked-face identity carried that revision, so the Contour read as
// "selected-feature identity is stale" and failed, and the Face after it failed because the
// Contour had. Now a picked feature is the same feature while its own content is unchanged, and a
// failed operation cuts nothing: the operations after it work from the material before it.
import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Layer2D, Loop2D, Operation, PhysicalStock, Setup, Tool } from '../../types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const card = { ...(await import('../../ui2/operation-card')), ...(await import('../../ui2/operation-card/createTarget')) }
const { buildOperationStockInputs } = await import('../../store/operationStockInputs')

const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } }
const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit', bounds: box, position: { x: 0, y: 0, z: 0 } } as PhysicalStock
const flat = { id: 'flat', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, fluteLength: 25, shankDiameter: 6, overallLength: 60,
  numberOfFlutes: 2, feedsAndSpeeds: { default: { feedRate: 1200, plungeRate: 400, rpm: 12000 } } } as unknown as Tool
const square = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }]
const ring = (cx: number, cy: number, r: number) => Array.from({ length: 64 }, (_, i) => ({ x: cx + r * Math.cos(i * Math.PI / 32), y: cy + r * Math.sin(i * Math.PI / 32) }))
const plane = (z: number) => ({ origin: { x: 0, y: 0, z }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, normal: { x: 0, y: 0, z: 1 } })
// a step face 5 mm down, already derived (the Contour's pick: Z -5, as in the review)
const topLayer = { id: 'face-top', name: 'Face 0', color: '#888', visible: true, derived: true, frame: 'geometry_local', projectionPlane: plane(15) } as Layer2D
const topLoop = { id: 'tray~top', closed: true, type: 'contour', area: 6400, layerId: topLayer.id, points: square(10, 0, 80) } as Loop2D
const part = { id: 'tray', name: 'Plate', filename: 'Plate.step', loaded: true, type: 'brep', format: 'step', stockId: stock.id,
  boundingBox: box, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, layers2d: [topLayer], loops: [topLoop], loopsVersion: 1 } as unknown as ImportedGeometry

function seed() {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 20 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  useCamStore.setState({ toolLibrary: [flat], computeOperationToolpath: vi.fn(),
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry: [part] } })
}
const ops = () => useCamStore.getState().project.setups[0].operations
const planOf = (op: Operation) => useCamStore.getState().previewOperationSmartHeightPlan('setup-1', op)

function createContourOnTopFace(): Operation {
  act(() => card.requestOperationCreate('contour_2d'))
  act(() => card.editLiveDraft('toolId', 'flat'))
  act(() => card.pickLiveFloor({ geometryId: 'tray', loopIds: [topLoop.id], faceZ: 15 }))
  let result: ReturnType<typeof card.createFromDraft> | undefined
  act(() => { result = card.createFromDraft(card.useOperationCreateTarget.getState()!) })
  expect(result?.ok, JSON.stringify(result)).toBe(true)
  return ops()[0]
}

/** Find holes: the store lands a holes layer on the same part (its real landing action). */
function landHolesLayer() {
  const holes = { id: 'holes-1', name: 'Holes (2)', color: '#0ff', visible: true, derived: true, frame: 'geometry_local', projectionPlane: plane(20),
    holes: [{ center: [30, 40], diameter: 6, topZ: 20, bottomZ: 0, through: true, loopId: 'h1' }, { center: [70, 40], diameter: 6, topZ: 20, bottomZ: 0, through: true, loopId: 'h2' }] } as unknown as Layer2D
  const loops = [
    { id: 'h1', closed: true, type: 'contour', area: 28.3, layerId: holes.id, points: ring(30, 40, 3) },
    { id: 'h2', closed: true, type: 'contour', area: 28.3, layerId: holes.id, points: ring(70, 40, 3) },
  ] as Loop2D[]
  act(() => useCamStore.getState().appendGeometryProjection('tray', loops, holes))
}

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  card.cancelOperationCreate()
  seed()
})

describe('C-01 finding holes leaves the operations already picked on the part alone', () => {
  it('a Contour on the top face still resolves to the same plan after Find holes', async () => {
    const contour = createContourOnTopFace()
    const before = await planOf(contour)
    const version = useCamStore.getState().project.geometry[0].loopsVersion ?? 0
    landHolesLayer()
    expect(useCamStore.getState().project.geometry[0].loopsVersion, 'the part\'s loop revision moved').toBeGreaterThan(version)
    const after = await planOf(ops()[0])
    expect(after.machining.materialStart.wcsMm).toBeCloseTo(before.machining.materialStart.wcsMm, 6)
    expect(before.machining.featureEndpoints?.length, 'the picked face is the floor').toBe(1)
    expect(after.machining.featureEndpoints).toEqual(before.machining.featureEndpoints)
  })

  it('a picked face whose own outline changed is still caught as stale', async () => {
    const contour = createContourOnTopFace()
    await planOf(contour)
    act(() => useCamStore.setState(s => ({ project: { ...s.project, geometry: s.project.geometry.map(g => ({
      ...g, loopsVersion: (g.loopsVersion ?? 0) + 1,
      loops: (g.loops ?? []).map(l => l.id === topLoop.id ? { ...l, points: square(12, 0, 70) } : l) })) } })))
    await expect(planOf(ops()[0])).rejects.toThrow(/stale/)
  })
})

describe('C-01 a failed operation does not fail the ones after it', () => {
  it('a failed operation cuts nothing: it enters the material reading like a disabled one', () => {
    const failed = { id: 'c1', name: 'Contour 1', type: 'contour_2d', enabled: true, status: 'error', errorMessage: 'boom', toolId: 'flat', params: {} } as unknown as Operation
    const face = { id: 'f1', name: 'Face 1', type: 'face', enabled: true, status: 'pending', toolId: 'flat', params: {} } as unknown as Operation
    const setup = { id: 'setup-1', wcs: { zAxis: { x: 0, y: 0, z: 1 } }, operations: [failed, face] } as unknown as Setup
    const inputs = buildOperationStockInputs({
      epoch: 'e', project: useCamStore.getState().project, setup, toolLibrary: [flat], stockId: stock.id,
      stockBounds: { min: box.min, max: box.max }, stockIdOf: () => stock.id, resultIsCurrent: () => true,
    } as never)
    const entry = inputs.operations.find(o => o.id === 'c1')!
    expect(entry.enabled, 'the failed op is skipped, not waited on').toBe(false)
    expect(entry.removal.status).toBe('missing')
  })
})

describe('C-12 a failed Bore does not stop a new Face', () => {
  it('a new Face over a setup whose Bore failed resolves and can be created', async () => {
    const slice = await import('../../store/slices/toolpaths')
    const bore = { id: 'b1', name: 'Bore 1', type: 'bore', enabled: true, status: 'error', toolId: 'flat',
      errorMessage: 'Bore: a selected loop is not round enough for circular bore milling.',
      params: { geometryId: 'tray', loopIds: [topLoop.id] }, geometrySelections: [topLoop.id] } as unknown as Operation
    // a 25 mm blank over the 20 mm part, so the Face has 5 mm to take down to the part top
    const tall = { ...stock, bounds: { ...box, max: { ...box.max, z: 25 }, size: { ...box.size, z: 25 }, center: { ...box.center, z: 12.5 } } }
    act(() => useCamStore.setState(s => ({ project: { ...s.project, stocks: [tall],
      setups: s.project.setups.map(x => ({ ...x, operations: [bore], wcs: { ...x.wcs, origin: { x: 0, y: 0, z: 25 } } })) } })))
    act(() => card.requestOperationCreate('face'))
    act(() => card.editLiveDraft('toolId', 'flat'))
    const draft = card.useOperationCreateTarget.getState()!.draft
    const plan = await planOf(slice.previewOperation('setup-1', draft))
    expect(plan.machining.materialStart.wcsMm, 'the Face starts on the stock the Bore never cut').toBeCloseTo(0, 6)
    expect(slice.draftReadiness('setup-1', draft, { state: 'resolved' })).toEqual({ canCreate: true })
  })
})
