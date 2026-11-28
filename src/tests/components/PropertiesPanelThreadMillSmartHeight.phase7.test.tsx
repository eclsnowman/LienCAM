// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Operation, Setup, Tool } from '../../types'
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
  buildFaceSmartHeightIntent,
  buildThreadMillSmartHeightIntent,
  validatePersistedSmartHeightState,
} = await import('../../lib/cam/smartHeights')
const { defaultHeightIntent } = await import('../../lib/cam/heightIntent')

const tool = {
  id: 'thread-tool', name: 'Thread mill', type: 'thread_mill', diameter: 6,
  fluteLength: 12, numberOfFlutes: 3,
} as unknown as Tool

const feature = {
  loopId: 'boss-loop',
  featureKind: 'boss' as const,
  feature: {
    modelItemId: 'model-1', bodyId: 'body-1', featureKind: 'detected_boss',
    stableId: 'boss-1', sourceVersion: 1, sourceFingerprint: 'boss-topology-r1',
  },
  topMachineMm: 100,
  floorMachineMm: 80,
  fingerprint: 'boss-evidence-r1',
}

const snapshot = {
  version: 1 as const,
  wcs: { clearance: 30, retract: 25, feed: 21, top: 5, bottom: -10 },
  machine: { clearance: 120, retract: 115, feed: 111, top: 95, bottom: 80 },
  intent: {
    version: 1 as const,
    clearance: { reference: 'wcs_plane' as const, offset: 30, provenance: 'inferred' as const },
    retract: { reference: 'wcs_plane' as const, offset: 25, provenance: 'inferred' as const },
    feed: { reference: 'wcs_plane' as const, offset: 21, provenance: 'inferred' as const },
    top: { reference: 'wcs_plane' as const, offset: 5, provenance: 'inferred' as const },
    bottom: { reference: 'wcs_plane' as const, offset: -10, provenance: 'inferred' as const },
  },
  dependencyIds: ['boss-1'],
}

function operation(authority: 'smart' | 'frozen' | 'mismatched' = 'smart'): Operation {
  const heightIntent = defaultHeightIntent()
  const smartHeight = authority === 'smart'
    ? {
        kind: 'smart_v2' as const,
        intent: buildThreadMillSmartHeightIntent({
          setupId: 'setup-1', safetyIntent: heightIntent, source: 'detected_feature',
          threadKind: 'external', externalReference: 'base', threadDepthMm: 15,
          planeOffsetMm: 0.5, features: [feature],
        }),
      }
    : authority === 'mismatched'
      ? {
          kind: 'smart_v2' as const,
          intent: buildFaceSmartHeightIntent({
            setupId: 'setup-1', safetyIntent: heightIntent, mode: 'explicit_depth',
            stockId: 'stock-1', explicitTargetWcsMm: 0,
          }),
        }
      : { kind: 'frozen_v1' as const, resolverVersion: 1 as const }
  return {
    id: 'thread-op', name: 'Thread Mill 1', type: 'thread_mill', enabled: true,
    status: 'ready', toolId: tool.id,
    geometrySelections: ['boss-loop'],
    heights: {
      clearanceHeight: 30, clearanceHeightMode: 'absolute', retractHeight: 25,
      feedHeight: 21, topHeight: 5, topHeightMode: 'absolute', bottomHeight: -10,
      bottomHeightMode: 'absolute', heightIntent,
    },
    smartHeight,
    passes: { stepdown: 1, stepover: 1, stockToLeave: 0, floorStockToLeave: 0, finishPasses: 1, springPasses: 0 },
    linking: {
      entryType: 'plunge', rampAngle: 0, rampLength: 0, leadInRadius: 0,
      leadOutRadius: 0,
    },
    params: {
      geometryId: 'part-1', loopIds: ['boss-loop'], threadKind: 'external',
      externalReference: 'base', majorDiameter: 12, pitch: 1.5, handedness: 'right',
      cutDirection: 'climb', roughingPasses: 1, springPasses: 0,
      leadInOut: 'arc', compensation: 'computer', threadDepth: 15,
      geometrySource: 'cylinder',
    },
  } as Operation
}

