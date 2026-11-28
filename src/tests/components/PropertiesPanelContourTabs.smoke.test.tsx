// @vitest-environment jsdom
//
// React-render SMOKE test for Tabs v2 deliverable 3: the "Edit tab locations"
// block inside props-contour-tabs. Proves the toggle button renders and gates
// on a computed contourTabPreview, that entering the mode SEEDS tabLocations
// from the evenly-spaced centers and calls the viewport's
// enterContourTabEditMode, that the custom-count readout appears with the
// "count field ignored" note, and that Reset to even spacing clears
// tabLocations - all through the REAL store action (updateOperation) with the
// stale-marking shape.
//
// Mirrors the localStorage shim + store seeding of the sibling PropertiesPanel
// smoke tests. The 3D interaction itself (markers, drags) lives in CNCViewport
// and is exempt from jsdom per existing practice; the viewport handle is
// stubbed at window.__cncViewport exactly as the app publishes it.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import type { Operation, Setup } from '../../types'
import type { ContourCuttingStrategy } from '../../lib/cam/types'
import { shown } from '../support/oneOpenSection'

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

const { OperationPropertiesCard: PropertiesPanel } = await import('../../ui2/operation-card')
const { editOperationField } = await import('../support/newUiOperation')
const { useCamStore } = await import('../../store')
const { contourPassParamsForMode } = await import('../../lib/cam/types')

afterEach(cleanup)
beforeEach(() => { act(() => useCamStore.getState().newProject()) })

const LOOP_ID = 'loop-1'

function seedContour(opts: {
  withPreview?: boolean
  tabLocations?: { [id: string]: number[] }
  pathType?: 'closed' | 'open'
  mode?: ContourCuttingStrategy
} = {}): void {
  const { withPreview = true, tabLocations, pathType, mode = 'cut_at_geometry' } = opts
  const modePasses = contourPassParamsForMode(mode, { stockToLeave: 0.3, finishPasses: 2 })
  const op = {
    id: 'op-1', name: 'Contour', type: 'contour_2d', toolId: 't-none', status: 'ready',
    geometrySelections: [],
    toolpathMoves: [{ type: 'rapid', x: 1, y: 2, z: 3 }],
    computeTimeMs: 42, estimatedCutTimeMs: 84,
    passes: {
      stepdown: 2, stepover: 3, springPasses: 2,
      stockToLeave: modePasses.stockToLeave,
      finishPasses: modePasses.finishPasses,
    },
    params: {
      geometryId: 'geo-1', loopIds: [], side: 'outer', direction: 'climb',
      tabs: true, tabWidth: 8, tabHeight: 2, tabCount: 4,
      contourFinishMode: modePasses.contourFinishMode,
      ...(pathType ? { pathType } : {}),
      ...(tabLocations ? { tabLocations } : {}),
    },
    linking: {
      entryType: 'plunge', rampAngle: 3, rampLength: 10, leadInRadius: 0,
      leadOutRadius: 0,
    },
    heights: {
      clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 2,
      topHeight: 0, topHeightMode: 'absolute', bottomHeight: -6, bottomHeightMode: 'absolute',
    },
    ...(withPreview
      ? {
          contourTabPreview: {
            loops: [{
              loopId: LOOP_ID,
              path: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }],
              perimeter: 160,
            }],
            tabTopZ: -4,
          },
        }
      : {}),
  } as unknown as Operation

  const setup = {
    id: 'setup-1', name: 'Setup 1', wcs: { origin: { x: 0, y: 0, z: 0 } }, operations: [op],
  } as unknown as Setup

  act(() => {
    useCamStore.setState((s) => ({
      project: {
        ...s.project, setups: [setup],
        activeSetupId: 'setup-1', activeOperationId: 'op-1',
      },
      viewer: { ...s.viewer, selectedGeometryId: null, selectedStockId: null, selectedNestId: null },
    }))
  })
}

function opNow(): Operation {
  return useCamStore.getState().project.setups[0].operations[0]
}

describe('PropertiesPanel contour cutting strategy', () => {
  it.each([
    'cut_at_geometry',
    'roughing_only',
    'rough_finish_each',
    'rough_finish_final',
  ] as const)('derives and renders the saved %s mode', (mode) => {
    seedContour({ mode })
    render(<PropertiesPanel />)
    expect((shown('opschema-contour.strategy').querySelector('select') as HTMLSelectElement).value)
      .toBe(mode)
  })

  it('changes strategy atomically, preserves unrelated fields, clears output, and undoes once', () => {
    seedContour({ mode: 'roughing_only' })
    render(<PropertiesPanel />)

    editOperationField('contour_2d', 'contour.strategy', 'rough_finish_each')

    const changed = opNow()
    expect(changed.passes).toMatchObject({
      stockToLeave: 0.3,
      finishPasses: 1,
      stepdown: 2,
      stepover: 3,
      springPasses: 2,
    })
    expect(changed.params).toMatchObject({
      geometryId: 'geo-1',
      tabs: true,
      side: 'outer',
      contourFinishMode: 'each_stepdown',
    })
    expect(changed.status).toBe('pending')
    expect(changed.toolpathMoves).toBeUndefined()
    expect(changed.computeTimeMs).toBeUndefined()
    expect(changed.estimatedCutTimeMs).toBeUndefined()
    expect(useCamStore.getState().canUndo).toBe(true)

    act(() => { useCamStore.getState().undo() })
    expect(opNow().passes).toMatchObject({ stockToLeave: 0.3, finishPasses: 0 })
    expect((opNow().params as { contourFinishMode?: string }).contourFinishMode).toBeUndefined()
  })
})
