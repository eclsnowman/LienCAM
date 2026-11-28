// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Operation, PhysicalStock, Setup, Tool } from '../../types'
import { smartHeightPlanFixture } from '../helpers/smartHeightPlanFixture'
import { shown } from '../support/oneOpenSection'

const memory = new Map<string, string>()
const storage: Storage = {
  get length() { return memory.size },
  clear: () => memory.clear(),
  getItem: key => memory.get(key) ?? null,
  key: index => Array.from(memory.keys())[index] ?? null,
  removeItem: key => { memory.delete(key) },
  setItem: (key, value) => { memory.set(key, String(value)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })

// ADR-0040: retained height behavior, mounted on the production New UI card.
const { OperationPropertiesCard: PropertiesPanel } = await import('../../ui2/operation-card')
const { useCamStore } = await import('../../store')
const {
  buildPlanarRoughSmartHeightIntent,
} = await import('../../lib/cam/smartHeights')
const { defaultHeightIntent } = await import('../../lib/cam/heightIntent')
const { defaultACParams, defaultPocketParams } = await import(
  '../../kernel/parameterDefaults'
)

const stock = {
  id: 'stock-1', name: 'Stock 1', mode: 'explicit',
  bounds: {
    min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 },
    size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 },
  },
  position: { x: 0, y: 0, z: 0 },
} as PhysicalStock

const tool = {
  id: 'tool-1', name: 'Flat 6mm', type: 'flat_end_mill', diameter: 6,
  fluteLength: 20, numberOfFlutes: 2,
} as unknown as Tool

const resolvedSnapshot = {
  version: 1 as const,
  wcs: { clearance: 30, retract: 25, feed: 20.5, top: 20, bottom: 8 },
  machine: { clearance: 30, retract: 25, feed: 20.5, top: 20, bottom: 8 },
  intent: {
    version: 1 as const,
    clearance: { reference: 'wcs_plane' as const, offset: 30, provenance: 'inferred' as const },
    retract: { reference: 'wcs_plane' as const, offset: 25, provenance: 'inferred' as const },
    feed: { reference: 'wcs_plane' as const, offset: 20.5, provenance: 'inferred' as const },
    top: { reference: 'wcs_plane' as const, offset: 20, provenance: 'inferred' as const },
    bottom: { reference: 'wcs_plane' as const, offset: 8, provenance: 'inferred' as const },
  },
  dependencyIds: [stock.id, 'target-step'],
}

function operation(
  type: 'pocket_2d' | 'adaptive_clearing_2d',
  authority: 'smart' | 'frozen' = 'smart',
): Operation {
  const safetyIntent = defaultHeightIntent()
  return {
    id: `${authority}-${type}`,
    name: `${authority} ${type}`,
    type,
    enabled: true,
    status: 'ready',
    toolId: tool.id,
    geometrySelections: [],
    heights: {
      clearanceHeight: 30,
      clearanceHeightMode: 'absolute',
      retractHeight: 25,
      feedHeight: 20,
      topHeight: 20,
      topHeightMode: 'stock_top',
      bottomHeight: 7.25,
      bottomHeightMode: 'absolute',
      heightIntent: safetyIntent,
    },
    smartHeight: authority === 'smart'
      ? {
          kind: 'smart_v2',
          intent: buildPlanarRoughSmartHeightIntent({
            setupId: 'setup-1',
            operationType: type,
            safetyIntent,
            mode: 'stock_rough',
            stockId: stock.id,
          }),
        }
      : { kind: 'frozen_v1', resolverVersion: 1 },
    passes: {
      stepdown: 2, stepover: 2, stockToLeave: 0, floorStockToLeave: 0,
      finishPasses: 1, springPasses: 0,
    },
    linking: {
      entryType: 'plunge', rampAngle: 0, rampLength: 0,
      leadInRadius: 0, leadOutRadius: 0,

    },
    params: type === 'pocket_2d'
      ? { ...defaultPocketParams, boundarySource: 'stock', geometryId: '', loopIds: [] }
      : { ...defaultACParams, boundarySource: 'stock', geometryId: '', loopIds: [] },
  } as Operation
}

