// @vitest-environment jsdom
//
// M3-D2 (Design: one kind of part, 2D or 3D): Design is one workspace. There is no Sketch / Model
// switch and no New Model dialog; the one way in is New part, which asks for the sketch plane
// first, or Import, which takes any part file as Setup's Import does. The Parts menu in the Design
// header lists 2D and 3D parts together, each with its badge, in the model view and in the sketch
// editor alike, and a 2D part opens from it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'
import { useCamStore } from '../../store'
import { TAB_MODES, enterWorkspace } from '../../ui2/shell/workspaces'
import { DesignHome } from '../../ui2/model/DesignHome'
import { TABROW_SLOT_ID } from '../../ui2/shell/RibbonBand'
import { ModelHeaderActions, ModelTitle } from '../../ui2/model/ModelSwitcher'
import { EMPTY_SNAPSHOT, setModelPort, type ModelSnapshot } from '../../ui2/model/modelPort'
import { registration as modelRegistration } from '../../ui2/model/registration'
import { clearModelRuntime, publishModelRuntime } from '../../components/model3d/runtime/modelRuntimeTools'
import { IMPORT_ACCEPT } from '../../ui2/setup/importFile'
import { workbenchText } from '../../components/model3d/runtime/workbenchBasics'

const base = useCamStore.getState()
const d = (key: string) => resolveMessage(`ui2-design.m3b6:${key}` as MessageKey)
const h = (key: string) => resolveMessage(`ui2-design.s3:${key}` as MessageKey)
/** Design redo step 3: the Design home is the empty view; its header draws in the ribbon's top row. */
const EmptyDesign = () => <><div id={TABROW_SLOT_ID} /><DesignHome /></>
const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 }, size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 } }
const geo = (id: string, name: string, format: string, over: Record<string, unknown> = {}) =>
  ({ id, name, filename: name, type: 'mesh', format, loaded: true, boundingBox: box, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, ...over })
const layer = (id: string, name: string) => ({ id, name, visible: true, loops: [] })

/** The model view's runtime as the New UI reads it: one New sketch tool whose press arms the plane pick. */
function mountRuntime(token: object, armPlanePick: () => void, status: string = workbenchText('SolidsWorkbenchPage.ready')) {
  publishModelRuntime(token, {
    status, busy: false, mode: null, picking: false,
    sections: [{ id: 'sketch', title: 'Sketch', tools: [{ testId: 'workbench-new-sketch', label: 'New sketch', icon: (() => null) as never, onClick: armPlanePick }] }],
  })
}

beforeEach(() => {
  useCamStore.setState({
    workspace: 'cam', activeModal: null, activeSketch: null, activeModelItemId: null,
    project: { ...base.project, geometry: [], modelItems: [] },
    viewer: { ...base.viewer, mode: 'sketch', selectedGeometryId: null },
  })
})
afterEach(() => { cleanup(); useCamStore.setState(base, true) })

describe('M3-D2 Design is one workspace', () => {
  it('has no Sketch / Model switch', () => {
    expect(TAB_MODES.design.length).toBe(1)
  })

  it('never raises the New Model dialog: with no part made in Design it shows the empty Design view', () => {
    useCamStore.setState({ viewer: { ...useCamStore.getState().viewer, mode: 'setup' } })
    enterWorkspace('model')
    expect(useCamStore.getState().activeModal).toBeNull()
    expect(useCamStore.getState().viewer.mode).toBe('sketch')
    expect(useCamStore.getState().workspace).toBe('cam')
  })
})

describe('M3-D2 one way in: New part (plane first) or Import', () => {
  it('the empty view (Design redo step 3: the Design home) offers Import, New part and Main Home, and no Sketch / Model', () => {
    render(<EmptyDesign />)
    expect(screen.getByTestId('design-home-empty')).toBeTruthy()
    const header = screen.getByTestId('design-home-header')
    // Rule 7 repin (11-03, the proximity rule): Main Home is now the breadcrumb's first step, at the
    // LEFT of the title ("Main Home > Design home"), so it reads first; the same three buttons remain.
    expect(within(header).getAllByRole('button').map(b => b.textContent)).toEqual([h('mainHome'), h('import'), h('newPart')])
    expect(screen.queryByTestId('design-empty-sketch')).toBeNull()
    expect(screen.queryByTestId('design-empty-model')).toBeNull()
  })

  it('New part makes a part and its first step is the sketch plane pick, once the part is open and ready', () => {
    const token = {}
    const armPlanePick = vi.fn()
    // the store's own addModelItem: a new part, open in the model view
    render(<EmptyDesign />)
    act(() => { fireEvent.click(screen.getByTestId('design-home-new-part')) })
    const s = useCamStore.getState()
    expect(s.project.modelItems?.length).toBe(1)
    expect(s.workspace).toBe('part')
    expect(s.activeModelItemId).toBe(s.project.modelItems?.[0].id)
    // no sketch was made outside the part
    expect(s.project.geometry).toEqual([])
    expect(armPlanePick).not.toHaveBeenCalled()
    // not while the geometry kernel still boots: an arm made then is lost
    act(() => { mountRuntime(token, armPlanePick, workbenchText('SolidsWorkbenchPage.booting')) })
    expect(armPlanePick).not.toHaveBeenCalled()
    act(() => { mountRuntime(token, armPlanePick) })
    expect(armPlanePick).toHaveBeenCalledTimes(1)
    // a later publish of the same runtime does not arm it again
    act(() => { mountRuntime(token, armPlanePick); clearModelRuntime(token) })
    expect(armPlanePick).toHaveBeenCalledTimes(1)
  })

  it('Import opens the file picker for any part file (STEP, STL, DXF, SVG), as Setup does', () => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) { picked.push(this.accept) })
    const picked: string[] = []
    render(<EmptyDesign />)
    fireEvent.click(screen.getByTestId('design-home-import'))
    expect(picked).toEqual([IMPORT_ACCEPT.part])
    click.mockRestore()
  })

  it('the part bar\'s switch menu has New part (Design redo step 2: the header\'s + went into it), the model view\'s Insert group imports a part', () => {
    const addModelItem = vi.fn(() => 'p1')
    useCamStore.setState({ addModelItem })
    render(<><ModelTitle /><ModelHeaderActions /></>)
    expect(screen.queryByTestId('model-switcher-new')).toBeNull()
    fireEvent.click(screen.getByTestId('model-switcher-title'))
    fireEvent.click(screen.getByTestId('model-switcher-switch-new'))
    expect(addModelItem).toHaveBeenCalledTimes(1)
    const insert = (modelRegistration.ribbonGroups ?? []).find(g => g.id === 'design-insert')
    expect(insert?.actions.map(a => a.id)).toEqual(['design.importPart'])
  })
})

