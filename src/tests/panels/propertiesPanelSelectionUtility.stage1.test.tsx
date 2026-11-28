// @vitest-environment jsdom
// ADR-0040: the retained selection actions live on the New UI cards and Browser.
// Classic's owning-stock dropdown and duplicated action rows are gone.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ImportedGeometry } from '../../types'
import { useCamStore } from '../../store'
import { RegistryPropertiesCard } from '../../ui2/shell/cards'
import { PartsSection } from '../../ui2/setup/sections'
import { OperationsSection } from '../../ui2/toolpath/OperationsSection'
import { ContextMenuHost } from '../../ui2/context-menu/ContextMenuHost'
import { browserFrame } from '../../ui2/browser/frameState'
import { makeOp, makeWcs, makeStock } from '../post/helpers'
import { answerPendingConfirm } from '../components/confirmDialog.support'
import { shown } from '../support/oneOpenSection'

const state = () => useCamStore.getState()
const bounds = { min: { x: 0, y: 0, z: 0 }, max: { x: 150, y: 75, z: 1 },
  size: { x: 150, y: 75, z: 1 }, center: { x: 75, y: 37.5, z: 0.5 } }
function part(model = false): ImportedGeometry {
  return {
    id: 'geo-1', name: 'Bracket', filename: 'bracket.dxf', type: model ? 'brep' : 'curves_2d', format: model ? 'model' : 'dxf',
    boundingBox: bounds, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
    layers2d: [{ id: 'layer-1', name: 'Outline', color: '#4ac3ff', visible: true }],
    loops: [{ id: 'loop-1', layerId: 'layer-1', type: 'contour', closed: true, points: [], area: 100 }],
    ...(model ? { modelItemId: 'item-a', modelBody: { ref: { bodyId: 'b1', stableIds: ['b1:F0'], version: 1 } } } : {}),
  } as ImportedGeometry
}
function seedPart(model = false) {
  useCamStore.setState(s => ({ project: { ...s.project, geometry: [part(model)],
    modelItems: model ? [{ id: 'item-a', name: 'Bracket Item', documentState: 'empty' }] : [],
    modelItemPlacements: model ? [{ modelItemId: 'item-a', position: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: 0, z: 0 } }] : [] } }))
  state().setSelectedGeometry('geo-1')
}
function seedSetup(withOperation = false) {
  state().addSetup({ id: 'setup-1', name: 'Setup A', wcs: makeWcs({ origin: { x: 10, y: 20, z: 5 } }), stock: makeStock(),
    operations: withOperation ? [makeOp({ id: 'op-1', name: 'Contour 1' })] : [], notes: '' })
  if (withOperation) state().setActiveOperation('op-1')
}
function show(toolpath = false) {
  if (toolpath) act(() => state().setViewerMode('toolpath'))
  return render(<><RegistryPropertiesCard workspace={toolpath ? 'toolpath' : 'setup'} testId="properties" />
    {toolpath ? <OperationsSection /> : <PartsSection />}<ContextMenuHost /></>)
}
function menu(id: string) {
  fireEvent.click(within(screen.getByTestId(id)).getByRole('button', { name: /More|actions/i }))
}
function typeField(id: string, value: string) {
  const input = within(screen.getByTestId(id)).getByRole('textbox')
  fireEvent.change(input, { target: { value } })
}
beforeEach(() => {
  state().newProject()
  useCamStore.setState(s => ({ workspace: 'cam', activeModal: null, viewer: { ...s.viewer, mode: 'setup' } }))
  browserFrame.reset()
})
afterEach(cleanup)

describe('New UI selection utility', () => {
  it('the part card mounts with size, placement, lock, duplicate and remove controls', () => {
    seedPart(); show()
    expect(screen.getByTestId('part-size').textContent).toContain('150 x 75')
    for (const id of ['part-position-x', 'part-lock', 'part-duplicate', 'part-remove']) expect(screen.getByTestId(id)).not.toBeNull()
  })
  it.each([true, false])('Remove part honors confirmation %s', async confirmed => {
    seedPart(); show()
    fireEvent.click(screen.getByTestId('part-remove'))
    await answerPendingConfirm(confirmed)
    await waitFor(() => expect(state().project.geometry.length).toBe(confirmed ? 0 : 1))
  })
  it('the Browser layer visibility control toggles its layer', () => {
    seedPart(); show()
    fireEvent.click(screen.getByRole('button', { name: 'Hide Outline' }))
    expect(state().project.geometry[0].layers2d![0].visible).toBe(false)
  })
  it('the setup card shows its origin and opens that setup in the Work origin editor', () => {
    seedSetup(); show()
    const row = shown('setup-card-origin-row')
    expect(row.textContent).toContain('G54')
    fireEvent.click(row)
    expect(state()).toMatchObject({ activeModal: 'edit-setup', editingSetupId: 'setup-1' })
  })
  it('the model part card mounts and renames the owning item from its real field', () => {
    seedPart(true); show()
    expect(screen.getByTestId('model-part-size').textContent).toContain('150')
    typeField('model-part-name', 'Renamed Bracket')
    expect(state().project.modelItems![0].name).toBe('Renamed Bracket')
  })
  it('Edit part opens the same owning model item in Design', async () => {
    seedPart(true); show()
    fireEvent.click(within(screen.getByTestId('model-part-card')).getByRole('button', { name: 'Edit part' }))
    await waitFor(() => expect(state()).toMatchObject({ workspace: 'part', activeModelItemId: 'item-a' }))
  })
  it('Remove model part confirms and removes the item and dependent geometry', async () => {
    seedPart(true); show(); menu('model-part-card')
    fireEvent.click(screen.getByTestId('model-part-card-remove'))
    await answerPendingConfirm(true)
    await waitFor(() => expect(state().project.modelItems).toEqual([]))
    expect(state().project.geometry).toEqual([])
  })
  it('Duplicate in the operation menu duplicates that operation', () => {
    seedSetup(true); show(true)
    expect(screen.getByTestId('operation-card')).not.toBeNull()
    fireEvent.contextMenu(screen.getByTestId('ui2-op-op-1'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate' }))
    expect(state().project.setups[0].operations).toHaveLength(2)
  })
  it('Delete in the operation menu is undoable without confirmation', () => {
    seedSetup(true); show(true)
    fireEvent.contextMenu(screen.getByTestId('ui2-op-op-1'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(state().project.setups[0].operations).toEqual([])
    act(() => state().undo())
    expect(state().project.setups[0].operations.map(op => op.id)).toEqual(['op-1'])
  })
  it('the operation card renames from its header menu', () => {
    seedSetup(true); show(true); menu('operation-card')
    fireEvent.click(screen.getByTestId('operation-card-rename'))
    const input = within(screen.getByTestId('operation-card-name')).getByRole('textbox')
    fireEvent.change(input, { target: { value: 'Renamed operation' } })
    fireEvent.blur(input)
    expect(state().project.setups[0].operations[0].name).toBe('Renamed operation')
  })
})
