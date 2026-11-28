// @vitest-environment jsdom
//
// Workflow review C-02: a Face on a setup whose stock holds only a flat drawing (DXF, SVG, sketch)
// has no model top to stop at. It used to take the setup's default end, WCS -5, which on the 5 mm
// blank a flat import makes faces the whole blank away; every later op then started below the
// stock. With no model top a new Face skims: the stock top less FACE_SKIM_MM. A Face over a solid
// still ends at the model top (WO-2694).
import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Loop2D, Operation, PhysicalStock, Setup } from '../../types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card/createTarget')
const slice = await import('../../store/slices/toolpaths')

const SKIM = 0.5
const box = (zMin: number, zMax: number) => ({ min: { x: 0, y: 0, z: zMin }, max: { x: 100, y: 80, z: zMax },
  size: { x: 100, y: 80, z: zMax - zMin }, center: { x: 50, y: 40, z: (zMin + zMax) / 2 } })
// a flat import's blank: the drawing at Z 0, stock 5 mm below it
const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit', bounds: box(-5, 0), position: { x: 0, y: 0, z: -5 } } as PhysicalStock
const plate = { id: 'plate', name: 'Plate', filename: 'Plate.dxf', loaded: true, type: 'curves_2d', format: 'dxf', stockId: stock.id,
  boundingBox: { min: { x: 10, y: 10, z: 0 }, max: { x: 70, y: 50, z: 0 }, size: { x: 60, y: 40, z: 0 }, center: { x: 40, y: 30, z: 0 } },
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  loops: [{ id: 'plate:outline', closed: true, type: 'contour', area: 2400, points: [{ x: 10, y: 10 }, { x: 70, y: 10 }, { x: 70, y: 50 }, { x: 10, y: 50 }] }] as Loop2D[],
} as unknown as ImportedGeometry

function seed(originZ: number) {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: originZ },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
  } as unknown as Setup
  useCamStore.setState({ toolLibrary: [], computeOperationToolpath: vi.fn(),
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry: [plate] } })
}

const planOf = (op: Operation) => useCamStore.getState().previewOperationSmartHeightPlan('setup-1', op)

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  card.cancelOperationCreate()
})

describe('C-02 a new Face on a flat drawing skims the stock top', () => {
  it.each([
    ['work zero on the stock top', 0, 0],
    ['work zero on the stock bottom', -5, 5],
  ])('%s: the Face ends just under the stock top, not at WCS -5', async (_label, originZ, stockTopWcs) => {
    seed(originZ)
    act(() => card.requestOperationCreate('face'))
    const op = slice.previewOperation('setup-1', card.useOperationCreateTarget.getState()!.draft)
    const plan = await planOf(op)
    expect(plan.machining.materialStart.wcsMm).toBeCloseTo(stockTopWcs, 6)
    expect(plan.machining.physicalTarget?.wcsMm).toBeCloseTo(stockTopWcs - SKIM, 6)
  })
})
