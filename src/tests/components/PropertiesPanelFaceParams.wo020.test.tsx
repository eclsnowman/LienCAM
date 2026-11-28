// @vitest-environment jsdom
// Owner 2026-11-04 / ADR-0040: preserve Face field contracts on the New UI card after Classic deletion.
import { editOperationField } from '../support/newUiOperation'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import type { ImportedGeometry, Operation, Setup } from '../../types'
import type { FaceParams } from '../../lib/cam/types'
import {
  FACE_PASS_ANGLE_BOUNDS,
  FACE_PASS_EXTENSION_BOUNDS,
  FACE_STOCK_OFFSET_BOUNDS,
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

// Implemented v1 FaceParams as the modal authors them, plus a sentinel key to
// prove the panel's merge path never drops unknown params.
function faceParamsSeed(overrides: Partial<FaceParams> = {}): Record<string, unknown> {
  return {
    geometryId: GEO_ID,
    boundarySource: 'stock',
    loopIds: [],
    stockOffset: 0,
    boundaryContainment: 'outside',
    avoidanceLoopIds: [],
    pattern: 'one_way',
    passAngle: 0,
    direction: 'conventional',
    fromOtherSide: false,
    passExtension: 2,
    chipThinning: false,
    bothSidesPerLevel: false,
    floorStockToLeave: 0,
    finishPass: false,
    heightReference: 'stock_top',
    planeOffset: 0,
    entryType: 'plunge',
    leadInRadius: 0,
    leadOutRadius: 0,
    keepToolDown: true,
    maxStayDownDistance: 100,
    extendBeforeRetract: false,
    transition: 'straight',
    tolerance: 0.05,
    keepMe: 'preserved',
    ...overrides,
  }
}

function seedFace(paramOverrides: Partial<FaceParams> = {}): void {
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
    id: 'op-1', name: 'Face', type: 'face', toolId: 't-none', status: 'ready',
    geometrySelections: [],
    // a computed result so we can prove the stale-marking clears it
    toolpathMoves: [{ type: 'rapid' }], computeTimeMs: 42, estimatedCutTimeMs: 84,
    passes: { stepdown: 2, stepover: 3, stockToLeave: 0.1, floorStockToLeave: 0, finishPasses: 0, springPasses: 0 },
    params: faceParamsSeed(paramOverrides),
    heights: {
      clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 2,
      topHeight: 0, topHeightMode: 'stock_top', bottomHeight: -5, bottomHeightMode: 'absolute',
    },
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
      toolLibrary: [{
        id: 't-none', name: '4mm EM', type: 'flat_end_mill', diameter: 4,
        fluteLength: 12, shankDiameter: 4, overallLength: 50, numberOfFlutes: 2,
        material: 'carbide', coating: 'none', notes: '',
        feedsAndSpeeds: {
          default: { rpm: 12000, feedRate: 800, plungeRate: 200, depthOfCut: 1, stepover: 2 },
        },
      }],
      viewer: { ...s.viewer, selectedGeometryId: null, selectedStockId: null, selectedNestId: null },
    }))
  })
}

const opNow = () => useCamStore.getState().project.setups[0].operations[0]
const paramsNow = () => opNow().params as unknown as FaceParams
function mount(overrides: Partial<FaceParams> = {}) {
  seedFace(overrides)
  render(<OperationPropertiesCard />)
}
const edit = (key: string, value: number | string | boolean) => editOperationField('face', key, value)
function expectStale() {
  expect(opNow().status).toBe('pending')
  for (const key of ['toolpathMoves', 'computeTimeMs', 'estimatedCutTimeMs'] as const) expect(opNow()[key]).toBeUndefined()
}

describe('Face fields on the New UI Operation card (WO-020)', () => {
  it.each([
    ['params.passAngle', 'passAngle', FACE_PASS_ANGLE_BOUNDS],
    ['params.passExtension', 'passExtension', FACE_PASS_EXTENSION_BOUNDS],
    ['params.stockOffset', 'stockOffset', FACE_STOCK_OFFSET_BOUNDS],
  ] as const)('%s clamps both bounds, including the original audit failures', (key, field, bounds) => {
    mount()
    edit(key, bounds.max + 1)
    expect(paramsNow()[field]).toBe(bounds.max)
    edit(key, bounds.min - 1)
    expect(paramsNow()[field]).toBe(bounds.min)
    expectStale()
  })

  it('clamps negative floor stock and stores the shared pass field without changing the old param', () => {
    mount()
    edit('passes.floorStockToLeave', -1)
    expect(opNow().passes.floorStockToLeave).toBe(0)
    edit('passes.floorStockToLeave', 0.3)
    expect(opNow().passes.floorStockToLeave).toBe(0.3)
    expect(paramsNow().floorStockToLeave).toBe(0)
    expectStale()
  })

  it('keeps unrelated params while editing pass angle, extension, negative stock offset and containment', () => {
    mount()
    edit('params.passAngle', 90)
    edit('params.passExtension', 4.5)
    edit('params.stockOffset', -1.5)
    edit('params.boundaryContainment', 'inside')
    expect(paramsNow()).toMatchObject({ passAngle: 90, passExtension: 4.5, stockOffset: -1.5,
      boundaryContainment: 'inside', pattern: 'one_way', direction: 'conventional', keepMe: 'preserved' })
    expectStale()
  })

  it('toggles alternate levels and the finish pass without losing other params', () => {
    mount()
    edit('params.bothSidesPerLevel', true)
    edit('params.finishPass', true)
    expect(paramsNow()).toMatchObject({ bothSidesPerLevel: true, finishPass: true, keepMe: 'preserved' })
    edit('params.finishPass', false)
    expect(paramsNow().finishPass).toBe(false)
    expectStale()
  })

  it.each([['zigzag', 'both_ways'], ['spiral', 'climb']] as const)('%s commits its canonical direction, clears results, saves and undoes once', (pattern, direction) => {
    mount()
    edit('params.pattern', pattern)
    expect(paramsNow()).toMatchObject({ pattern, direction, keepMe: 'preserved' })
    expectStale()
    expect(JSON.parse(JSON.stringify(useCamStore.getState().project)).setups[0].operations[0].params.pattern).toBe(pattern)
    act(() => useCamStore.getState().undo())
    expect(paramsNow()).toMatchObject({ pattern: 'one_way', direction: 'conventional' })
    act(() => useCamStore.getState().redo())
    expect(paramsNow()).toMatchObject({ pattern, direction })
  })
})
