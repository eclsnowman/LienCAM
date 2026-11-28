// @vitest-environment jsdom
// Imported-layer provenance, Edit part and rename on the New UI Browser.
// Owner 2026-10-31 / ADR-0040: retire Classic-only double-click semantics.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'

// In-memory localStorage shim BEFORE importing the store (zustand persist).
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

const { PartsSection: DesignTree } = await import('../../ui2/setup/sections')
const { ContextMenuHost } = await import('../../ui2/context-menu/ContextMenuHost')
const { design } = await import('../../ui2/context-menu/editPart')
const { browserFrame } = await import('../../ui2/browser/frameState')
const { useCamStore } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')

afterEach(() => { cleanup(); vi.restoreAllMocks() })

const st = () => useCamStore.getState()

beforeEach(() => {
  act(() => {
    useCamStore.getState().newProject()
    browserFrame.reset()
    useCamStore.setState({ activeModal: null })
    useUiPrefs.setState({
      treeStockExpanded: true, treeGeometryExpanded: true, treeSetupsExpanded: true,
      collapsedPartIds: [], collapsedFolderIds: [], collapsedNestIds: [],
      expandedSeedIds: [], expandedSetupIds: [], expandedStockIds: [],
    })
  })
})

function seedSketchEditableLayer() {
  act(() => {
    st().addGeometry({
      id: 'g1', name: 'PartOne', filename: 'p.dxf', type: 'curves_2d', format: 'dxf',
      boundingBox: {
        min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 0 },
        size: { x: 10, y: 10, z: 0 }, center: { x: 5, y: 5, z: 0 },
      },
      position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
      layers2d: [{ id: 'lyr1', name: 'Outline', color: '#ff0000', visible: true }],
      loops: [{ id: 'lp1', layerId: 'lyr1', closed: true, type: 'contour', area: 50,
        points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] }],
    })
  })
}

const show = () => render(<><DesignTree /><ContextMenuHost /></>)
const row = () => screen.getByTestId('browser-row-layer:g1:lyr1')
const partMeta = () => screen.getByTestId('browser-row-part:g1')

describe('IMPORT-PROVENANCE-MARK: geometry row badge', () => {
  it('renders the shared neutral badge only for an edited import-origin layer', () => {
    seedSketchEditableLayer()
    show()

    expect(partMeta().textContent).not.toContain('Edited')

    act(() => {
      useCamStore.setState((s) => ({
        project: {
          ...s.project,
          geometry: s.project.geometry.map((geo) => geo.id === 'g1'
            ? {
                ...geo,
                layers2d: geo.layers2d?.map((layer) => ({
                  ...layer,
                  sourceEdited: true as const,
                })),
              }
            : geo),
        },
      }))
    })
    expect(partMeta().textContent).not.toContain('Edited')

    act(() => {
      useCamStore.setState((s) => ({
        project: {
          ...s.project,
          geometry: s.project.geometry.map((geo) => geo.id === 'g1'
            ? {
                ...geo,
                layers2d: geo.layers2d?.map((layer) => ({
                  ...layer,
                  sourceOrigin: 'import' as const,
                })),
              }
            : geo),
        },
      }))
    })

    expect(partMeta().textContent).toContain('Edited')
  })
})

// Owner 2026-10-31 / ADR-0040: the old row/name double-click split was
// Classic-only. Editing a layer now uses the one Edit part action.
describe('New UI layer actions', () => {
  it('opens the owning part from the layer context menu', () => {
    seedSketchEditableLayer()
    const edit = vi.spyOn(design, 'editPart').mockImplementation(() => {})
    show()
    fireEvent.contextMenu(row())
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit part' }))
    expect(edit).toHaveBeenCalledExactlyOnceWith({ partId: 'g1', partKind: 'geometry' })
  })
  it('renames the layer through its live menu and inline field', () => {
    seedSketchEditableLayer()
    show()
    fireEvent.contextMenu(row())
    fireEvent.click(screen.getByRole('menuitem', { name: /Rename layer/ }))
    const field = screen.getByTestId('browser-rename').querySelector('input')!
    fireEvent.change(field, { target: { value: 'New outline' } })
    fireEvent.submit(field.closest('form')!)
    expect(st().project.geometry[0].layers2d![0].name).toBe('New outline')
  })
})
