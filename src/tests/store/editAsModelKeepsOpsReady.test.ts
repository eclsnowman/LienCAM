// WO-3334: "Edit as model" on an imported STEP must NOT amber the operations
// already cut from that part. The first regen ADOPTS the wrapped STEP row as the
// item's first body (id preserved, format flips to 'model'); the reconcile reports
// that body under `added`, and the sync used to feed `added` straight into the
// touched-body set, so markModelBodyBoundOpsOutdated ambered every op bound to the
// row although nothing about the part changed. An adopted body is not touched.
//
// A REAL reshape of the adopted body afterwards must still amber the op.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { ModelBodyDisplay, Operation } from '../../types'
import { typedMock } from '../support/typedMock'

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}), loadCachedSTL: vi.fn(async () => null), removeCachedSTL: vi.fn(async () => {}),
}))
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: vi.fn(async () => {}), loadCachedStep: vi.fn(async () => null), removeCachedStep: vi.fn(async () => {}),
}))

import { installFakeIndexedDB, type FakeIndexedDBHandle } from '../helpers/fakeIndexedDB'

const { useCamStore } = await import('../../store')
const { resetDocumentHolder } = await import('../../doc/documentHolder')

const ITEM = 'item-edit-as-model'
const STEP_ROW_ID = 'geo-step-1'

function display(min: [number, number, number], max: [number, number, number]): ModelBodyDisplay {
  return {
    positions: [], normals: [], indices: [], edgePositions: [], edgeOffsets: [],
    bbox: { min, max },
  }
}

function syncBody(version: number, top: number): void {
  useCamStore.getState().syncModelBodies({
    modelItemId: ITEM,
    live: [{ bodyId: 'BODY-1', name: 'Plate' }],
    derived: [{
      bodyId: 'BODY-1', version, stableIds: ['BODY-1:F0'],
      display: display([-20, -15, 0], [20, 15, top]),
    }],
  })
}

let idb: FakeIndexedDBHandle
beforeEach(() => {
  resetDocumentHolder()
  idb = installFakeIndexedDB()
  vi.clearAllMocks()
  useCamStore.getState().newProject()
})
afterEach(() => { idb.restore() })

/** An imported STEP row wrapped for "Edit as model" (pending adoption) with a
 *  ready contour operation cut from it. */
function seedWrappedStepWithReadyOp(): void {
  const s = useCamStore.getState()
  const op = {
    id: 'op-contour-1', name: 'Contour', type: 'contour_2d', enabled: true, status: 'ready',
    toolId: s.toolLibrary[0]?.id ?? 'tool-1', geometrySelections: [],
    heights: {
      clearanceHeight: 15, clearanceHeightMode: 'absolute',
      retractHeight: 5, feedHeight: 2, topHeight: 0, topHeightMode: 'absolute',
      bottomHeight: -5, bottomHeightMode: 'absolute',
    },
    passes: { stepdown: 2, stepover: 1, stockToLeave: 0, finishPasses: 0, springPasses: 0 },
    linking: {
      entryType: 'plunge', rampAngle: 0, rampLength: 0, leadInRadius: 0, leadOutRadius: 0,

    },
    params: { geometryId: STEP_ROW_ID, loopIds: [] },
    toolpathMoves: [{ type: 'rapid', x: 0, y: 0, z: 10, role: 'rapid' }],
  } as unknown as Operation
  useCamStore.setState((st) => ({
    project: {
      ...st.project,
      modelItems: [{ id: ITEM, name: 'Plate' }],
      geometry: [...st.project.geometry, {
        id: STEP_ROW_ID, name: 'Plate', filename: 'plate.step', type: 'brep', format: 'step',
        boundingBox: {
          min: { x: -20, y: -15, z: 0 }, max: { x: 20, y: 15, z: 10 },
          size: { x: 40, y: 30, z: 10 }, center: { x: 0, y: 0, z: 5 },
        },
        position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
        pendingModelItemId: ITEM,
      } as never],
      setups: [{
        id: 'setup-1', name: 'Setup 1', operations: [op],
        wcs: {
          id: 'wcs-1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
          xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
        },
        stock: null, notes: '',
      } as never],
      activeSetupId: 'setup-1',
    },
  }))
}

function contourOp(): Operation | undefined {
  for (const s of useCamStore.getState().project.setups) {
    const op = s.operations.find((o) => o.id === 'op-contour-1')
    if (op) return op
  }
  return undefined
}

describe('WO-3334: Edit as model keeps already-cut operations ready', () => {
  it('first regen adopts the STEP row and leaves its operation ready', () => {
    seedWrappedStepWithReadyOp()
    expect(contourOp()?.status).toBe('ready')

    syncBody(1, 10)

    // The row was adopted in place (same id, now a model row)...
    const row = useCamStore.getState().project.geometry.find((g) => g.id === STEP_ROW_ID)
    expect(row?.format).toBe('model')
    // ...and nothing about the part changed, so the op must stay ready.
    expect(contourOp()?.status).toBe('ready')
    expect(contourOp()?.modelReferenceNote).toBeUndefined()
  })

  it('a real reshape after the adoption still ambers the operation', () => {
    seedWrappedStepWithReadyOp()
    syncBody(1, 10)
    expect(contourOp()?.status).toBe('ready')

    syncBody(2, 14) // taller -> reshaped
    expect(contourOp()?.status).toBe('outdated')
    expect(contourOp()?.modelReferenceNote).toMatch(/modeled part this operation cuts changed/i)
  })

  it('removing the adopted body still ambers the operation', () => {
    seedWrappedStepWithReadyOp()
    syncBody(1, 10)
    useCamStore.getState().syncModelBodies({ modelItemId: ITEM, live: [], derived: [] })
    expect(contourOp()?.status).toBe('outdated')
  })
})
