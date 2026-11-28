// @vitest-environment jsdom
//
// GEO-UNIFY Stage 2 (placeholder folder membership + drag parity,
// coordination/reports/GEO-UNIFY.plan.md sec 1.4): an empty-model placeholder
// row (Stage 1) becomes drag/drop-eligible into geometry folders, the same
// handler shape a real geometry row already uses. Once the item gains its
// first body row, that row inherits the item's own folderId ONCE so the
// model does not silently reappear at the tree root. Folder delete extends
// its existing "kept and re-parented to root" mercy to a placeholder whose
// item points at the deleted folder.
//
// Harness copied from DesignTreeGeoUnify.stage1.test.tsx.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'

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
const { browserFrame } = await import('../../ui2/browser/frameState')
const { useCamStore } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')
afterEach(cleanup)

const st = () => useCamStore.getState()

// New UI drag/drop carries the row id in DataTransfer; preserve it across events.
function dataTransferStub() {
  const data = new Map<string, string>()
  return { effectAllowed: '', dropEffect: '', get types() { return [...data.keys()] }, setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? '' }
}

beforeEach(() => {
  act(() => {
    browserFrame.reset()
    useCamStore.getState().newProject()
    useCamStore.setState({ activeModal: null })
    useUiPrefs.setState({
      treeStockExpanded: true, treeGeometryExpanded: true, treeSetupsExpanded: true,
      collapsedPartIds: [], collapsedFolderIds: [], collapsedNestIds: [],
      expandedSeedIds: [], expandedSetupIds: [], expandedStockIds: [],
    })
  })
})

describe('GEO-UNIFY Stage 2: dragging a placeholder row into a folder', () => {
  it('drag placeholder -> drop on folder row moves it under the folder and persists folderId', () => {
    let folderId = ''
    act(() => {
      folderId = useCamStore.getState().addGeometryFolder('Brackets')
      useCamStore.setState((s) => ({
        project: { ...s.project, modelItems: [{ id: 'item-a', name: 'Item A' }] },
      }))
    })
    const { container } = render(<DesignTree />)

    const placeholderRow = screen.getByTestId('browser-row-model-item:item-a')
    const folderRow = container.querySelector('[data-testid^="browser-row-folder:"]') as HTMLElement
    expect(folderRow).toBeTruthy()

    const dataTransfer = dataTransferStub()
    fireEvent.dragStart(placeholderRow, { dataTransfer })
    fireEvent.dragOver(folderRow, { dataTransfer })
    fireEvent.drop(folderRow, { dataTransfer })

    expect(st().project.modelItems?.find((m) => m.id === 'item-a')?.folderId).toBe(folderId)

    // Re-render: the placeholder now lives inside the folder's own contents,
    // not at the tree root (the folder's collapse state defaults expanded).
    const folderBlock = container.querySelector('[data-testid^="browser-node-folder:"]')!
    expect(folderBlock.querySelector('[data-testid="browser-row-model-item:item-a"]')).toBeTruthy()
  })

  it('is a no-op (no history) when the folder is unchanged (mirrors setGeometryFolderId)', () => {
    act(() => {
      useCamStore.setState((s) => ({
        project: { ...s.project, modelItems: [{ id: 'item-a', name: 'Item A' }] },
      }))
    })
    const before = st().projectHistory.length
    render(<DesignTree />)
    const placeholderRow = screen.getByTestId('browser-row-model-item:item-a')

    const dataTransfer = dataTransferStub()
    fireEvent.dragStart(placeholderRow, { dataTransfer })
    // Drop back to the root drop zone — item is already at the root (undefined).
    const rootZone = screen.getByTestId('browser-drop-parts') as HTMLElement
    fireEvent.drop(rootZone, { dataTransfer })

    expect(st().projectHistory.length).toBe(before)
  })

  it('a placeholder dragged into a folder can be dragged back out to the root', () => {
    let folderId = ''
    act(() => {
      folderId = useCamStore.getState().addGeometryFolder('Brackets')
      useCamStore.setState((s) => ({
        project: {
          ...s.project,
          modelItems: [{ id: 'item-a', name: 'Item A', folderId }],
        },
      }))
    })
    render(<DesignTree />)
    const placeholderRow = screen.getByTestId('browser-row-model-item:item-a')

    const dataTransfer = dataTransferStub()
    fireEvent.dragStart(placeholderRow, { dataTransfer })
    const rootZone = screen.getByTestId('browser-drop-parts') as HTMLElement
    fireEvent.drop(rootZone, { dataTransfer })

    expect(st().project.modelItems?.find((m) => m.id === 'item-a')?.folderId).toBeNull()
  })
})

