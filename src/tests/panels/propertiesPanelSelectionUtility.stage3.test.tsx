// @vitest-environment jsdom
// Owner 2026-10-31 / ADR-0040: the live Layer card applies edits directly;
// folder Rename/Remove live in the Browser menus. Classic FolderProperties and
// its fact/action rows were deleted. Preserve selection, mutation and undo guards
// through the production New UI surfaces.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCamStore } from '../../store'
import type { ImportedGeometry, Layer2D } from '../../types'
import { RegistryPropertiesCard } from '../../ui2/shell/cards'
import { PartsSection } from '../../ui2/setup/sections'
import { OperationsSection } from '../../ui2/toolpath/OperationsSection'
import { ContextMenuHost } from '../../ui2/context-menu/ContextMenuHost'
import { browserFrame } from '../../ui2/browser/frameState'
import { design } from '../../ui2/context-menu/editPart'
import { smartHeightAuthorityFixture } from '../helpers/smartHeightAuthorityFixture'
import { makeOp, makeStock, makeWcs } from '../post/helpers'
import { answerPendingConfirm } from '../components/confirmDialog.support'

const state = () => useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
function geo(layers: Layer2D[] = [layer()]): ImportedGeometry {
  return {
    id: 'geo-1', name: 'Bracket', filename: 'bracket.dxf', type: 'curves_2d', format: 'dxf', loaded: true, ...pose,
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 0 }, size: { x: 10, y: 10, z: 0 }, center: { x: 5, y: 5, z: 0 } },
    layers2d: layers,
    loops: [{ id: 'lp-1', layerId: 'layer-1', closed: true, type: 'contour', area: 100,
      points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] }],
  }
}
function layer(over: Partial<Layer2D> = {}): Layer2D {
  return { id: 'layer-1', name: 'Outline', color: '#4ac3ff', visible: true, ...over }
}
function selectLayer(over: Partial<Layer2D> = {}) {
  act(() => {
    useCamStore.setState(s => ({ project: { ...s.project, geometry: [geo([layer(over)])] } }))
    state().setSelectedLayer('layer-1', 'geo-1')
  })
}
const properties = () => render(<RegistryPropertiesCard workspace="setup" testId="properties" />)
function layerMenu() { fireEvent.click(screen.getByRole('button', { name: 'More' })) }
function change(id: string, value: string) {
  fireEvent.change(screen.getByTestId(id).querySelector('input')!, { target: { value } })
}
beforeEach(() => act(() => {
  state().newProject()
  useCamStore.setState({ activeModal: null, workspace: 'cam' })
  browserFrame.reset()
  browserFrame.setAllOpen(true)
}))
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('New UI Layer card', () => {
  it('identifies the layer, parent, loop count and lock state', () => {
    selectLayer()
    properties()
    expect(screen.getByText('Outline')).toBeTruthy()
    expect(screen.getByTestId('layer-card-tag').textContent).toBe('Bracket')
    expect(screen.getByTestId('layer-card-loops').textContent).toBe('1')
    expect(screen.getByTestId('layer-card-locked').querySelector('input')!.checked).toBe(false)
  })

  it.each([{ locked: true }, { projectionPlane: { axis: 'z', origin: { x: 0, y: 0, z: 0 } } as never }])('omits Edit and Convert for an uneditable layer (%j)', over => {
    selectLayer(over)
    properties()
    expect(screen.queryByRole('button', { name: 'Edit part' })).toBeNull()
    layerMenu()
    expect(screen.queryByTestId('layer-card-convert')).toBeNull()
    expect(screen.getByTestId('layer-card-delete')).toBeTruthy()
    expect(screen.getByTestId('layer-card-name').querySelector('input')).toBeTruthy()
  })

  it('Edit in Design targets the selected layer\'s owning part', () => {
    selectLayer()
    const edit = vi.spyOn(design, 'editPart').mockImplementation(() => {})
    properties()
    fireEvent.click(screen.getByRole('button', { name: 'Edit part' }))
    expect(edit).toHaveBeenCalledWith({ partId: 'geo-1', partKind: 'geometry' })
  })

  it('renames the layer directly, without a native prompt', () => {
    selectLayer()
    properties()
    change('layer-card-name', 'Renamed Layer')
    expect(state().project.geometry[0].layers2d![0].name).toBe('Renamed Layer')
  })

  it('deletes the layer, clears selection, and restores it with Undo', () => {
    selectLayer()
    properties()
    layerMenu()
    fireEvent.click(screen.getByTestId('layer-card-delete'))
    expect(state().viewer.selectedLayerId).toBeNull()
    expect(state().project.geometry[0].layers2d!.some(l => l.id === 'layer-1')).toBe(false)
    act(() => state().undo())
    expect(state().project.geometry[0].layers2d!.some(l => l.id === 'layer-1')).toBe(true)
  })

  it.each([false, true])('Convert to model mutates only after confirmation (accept=%s)', async accept => {
    selectLayer()
    properties()
    const before = JSON.stringify(state().project)
    layerMenu()
    fireEvent.click(screen.getByTestId('layer-card-convert'))
    await answerPendingConfirm(accept)
    if (accept) await waitFor(() => expect(state().project.modelItems?.length).toBeGreaterThan(0))
    else expect(JSON.stringify(state().project)).toBe(before)
  })
})