function geometryFloorOperation(type: 'pocket_2d' | 'adaptive_clearing_2d'): Operation {
  const op = operation(type)
  const safetyIntent = defaultHeightIntent()
  op.geometrySelections = ['floor-loop']
  op.smartHeight = {
    kind: 'smart_v2',
    intent: buildPlanarRoughSmartHeightIntent({
      setupId: 'setup-1',
      operationType: type,
      safetyIntent,
      mode: 'geometry_floor',
      geometryIds: ['target-step'],
    }),
  }
  op.params = {
    ...(op.params as Record<string, unknown>),
    boundarySource: 'geometry',
    geometryId: 'target-step',
    loopIds: ['floor-loop'],
    heightReference: 'geometry_face',
    planeOffset: 0,
  } as Operation['params']
  return op
}

function boundedGeometryOperation(
  type: 'pocket_2d' | 'adaptive_clearing_2d',
  mode: 'through_stock' | 'explicit_depth',
): Operation {
  const op = geometryFloorOperation(type)
  op.smartHeight = {
    kind: 'smart_v2',
    intent: buildPlanarRoughSmartHeightIntent({
      setupId: 'setup-1',
      operationType: type,
      safetyIntent: defaultHeightIntent(),
      mode,
      geometryIds: ['target-step'],
      throughAllowanceMm: mode === 'through_stock' ? 0.75 : undefined,
      explicitTargetWcsMm: mode === 'explicit_depth' ? 8 : undefined,
    }),
  }
  return op
}

function seed(
  activeOperation: Operation,
  preview = vi.fn(async () => resolvedSnapshot),
  planPreview = vi.fn(async (_setupId: string, candidate: Operation) => {
    const plan = smartHeightPlanFixture(candidate, resolvedSnapshot)
    if (plan.policy.operationType !== candidate.type) {
      throw new Error(`Operation carries a ${plan.policy.operationType} Smart Height policy.`)
    }
    return plan
  }),
) {
  const setup = {
    id: 'setup-1', name: 'Setup 1', notes: '', operations: [activeOperation],
    wcs: {
      id: 'wcs-1', label: 'G54', fixtureOffset: 54,
      origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      stockId: stock.id,
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 0 },
    },
    stock: null,
  } as unknown as Setup
  const state = useCamStore.getState()
  useCamStore.setState({
    toolLibrary: [tool],
    computeOperationToolpath: vi.fn(),
    previewPlanarRoughSmartHeights: preview,
    previewOperationSmartHeightPlan: planPreview,
    project: {
      ...state.project,
      setups: [setup], activeSetupId: setup.id, activeOperationId: activeOperation.id,
      stocks: [stock],
      geometry: [{
        id: 'target-step', name: 'Target.step', type: 'brep', format: 'step', loaded: true,
        stockId: stock.id,
        position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
        boundingBox: { min: { x: 10, y: 10, z: 0 }, max: { x: 90, y: 70, z: 12 } },
      }],
    },
    viewer: {
      ...state.viewer,
      selectedGeometryId: null,
      selectedStockId: null,
      selectedNestId: null,
    },
  } as never)
  return { preview, planPreview }
}

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  act(() => useCamStore.setState(s => ({ activeModal: null, workspace: 'cam', viewer: { ...s.viewer, mode: 'toolpath' } })))
})
afterEach(cleanup)

for (const type of ['pocket_2d', 'adaptive_clearing_2d'] as const) {
  describe(`${type} live height properties in the New UI`, () => {
    it.each(['stock_rough', 'geometry_floor', 'through_stock', 'explicit_depth'] as const)(
      '%s displays the resolved planes from that variant', async variant => {
        const op = variant === 'stock_rough' ? operation(type)
          : variant === 'geometry_floor' ? geometryFloorOperation(type) : boundedGeometryOperation(type, variant)
        const { planPreview } = seed(op)
        render(<PropertiesPanel />)
        for (let n = 0; n < 12; n++) {
          const closed = document.querySelector<HTMLButtonElement>('.kit-section-header[aria-expanded="false"]')
          if (!closed) break
          fireEvent.click(closed)
        }
        expect(shown('operation-card-height-figure')).not.toBeNull()
        fireEvent.click(screen.getByTestId('operation-card-how'))
        await waitFor(() => expect(screen.getByTestId('operation-card-how-bottom').textContent).toContain('8'))
        expect(screen.getByTestId('operation-card-how-top').textContent).toContain('20')
        expect(screen.getByTestId('operation-card-how-clearance').textContent).toContain('30')
        expect(planPreview).toHaveBeenCalledWith('setup-1', op)
        expect((await planPreview.mock.results[0].value).policy).toEqual({ operationType: type, variant })
      },
    )
  })
}
