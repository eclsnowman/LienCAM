// @vitest-environment jsdom
//
// M3-B6 round 4: Design never makes a sketch by itself, and Edit in Design opens the part itself.
// The new-user audit found Design opening a blank "Sketch 1" on every entry (the tab turned into
// "Editing Sketch 1", the key strip and the prompt stacked over the view), and a part's Edit in
// Design landing in that same blank sketch. Now Design shows with nothing open until the operator
// starts a sketch (New sketch, or arming a drawing tool), and Edit in Design opens the part: a model
// in Model, an imported solid through Edit as model, a 2D part in its sketch.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'
import { BodiesSection } from '../../ui2/model/sections'
import { StepsSection } from '../../ui2/model/stepsTree'
import { EMPTY_SNAPSHOT, setModelPort, type FeatureRow, type ModelActions, type ModelSnapshot } from '../../ui2/model/modelPort'
import { OBJECT_COMMANDS } from '../../ui2/context-menu/objectCommands'
import { createDefaultRegistry } from '../../ui2/registry'
import { registration as sketchRegistration } from '../../ui2/sketch/registration'
import { useCamStore } from '../../store'
import { sketcherTools, sketcherToolStore } from '../../lib/sketch/sketcher'
import { enterTab } from '../../ui2/shell/workspaces'
import { design } from '../../ui2/context-menu/editPart'
import { openSketch } from '../../ui2/sketch/session'
import type { ImportedGeometry } from '../../types'

// loaded guarded, so a build without it fails its case at an assertion
const found = import.meta.glob('../../ui2/sketch/armStarts.ts', { eager: true })
const armStarts = (found['../../ui2/sketch/armStarts.ts'] ?? null) as typeof import('../../ui2/sketch/armStarts') | null

const base = useCamStore.getState()
const state = () => useCamStore.getState()

function part(id: string, extra: Partial<ImportedGeometry> = {}): ImportedGeometry {
  return {
    id, name: `${id}.stl`, filename: `${id}.stl`, type: 'mesh', format: 'stl', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 10 }, size: { x: 40, y: 20, z: 10 }, center: { x: 20, y: 10, z: 5 } },
    ...extra,
  } as ImportedGeometry
}

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, '', '/?newui=1')
  // the audit's project: an imported part on the Setup tab, no model, no sketch
  useCamStore.setState({
    workspace: 'cam', activeModal: null, activeSketch: null, activeModelItemId: null, sketchBlockEditId: null,
    project: { ...base.project, geometry: [part('bracket')], modelItems: [] },
    viewer: { ...base.viewer, mode: 'setup', selectedGeometryId: null },
  })
})
afterEach(() => { cleanup(); setModelPort(undefined); act(() => sketcherTools.armTool('select')); useCamStore.setState(base, true); vi.restoreAllMocks() })

