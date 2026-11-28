// @vitest-environment jsdom
//
// Workflow review C-15: Contour > Pick on part > the part's top face > Create. The picked face set
// the bottom of cut (the face is the floor, as for a pocket), so an outside profile stopped at the
// part's top and cut only the stock skin above it, and every loop of the face, its holes too, was
// cut as Outside (into the part). An outside profile of the part's top face is the part's outline:
// it goes down the part's walls to the part bottom, and the face's holes are not part of it.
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

// a 20 mm plate in a stock 5 mm taller (the review's Face-first job): work zero on the stock top
const partBox = { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } }
const stockBox = { min: { x: -5, y: -5, z: 0 }, max: { x: 105, y: 85, z: 25 }, size: { x: 110, y: 90, z: 25 }, center: { x: 50, y: 40, z: 12.5 } }
const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit', bounds: stockBox, position: { x: 0, y: 0, z: 0 } } as PhysicalStock
const flat = { id: 'flat', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, fluteLength: 40, shankDiameter: 6, overallLength: 60,
  numberOfFlutes: 2, feedsAndSpeeds: { default: { feedRate: 1200, plungeRate: 400, rpm: 12000 } } } as unknown as Tool
const rect = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]
const ring = (cx: number, cy: number, r: number) => Array.from({ length: 64 }, (_, i) => ({ x: cx + r * Math.cos(-i * Math.PI / 32), y: cy + r * Math.sin(-i * Math.PI / 32) }))
const plane = (z: number) => ({ origin: { x: 0, y: 0, z }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, normal: { x: 0, y: 0, z: 1 } })
// the top face as the face pick lands it (deriveFaceLoops: outer wire 'contour', the others 'hole')
const top = { id: 'face-top', name: 'Face 0', color: '#888', visible: true, derived: true, frame: 'geometry_local', projectionPlane: plane(20) } as Layer2D
const outline = { id: 'plate~outline', closed: true, type: 'contour', area: 8000, layerId: top.id, points: rect(0, 0, 100, 80) } as Loop2D
const holes = [
  { id: 'plate~h1', closed: true, type: 'hole', area: 113, layerId: top.id, points: ring(25, 40, 6) },
  { id: 'plate~h2', closed: true, type: 'hole', area: 113, layerId: top.id, points: ring(75, 40, 6) },
] as Loop2D[]
const part = { id: 'plate', name: 'Plate', filename: 'Plate.step', loaded: true, type: 'brep', format: 'step', stockId: stock.id,
  boundingBox: partBox, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, layers2d: [top], loops: [outline, ...holes], loopsVersion: 1 } as unknown as ImportedGeometry

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  card.cancelOperationCreate()
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 25 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  useCamStore.setState({ toolLibrary: [flat], computeOperationToolpath: vi.fn(),
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry: [part] } })
})

const ops = () => useCamStore.getState().project.setups[0].operations
const planOf = (op: Operation) => useCamStore.getState().previewOperationSmartHeightPlan('setup-1', op)

describe('C-15 an outside Contour on the part\'s top face profiles the part', () => {
  it('cuts the outline down to the part bottom and leaves the face\'s holes out', async () => {
    act(() => card.requestOperationCreate('contour_2d'))
    act(() => card.editLiveDraft('toolId', 'flat'))
    expect(card.useOperationCreateTarget.getState()!.draft.params).toMatchObject({ side: 'outer' })
    act(() => card.pickLiveFloor({ geometryId: 'plate', loopIds: [outline.id, ...holes.map(h => h.id)], faceZ: 20 }))
    let result: ReturnType<typeof card.createFromDraft> | undefined
    act(() => { result = card.createFromDraft(card.useOperationCreateTarget.getState()!) })
    expect(result?.ok, JSON.stringify(result)).toBe(true)
    const contour = ops()[0]
    expect((contour.params as { loopIds: string[] }).loopIds, 'only the outline: a hole cut Outside cuts into the part').toEqual([outline.id])
    const plan = await planOf(contour)
    // part bottom (machine Z 0) is WCS -25 with work zero on the 25 mm stock top; the face is WCS -5
    expect(plan.machining.cutterCenterEnd?.wcsMm, 'down the part walls, not the stock skin above the face').toBeCloseTo(-25, 6)
  })

  it('a face below the part top (a step or a pocket floor) is still the floor', async () => {
    const step = { ...top, id: 'face-step', projectionPlane: plane(15) } as Layer2D
    const stepLoop = { ...outline, id: 'plate~step', layerId: step.id, points: rect(10, 10, 30, 30) } as Loop2D
    act(() => useCamStore.setState(s => ({ project: { ...s.project, geometry: s.project.geometry.map(g => ({
      ...g, layers2d: [...(g.layers2d ?? []), step], loops: [...(g.loops ?? []), stepLoop] })) } })))
    act(() => card.requestOperationCreate('contour_2d'))
    act(() => card.editLiveDraft('toolId', 'flat'))
    act(() => card.pickLiveFloor({ geometryId: 'plate', loopIds: [stepLoop.id], faceZ: 15 }))
    act(() => { card.createFromDraft(card.useOperationCreateTarget.getState()!) })
    const plan = await planOf(ops()[0])
    expect(plan.machining.featureEndpoints?.map((e: { cutterCenterEnd: { wcsMm: number } }) => e.cutterCenterEnd.wcsMm)).toEqual([-10])
  })
  it('after Find holes (the Contour started Inside on the found holes), the top face still profiles the part', async () => {
    // review of the found-holes side default: the part's only loops are the found holes (circles typed
    // 'contour', linked from a hole-scan layer), so a new Contour on it starts Inside before any pick
    const scan = { id: 'scan', name: 'Holes', color: '#888', visible: true, derived: true,
      holes: [{ center: [25, 40], diameter: 12, topZ: 20, loopId: 'plate~s1' }, { center: [75, 40], diameter: 12, topZ: 20, loopId: 'plate~s2' }] } as unknown as Layer2D
    const found = [
      { id: 'plate~s1', closed: true, type: 'contour', area: 113, layerId: scan.id, points: ring(25, 40, 6).reverse() },
      { id: 'plate~s2', closed: true, type: 'contour', area: 113, layerId: scan.id, points: ring(75, 40, 6).reverse() },
    ] as Loop2D[]
    const withLoops = (loops: Loop2D[]) => act(() => useCamStore.setState(s => ({ project: { ...s.project, geometry: s.project.geometry.map(g => ({
      ...g, layers2d: [top, scan], loops })) } })))
    withLoops(found)
    act(() => card.requestOperationCreate('contour_2d'))
    act(() => card.editLiveDraft('toolId', 'flat'))
    act(() => card.editLiveDraft('params.geometryId', 'plate'))
    expect(card.useOperationCreateTarget.getState()!.draft.params).toMatchObject({ side: 'inner' })
    // the face pick lands the top face's loops on the part
    withLoops([...found, outline, ...holes])
    act(() => card.pickLiveFloor({ geometryId: 'plate', loopIds: [outline.id, ...holes.map(h => h.id)], faceZ: 20 }))
    act(() => { card.createFromDraft(card.useOperationCreateTarget.getState()!) })
    const contour = ops()[0]
    expect(contour.params as { side: string; loopIds: string[] }).toMatchObject({ side: 'outer', loopIds: [outline.id] })
    const plan = await planOf(contour)
    expect(plan.machining.cutterCenterEnd?.wcsMm, 'down the part walls, not the stock skin above the face').toBeCloseTo(-25, 6)
  })
})