function seed(activeOperation: Operation, preview = vi.fn(() => snapshot)) {
  const planPreview = vi.fn(async (_setupId: string, candidate: Operation) => {
    const plan = smartHeightPlanFixture(candidate, snapshot)
    if (plan.policy.operationType !== candidate.type) {
      throw new Error(`Operation carries a ${plan.policy.operationType} Smart Height policy.`)
    }
    return plan
  })
  const setup = {
    id: 'setup-1', name: 'Setup 1', notes: '', operations: [activeOperation],
    wcs: {
      id: 'wcs-1', label: 'G54', fixtureOffset: 54,
      origin: { x: 0, y: 0, z: 90 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
    },
    stock: null,
  } as unknown as Setup
  const state = useCamStore.getState()
  useCamStore.setState({
    toolLibrary: [tool],
    previewThreadMillSmartHeights: preview,
    previewOperationSmartHeightPlan: planPreview,
    project: {
      ...state.project,
      setups: [setup], activeSetupId: setup.id, activeOperationId: activeOperation.id,
      geometry: [], stocks: [],
    },
    viewer: {
      ...state.viewer, selectedGeometryId: null, selectedStockId: null, selectedNestId: null,
    },
  } as never)
  return { preview, planPreview }
}

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  act(() => useCamStore.getState().closeModal())
})
afterEach(cleanup)

// Owner 2026-10-31 / ADR-0040: the live card keeps its formula, height figure
// and folded working. Classic per-plane safety and repair buttons were removed.
describe('Thread Mill Smart Height on the New UI Operation card', () => {
  it('shows the live V2 bottom and stable thread policy in its folded working', async () => {
    const activeOperation = operation()
    const { planPreview } = seed(activeOperation)
    render(<PropertiesPanel />)
    fireEvent.click(shown('operation-card-how'))
    await waitFor(() => expect(screen.getByTestId('operation-card-how-bottom').textContent).toContain('-10'))
    expect(planPreview).toHaveBeenCalledWith('setup-1', activeOperation)
    fireEvent.click(screen.getByTestId('operation-card-how-details').querySelector('button')!)
    expect(screen.getByTestId('resolved-height-inspector').textContent).toMatch(/External.*base/i)
  })
  it('preserves the exact thread formula and feature scope when editing a non-height tool allowance', () => {
    const original = operation()
    seed(original)
    render(<PropertiesPanel />)
    const input = shown('opschema-params.clearanceAllowanceMm').querySelector('input')!
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '0.8' } })
    fireEvent.blur(input)
    const updated = useCamStore.getState().project.setups[0].operations[0]
    expect(updated.smartHeight).toEqual(original.smartHeight)
    const validated = validatePersistedSmartHeightState(updated.smartHeight)
    if (!validated.ok || validated.state.kind !== 'smart_v2') throw new Error('Expected Thread Mill authority')
    expect(validated.state.intent.policy).toEqual({ operationType: 'thread_mill', variant: 'external_base' })
    expect(validated.state.intent.machining.scope.value).toEqual({ kind: 'selected_features', features: [feature.feature] })
    expect(validated.state.intent.machining.end.value).toMatchObject({
      formula: { kind: 'thread_band', datum: 'feature_base', direction: 'up', depthMm: 15, datumOffsetMm: 0.5 },
    })
  })
  it.each(['frozen', 'mismatched'] as const)('reports %s authority instead of claiming a resolved plan', async kind => {
    const { preview, planPreview } = seed(operation(kind))
    render(<PropertiesPanel />)
    fireEvent.click(shown('operation-card-how'))
    await waitFor(() => expect(screen.getByTestId('opschema-group-heights').textContent).toMatch(
      kind === 'frozen' ? /no valid Smart Height V2 authority/ : /carries a face Smart Height policy/,
    ))
    expect(screen.queryByTestId('operation-card-how-rows')).toBeNull()
    expect(planPreview).toHaveBeenCalledOnce()
    expect(preview).not.toHaveBeenCalled()
  })
})
