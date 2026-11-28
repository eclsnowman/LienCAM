// @vitest-environment jsdom
// Model row protections and stale tracked sections on the production New UI Parts tree.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react'
import type { ImportedGeometry, ModelBodyDisplay } from '../../types'
import { typedMock } from '../support/typedMock'

// jsdom's localStorage is broken under vitest's node launch flags and the store
// persists on every set(); install the in-memory shim BEFORE importing the store
// (same scaffolding as DesignTreeAutoStock.smoke.test.tsx).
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

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}), loadCachedSTL: vi.fn(async () => null), removeCachedSTL: vi.fn(async () => {}),
}))
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: vi.fn(async () => {}), loadCachedStep: vi.fn(async () => null), removeCachedStep: vi.fn(async () => {}),
}))
vi.mock('../../lib/geometry2dCache', () => typedMock<typeof import('../../lib/geometry2dCache')>({
  cache2DGeometry: vi.fn(async () => {}), load2DGeometry: vi.fn(async () => null), remove2DGeometry: vi.fn(async () => {}),
}))
// The display cache is INCIDENTAL here (this file tests DesignTree's rows and
// confirms, not the cache), so it is mocked alongside the other three IDB caches
// above. INT-17A-R2 C2: kept in step with the real project-scoped signatures -
// a mock whose shape has drifted from the module is a test that passes on code
// that would not run. The cache's own behaviour is covered against the REAL
// module in src/tests/store/int17aR2Boundary.test.ts.
const displayStore = new Map<string, ModelBodyDisplay>()
const mockKey = (projectId: string, geometryId: string) => `${projectId}::${geometryId}`
vi.mock('../../lib/modelBodyDisplayCache', () => typedMock<typeof import('../../lib/modelBodyDisplayCache')>({
  cacheModelBodyDisplay: vi.fn(async (
    scope: { projectId: string; geometryId: string }, d: ModelBodyDisplay,
  ) => { displayStore.set(mockKey(scope.projectId, scope.geometryId), d) }),
  loadCachedModelBodyDisplay: vi.fn(async (scope: { projectId: string; geometryId: string }) =>
    displayStore.get(mockKey(scope.projectId, scope.geometryId)) ?? null),
  removeCachedModelBodyDisplay: vi.fn(async (projectId: string, geometryId: string) => {
    displayStore.delete(mockKey(projectId, geometryId))
  }),
  pruneModelBodyDisplayCache: vi.fn(async () => {}),
}))

const { PartsSection: DesignTree } = await import('../../ui2/setup/sections')
const { ContextMenuHost } = await import('../../ui2/context-menu/ContextMenuHost')
const { browserFrame } = await import('../../ui2/browser/frameState')
await import('../../ui2/registry')
const { useCamStore } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')

const display: ModelBodyDisplay = {
  positions: [0, 0, 0, 1, 0, 0, 1, 1, 0], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
  indices: [0, 1, 2], edgePositions: [0, 0, 0, 1, 0, 0], edgeOffsets: [0, 2],
  bbox: { min: [0, 0, 0], max: [1, 1, 0] },
}

const bbox = {
  min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 5 },
  size: { x: 10, y: 10, z: 5 }, center: { x: 5, y: 5, z: 2.5 },
}
const dxfGeo = (id: string, folderId?: string): ImportedGeometry => ({
  id, name: `Part ${id}`, filename: `${id}.dxf`, type: 'curves_2d', format: 'dxf',
  boundingBox: bbox, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  loaded: true, folderId,
  loops: [{ id: `${id}-l`, layerId: `${id}-lay`, type: 'contour', area: 0.5,
            points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], closed: true }],
  layers2d: [{ id: `${id}-lay`, name: 'Layer', visible: true, color: '#fff' }],
} as ImportedGeometry)

afterEach(cleanup)
beforeEach(() => {
  browserFrame.setAllOpen(true)
  displayStore.clear()
  vi.clearAllMocks()
  act(() => {
    useCamStore.getState().newProject()
    useUiPrefs.setState({
      treeGeometryExpanded: true,
      collapsedPartIds: [],
      expandedDerivedGeoIds: [],
    })
  })
})

/** Seed one modeled body through the REAL sync action (never a hand-built row),
 *  so the entry under test is exactly what the Model tab produces. */
