// @vitest-environment jsdom
//
// WO-2007 (COHESION-STANDARD 21, Operator 2026-09-25): the Properties panel shows
// values you can change, in plain collapsible lists. The Heights group used to
// carry a nested-scroll Smart Height diagnostics block (a second copy of every
// height), a formula line plus a "How was this calculated?" disclosure per row
// and a Safety ownership chip. This file pins what replaced them: one scroll,
// each height value once, the derivation and ownership in the value's tooltip,
// every editable control still present, and only a refusal or a plan warning
// earning a row of its own.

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
  wcs: { clearance: 30, retract: 25, feed: 22, top: 20, bottom: 4.5 },
  machine: { clearance: 30, retract: 25, feed: 22, top: 20, bottom: 4.5 },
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
    heights: { ...defaultHeights, bottomHeight: -7.25, heightIntent: safetyIntent },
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

const PLANES = ['clearance', 'retract', 'feed', 'top', 'bottom'] as const
async function renderResolved() {
  render(<PropertiesPanel />)
  await waitFor(() => expect(shown('operation-card-height-figure').textContent).toContain('4.50'))
  return screen.getByTestId('operation-card')
}
beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  act(() => useCamStore.getState().closeModal())
})
afterEach(cleanup)

// Owner 2026-10-31 / ADR-0040: values and folded derivations survive on the
// Operation card; Classic per-plane override/reset controls do not.
describe('New UI height values and folded working', () => {
  it('has no nested scrolling element inside the card body', async () => {
    seed(smartContour())
    const card = await renderResolved()
    const scrollers = [...card.querySelectorAll<HTMLElement>('.kit-card-body *')].filter(element => {
      const style = getComputedStyle(element)
      return ['auto', 'scroll'].includes(style.overflowY) || ['auto', 'scroll'].includes(style.overflow)
    })
    expect(scrollers).toEqual([])
  })
  it('shows the resolved values and keeps the derivation folded until asked', async () => {
    seed(smartContour())
    await renderResolved()
    const values = [...shown('operation-card-height-figure').querySelectorAll('.opcard-planes-value')].map(e => e.textContent)
    expect(values.map(Number)).toEqual([30, 25, 22, 20, 4.5])
    expect(screen.queryByTestId('operation-card-how-rows')).toBeNull()
    expect(screen.queryByTestId('resolved-height-inspector')).toBeNull()
  })
  it('offers each plane and the full authority proof under How was this calculated', async () => {
    seed(smartContour())
    await renderResolved()
    fireEvent.click(screen.getByTestId('operation-card-how'))
    for (const plane of PLANES) expect(screen.getByTestId(`operation-card-how-${plane}`).textContent).toMatch(/Worked out/)
    fireEvent.click(screen.getByTestId('operation-card-how-details').querySelector('button')!)
    for (const plane of ['clearance', 'retract', 'feed']) {
      expect(screen.getByTestId(`resolved-height-${plane}-authority`).getAttribute('data-authority')).toBe('smart')
    }
  })
  it('keeps plan warnings out of the value rows and explains a failed resolution when asked', async () => {
    seed(smartContour())
    useCamStore.setState({ previewOperationSmartHeightPlan: vi.fn(async (_setupId: string, op: Operation) => ({
      ...smartHeightPlanFixture(op, resolvedSnapshot), warnings: ['Fixture/clamp clearance is unverified.'],
    })) } as never)
    const card = await renderResolved()
    expect(card.textContent).not.toContain('Fixture/clamp clearance')
    cleanup()
    seed(smartContour())
    useCamStore.setState({ previewOperationSmartHeightPlan: vi.fn(async () => { throw new Error('Stock binding changed.') }) } as never)
    render(<PropertiesPanel />)
    fireEvent.click(screen.getByTestId('operation-card-how'))
    await waitFor(() => expect(screen.getByTestId('opschema-group-heights').textContent).toContain('Stock binding changed.'))
    expect(screen.queryByTestId('operation-card-how-rows')).toBeNull()
  })
  it('keeps tool-reach diagnostics out of the height figure', async () => {
    seed({ ...smartContour(), toolpathMoves: [{ type: 'rapid', x: 0, y: 0, z: 30 }, { type: 'linear', x: 0, y: 0, z: -40 }] } as unknown as Operation)
    await renderResolved()
    expect(screen.queryByTestId('tool-reach-warning')).toBeNull()
    expect(shown('operation-card-height-figure').textContent).not.toMatch(/flute length|stickout below holder/)
  })
})
