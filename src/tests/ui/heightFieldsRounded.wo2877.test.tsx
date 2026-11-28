// @vitest-environment jsdom
// Resolved heights in the New UI figure must hide floating-point noise.
// Looking at or expanding the figure never rewrites stored height authority.

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Operation, PhysicalStock, ResolvedHeightSnapshotV1, Setup, Tool } from '../../types'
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

const { OperationPropertiesCard: PropertiesPanel } = await import('../../ui2/operation-card/OperationCard')
const { useCamStore } = await import('../../store')
const {
  buildContourSmartHeightIntent,
  deriveContourFeatureBindings,
} = await import('../../lib/cam/smartHeights')
const { defaultHeightIntent } = await import('../../lib/cam/heightIntent')
const { defaultContourParams, defaultHeights, defaultLinking, defaultPasses } = await import(
  '../../components/modals/newOperationModalDefaults'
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
  fluteLength: 20, shankDiameter: 6, overallLength: 50, numberOfFlutes: 2,
} as unknown as Tool

const resolvedSnapshot: ResolvedHeightSnapshotV1 = {
  version: 1,
  // The sweep's reading: Clearance 15.0000001 (shown truncated as 15.000000)
  // and Retract/Feed 5.00000005 out of the resolver's float arithmetic.
  wcs: { clearance: 15.0000001, retract: 5.00000005, feed: 5.00000005, top: 0, bottom: -5 },
  machine: { clearance: 15.0000001, retract: 5.00000005, feed: 5.00000005, top: 0, bottom: -5 },
  intent: {
    version: 1,
    clearance: { reference: 'wcs_plane', offset: 30, provenance: 'inferred' },
    retract: { reference: 'wcs_plane', offset: 25, provenance: 'inferred' },
    feed: { reference: 'wcs_plane', offset: 22, provenance: 'inferred' },
    top: { reference: 'wcs_plane', offset: 20, provenance: 'inferred' },
    bottom: { reference: 'wcs_plane', offset: 4.5, provenance: 'inferred' },
  },
  dependencyIds: [stock.id, 'part-1'],
}

function geometry(): ImportedGeometry {
  return {
    id: 'part-1', name: 'Feature.step', filename: 'Feature.step',
    type: 'brep', format: 'step',
    loaded: true, stockId: stock.id, loopsVersion: 2,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: {
      min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 10 },
      size: { x: 20, y: 20, z: 10 }, center: { x: 10, y: 10, z: 5 },
    },
    loops: [{
      id: 'loop-1', layerId: 'layer-1', closed: true, type: 'contour', area: 78.5,
      points: [{ x: 5, y: 0 }, { x: 0, y: 5 }, { x: -5, y: 0 }],
    }],
    layers2d: [{
      id: 'layer-1', name: 'Profile', color: '#fff', visible: true, frame: 'geometry_local',
      cylinders: [{
        center: [0, 0], diameter: 10, topZ: 10, bottomZ: 4,
        through: false, kind: 'boss', loopId: 'loop-1',
      }],
    }],
  } as ImportedGeometry
}

function smartContour(): Operation {
  const source = geometry()
  const derived = deriveContourFeatureBindings([source], ['loop-1'])
  if (!derived.ok) throw new Error(derived.refusals[0].message)
  const safetyIntent = defaultHeightIntent()
  return {
    id: 'smart-contour', name: 'Smart Contour', type: 'contour_2d',
    enabled: true, status: 'ready', toolId: tool.id, geometrySelections: ['loop-1'],
    // Stored heights differ from the plan so the test can tell when the
    // resolved plan (not the stored value) is what the field shows.
    heights: { ...defaultHeights, clearanceHeight: 40, retractHeight: 30, feedHeight: 30, bottomHeight: -7.25, heightIntent: safetyIntent },
    passes: { ...defaultPasses }, linking: { ...defaultLinking },
    params: { ...defaultContourParams, geometryId: 'part-1', loopIds: ['loop-1'] },
    smartHeight: {
      kind: 'smart_v2',
      intent: buildContourSmartHeightIntent({
        setupId: 'setup-1',
        safetyIntent,
        mode: 'selected_feature',
        features: derived.bindings.map(binding => binding.feature),
      }),
    },
  } as unknown as Operation
}

function seed(operation: Operation) {
  const setup = {
    id: 'setup-1', name: 'Setup 1', notes: '', operations: [operation],
    wcs: {
      id: 'wcs-1', label: 'G54', fixtureOffset: 54,
      origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      stockId: stock.id,
    },
    stock: null,
  } as unknown as Setup
  const preview = vi.fn(async (_setupId: string, op: Operation) => smartHeightPlanFixture(op, resolvedSnapshot))
  const state = useCamStore.getState()
  useCamStore.setState({
    toolLibrary: [tool],
    computeOperationToolpath: vi.fn(),
    previewOperationSmartHeightPlan: preview,
    previewContourSmartHeights: vi.fn(() => resolvedSnapshot),
    project: {
      ...state.project,
      setups: [setup], activeSetupId: setup.id, activeOperationId: operation.id,
      stocks: [stock], geometry: [geometry()],
    },
  } as never)
  return preview
}

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  act(() => useCamStore.getState().closeModal())
})
afterEach(cleanup)

// Owner 2026-10-31 / ADR-0040: conventional safety rows are readouts in the
// New UI figure. The legacy per-plane editing controls were removed.
const planeValues = () => [...shown('operation-card-height-figure').querySelectorAll('.opcard-planes-value')].map(e => e.textContent ?? '')
async function planResolved() {
  await waitFor(() => expect(planeValues().map(Number)).toEqual([15, 5, 5, 0, -5]))
}
describe('New UI height figure hides resolver float noise (WO-2877)', () => {
  it('shows rounded Clearance 15 and Retract/Feed 5 from the resolved plan', async () => {
    seed(smartContour())
    render(<PropertiesPanel />)
    await planResolved()
    for (const value of planeValues()) expect(value).not.toMatch(/0{5}|00005/)
  })
  it('showing and expanding the rounded values never rewrites stored authority', async () => {
    const before = smartContour()
    seed(before)
    render(<PropertiesPanel />)
    await planResolved()
    fireEvent.click(screen.getByTestId('operation-card-how'))
    fireEvent.click(screen.getByTestId('operation-card-how-details').querySelector('button')!)
    const after = useCamStore.getState().project.setups[0].operations[0]
    expect(after.heights).toEqual(before.heights)
    expect(after.smartHeight).toEqual(before.smartHeight)
    expect(screen.getByTestId('resolved-height-retract-authority').getAttribute('data-authority')).toBe('smart')
  })
})
