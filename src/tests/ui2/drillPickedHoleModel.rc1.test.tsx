// @vitest-environment jsdom
//
// G5 acceptance retake (11-14): a Drill on the Ø6 hole of a modelled part that also has a Ø20 hole,
// ticked by hand after Find holes (the 5 mm drill matches neither), could not be created: "Drill
// Smart Height feature identity is stale". Compute and its preview took every hole the part has
// (store/index.ts deriveModelOriginGeoSources, "the live stamped set"), so the bindings (2 holes)
// never matched the picked feature (1). The operator's pick is kept.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Layer2D, Loop2D, PhysicalStock, Setup, Tool } from '../../types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

import { typedMock } from '../support/typedMock'
import { shown } from '../support/oneOpenSection'

// the part's two holes as the model kernel recognises them: a Ø5 and a Ø16, each with its face identity
const { LIVE, circleOf, liveHoles } = vi.hoisted(() => {
  const LIVE = [{ id: 'h5', cx: 30, cy: 40, d: 5 }, { id: 'h16', cx: 90, cy: 40, d: 16 }]
  const circleOf = (cx: number, cy: number, r: number) => Array.from({ length: 32 }, (_, i) => ({ x: cx + r * Math.cos(i * Math.PI / 16), y: cy + r * Math.sin(i * Math.PI / 16) }))
  const liveHoles = () => LIVE.map(h => ({ center: [h.cx, h.cy] as [number, number], diameter: h.d, topZ: 15, bottomZ: 0, through: true,
    sourceIdentity: { stableId: `face:${h.id}`, sourceVersion: 1, sourceFingerprint: `fp:${h.id}`, evidenceFrame: 'world' as const } }))
  return { LIVE, circleOf, liveHoles }
})
vi.mock('../../lib/cam/modelBodyHoleRecognition', async (orig) => typedMock<typeof import('../../lib/cam/modelBodyHoleRecognition')>({
  ...(await orig<typeof import('../../lib/cam/modelBodyHoleRecognition')>()),
  recognizeModelBodyHoles: vi.fn(async () => []),
}))
vi.mock('../../lib/cam/modelBodyDerive', async (orig) => typedMock<typeof import('../../lib/cam/modelBodyDerive')>({
  ...(await orig<typeof import('../../lib/cam/modelBodyDerive')>()),
  deriveModelBodyDrillTargets: vi.fn(() => ({
    targets: LIVE.map(h => ({ featureKey: `hole:${h.cx}:${h.cy}:15:0:0:1:${h.d / 2}`, faceIds: [`face:${h.id}`] })),
    loops: LIVE.map(h => ({ id: '', points: circleOf(h.cx, h.cy, h.d / 2), closed: true, type: 'contour', area: Math.PI * (h.d / 2) ** 2 })),
    holes: liveHoles(), z: 15,
  }) as unknown as ReturnType<typeof import('../../lib/cam/modelBodyDerive')['deriveModelBodyDrillTargets']>),
}))
vi.mock('../../doc/documentHolder', async (orig) => typedMock<typeof import('../../doc/documentHolder')>({
  ...(await orig<typeof import('../../doc/documentHolder')>()),
  ensureDocumentArchiveHydrated: vi.fn(async () => {}),
}))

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
      holes: liveHoles().map((h, j) => ({ ...h, loopId: LIVE[j].id })) } as unknown as Layer2D
    const loops = LIVE.map(h => ({ id: h.id, closed: true, type: 'circle', area: Math.PI * (h.d / 2) ** 2, layerId: layer.id,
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
const loopIds = () => ((card.useOperationCreateTarget.getState()?.draft.params ?? {}) as { loopIds?: string[] }).loopIds ?? []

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

describe('a Drill on one of a modelled part\'s holes, ticked by hand', () => {
  it('drills the hole picked, so Create is not refused as stale', async () => {
    const drill8 = { ...drill5, id: 'drill8', name: '8 mm drill', diameter: 8 } as Tool
    useCamStore.setState({ toolLibrary: [drill5, drill8] })
    act(() => card.requestOperationCreate('drill'))
    render(<card.OperationCreateCard />)
    fireEvent.change(screen.getByTestId('operation-card-tool-select').querySelector('select')!, { target: { value: 'drill8' } })
    const find = shown('operation-card-find-holes')
    await act(async () => { fireEvent.click(within(find).queryByRole('button') ?? find) })
    await waitFor(() => expect(screen.queryByTestId('operation-card-holes-note')).not.toBeNull())
    await waitFor(() => expect((card.useOperationCreateTarget.getState()?.draft.modelReferences as unknown[] | undefined)?.length).toBe(1))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ø5 mm × 1' }))
    expect(loopIds()).toEqual(['h5'])
    await new Promise(resolve => setTimeout(resolve, 1500))
    const why = screen.queryByTestId('operation-card-create-reason')?.textContent ?? ''
    expect(why).not.toMatch(/stale/i)
  })
})