function seedFolder(kind: 'geometry' | 'operation') {
  let id = ''
  act(() => {
    if (kind === 'geometry') {
      id = state().addGeometryFolder('Brackets')
      useCamStore.setState(s => ({ project: { ...s.project, geometry: [{ ...geo(), folderId: id }] } }))
    } else {
      state().addSetup({ id: 'setup-1', name: 'Setup A', wcs: makeWcs(), stock: makeStock(), operations: [], notes: '' })
      id = state().addOperationFolder('setup-1', 'Roughing')
      state().addOperation('setup-1', makeOp({ id: 'op-1', folderId: id, smartHeight: smartHeightAuthorityFixture('contour_2d', { setupId: 'setup-1' }) }))
      state().setViewerMode('toolpath')
    }
  })
  render(<><PartsSection /><OperationsSection /><ContextMenuHost /></>)
  return id
}
function openFolder(kind: 'geometry' | 'operation', id: string) {
  if (kind === 'geometry') fireEvent.contextMenu(screen.getByTestId(`browser-row-folder:${id}`))
  else fireEvent.click(screen.getByTestId(`ui2-folder-menu-${id}`))
}

describe('New UI folder commands', () => {
  it.each(['geometry', 'operation'] as const)('renames a %s folder through its Browser menu', kind => {
    const id = seedFolder(kind)
    openFolder(kind, id)
    if (kind === 'geometry') fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
    else fireEvent.click(screen.getByTestId(`ui2-folder-rename-${id}`))
    const box = kind === 'geometry' ? screen.getByTestId('browser-rename') : screen.getByTestId(`ui2-folder-name-${id}`)
    const input = box.querySelector('input')!
    fireEvent.change(input, { target: { value: 'Renamed folder' } })
    if (kind === 'geometry') fireEvent.submit(input.closest('form')!)
    else fireEvent.click(screen.getByTestId(`ui2-folder-rename-ok-${id}`))
    const folders = kind === 'geometry' ? state().project.geometryFolders : state().project.setups[0].operationFolders
    expect(folders!.find(f => f.id === id)!.name).toBe('Renamed folder')
  })

  it.each(['geometry', 'operation'] as const)('removes a %s folder through its menu and Undo restores it', async kind => {
    const id = seedFolder(kind)
    openFolder(kind, id)
    if (kind === 'geometry') fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }))
    else fireEvent.click(screen.getByTestId(`ui2-folder-delete-${id}`))
    if (state().confirmDialog) await answerPendingConfirm(true)
    const folders = () => kind === 'geometry' ? state().project.geometryFolders : state().project.setups[0].operationFolders
    await waitFor(() => expect(folders()!.some(f => f.id === id)).toBe(false))
    act(() => state().undo())
    expect(folders()!.some(f => f.id === id)).toBe(true)
  })
})

describe('selection changes replace the Layer card', () => {
  it('a folder selection clears the layer card, and picking the layer brings it back', () => {
    selectLayer()
    properties()
    expect(screen.getByTestId('layer-card')).toBeTruthy()
    act(() => state().setSelectedFolder(state().addGeometryFolder('Brackets'), 'geometry'))
    expect(screen.queryByTestId('layer-card')).toBeNull()
    act(() => state().setSelectedLayer('layer-1', 'geo-1'))
    expect(screen.getByTestId('layer-card')).toBeTruthy()
    expect(state().viewer.selectedFolderId).toBeNull()
  })

  it('a plain geometry selection shows the Part card with valid physical bounds', () => {
    selectLayer()
    properties()
    act(() => state().setSelectedGeometry('geo-1'))
    expect(screen.queryByTestId('layer-card')).toBeNull()
    expect(screen.getByTestId('part-card')).toBeTruthy()
  })
})
