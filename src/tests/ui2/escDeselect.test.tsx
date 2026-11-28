// @vitest-environment jsdom
// Owner 2026-11-10: Escape or a plain empty click exits selection, without stopping work.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import * as THREE from 'three'
import { useCamStore } from '../../store'
import { Ui2Shell } from '../../ui2/shell'
import { useProjectPicker } from '../../lib/projectOpen/picker'
import { exitEmptyWorkspace } from '../../ui2/view/exitSelection'
import { CNCViewport } from '../../lib/viewport/CNCViewport'
import { trackClickMove } from '../../lib/viewport/plainClick'
import { requestOperationCreate, useOperationCreateTarget } from '../../ui2/operation-card/createTarget'
import { publishViewportTools } from '../../components/viewport/viewportTools'
import { NumberField } from '../../components/kit'
import type { Setup, ViewerState } from '../../types'
import { shown } from '../support/oneOpenSection'
vi.mock('../../ui2/shell/hosts', async () => {
  const { createElement: h } = await import('react')
  const { typedMock } = await import('../support/typedMock')
  const stand = (id: string) => () => h('div', { 'data-testid': id })
  return typedMock<typeof import('../../ui2/shell/hosts')>({
    MachineStatusHost: () => h('span', { 'data-testid': 'host-machine-status' }),
    ViewportHost: () => h('div', { 'data-testid': 'host-viewport' }),
    ModelWorkspaceHost: stand('host-model'),
    ControlWorkspaceHost: stand('host-control'),
    WindowHosts: stand('host-windows'),
    useAppWiring: () => {},
  })
})


const base = useCamStore.getState()
const state = () => useCamStore.getState()
const setup = { id: 'setup-1', name: 'Setup 1', operations: [], notes: '',
  wcs: { id: 'wcs', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
    xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
  stock: { type: 'rectangular', width: 40, height: 30, depth: 5, offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum' },
} as Setup
const open = () => { render(<Ui2Shell />); act(() => useProjectPicker.getState().close()) }
const escape = () => act(() => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }))
function viewport(onPartSelect = vi.fn()) {
  const vp = Object.create(CNCViewport.prototype) as CNCViewport
  const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 100)
  camera.position.set(0, 0, 20); camera.lookAt(0, 0, 0); camera.updateMatrixWorld(); camera.updateProjectionMatrix()
  const domElement = document.createElement('canvas')
  domElement.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, toJSON: () => ({}) })
  Object.assign(vp, { camera, renderer: { domElement }, mouse: new THREE.Vector2(), raycaster: new THREE.Raycaster(),
    mouseDownPos: { x: 50, y: 50 }, sketcher: { isActive: () => false }, selectableObjects: [],
    interactionMode: 'normal', selectedPartId: null, snapHoveredIdx: -1, onEmptyClick: exitEmptyWorkspace,
    onPartSelect, onFaceSelect: vi.fn(), onStockSelect: vi.fn(), toolpathGroup: { visible: false }, toolpathPickBodies: [],
  })
  return vp
}
function click(vp: CNCViewport, patch: MouseEventInit = {}) {
  const handler = Reflect.get(vp, 'clickAt') as (event: MouseEvent) => void
  act(() => handler.call(vp, new MouseEvent('click', { clientX: 50, clientY: 50, ...patch })))
}
beforeEach(() => {
  window.history.replaceState(null, '', '/?newui=1')
  useCamStore.setState({ workspace: 'cam', activeModal: null, project: { ...base.project, setups: [setup], activeSetupId: setup.id, activeOperationId: null },
    viewer: { ...base.viewer, mode: 'setup', setupSelectionDismissed: false } })
})
afterEach(() => { cleanup(); publishViewportTools(null); Reflect.deleteProperty(window, '__cncViewport') })

describe('setup selection from the tree and bottom bar', () => {
  it.each(['tree', 'strip'] as const)('%s: Escape closes the card; the same setup can be selected again and cleared by an empty click', source => {
    open()
    const select = () => {
      const target = source === 'strip' ? screen.getByTestId('setup-chip-setup-1') : screen.getByRole('treeitem', { name: /Setup 1/ })
      fireEvent.click(target)
    }
    select()
    expect(screen.queryByTestId('setup-card')).not.toBeNull()
    escape()
    expect(screen.queryByTestId('setup-card')).toBeNull()
    expect(screen.queryByTestId('ui2-properties')).toBeNull()
    expect(screen.getByTestId('setup-chip-setup-1').getAttribute('aria-pressed')).toBe('false')
    expect(state().project.activeSetupId).toBe(setup.id)
    select()
    expect(screen.queryByTestId('setup-card')).not.toBeNull()
    click(viewport())
    expect(screen.queryByTestId('setup-card')).toBeNull()
    expect(screen.queryByTestId('ui2-properties')).toBeNull()
    expect(state().project.activeSetupId).toBe(setup.id)
  })
  it('a field takes the first Escape and the second clears selection', () => {
    open()
    const input = shown('setup-card-name').querySelector('input')!
    input.focus(); fireEvent.change(input, { target: { value: 'Setup 1 renamed' } })
    escape()
    expect(document.activeElement).not.toBe(input)
    expect(screen.queryByTestId('setup-card')).not.toBeNull()
    escape()
    expect(screen.queryByTestId('setup-card')).toBeNull()
  })
})