describe('M3-B6 entering Design makes no sketch', () => {
  it('the Design tab shows Sketch with nothing open: no "Sketch 1", no new part', () => {
    act(() => { enterTab('design') })
    expect(state().viewer.mode).toBe('sketch')
    expect(state().activeSketch, 'no sketch was made by entering').toBeNull()
    expect(state().project.geometry.map(g => g.id)).toEqual(['bracket'])
  })

  // Repinned 11-03 (rule 7, Architect for the Design tab card): Design with a part selected opens
  // THAT part in the part editor, as Edit part does; it no longer stops at the Design home.
  it('with a 3D part selected: Design opens it as Edit part does; no sketch is made and nothing is refused', () => {
    const editPart = vi.spyOn(design, 'editPart').mockImplementation(() => undefined)
    useCamStore.setState({ viewer: { ...state().viewer, selectedGeometryId: 'bracket' } })
    act(() => { enterTab('design') })
    expect(editPart).toHaveBeenCalledWith({ partId: 'bracket', partKind: 'geometry' })
    expect(state().activeSketch).toBeNull()
    expect(state().viewer.selectedGeometryId).toBe('bracket')
    expect(state().project.geometry.map(g => g.id)).toEqual(['bracket'])
  })

  it('one part editor: with a one-layer 2D part selected, Design opens it as Edit part does, never the old sketch editor on the bed', () => {
    const openSketchForLayer = vi.fn(() => true)
    const editPart = vi.spyOn(design, 'editPart').mockImplementation(() => undefined)
    useCamStore.setState({
      openSketchForLayer: openSketchForLayer as never,
      project: { ...state().project, geometry: [part('boot', { format: 'dxf', type: 'curves_2d', layers2d: [{ id: 'L1', name: 'Layer 1', visible: true, color: '#fff' } as never] })] },
      viewer: { ...state().viewer, selectedGeometryId: 'boot' },
    })
    act(() => { enterTab('design') })
    expect(openSketchForLayer, 'the old sketch editor is never opened').not.toHaveBeenCalled()
    expect(editPart).toHaveBeenCalledWith({ partId: 'boot', partKind: 'geometry' })
  })

  it('the Properties card says what to do, not an empty sketch\'s tools with Finish and Cancel', () => {
    const registry = createDefaultRegistry({ modules: {} })
    registry.register(sketchRegistration)
    act(() => { enterTab('design') })
    const card = registry.propertiesCards('sketch').find(c => c.matches(state()))
    expect(card?.id, 'the card for Sketch with nothing open').toBe('sketch.none')
  })

  // Repinned 11-02 (one part editor, rule 7): it used to start a sketch in the old sketch editor on
  // the bed. Now it starts New part, which opens in the part editor and asks for its plane first.
  it('arming a drawing tool with nothing open starts New part in the part editor, never a sketch in the old editor', () => {
    expect(armStarts, 'a drawing tool starts New part when nothing is open (src/ui2/sketch/armStarts.ts)').not.toBeNull()
    const startNewSketch = vi.fn()
    const addModelItem = vi.fn(() => { useCamStore.setState({ workspace: 'part', activeModelItemId: 'p1' }); return 'p1' })
    useCamStore.setState({ startNewSketch: startNewSketch as never, addModelItem: addModelItem as never })
    act(() => { enterTab('design') })
    const stop = armStarts!.startSketchOnArm()
    try {
      act(() => { sketcherTools.armTool('line') })
      expect(startNewSketch, 'never a sketch in the old editor').not.toHaveBeenCalled()
      expect(state().activeSketch).toBeNull()
      expect(addModelItem, 'New part').toHaveBeenCalledTimes(1)
      expect(state().workspace).toBe('part')
      expect(sketcherToolStore.getState().tool, 'the plane pick comes first').toBe('select')
    } finally { stop() }
  })

  it('a sketch picked in Design\'s sketch list opens in its part editor, never the old editor', () => {
    const openSketchForLayer = vi.fn(() => true)
    const editPart = vi.spyOn(design, 'editPart').mockImplementation(() => undefined)
    useCamStore.setState({ openSketchForLayer: openSketchForLayer as never })
    act(() => { openSketch({ geoId: 'boot', layerId: 'L1' } as never) })
    expect(openSketchForLayer).not.toHaveBeenCalled()
    expect(editPart).toHaveBeenCalledWith({ partId: 'boot', partKind: 'geometry' })
  })
})