function seedModelBody(name = 'Extrude F1'): string {
  act(() => {
    useCamStore.getState().syncModelBodies({
      live: [{ bodyId: 'F1', name }],
      derived: [{ bodyId: 'F1', version: 1, stableIds: ['F1:F0'], display }],
    })
  })
  return useCamStore.getState().project.geometry.find((g) => g.format === 'model')!.id
}

describe('SECTION-STALENESS-MARK: DesignTree warning badge', () => {
  it('renders the shared warning badge only for a stale tracked section', () => {
    const modelId = seedModelBody()
    act(() => {
      useCamStore.setState((s) => ({
        project: {
          ...s.project,
          geometry: s.project.geometry.map((geo) => geo.id === modelId
            ? {
                ...geo,
                layers2d: [{
                  id: 'section-1',
                  name: 'Section z=0',
                  color: '#ff8c00',
                  visible: true,
                  derived: true,
                  sectionSource: {
                    bodyId: 'F1',
                    geometryFingerprint: 'mbf1:original',
                  },
                  sectionStale: false,
                }],
                loops: [{
                  id: 'section-loop-1',
                  layerId: 'section-1',
                  closed: true,
                  type: 'contour',
                  area: 0.5,
                  points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }],
                }],
              }
            : geo),
        },
      }))
      useUiPrefs.setState({ expandedDerivedGeoIds: [modelId] })
    })

    render(<><DesignTree /><ContextMenuHost /></>)
    expect(screen.getByTestId(`browser-row-layer:${modelId}:section-1`).textContent).not.toContain('Stale')

    act(() => {
      useCamStore.setState((s) => ({
        project: {
          ...s.project,
          geometry: s.project.geometry.map((geo) => geo.id === modelId
            ? {
                ...geo,
                layers2d: geo.layers2d?.map((layer) => ({
                  ...layer,
                  sectionStale: true,
                })),
              }
            : geo),
        },
      }))
    })

    const row = screen.getByTestId(`browser-row-layer:${modelId}:section-1`)
    expect(row.textContent).toContain('Stale')
  })
})

describe('New UI model body row protections', () => {
  it('lists a modeled body and keeps visibility interactive while omitting independent duplicate/remove', () => {
    const id = seedModelBody()
    render(<><DesignTree /><ContextMenuHost /></>)
    expect(screen.getByTestId(`browser-row-part:${id}`).textContent).toContain('Extrude F1')
    fireEvent.click(screen.getByTestId(`browser-action-visible-part:${id}`))
    expect(useCamStore.getState().project.geometry.find(g => g.id === id)?.hidden).toBe(true)
    fireEvent.click(screen.getByTestId(`browser-menu-part:${id}`))
    expect(screen.getByRole('menu')).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Duplicate' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Remove' })).toBeNull()
  })
})

describe('New UI folder removal around a modeled body', () => {
  it.each([true, false])('removes ordinary parts and preserves model bodies, with Undo (model present: %s)', async model => {
    const id = model ? seedModelBody() : null
    let folder = ''
    act(() => {
      folder = useCamStore.getState().addGeometryFolder('Parts')
      useCamStore.setState(s => ({ project: { ...s.project, geometry: [...s.project.geometry, dxfGeo('a', folder)] } }))
      if (id) useCamStore.getState().setGeometryFolderId(id, folder)
    })
    render(<><DesignTree /><ContextMenuHost /></>)
    fireEvent.contextMenu(screen.getByTestId(`browser-row-folder:${folder}`))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }))
    await waitFor(() => expect(useCamStore.getState().confirmDialog).not.toBeNull())
    await act(async () => useCamStore.getState().resolveConfirm(true))
    await waitFor(() => expect(useCamStore.getState().project.geometry.some(g => g.id === 'a')).toBe(false))
    if (id) expect(useCamStore.getState().project.geometry.find(g => g.id === id)?.folderId ?? null).toBeNull()
    act(() => useCamStore.getState().undo())
    expect(useCamStore.getState().project.geometry.find(g => g.id === 'a')?.folderId).toBe(folder)
    if (id) expect(useCamStore.getState().project.geometry.find(g => g.id === id)?.folderId).toBe(folder)
  })
})
