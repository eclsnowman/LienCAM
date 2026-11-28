// @vitest-environment jsdom
//
// Design tree (11-01, the owner's pick "Add both"): the Document group (units, grid, mesh tolerance,
// material) and Named views (save the view, click to restore, rename, delete) in the Design tree.
// Both groups are one collapsed row until opened; the document's settings and views ride on the
// project, so they are saved with it; each part keeps its own views.
// Option C (the owner 11-05, rule 7 repin): both moved from the tree to the open part's Properties
// card (PartCard), as card sections: Document folded with the units as its summary, Named views with
// Save view in its header and its count (or "none") as its summary.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { registration as modelRegistration } from '../../ui2/model/registration'
import { PartCard } from '../../ui2/model/PartCard'
import { EMPTY_SNAPSHOT, setModelPort, type ModelActions } from '../../ui2/model/modelPort'
import { useCamStore } from '../../store'
import { createRuntimeModelPort } from '../../components/model3d/runtime/useModelPort'
import type { SavedCamera } from '../../types/designDoc'

const cam = (x: number): SavedCamera => ({ projection: 'perspective', position: { x, y: -100, z: 80 }, target: { x: 0, y: 0, z: 0 }, up: { x: 0, y: 0, z: 1 }, fov: 45 })

const before = useCamStore.getState()
let now: SavedCamera = cam(10)
const restored: SavedCamera[] = []
const actions: ModelActions = { cameraState: () => now, setCameraState: c => { restored.push(c) } }

function openPart(id: string): void {
  act(() => useCamStore.setState(s => ({
    project: { ...s.project, modelItems: [{ id: 'p-bracket', name: 'Bracket' }, { id: 'p-lid', name: 'Lid' }] as never },
    workspace: 'part', activeModelItemId: id, activeSketch: null,
  })))
}

beforeEach(() => {
  restored.length = 0
  now = cam(10)
  setModelPort({ snapshot: () => EMPTY_SNAPSHOT, subscribe: () => () => {}, actions })
  useCamStore.setState(s => ({ project: { ...s.project, id: `doc-views-${Math.random()}`, namedViews: undefined, designSettings: undefined } }))
  openPart('p-bracket')
})
afterEach(() => {
  cleanup()
  setModelPort(undefined)
  useCamStore.setState({ project: before.project, workspace: before.workspace, activeModelItemId: before.activeModelItemId, appSettings: before.appSettings, viewer: before.viewer })
})

