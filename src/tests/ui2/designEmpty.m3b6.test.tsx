// @vitest-environment jsdom
//
// M3-B6 round 2: Design on an empty project. The New UI's Design tab (a click or key 2) always
// lights Design and shows its workspace: no chooser dialog over Setup. With no sketch open the view
// carries the Design prompt (M3-D2: New part and Import; Design redo step 3: the Design home), so keys 3 and 4 go on
// switching tabs. A selected part with one sketch still opens it directly.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useCamStore } from '../../store'
import { design } from '../../ui2/context-menu/editPart'
import { WorkspaceRegistryProvider, createDefaultRegistry } from '../../ui2/registry'
import { registration as sketchRegistration } from '../../ui2/sketch/registration'
import { Ui2Shell } from '../../ui2/shell'
import { enterTab } from '../../ui2/shell/workspaces'

vi.mock('../../ui2/shell/hosts', async () => {
  const { createElement: el } = await import('react')
  const { typedMock } = await import('../support/typedMock')
  const stand = (id: string) => () => el('div', { 'data-testid': id })
  return typedMock<typeof import('../../ui2/shell/hosts')>({
    MachineStatusHost: () => el('span', { 'data-testid': 'host-machine-status' }),
    ViewportHost: stand('host-viewport'),
    ModelWorkspaceHost: stand('host-model'),
    ControlWorkspaceHost: stand('host-control'),
    WindowHosts: () => el('div', { 'data-testid': 'host-windows' }),
    useAppWiring: () => {},
  })
})

const base = useCamStore.getState()
// Owner 2026-11-08: bed tabs are a separate peer workspace selector.
// Only the workspace tablist determines which Design/Setup/Toolpath/Control tab is lit.
const lit = () => within(screen.getByRole('tablist', { name: 'Workspaces' })).getAllByRole('tab').filter(t => t.getAttribute('aria-selected') === 'true').map(t => t.getAttribute('data-testid'))

function shell() {
  const registry = createDefaultRegistry({ modules: {} })
  registry.register(sketchRegistration)
  return render(<WorkspaceRegistryProvider registry={registry}><Ui2Shell /></WorkspaceRegistryProvider>)
}

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, '', '/?newui=1')
  // an empty project on the Setup tab: no part, no model, no sketch
  useCamStore.setState({
    workspace: 'cam', activeModal: null, activeSketch: null, activeModelItemId: null,
    project: { ...base.project, geometry: [], modelItems: [] },
    viewer: { ...base.viewer, mode: 'setup', selectedGeometryId: null },
  })
})
afterEach(() => { cleanup(); useCamStore.setState(base, true); vi.restoreAllMocks() })

describe('M3-B6 Design on an empty project', () => {
  it('enterTab(design) lights Design, opens no dialog and shows the Design prompt; keys 3 and 4 then switch tabs', () => {
    shell()
    act(() => { enterTab('design') })
    expect(useCamStore.getState().activeModal).toBeNull()
    expect(lit()).toEqual(['ui2-tab-design'])
    expect(screen.getByTestId('design-home')).toBeTruthy()
    act(() => { fireEvent.keyDown(document.body, { key: '3' }) })
    expect(lit()).toEqual(['ui2-tab-toolpath'])
    act(() => { fireEvent.keyDown(document.body, { key: '4' }) })
    expect(lit()).toEqual(['ui2-tab-control'])
  })

  it('key 2 does the same as the click: Design lit, no dialog', () => {
    shell()
    act(() => { fireEvent.keyDown(document.body, { key: '2' }) })
    expect(useCamStore.getState().activeModal).toBeNull()
    expect(lit()).toEqual(['ui2-tab-design'])
  })

  it('entering makes no sketch (round 4), and leaving by key 3 leaves nothing behind', () => {
    shell()
    act(() => { enterTab('design') })
    expect(useCamStore.getState().activeSketch).toBeNull()
    expect(useCamStore.getState().project.geometry).toEqual([])
    act(() => { fireEvent.keyDown(document.body, { key: '3' }) })
    expect(useCamStore.getState().activeSketch).toBeNull()
    expect(useCamStore.getState().project.geometry).toEqual([])
  })

  // M3-D2: the prompt's New sketch / New model / Import DXF are one New part and one Import now;
  // designWorkspace.d2.test.tsx covers them

  // Repinned 11-03 (rule 7, Architect for the Design tab card): Design with a part selected opens
  // THAT part in the part editor (an STL opens as a part, as Edit part does), not the Design home.
  it('a selected part with no sketch opens in the part editor as Edit part does, with no refusal and no dialog', () => {
    const editPart = vi.spyOn(design, 'editPart').mockImplementation(() => { useCamStore.setState({ workspace: 'part' }) })
    useCamStore.setState({
      project: { ...useCamStore.getState().project, geometry: [{ id: 'g1', name: 'Block.stl', format: 'stl' }] as never },
      viewer: { ...useCamStore.getState().viewer, selectedGeometryId: 'g1' },
    })
    shell()
    act(() => { enterTab('design') })
    expect(useCamStore.getState().activeModal).toBeNull()
    expect(editPart).toHaveBeenCalledWith({ partId: 'g1', partKind: 'geometry' })
    expect(lit()).toEqual(['ui2-tab-design'])
  })

  // Repinned 11-02 (one part editor, rule 7): the part opens in the part editor through Edit part,
  // never in the old sketch editor on the bed; the opened part still hides the Design home.
  it('a selected part with one sketch still opens it directly, in the part editor as Edit part does, and the prompt steps aside', () => {
    const openSketchForLayer = vi.fn(() => true)
    const editPart = vi.spyOn(design, 'editPart').mockImplementation(() => { useCamStore.setState({ workspace: 'part' }) })
    useCamStore.setState({
      openSketchForLayer,
      project: { ...useCamStore.getState().project, geometry: [{ id: 'g1', name: 'Plate.dxf', format: 'dxf', layers2d: [{ id: 'L1', name: 'Outline' }] }] as never },
      viewer: { ...useCamStore.getState().viewer, selectedGeometryId: 'g1' },
    })
    shell()
    act(() => { enterTab('design') })
    expect(openSketchForLayer, 'never the old sketch editor').not.toHaveBeenCalled()
    expect(editPart).toHaveBeenCalledWith({ partId: 'g1', partKind: 'geometry' })
    expect(useCamStore.getState().activeModal).toBeNull()
    expect(lit()).toEqual(['ui2-tab-design'])
    expect(screen.queryByTestId('design-home')).toBeNull()
  })
})