describe('M3-B6 Edit in Design opens the part', () => {
  it('an imported solid opens in Model through Edit as model, never a blank sketch', () => {
    const wrap = vi.fn(async () => ({ ok: true }))
    useCamStore.setState({ wrapImportedGeometryAsModelItem: wrap })
    act(() => { design.editPart({ partId: 'bracket', partKind: 'geometry' }) })
    expect(wrap).toHaveBeenCalledWith('bracket')
    expect(state().activeSketch).toBeNull()
  })

  it('a body row a model made opens that model as the active part', () => {
    const openModelItem = vi.fn(async () => undefined)
    useCamStore.setState({
      openModelItem: openModelItem as never,
      project: { ...state().project, modelItems: [{ id: 'm1', name: 'Bracket' }], geometry: [part('body', { format: 'model', modelItemId: 'm1' })] },
    })
    act(() => { design.editPart({ partId: 'body', partKind: 'geometry' }) })
    expect(openModelItem).toHaveBeenCalledWith('m1')
    expect(state().activeSketch).toBeNull()
  })

  it('a row Design has nothing to edit in is not offered (a 2D import with no sketch layers)', () => {
    useCamStore.setState({ project: { ...state().project, geometry: [part('flat', { format: 'dxf', type: 'curves_2d', layers2d: [] })] } })
    expect(design.canEditPart({ partId: 'flat', partKind: 'geometry' })).toBe(false)
    expect(design.canEditPart({ partId: 'bracket-missing', partKind: 'geometry' })).toBe(false)
  })
})

const wb = (key: string, params?: Record<string, string | number>) => resolveMessage(`sketch-and-model-workbench:${key}` as MessageKey, params)
const own = (key: string, params?: Record<string, string | number>) => resolveMessage(`ui2-design.m3b6:${key}` as MessageKey, params)

/** A Model port with this snapshot and these actions. */
function port(over: Partial<ModelSnapshot>, actions: ModelActions) {
  const snap: ModelSnapshot = { ...EMPTY_SNAPSHOT, ...over }
  setModelPort({ snapshot: () => snap, subscribe: () => () => {}, actions })
}
const feature = (id: string, kind: FeatureRow['kind'], name: string, over: Partial<FeatureRow> = {}): FeatureRow =>
  ({ id, kind, name, suppressed: false, inheritedSuppressed: false, rolledBack: false, hidden: false, degraded: false, genesis: false, ...over })
const menuOf = (testId: string) => {
  expect(screen.queryByTestId(testId), `the row has its menu (${testId})`).not.toBeNull()
  fireEvent.click(screen.getByTestId(testId))
  return within(screen.getByTestId(`${testId}-menu`)).getAllByRole('menuitem').map(i => i.textContent)
}

