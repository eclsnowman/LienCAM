// @vitest-environment jsdom
// The New UI Parts Browser wraps imported STEP and STL through Edit part.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react'
import { typedMock } from '../support/typedMock'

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

const cache = new Map<string, ArrayBuffer>()
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: async (id: string, buf: ArrayBuffer) => { cache.set(id, buf) },
  loadCachedStep: async (id: string) => cache.get(id) ?? null,
  removeCachedStep: async (id: string) => { cache.delete(id) },
}))

const { PartsSection } = await import('../../ui2/setup/sections')
const { ContextMenuHost } = await import('../../ui2/context-menu/ContextMenuHost')
const DesignTree = () => <><PartsSection /><ContextMenuHost /></>
const { useCamStore } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')
type ImportedGeometry = import('../../types').ImportedGeometry

afterEach(cleanup)
const st = () => useCamStore.getState()

beforeEach(() => {
  cache.clear()
  cache.set('gStep', new Uint8Array([1, 2, 3]).buffer)
  act(() => {
    useCamStore.getState().newProject()
    useCamStore.setState({ activeModal: null, workspace: 'cam', brepImportError: null })
    useUiPrefs.setState({
      treeStockExpanded: true, treeGeometryExpanded: true, treeSetupsExpanded: true,
      collapsedPartIds: [], collapsedFolderIds: [], collapsedNestIds: [],
      expandedSeedIds: [], expandedSetupIds: [], expandedStockIds: [],
    })
  })
})

function stepGeo(over: Partial<ImportedGeometry> = {}): ImportedGeometry {
  return {
    id: 'gStep', name: 'Bracket', filename: 'bracket.step', type: 'brep', format: 'step',
    boundingBox: {
      min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 5 },
      size: { x: 10, y: 10, z: 5 }, center: { x: 5, y: 5, z: 2.5 },
    },
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true, solidCount: 1,
    ...over,
  }
}

function seed(row: ImportedGeometry) {
  act(() => { useCamStore.setState((s) => ({ project: { ...s.project, geometry: [row] } })) })
}

describe('GEO-UNIFY Stage 4: context-menu "Edit part" on a STEP row', () => {
  it('right-click opens a menu whose item is Edit part; clicking it wraps + opens the Model workspace', async () => {
    seed(stepGeo())
    render(<DesignTree />)

    fireEvent.contextMenu(screen.getByTestId('browser-row-part:gStep'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit part' }))

    await waitFor(() => expect(st().workspace).toBe('part'))
    const itemId = st().activeModelItemId!
    expect(itemId).toBeTruthy()
    expect(st().project.geometry.find((g) => g.id === 'gStep')?.pendingModelItemId).toBe(itemId)
  })

  it('an STL row menu ALSO shows Edit part (stage 4: mesh converts)', () => {
    seed(stepGeo({ format: 'stl', filename: 'x.stl', type: 'mesh' }))
    render(<DesignTree />)

    fireEvent.contextMenu(screen.getByTestId('browser-row-part:gStep'))
    expect(screen.getByRole('menuitem', { name: 'Edit part' })).not.toBeNull()
  })
})

describe('GEO-UNIFY Stage 4: inline "Edit part" button', () => {
  it('a wrappable STEP row shows the inline button; clicking it wraps + opens the Model workspace', async () => {
    seed(stepGeo())
    render(<DesignTree />)

    const btn = screen.getByTestId('browser-action-edit-part-part:gStep')
    expect(btn.tagName).toBe('BUTTON')
    fireEvent.click(btn)

    await waitFor(() => expect(st().workspace).toBe('part'))
    expect(st().activeModelItemId).toBeTruthy()
  })

  it('an STL row ALSO shows the inline Edit part button (stage 4)', () => {
    seed(stepGeo({ format: 'stl', filename: 'x.stl', type: 'mesh' }))
    render(<DesignTree />)
    expect(screen.getByTestId('browser-action-edit-part-part:gStep').tagName).toBe('BUTTON')
  })

  it('a nest seed STEP copy has NO inline Edit part button', () => {
    seed(stepGeo({ ownerNestId: 'nest-1' }))
    render(<DesignTree />)
    // A nest seed is suppressed from the standalone tree anyway, but the
    // predicate also excludes it -- assert the affordance is absent.
    expect(screen.queryByTestId('browser-action-edit-part-part:gStep')).toBeNull()
  })
})
