// @vitest-environment jsdom
// Owner 2026-11-04 / ADR-0040: keep the two-sided Face pass bounds on the New UI card.
import { editOperationField } from '../support/newUiOperation'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import type { ImportedGeometry, Operation, Setup, Tool } from '../../types'
import {
  FACE_STEPOVER_BOUNDS,
  FACE_STEPDOWN_BOUNDS,
  FACE_RADIAL_STOCK_BOUNDS,
  faceToolDiameterCap,
} from '../../components/modals/faceFieldBounds'

const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

const { OperationPropertiesCard } = await import('../../ui2/operation-card')
const { useCamStore } = await import('../../store')

class MockWorker {
  onmessage: ((event: unknown) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  postMessage(): void { /* no-op */ }
  terminate(): void { /* no-op */ }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
beforeEach(() => {
  vi.stubGlobal('Worker', MockWorker)
  act(() => { useCamStore.getState().newProject() })
})

const GEO_ID = 'geo-1'
const TOOL = {
  id: 't-4mm', name: '4mm EM', type: 'flat_end_mill', diameter: 4,
  fluteLength: 12, shankDiameter: 4, overallLength: 50, numberOfFlutes: 2,
  material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: {
    default: { rpm: 12000, feedRate: 800, plungeRate: 200, depthOfCut: 1, stepover: 2 },
  },
} as unknown as Tool

// Same seeding shape as the sibling wo020 suite: a face op with a computed
// result, a 4 mm tool in the library, in-range seed passes.
function seedFace(opOverrides: Partial<Operation> = {}): void {
  const fixedStock = {
    id: 'stock-1', name: 'Stock', width: 100, height: 100, depth: 12,
    position: { x: 0, y: 0, z: 0 },
  }
  const physicalStock = {
    id: fixedStock.id, name: fixedStock.name, mode: 'explicit' as const,
    position: { x: 0, y: 0, z: 0 },
    bounds: {
      min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 100, z: 12 },
      size: { x: 100, y: 100, z: 12 }, center: { x: 50, y: 50, z: 6 },
    },
  }
  const geo = {
    id: GEO_ID, name: 'Part', format: 'step',
    stockId: fixedStock.id,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: -20 }, max: { x: 10, y: 10, z: 0 } },
    loops: [{
      id: 'l1', closed: true, type: 'contour', layerId: 'L1', area: 100,
      points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }],
    }],
  } as unknown as ImportedGeometry

  const op = {
    id: 'op-1', name: 'Face', type: 'face', toolId: TOOL.id, status: 'ready',
    geometrySelections: [],
    toolpathMoves: [{ type: 'rapid' }], computeTimeMs: 42, estimatedCutTimeMs: 84,
    passes: { stepdown: 2, stepover: 3, stockToLeave: 0.1, floorStockToLeave: 0, finishPasses: 0, springPasses: 0 },
    params: {
      geometryId: GEO_ID, boundarySource: 'stock', loopIds: [], stockOffset: 0,
      boundaryContainment: 'outside', avoidanceLoopIds: [], pattern: 'one_way',
      passAngle: 0, direction: 'conventional', fromOtherSide: false,
      passExtension: 2, chipThinning: false, bothSidesPerLevel: false,
      floorStockToLeave: 0, finishPass: false, heightReference: 'stock_top',
      planeOffset: 0, entryType: 'plunge', leadInRadius: 0, leadOutRadius: 0,
      keepToolDown: true, maxStayDownDistance: 100, extendBeforeRetract: false,
      transition: 'straight', tolerance: 0.05,
    },
    heights: {
      clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 2,
      topHeight: 0, topHeightMode: 'stock_top', bottomHeight: -5, bottomHeightMode: 'absolute',
    },
    ...opOverrides,
  } as unknown as Operation

  const setup = {
    id: 'setup-1',
    name: 'Setup 1',
    wcs: {
      id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: fixedStock.id,
      origin: { x: 0, y: 0, z: 12 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
    },
    operations: [op],
  } as unknown as Setup

  act(() => {
    useCamStore.setState((s) => ({
      project: {
        ...s.project,
        geometry: [geo], setups: [setup], activeSetupId: 'setup-1', activeOperationId: 'op-1',
        sceneStock: {
          mode: 'fixed', autoOffsetXY: 2, autoOffsetZTop: 1,
          fixedWidth: 100, fixedHeight: 100, fixedDepth: 12, fixedStocks: [fixedStock],
        },
        stocks: [physicalStock],
      },
      toolLibrary: [TOOL],
      viewer: { ...s.viewer, selectedGeometryId: null, selectedStockId: null, selectedNestId: null },
    }))
  })
}

const opNow = () => useCamStore.getState().project.setups[0].operations[0]
function mount(overrides: Partial<Operation> = {}) {
  seedFace(overrides)
  render(<OperationPropertiesCard />)
}
const edit = (key: string, value: number) => editOperationField('face', 'passes.' + key, value)

describe('Face pass bounds on the New UI card (WO-027)', () => {
  it.each([
    ['stepover', FACE_STEPOVER_BOUNDS.min, faceToolDiameterCap(TOOL)!],
    ['stepdown', FACE_STEPDOWN_BOUNDS.min, FACE_STEPDOWN_BOUNDS.max],
    ['stockToLeave', FACE_RADIAL_STOCK_BOUNDS.min, faceToolDiameterCap(TOOL)!],
  ] as const)('%s clamps below and above its range, accepting both endpoints exactly', (key, min, max) => {
    mount()
    edit(key, min - 0.05)
    expect(opNow().passes[key]).toBe(min)
    edit(key, max + 0.1)
    expect(opNow().passes[key]).toBe(max)
    edit(key, min)
    expect(opNow().passes[key]).toBe(min)
    edit(key, max)
    expect(opNow().passes[key]).toBe(max)
  })

  it('does not invent a diameter cap when the operation has no resolvable tool', () => {
    mount({ toolId: 'missing-tool' })
    for (const key of ['stepover', 'stockToLeave'] as const) {
      edit(key, 25)
      expect(opNow().passes[key]).toBe(25)
      edit(key, -1)
      expect(opNow().passes[key]).toBe(key === 'stepover' ? FACE_STEPOVER_BOUNDS.min : FACE_RADIAL_STOCK_BOUNDS.min)
    }
  })
})