describe('workspace selection routes', () => {
  const move = { operationId: 'operation', moveIndex: 0, moveCount: 1, role: 'cut', moveType: 'feed', lengthMm: 1, from: { x: 0, y: 0, z: 0 }, to: { x: 1, y: 0, z: 0 } } as ViewerState['selectedMove']
  const routes: [string, Partial<ViewerState>][] = [
    ['part/body', { selectedGeometryId: 'body' }], ['stock', { selectedStockId: 'stock' }],
    ['operation', {}], ['toolpath move', { selectedMove: move }], ['nest', { selectedNestId: 'nest' }],
    ['layer', { selectedLayerId: 'layer', selectedLayerGeoId: 'body' }], ['folder', { selectedFolderId: 'folder' }],
    ['face/edge', { selectedFaceIds: ['face'], selectedEdgeIds: ['edge'], brepSelections: [{ geoId: 'body', kind: 'face', index: 0 }] }],
  ]
  it.each(['setup', 'toolpath'].flatMap(mode => routes.map(([route, patch]) => [mode, route, patch] as const)))('%s %s: Escape and empty click clear selection', (mode, route, patch) => {
    open()
    for (const via of ['Escape', 'empty click']) {
      act(() => useCamStore.setState(s => ({ project: { ...s.project, activeOperationId: route === 'operation' ? 'operation' : null },
        viewer: { ...base.viewer, mode: mode as ViewerState['mode'], setupSelectionDismissed: false, ...patch } })))
      if (via === 'Escape') escape(); else click(viewport())
      const s = state()
      expect([s.viewer.selectedGeometryId, s.viewer.selectedStockId, s.viewer.selectedNestId, s.viewer.selectedLayerId, s.viewer.selectedFolderId, s.viewer.selectedMove, s.project.activeOperationId]).toEqual(Array(7).fill(null))
      expect(s.viewer.selectedFaceIds).toEqual([]); expect(s.viewer.selectedEdgeIds).toEqual([]); expect(s.viewer.brepSelections).toEqual([])
      expect(s.viewer.setupSelectionDismissed).toBe(true)
    }
  })
  it('orbit/pan drag, including out and back, and modified/non-left clicks keep selection', () => {
    const vp = viewport()
    const gesture = { x: 50, y: 50, dragged: false }
    Reflect.set(vp, 'clickGesture', gesture)
    trackClickMove(gesture, 75, 50); trackClickMove(gesture, 50, 50)
    click(vp)
    expect(state().viewer.setupSelectionDismissed).toBe(false)
    Reflect.set(vp, 'clickGesture', null)
    for (const patch of [{ clientX: 75 }, { button: 1 }, { button: 2 }, { shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
      click(vp, patch)
      expect(state().viewer.setupSelectionDismissed).toBe(false)
    }
  })
  it('a body hit keeps the production pick behavior', () => {
    const picked = vi.fn(), vp = viewport(picked)
    const group = new THREE.Group(); group.name = 'body'
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial())
    group.add(mesh); group.updateMatrixWorld(true)
    Object.assign(vp, { selectableObjects: [mesh], partGroups: new Map([['body', group]]), geometry2dGroups: new Map(), projectedLoopGroups: new Map(), nestGroups: new Map() })
    click(vp)
    expect(picked).toHaveBeenCalledWith('body')
    expect(state().viewer.setupSelectionDismissed).toBe(false)
  })
  it('a toolpath hit over empty background still selects that move', () => {
    const vp = viewport(), picked = vi.fn()
    const move = { operationId: 'operation', moveIndex: 0 }
    Object.assign(vp, { moveSelectCallback: picked, toolpathGroup: { visible: true }, toolpathPickBodies: [{}], resolveMovePickAtRay: () => move,
      applyMoveHighlight: vi.fn(), clearMoveHover: vi.fn() })
    click(vp)
    expect(picked).toHaveBeenCalledWith(move)
    expect(state().viewer.setupSelectionDismissed).toBe(false)
  })
  it.each(['Escape', 'empty click'])('%s leaves operation creation and placement picks', via => {
    open()
    act(() => requestOperationCreate('contour_2d'))
    if (via === 'Escape') escape(); else click(viewport())
    expect(useOperationCreateTarget.getState()).toBeNull()
    const exit = vi.fn()
    publishViewportTools({ interactionMode: 'project-plane', exitProjectPlane: exit, exitLayOnFace: vi.fn(), enterLayOnFace: vi.fn(), enterProjectPlane: vi.fn() })
    if (via === 'Escape') escape(); else click(viewport())
    expect(exit).toHaveBeenCalledOnce()
  })
  it('deselecting never cancels a running Generate or machine action; Control retains its meaning', () => {
    const cancel = vi.spyOn(state(), 'cancelParallel3dCompute')
    const operations = [{ id: 'busy', type: 'parallel_3d', status: 'computing', progress: 0.5 }, { id: 'machine', kind: 'run_macro', status: 'running' }] as unknown as Setup['operations']
    useCamStore.setState(s => ({ project: { ...s.project, setups: [{ ...setup, operations }], activeOperationId: 'busy' } }))
    open(); escape(); click(viewport())
    expect(state().project.setups[0].operations).toBe(operations)
    expect(cancel).not.toHaveBeenCalled()
    act(() => useCamStore.setState(s => ({ workspace: 'control', viewer: { ...s.viewer, setupSelectionDismissed: false, selectedGeometryId: 'body' } })))
    escape(); act(() => exitEmptyWorkspace())
    expect(state().viewer.selectedGeometryId).toBe('body')
    cancel.mockRestore()
  })
})

it('Escape leaves a numeric field without committing its canceled draft or clearing the selection', () => {
  const changed = vi.fn()
  render(<NumberField ariaLabel="Distance" quantity="length" value={5} onChange={changed} />)
  const field = screen.getByRole('textbox', { name: 'Distance' }) as HTMLInputElement
  field.focus(); fireEvent.change(field, { target: { value: '99' } })
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(changed).not.toHaveBeenCalled()
  expect(Number(field.value)).toBe(5)
  expect(document.activeElement).not.toBe(field)
  expect(state().viewer.setupSelectionDismissed).toBe(false)
})