describe('GEO-UNIFY Stage 2: first body row inherits the placeholder\'s folder', () => {
  it('once the item gains its first body row (via syncModelBodies), the new row seeds folderId from the item', () => {
    let folderId = ''
    act(() => {
      folderId = useCamStore.getState().addGeometryFolder('Brackets')
      useCamStore.setState((s) => ({
        project: { ...s.project, modelItems: [{ id: 'item-a', name: 'Item A', folderId }] },
      }))
    })
    act(() => {
      useCamStore.getState().syncModelBodies({
        modelItemId: 'item-a',
        live: [{ bodyId: 'b1', name: 'Bracket' }],
        derived: [{
          bodyId: 'b1', version: 1, stableIds: ['b1:F0'],
          display: {
            positions: [0, 0, 0, 1, 0, 0, 1, 1, 0], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
            indices: [0, 1, 2], edgePositions: [], edgeOffsets: [0],
            bbox: { min: [0, 0, 0], max: [1, 1, 1] },
          },
        }],
      })
    })

    const modelRow = st().project.geometry.find((g) => g.format === 'model')!
    expect(modelRow.folderId).toBe(folderId)
  })

  it('a LATER regen never overwrites the row\'s own folderId once the user has moved it', () => {
    let folderId = ''
    let otherFolderId = ''
    act(() => {
      folderId = useCamStore.getState().addGeometryFolder('Brackets')
      otherFolderId = useCamStore.getState().addGeometryFolder('Gussets')
      useCamStore.setState((s) => ({
        project: { ...s.project, modelItems: [{ id: 'item-a', name: 'Item A', folderId }] },
      }))
    })
    const syncOnce = () => useCamStore.getState().syncModelBodies({
      modelItemId: 'item-a',
      live: [{ bodyId: 'b1', name: 'Bracket' }],
      derived: [{
        bodyId: 'b1', version: 1, stableIds: ['b1:F0'],
        display: {
          positions: [0, 0, 0, 1, 0, 0, 1, 1, 0], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
          indices: [0, 1, 2], edgePositions: [], edgeOffsets: [0],
          bbox: { min: [0, 0, 0], max: [1, 1, 1] },
        },
      }],
    })
    act(() => { syncOnce() })
    const geoId = st().project.geometry.find((g) => g.format === 'model')!.id

    act(() => { useCamStore.getState().setGeometryFolderId(geoId, otherFolderId) })
    // A later regen (same body, bumped version — simulated by a second sync call).
    act(() => { syncOnce() })

    expect(st().project.geometry.find((g) => g.id === geoId)?.folderId).toBe(otherFolderId)
  })
})

describe('GEO-UNIFY Stage 2: folder delete re-parents an empty placeholder to root', () => {
  it('deleting a folder that owns an empty placeholder clears the item\'s folderId instead of orphaning it', () => {
    let folderId = ''
    act(() => {
      folderId = useCamStore.getState().addGeometryFolder('Doomed')
      useCamStore.setState((s) => ({
        project: { ...s.project, modelItems: [{ id: 'item-a', name: 'Item A', folderId }] },
      }))
    })
    render(<><DesignTree /><ContextMenuHost /></>)
    fireEvent.contextMenu(screen.getByTestId(`browser-row-folder:${folderId}`))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }))

    // The item survives (empty models are never deleted by a folder cascade)
    // and is re-parented to the root, not left pointing at a vanished folder.
    expect(st().project.modelItems).toHaveLength(1)
    expect(st().project.modelItems![0].folderId).toBeNull()
  })
})

describe('GEO-UNIFY Stage 2: types round-trip (store-level, no rendering)', () => {
  it('setModelItemFolderId moves the item into a folder and back to root', () => {
    let folderId = ''
    act(() => {
      folderId = useCamStore.getState().addGeometryFolder('F')
      useCamStore.setState((s) => ({
        project: { ...s.project, modelItems: [{ id: 'item-a', name: 'Item A' }] },
      }))
    })
    useCamStore.getState().setModelItemFolderId('item-a', folderId)
    expect(st().project.modelItems![0].folderId).toBe(folderId)
    useCamStore.getState().setModelItemFolderId('item-a', null)
    expect(st().project.modelItems![0].folderId).toBeNull()
  })
})