describe('M3-D2 one Parts menu for 2D and 3D parts', () => {
  beforeEach(() => {
    useCamStore.setState({
      workspace: 'part', activeModelItemId: 'm-gasket',
      project: {
        ...base.project,
        modelItems: [{ id: 'm-gasket', name: 'Gasket' }, { id: 'm-bracket', name: 'Bracket' }],
        geometry: [
          geo('g-bracket', 'Bracket body', 'model', { modelItemId: 'm-bracket', modelBody: { ref: { bodyId: 'b', lineageId: 'b', stableIds: [], version: 1 } } }),
          geo('g-sign', 'Sign.dxf', 'dxf', { layers2d: [layer('0', '0')] }),
          geo('g-housing', 'Housing.step', 'step'),
          geo('sketch-container', 'Sketches', 'sketch', { layers2d: [layer('L1', 'Plate')] }),
        ],
      } as never,
    })
  })

  const menu = () => {
    fireEvent.click(screen.getByTestId('model-switcher-title'))
    return within(screen.getByTestId('model-switcher-switch-menu')).getAllByRole('menuitem')
  }

  it('lists parts made in Design, imported solids and drawings and older sketches, each with its 2D or 3D badge', () => {
    // Design redo step 2 (audit 3): the open model's badge waits for the model to load; this one has loaded, with no body
    const loaded: ModelSnapshot = { ...EMPTY_SNAPSHOT, loading: false }
    const undo = setModelPort({ snapshot: () => loaded, subscribe: () => () => {}, actions: {} })
    render(<ModelTitle />)
    const rows = menu().filter(r => r.getAttribute('data-testid')?.includes('-open-'))
    expect(rows.map(r => [r.firstChild?.textContent, r.querySelector('.ui2-part-badge')?.getAttribute('data-definition')])).toEqual([
      ['Gasket', '2d'],
      ['Bracket', '3d'],
      [`Sign.dxf · ${d('imported')}`, '2d'],
      [`Housing.step · ${d('imported')}`, '3d'],
      ['Plate', '2d'],
    ])
    // the open part says it is 2D beside its name
    expect(screen.getByTestId('model-switcher').querySelector('[data-testid="part-badge"]')?.getAttribute('data-definition')).toBe('2d')
    undo()
  })

  // One part editor (the owner 11-02, binding: "2D and 3D should not feel different"): an older sketch
  // no longer opens the CAM sketch editor; it becomes a part of its own and opens in the part editor
  it('opens a 2D part from the menu: an older sketch becomes a part and opens in the part editor', () => {
    const openSketchForLayer = vi.fn(() => true)
    useCamStore.setState({ openSketchForLayer: openSketchForLayer as never })
    render(<ModelTitle />)
    menu()
    const before = (useCamStore.getState().project.modelItems ?? []).length
    fireEvent.click(screen.getByTestId('model-switcher-switch-open-sketch-container/L1'))
    expect(openSketchForLayer, 'not the CAM sketch editor').not.toHaveBeenCalled()
    const items = useCamStore.getState().project.modelItems ?? []
    expect(items.length, 'the sketch is a part now').toBe(before + 1)
    expect(useCamStore.getState().project.geometry.some(g => g.partItemId === items[items.length - 1].id), 'its row belongs to the new part').toBe(true)
  })

  it('shows the same Parts header in the sketch editor, naming the drawing open there', () => {
    useCamStore.setState({
      workspace: 'cam', activeModelItemId: null,
      activeSketch: { layerId: '0', ownerGeometryId: 'g-sign', entities: [] } as never,
      viewer: { ...useCamStore.getState().viewer, mode: 'sketch' },
    })
    expect(modelRegistration.browserHeaders?.[0].workspace).toBe('design')
    render(<><ModelTitle /><ModelHeaderActions /></>)
    expect(screen.getByTestId('model-switcher-title').textContent).toBe('Sign.dxf')
    expect(screen.getByTestId('model-switcher').querySelector('[data-testid="part-badge"]')?.getAttribute('data-definition')).toBe('2d')
    // the model search is the model view's; the sketch editor keeps its own
    expect(screen.queryByTestId('model-switcher-search')).toBeNull()
  })
})