describe('M3-B6 the Design Browser rows keep the shipped row menus', () => {
  it('a body row: Show in CAM, colour, isolate, Export and Dispose, each on the runtime\'s action', () => {
    const a = { showBodyInCam: vi.fn(), setBodyColor: vi.fn(), isolateBody: vi.fn(), exportModel: vi.fn(), disposeBody: vi.fn() }
    port({ bodies: [{ id: 'B1', name: 'Body 1', visible: true, inCam: true, color: '#336699' }] }, a)
    render(<BodiesSection />)
    expect(menuOf('model-body-more-B1')).toEqual([wb('TreeContextMenu.showInCAM'), own('bodyColour'), wb('FeatureTree.isolate'), wb('TreeContextMenu.export'), wb('BodyListPanel.dispose', { name: 'Body 1' })])
    fireEvent.click(screen.getByTestId('model-body-more-B1-show-in-cam'))
    expect(a.showBodyInCam).toHaveBeenCalledWith('B1')
    fireEvent.click(screen.getByTestId('model-body-more-B1'))
    fireEvent.click(screen.getByTestId('model-body-more-B1-dispose'))
    expect(a.disposeBody).toHaveBeenCalledWith('B1')
    fireEvent.click(screen.getByTestId('model-body-more-B1'))
    fireEvent.click(screen.getByTestId('model-body-more-B1-isolate'))
    expect(a.isolateBody).toHaveBeenCalledWith('B1')
  })

  it('a body with no CAM row has no Show in CAM', () => {
    port({ bodies: [{ id: 'B1', name: 'Body 1', visible: true }] }, { showBodyInCam: vi.fn(), disposeBody: vi.fn() })
    render(<BodiesSection />)
    expect(menuOf('model-body-more-B1')).toEqual([wb('BodyListPanel.dispose', { name: 'Body 1' })])
  })

  // Option C (the owner 11-05, rule 7 repin): one list. The sketch is a Steps row, and the step menu
  // carries the Sketches list's own entries (Reattach face, Calibrate, Export) beside Move to folder.
  it('a sketch step: Reattach face, Calibrate, Move to folder, Export and Delete; Delete names the features that go with it', async () => {
    const a = { reattachFace: vi.fn(), calibrate: vi.fn(), moveToFolder: vi.fn(), createFolder: vi.fn(() => 'fd2'), exportModel: vi.fn(), deleteFeature: vi.fn(), dependentsOf: vi.fn(() => ['Extrude 1']) }
    port({
      features: [feature('S1', 'sketch', 'Sketch 1', { reattach: true, calibrate: true, exportable: true })],
      folders: [{ id: 'fd0', name: 'Base' }],
    }, a)
    render(<StepsSection />)
    const words = () => within(screen.getByTestId('model-steps-menu')).getAllByRole('menuitem').map(i => i.textContent)
    fireEvent.contextMenu(screen.getByTestId('model-step-S1'), { clientX: 40, clientY: 300 })
    const got = words()
    for (const w of [wb('SolidsWorkbenchPage.reattachFace'), wb('TreeContextMenu.calibrate'), wb('TreeContextMenu.export')]) expect(got.some(x => x?.includes(w))).toBe(true)
    fireEvent.click(screen.getByTestId('model-history-menu-reattach'))
    expect(a.reattachFace).toHaveBeenCalledWith('S1')
    fireEvent.contextMenu(screen.getByTestId('model-step-S1'), { clientX: 40, clientY: 300 })
    fireEvent.click(screen.getByTestId('model-history-menu-export'))
    expect(a.exportModel).toHaveBeenCalled()
    const confirm = vi.fn(async () => true)
    useCamStore.setState({ requestConfirm: confirm as never })
    fireEvent.contextMenu(screen.getByTestId('model-step-S1'), { clientX: 40, clientY: 300 })
    await act(async () => { fireEvent.click(screen.getByTestId('model-history-menu-delete')) })
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ confirmLabel: wb('TreeContextMenu.deleteWithDependents'), body: expect.stringContaining('Extrude 1') }))
    expect(a.deleteFeature).toHaveBeenCalledWith('S1')
  })
})

describe('M3-B6 the boolean of an imported mesh with a model body has a way in', () => {
  const ctx = (partId: string) => ({ target: { kind: 'part', partId, partKind: 'geometry' }, workspace: 'setup' }) as never
  const body = part('mb', { format: 'model', modelItemId: 'm1', modelBody: { display: { positions: [0, 0, 0, 1, 0, 0, 0, 1, 0] } } } as never)

  it('an STL part offers Boolean with model body while a model body exists, and it opens the dialog on that mesh', () => {
    const cmd = OBJECT_COMMANDS.find(c => c.id === 'part.booleanWithModel')
    expect(cmd, 'the part menu has Boolean with model body').toBeDefined()
    expect(cmd!.present?.(ctx('bracket'))).toBe(false)
    useCamStore.setState({ project: { ...state().project, geometry: [part('bracket'), body] } })
    expect(cmd!.present?.(ctx('bracket'))).toBe(true)
    const open = vi.fn()
    useCamStore.setState({ openBooleanMeshDialog: open })
    void cmd!.run(ctx('bracket'))
    expect(open).toHaveBeenCalledWith('bracket')
  })

  it('a boolean result offers Edit boolean, which re-opens the dialog on it', () => {
    const cmd = OBJECT_COMMANDS.find(c => c.id === 'part.editBoolean')
    expect(cmd, 'the part menu has Edit boolean').toBeDefined()
    useCamStore.setState({ project: { ...state().project, geometry: [part('result', { booleanProvenance: {} } as never)] } })
    expect(cmd!.present?.(ctx('result'))).toBe(true)
    const open = vi.fn()
    useCamStore.setState({ openBooleanMeshDialog: open })
    void cmd!.run(ctx('result'))
    expect(open).toHaveBeenCalledWith(null, 'result')
  })
})
