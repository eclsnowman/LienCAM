// @vitest-environment jsdom
//
// Workflow review C-16: Engrave with a V-bit would not create ("Type the engrave depth under
// Heights") while the Depth box was blank and the figure showed bottom -1. A new Engrave now
// starts at 0.5 mm, so Create is ready once the tool and geometry are.
import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Loop2D, PhysicalStock, Setup, Tool } from '../../types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card/createTarget')
const slice = await import('../../store/slices/toolpaths')

const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 5 }, size: { x: 100, y: 80, z: 5 }, center: { x: 50, y: 40, z: 2.5 } }
const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit', bounds: box, position: { x: 0, y: 0, z: 0 } } as PhysicalStock
const vbit = { id: 'v', name: '90° V-bit', type: 'v_bit', diameter: 6, angleFromAxisDeg: 45, fluteLength: 3, shankDiameter: 6, overallLength: 40,
  numberOfFlutes: 1, feedsAndSpeeds: { default: { feedRate: 800, plungeRate: 300, rpm: 16000 } } } as unknown as Tool
const loop = { id: 'l1', closed: true, type: 'contour', area: 400, points: [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 30 }, { x: 10, y: 30 }] } as Loop2D
const part = { id: 'p', name: 'Plate', filename: 'Plate.dxf', loaded: true, type: 'curves_2d', format: 'dxf', stockId: stock.id,
  boundingBox: box, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loops: [loop] } as unknown as ImportedGeometry

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  card.cancelOperationCreate()
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 5 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } } } as unknown as Setup
  useCamStore.setState({ toolLibrary: [vbit], computeOperationToolpath: vi.fn(),
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry: [part] } })
})

describe('C-16 a new Engrave starts with a depth', () => {
  it('the card opens with 0.5 mm in the Depth box', () => {
    act(() => card.requestOperationCreate('engrave'))
    const target = card.useOperationCreateTarget.getState()!
    expect(target.values['draft.engraveDepth']).toBe(card.ENGRAVE_START_DEPTH_MM)
    expect(card.ENGRAVE_START_DEPTH_MM).toBe(0.5)
  })

  it('before any geometry, the card asks for the geometry, not for a depth', () => {
    act(() => card.requestOperationCreate('engrave'))
    const { draft } = card.useOperationCreateTarget.getState()!
    const readiness = slice.draftReadiness('setup-1', draft, { state: 'idle' })
    expect(readiness.canCreate).toBe(false)
    expect(readiness.message ?? '').not.toMatch(/[Ee]ngrave.*depth/)
  })

  it('Create is not held for a depth the person never had to type', () => {
    act(() => card.requestOperationCreate('engrave'))
    act(() => card.editLiveDraft('params.geometryId', 'p'))
    act(() => card.selectLiveDraftLoops(['l1']))
    const { draft } = card.useOperationCreateTarget.getState()!
    const readiness = slice.draftReadiness('setup-1', draft, { state: 'resolved' })
    expect(JSON.stringify(readiness)).not.toMatch(/[Ee]ngrave.*depth/)
  })
})