describe('Design tree: Document settings and Named views', () => {
  it('the tree no longer holds either group (they are on the part card)', () => {
    const ids = (modelRegistration.browserSections ?? []).map(s => s.id)
    expect(ids).not.toContain('model-document')
    expect(ids).not.toContain('model-views')
  })

  it('Document is one row showing the units until opened; its rows set units, grid, tolerance and material', () => {
    render(<PartCard partId="p-bracket" />)
    const head = () => screen.getByTestId('design-part-document').querySelector('.kit-section-header') as HTMLElement
    expect(head().textContent).toContain('Document')
    expect(head().textContent).toContain('mm')
    expect(screen.queryByTestId('model-document')).toBeNull()
    fireEvent.click(head())
    const body = screen.getByTestId('model-document')

    const grid = within(screen.getByTestId('model-document-grid')).getByRole('textbox')
    fireEvent.change(grid, { target: { value: '5' } })
    fireEvent.keyDown(grid, { key: 'Enter' })
    expect(useCamStore.getState().viewer.gridSpacing).toBe(5)

    fireEvent.click(within(screen.getByTestId('model-document-units')).getByRole('radio', { name: 'in' }))
    expect(useCamStore.getState().appSettings.displayUnits).toBe('inch')
    expect(head().textContent).toContain('in')

    fireEvent.change(within(body).getByRole('combobox', { name: 'Mesh tolerance' }), { target: { value: 'fine' } })
    // LATER-46: the material picker is the app's grouped menu, not a native select.
    fireEvent.click(within(body).getByRole('combobox', { name: 'Material' }))
    fireEvent.click(screen.getByRole('option', { name: 'PLA' }))
    expect(useCamStore.getState().project.designSettings).toEqual({ meshTolerance: 'fine', materialId: 'pla' })
  })

  it('Save view keeps the camera under a name; a click puts it back; rename and delete', () => {
    render(<PartCard partId="p-bracket" />)
    const save = screen.getByTestId('model-views-save')
    expect(save.getAttribute('aria-label')).toBe('Save view')
    fireEvent.click(save)
    now = cam(99)
    fireEvent.click(save)
    const views = useCamStore.getState().project.namedViews?.['p-bracket'] ?? []
    expect(views.map(v => v.name)).toEqual(['View 1', 'View 2'])
    expect(views[0].camera).toEqual(cam(10))

    fireEvent.click(screen.getByTestId(`model-view-${views[0].id}`))
    expect(restored).toEqual([cam(10)])
    expect(screen.getByTestId(`model-view-${views[0].id}`).parentElement?.getAttribute('data-tooltip')).toBe('Go to View 1')

    fireEvent.click(screen.getByTestId(`model-view-edit-${views[0].id}`))
    const field = within(screen.getByTestId(`model-view-rename-${views[0].id}`)).getByRole('textbox')
    fireEvent.change(field, { target: { value: 'Front detail' } })
    fireEvent.submit(field.closest('form') as HTMLFormElement)
    expect(useCamStore.getState().project.namedViews?.['p-bracket']?.[0].name).toBe('Front detail')

    fireEvent.click(screen.getByTestId(`model-view-delete-${views[1].id}`))
    expect(useCamStore.getState().project.namedViews?.['p-bracket']?.map(v => v.name)).toEqual(['Front detail'])
  })

  it('each part keeps its own views', () => {
    const { rerender } = render(<PartCard partId="p-bracket" />)
    fireEvent.click(screen.getByTestId('model-views-save'))
    openPart('p-lid')
    rerender(<PartCard partId="p-lid" />)
    expect(screen.getByTestId('design-part-views').querySelector('.kit-section-summary')?.textContent).toBe('none')
    expect(screen.queryAllByTestId(/^model-view-/)).toEqual([])
    expect(useCamStore.getState().project.namedViews?.['p-bracket']).toHaveLength(1)
  })

  it('draws no Save view button when the view cannot report its camera', () => {
    setModelPort({ snapshot: () => EMPTY_SNAPSHOT, subscribe: () => () => {}, actions: {} })
    render(<PartCard partId="p-bracket" />)
    expect(screen.queryByTestId('model-views-save')).toBeNull()
  })

  it("the runtime's port reads the camera whole and puts a saved one back, keeping the view's lens", () => {
    const ortho: SavedCamera = { projection: 'orthographic', position: { x: 1, y: 2, z: 3 }, target: { x: 0, y: 0, z: 0 }, up: { x: 0, y: 0, z: 1 }, left: -1, right: 1, top: 1, bottom: -1, zoom: 2, near: 0.1, far: 100 }
    let state: SavedCamera = cam(5)
    const setDebugCameraState = vi.fn((c: SavedCamera) => { state = c })
    const scope = { runtimeRef: { current: { getDebugCameraState: () => state, setDebugCameraState } } }
    const port = createRuntimeModelPort(() => scope as never)
    expect(port.actions.cameraState?.()).toEqual(cam(5))
    port.actions.setCameraState?.(cam(7))
    expect(setDebugCameraState).toHaveBeenLastCalledWith(cam(7))
    // a view saved in the other lens moves the camera and keeps the lens the view has now
    port.actions.setCameraState?.(ortho)
    expect(setDebugCameraState).toHaveBeenLastCalledWith({ ...cam(7), position: ortho.position, target: ortho.target, up: ortho.up })
  })
})
