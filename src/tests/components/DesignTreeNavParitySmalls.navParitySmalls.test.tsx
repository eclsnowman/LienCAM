// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react'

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

const { SetupsSection, PartsSection } = await import('../../ui2/setup/sections')
const { OperationsSection } = await import('../../ui2/toolpath/OperationsSection')
const { ContextMenuHost } = await import('../../ui2/context-menu/ContextMenuHost')
const { browserFrame } = await import('../../ui2/browser/frameState')
const { useCamStore } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')
type Setup = import('../../types').Setup
type Operation = import('../../types').Operation

afterEach(cleanup)

const st = () => useCamStore.getState()

beforeEach(() => {
  act(() => {
    useCamStore.getState().newProject()
    useCamStore.setState({
      activeModal: null, editingOpPayload: null, editingSetupId: null, workspace: 'cam',
    })
    useUiPrefs.setState({
      treeStockExpanded: true, treeGeometryExpanded: true, treeSetupsExpanded: true,
      collapsedPartIds: [], collapsedFolderIds: [], collapsedNestIds: [],
      expandedSeedIds: [], expandedSetupIds: ['su1'], expandedStockIds: [],
    })
  })
})

// ── Seed helpers ─────────────────────────────────────────────────────────────

function seedSetupWithOp() {
  act(() => {
    useCamStore.setState((s) => ({
      project: {
        ...s.project,
        setups: [{
          id: 'su1', name: 'Setup A',
          wcs: {
            id: 'w1', label: 'G54', fixtureOffset: 54,
            origin: { x: 0, y: 0, z: 0 },
            xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
          },
          operations: [{
            id: 'op1', name: 'Contour 1', type: 'contour_2d', enabled: true,
            status: 'pending', toolId: 't1', geometrySelections: [],
            heights: {}, passes: {}, linking: {}, params: {},
          } as unknown as Operation],
          notes: '',
        } as unknown as Setup],
        activeSetupId: 'su1',
        activeOperationId: null,
      },
    }))
  })
}

/** Bare Model Item, no CAM geometry dependents — keeps this file's assertions
 *  isolated from the (already-covered) model-origin CAM row's OWN "Edit
 *  model" context-menu item (UI-EDIT-MODEL-FROM-BODY). openModelItem only
 *  requires the item to exist in project.modelItems. */
function seedModelItemRow() {
  act(() => {
    useCamStore.setState((s) => ({
      project: {
        ...s.project,
        modelItems: [{ id: 'item-a', name: 'Item A', documentState: 'empty' }],
      },
    }))
  })
}

// ADR-0040: navigation parity is exercised on the New UI's actual tree and card routes.
function show(kind: 'setup' | 'operation' | 'part') {
  if (kind === 'operation') act(() => useCamStore.setState(s => ({ viewer: { ...s.viewer, mode: 'toolpath' } })))
  const Tree = kind === 'setup' ? SetupsSection : kind === 'operation' ? OperationsSection : PartsSection
  return render(<><Tree /><ContextMenuHost /></>)
}
const menu = (name: string) => fireEvent.click(screen.getByRole('menuitem', { name }))

describe('New UI tree navigation parity', () => {
  beforeEach(() => browserFrame.reset())
  it('the setup menu edits the selected setup', () => {
    seedSetupWithOp()
    show('setup')
    fireEvent.contextMenu(screen.getByTestId('browser-row-setup:su1'))
    menu('Edit setup…')
    expect(st()).toMatchObject({ activeModal: 'edit-setup', editingSetupId: 'su1' })
  })
  it('the Work origin row reaches the same setup editor', () => {
    seedSetupWithOp()
    show('setup')
    fireEvent.click(screen.getByTestId('browser-row-setup-origin:su1'))
    expect(st()).toMatchObject({ activeModal: 'edit-setup', editingSetupId: 'su1' })
  })
  it('the setup pencil renames the setup in place', () => {
    seedSetupWithOp()
    show('setup')
    fireEvent.click(screen.getByTestId('browser-action-rename-setup:su1'))
    const input = screen.getByTestId('browser-rename').querySelector('input')!
    fireEvent.change(input, { target: { value: 'Renamed setup' } })
    fireEvent.submit(input.closest('form')!)
    expect(st().project.setups[0].name).toBe('Renamed setup')
  })
  it('the operation menu opens the operation card for the same operation', () => {
    seedSetupWithOp()
    show('operation')
    fireEvent.contextMenu(screen.getByTestId('ui2-op-op1'))
    menu('Edit operation…')
    expect(st()).toMatchObject({ activeModal: 'edit-operation', editingOpPayload: { setupId: 'su1', opId: 'op1' } })
  })
  it('clicking the operation selects that same operation', () => {
    seedSetupWithOp()
    show('operation')
    fireEvent.click(screen.getByTestId('ui2-op-op1'))
    expect(st().project.activeOperationId).toBe('op1')
    expect(st().project.activeSetupId).toBe('su1')
  })
  it.each(['menu', 'double-click'] as const)('%s opens an empty model item in Design', async route => {
    seedModelItemRow()
    show('part')
    const row = screen.getByTestId('browser-row-model-item:item-a')
    if (route === 'menu') { fireEvent.contextMenu(row); menu('Edit part') }
    else fireEvent.doubleClick(row)
    await waitFor(() => expect(st()).toMatchObject({ workspace: 'part', activeModelItemId: 'item-a' }))
  })
})
