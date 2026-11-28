// @vitest-environment jsdom
//
// Beta QA (11-27): a new user imports a STEP part and adds a Chamfer. The card had nothing to
// pick: no edge pick (a STEP solid carries no model edge table), no Pick on part and no Section at
// Z, only "No sketch or DXF outlines in this setup yet." Only after another operation had found the
// part's loops (Drill > Find holes, a Pocket face pick) did the part appear in the list.
// Now Pick on part arms the face pick on the solid, and the picked face's edges (its outline and its
// holes) become the Chamfer's loops at the face's own height: the face is not a floor for a Chamfer.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Layer2D, Loop2D, PhysicalStock, Setup, Tool } from '../../types'
import { openSectionWith, resetOneOpenSections } from '../support/oneOpenSection'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const card = { ...(await import('../../ui2/operation-card')), ...(await import('../../ui2/operation-card/createTarget')) }

// a 10 mm plate, work zero on its top (stock corner, no skin above the part)
const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 60, z: 10 }, size: { x: 100, y: 60, z: 10 }, center: { x: 50, y: 30, z: 5 } }
const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit', bounds: box, position: { x: 0, y: 0, z: 0 } } as PhysicalStock
const vbit = { id: 'vbit', name: '6 mm 90° V-bit', type: 'v_bit', diameter: 6, tipAngle: 90, fluteLength: 10, shankDiameter: 6, overallLength: 50,
  numberOfFlutes: 2, feedsAndSpeeds: { default: { feedRate: 750, plungeRate: 500, rpm: 18000 } } } as unknown as Tool
const rect = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]
const ring = (cx: number, cy: number, r: number) => Array.from({ length: 48 }, (_, i) => ({ x: cx + r * Math.cos(-i * Math.PI / 24), y: cy + r * Math.sin(-i * Math.PI / 24) }))
const plate = { id: 'plate', name: 'fix_plate_holes', filename: 'fix_plate_holes.step', loaded: true, type: 'brep', format: 'step', stockId: stock.id,
  boundingBox: box, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } } as unknown as ImportedGeometry

function seed(geometry: ImportedGeometry[]) {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 10 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  // the derive lands the top face on the solid as the store's deriveBrepLayer does: the outer wire
  // 'contour', the inner wires 'hole'
  const deriveBrepLayer = vi.fn(async (geoId: string, _kind: string, args: { faceIndex?: number }) => {
    const layer = { id: `face-${args.faceIndex}`, name: `Face ${args.faceIndex}`, color: '#888888', visible: true, derived: true, frame: 'geometry_local',
      projectionPlane: { origin: { x: 0, y: 0, z: 10 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, normal: { x: 0, y: 0, z: 1 } } } as Layer2D
    const loops = [
      { id: `${geoId}:outline`, closed: true, type: 'contour', area: 6000, layerId: layer.id, points: rect(0, 0, 100, 60) },
      { id: `${geoId}:h1`, closed: true, type: 'hole', area: 28, layerId: layer.id, points: ring(25, 25, 3) },
      { id: `${geoId}:h2`, closed: true, type: 'hole', area: 78, layerId: layer.id, points: ring(55, 45, 5) },
    ] as Loop2D[]
    useCamStore.setState(s => ({ project: { ...s.project, geometry: s.project.geometry.map(g => g.id === geoId
      ? { ...g, layers2d: [...(g.layers2d ?? []), layer], loops: [...(g.loops ?? []), ...loops] } : g) } }))
  })
  useCamStore.setState({ toolLibrary: [vbit], computeOperationToolpath: vi.fn(), deriveBrepLayer: deriveBrepLayer as never,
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

describe('Chamfer on a freshly imported STEP part', () => {
  it('offers Pick on part, and the picked top face gives its outline and holes as the loops', async () => {
    const derive = seed([plate])
    act(() => card.requestOperationCreate('chamfer'))
    act(() => card.editLiveDraft('toolId', 'vbit'))
    render(<card.OperationCreateCard />)
    openSectionWith('operation-card-face-pick-start')
    const start = screen.queryByTestId('operation-card-face-pick-start')
    expect(start, 'the Chamfer card offers Pick on part on an imported solid').not.toBeNull()
    expect(screen.getByTestId('operation-card-geometry-none').textContent, 'the note points at the pick it shows')
      .toBe('No sketch or DXF outlines in this setup yet. Use Pick on part below.')
    fireEvent.click(start!)
    expect(armedWith, 'the viewport face pick is armed').not.toBeNull()
    await act(async () => { armedWith!({ geoId: 'plate', index: 4, surfaceType: 0 }, true) })
    await waitFor(() => expect(params().geometryId).toBe('plate'))
    expect(derive).toHaveBeenCalledWith('plate', 'face', { faceIndex: 4 })
    expect(params().loopIds, 'every edge of the face: the outline and both holes').toEqual(['plate:outline', 'plate:h1', 'plate:h2'])
    // the face is not a floor: the Chamfer keeps its own depth below the edge, not "bottom at the face"
    expect((draft()?.heights as Record<string, unknown> | undefined)?.bottomHeightMode).not.toBe('selected_face')
    // the chip reads as the part with its loops, so the outline or a hole can be left out
    expect(screen.getByTestId('operation-card-loop-count').textContent).toBe('3')
    expect(screen.getByTestId('operation-card-face-pick').getAttribute('data-armed')).toBe('no')
  })

  it('Create stores the Chamfer on the picked edges', async () => {
    seed([plate])
    act(() => card.requestOperationCreate('chamfer'))
    act(() => card.editLiveDraft('toolId', 'vbit'))
    await act(async () => { await useCamStore.getState().deriveBrepLayer('plate', 'face', { faceIndex: 4 }) })
    act(() => card.pickLiveFloor({ geometryId: 'plate', loopIds: ['plate:outline', 'plate:h1', 'plate:h2'], faceZ: 10 }))
    let result: ReturnType<typeof card.createFromDraft> | undefined
    act(() => { result = card.createFromDraft(card.useOperationCreateTarget.getState()!) })
    expect(result?.ok, JSON.stringify(result)).toBe(true)
    const chamfer = useCamStore.getState().project.setups[0].operations[0]
    expect(chamfer.type).toBe('chamfer')
    expect((chamfer.params as { loopIds: string[] }).loopIds).toEqual(['plate:outline', 'plate:h1', 'plate:h2'])
    // a face pick on a Pocket sets the bottom of cut at the face; on a Chamfer it must not, or the
    // V-bit's depth below the edge is lost
    expect((chamfer.heights as { bottomHeightMode?: string } | undefined)?.bottomHeightMode).not.toBe('selected_face')
  })
})
