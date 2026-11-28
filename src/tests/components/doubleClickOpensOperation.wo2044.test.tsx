// @vitest-environment jsdom
// Owner 2026-10-31 / ADR-0040: operation selection edits through the New UI
// card; its context menu still opens the full editor and inline Rename.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (key: string) => mem.get(key) ?? null,
  key: (index: number) => Array.from(mem.keys())[index] ?? null,
  removeItem: (key: string) => { mem.delete(key) },
  setItem: (key: string, value: string) => { mem.set(key, String(value)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

const { OperationsSection } = await import('../../ui2/toolpath/OperationsSection')
const { OperationPropertiesCard } = await import('../../ui2/operation-card/OperationCard')
const { ContextMenuHost } = await import('../../ui2/context-menu/ContextMenuHost')
const { browserFrame } = await import('../../ui2/browser/frameState')
function DesignTree() { return <><OperationsSection /><OperationPropertiesCard /><ContextMenuHost /></> }
const { useCamStore } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')
type Operation = import('../../types').Operation
type Setup = import('../../types').Setup

const st = () => useCamStore.getState()

function makeOperation(id: string, name: string, folderId?: string): Operation {
  return {
    id, name, type: 'contour_2d', enabled: true, status: 'pending', toolId: 'tool-1',
    geometrySelections: [], heights: {}, passes: {}, linking: {}, params: {},
    ...(folderId ? { folderId } : {}),
  } as unknown as Operation
}

function seedDesignTree({ foldered = false }: { foldered?: boolean } = {}) {
  const folderId = foldered ? 'folder-1' : undefined
  act(() => {
    useCamStore.setState((state) => ({
      workspace: 'cam',
      viewer: { ...state.viewer, mode: 'toolpath' },
      activeModal: null,
      editingOpPayload: null,
      project: {
        ...state.project,
        geometry: [{
          id: 'geo-1', name: 'Plate', filename: 'plate.dxf', type: 'curves_2d', format: 'dxf',
          boundingBox: {
            min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 0 },
            size: { x: 10, y: 10, z: 0 }, center: { x: 5, y: 5, z: 0 },
          },
          position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
        }],
        setups: [{
          id: 'setup-1', name: 'Top Setup',
          wcs: {
            id: 'wcs-1', label: 'G54', fixtureOffset: 54,
            origin: { x: 0, y: 0, z: 0 },
            xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
          },
          operations: [makeOperation('op-1', foldered ? 'Folder Contour' : 'Root Contour', folderId)],
          operationFolders: foldered ? [{ id: folderId!, name: 'Finishing', parentId: null }] : [],
          notes: '',
        } as unknown as Setup],
        activeSetupId: 'setup-1',
        activeOperationId: null,
      },
    }))
    useUiPrefs.setState({
      treeGeometryExpanded: true,
      treeSetupsExpanded: true,
      expandedSetupIds: ['setup-1'],
      collapsedOperationFolderIds: [],
    })
  })
}

afterEach(cleanup)

beforeEach(() => {
  mem.clear()
  act(() => {
    browserFrame.reset()
    browserFrame.setAllOpen(true)
    st().newProject()
    useUiPrefs.setState({
      expandedSetupIds: [],
      collapsedOperationFolderIds: [],
      collapsedFolderIds: [],
      collapsedNestIds: [],
    })
  })
})

// Owner 2026-10-31 / ADR-0040: New UI selects an operation into its card
// with one click. Edit operation and Rename live in its shared context menu;
// Classic's double-click-to-modal and setup/geometry double-click-rename pins retire.
describe('WO-2044 New UI operation editing routes', () => {
  it.each([false, true])('a root or foldered operation (foldered=%s) selects its live card', foldered => {
    seedDesignTree({ foldered })
    render(<DesignTree />)
    fireEvent.click(screen.getByTestId('ui2-op-op-1'))
    expect(st().project.activeSetupId).toBe('setup-1')
    expect(st().project.activeOperationId).toBe('op-1')
    expect(screen.getByTestId('operation-card').getAttribute('data-mode')).toBe('edit')
    expect(st().activeModal).toBeNull()
  })

  it.each([false, true])('Edit operation reaches the editor for root or foldered rows (foldered=%s)', foldered => {
    seedDesignTree({ foldered })
    render(<DesignTree />)
    fireEvent.contextMenu(screen.getByTestId('ui2-op-op-1'))
    fireEvent.click(screen.getByRole('menuitem', { name: /^Edit operation/ }))
    expect(st().activeModal).toBe('edit-operation')
    expect(st().editingOpPayload).toEqual({ setupId: 'setup-1', opId: 'op-1' })
  })

  it('the context menu renames the operation without opening its editor', () => {
    seedDesignTree()
    render(<DesignTree />)
    fireEvent.contextMenu(screen.getByTestId('ui2-op-op-1'))
    fireEvent.click(screen.getByRole('menuitem', { name: /^Rename/ }))
    const input = screen.getByTestId('ui2-op-name-op-1').querySelector('input')!
    expect(input.value).toBe('Root Contour')
    fireEvent.change(input, { target: { value: 'Renamed contour' } })
    fireEvent.click(screen.getByTestId('ui2-op-rename-ok-op-1'))
    expect(st().project.setups[0].operations[0].name).toBe('Renamed contour')
    expect(st().activeModal).toBeNull()
  })

  it('the suppression action keeps the operation selected without opening a modal', () => {
    seedDesignTree()
    render(<DesignTree />)
    fireEvent.click(screen.getByTestId('ui2-op-suppress-op-1'))
    expect(st().project.setups[0].operations[0].enabled).toBe(false)
    expect(st().project.activeOperationId).toBe('op-1')
    expect(st().activeModal).toBeNull()
  })
})
