// @vitest-environment jsdom
// MSH-4: retained Boolean dialog navigation through the New UI part menu.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'
import { typedMock } from '../support/typedMock'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    removeItem: (k: string) => { mem.delete(k) },
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  },
  configurable: true,
})
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: async () => {}, loadCachedStep: async () => null, removeCachedStep: async () => {},
}))

const { PartsSection } = await import('../../ui2/setup/sections')
const { ContextMenuHost } = await import('../../ui2/context-menu/ContextMenuHost')
const { useCamStore } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')
type ImportedGeometry = import('../../types').ImportedGeometry

afterEach(cleanup)

function meshRow(): ImportedGeometry {
  return {
    id: 'm1', name: 'scan', filename: 'scan.stl', type: 'mesh', format: 'stl',
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 }, size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 } },
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
  }
}
function modelRow(): ImportedGeometry {
  return {
    id: 'b1', name: 'Block', filename: 'Block', type: 'model', format: 'model',
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 5, y: 5, z: 5 }, size: { x: 5, y: 5, z: 5 }, center: { x: 2.5, y: 2.5, z: 2.5 } },
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true, modelItemId: 'legacy',
    modelBody: { ref: { bodyId: 'B1', stableIds: [], version: 1 }, display: { positions: [0, 0, 0, 1, 1, 1, 2, 0, 0], normals: [0, 0, 0, 0, 0, 0, 0, 0, 0], indices: [0, 1, 2], edgePositions: [], edgeOffsets: [], bbox: { min: [0, 0, 0], max: [2, 1, 1] }, faceIds: ['a'], triFace: [0] } },
  }
}
function resultRow(): ImportedGeometry {
  return {
    ...meshRow(), id: 'r1', name: 'scan (subtract)',
    approximate: true,
    booleanProvenance: { op: 'difference', sourceMeshId: 'm1', sourceMeshName: 'scan', modelBodyId: 'b1', modelBodyName: 'Block', triangleCount: 24, volumeMm3: 875, curvedFaceCount: 2 },
  }
}

beforeEach(() => {
  act(() => {
    useCamStore.getState().newProject()
    useCamStore.setState({ activeModal: null, workspace: 'cam', brepImportError: null, booleanMeshMeshGeoId: null, booleanMeshEditResultId: null } as never)
    useUiPrefs.setState({
      treeStockExpanded: true, treeGeometryExpanded: true, treeSetupsExpanded: true,
      collapsedPartIds: [], collapsedFolderIds: [], collapsedNestIds: [],
      expandedSeedIds: [], expandedSetupIds: [], expandedStockIds: [],
    } as never)
  })
})

function seed(rows: ImportedGeometry[]) {
  act(() => { useCamStore.setState((s) => ({ project: { ...s.project, geometry: rows } })) })
}

// Owner 2026-10-31 / ADR-0040: inline Boolean and Properties buttons were removed.
// The same predicates and dialog state remain on the production part menu.
function menu(id: string) {
  render(<><PartsSection /><ContextMenuHost /></>)
  fireEvent.contextMenu(screen.getByTestId(`browser-row-part:${id}`))
}

describe('Boolean navigation from the New UI part menu', () => {
  it('a mesh with a model body opens the picker preselected', () => {
    seed([meshRow(), modelRow()])
    menu('m1')
    fireEvent.click(screen.getByRole('menuitem', { name: /Boolean with model body/ }))
    expect(useCamStore.getState().activeModal).toBe('boolean-mesh')
    expect(useCamStore.getState().booleanMeshMeshGeoId).toBe('m1')
  })
  it('a result reopens the picker for that result', () => {
    seed([resultRow(), modelRow()])
    menu('r1')
    fireEvent.click(screen.getByRole('menuitem', { name: /Edit boolean/ }))
    expect(useCamStore.getState().activeModal).toBe('boolean-mesh')
    expect(useCamStore.getState().booleanMeshEditResultId).toBe('r1')
  })
  it('a plain mesh with no model body offers neither Boolean action', () => {
    seed([meshRow()])
    menu('m1')
    expect(screen.queryByRole('menuitem', { name: /Boolean with model body/ })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: /Edit boolean/ })).toBeNull()
  })
})
