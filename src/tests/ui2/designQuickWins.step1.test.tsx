// @vitest-environment jsdom
//
// Design rethink step 1: the four approved quick fixes.
// (a) A 2D import with several layers (Leadscrew_Stepper_Mount, three DXF layers) opens from Edit in
//     Design. Before, the Sketch entry opened nothing for a drawing with 2+ editable layers and the
//     header said "No part open".
// (b) Opening a part shows a bar at once, from the press until the part's model is ready.
// (c) Finish and Cancel sketch read at a glance: filled primary with its check, danger with its
//     cross, and a hover line each.
// (d) A history chip opens a right-click menu at the cursor: Edit, Roll to here, Switch off, Delete.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useCamStore } from '../../store'
import { design } from '../../ui2/context-menu/editPart'
import { EMPTY_SNAPSHOT, setModelPort, type FeatureRow, type ModelActions, type ModelSnapshot } from '../../ui2/model/modelPort'
import { HistoryStrip } from '../../ui2/model/HistoryStrip'
import type { ImportedGeometry, Loop2D } from '../../types'

// opening a sketch posts it to the solver worker; jsdom has none
class StubWorker {
  onmessage: ((e: unknown) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  postMessage(): void {}
  terminate(): void {}
}
vi.stubGlobal('Worker', StubWorker)

// loaded guarded, so a build without them fails its case at an assertion
const openingMod = import.meta.glob('../../ui2/model/partOpening.ts', { eager: true })['../../ui2/model/partOpening.ts'] as typeof import('../../ui2/model/partOpening') | undefined
const barMod = import.meta.glob('../../ui2/model/PartOpeningBar.tsx', { eager: true })['../../ui2/model/PartOpeningBar.tsx'] as typeof import('../../ui2/model/PartOpeningBar') | undefined

const base = useCamStore.getState()
const state = () => useCamStore.getState()

const BBOX = { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 40, z: 0 }, size: { x: 40, y: 40, z: 0 }, center: { x: 20, y: 20, z: 0 } }
const square = (id: string, layerId: string, x: number): Loop2D => ({
  id, layerId, closed: true, type: 'contour', area: 100,
  points: [{ x, y: 0 }, { x: x + 10, y: 0 }, { x: x + 10, y: 10 }, { x, y: 10 }],
})

/** Leadscrew_Stepper_Mount's shape: one DXF row, three layers, geometry on the 2nd and 3rd. */
function threeLayerDxf(): ImportedGeometry {
  return {
    id: 'leadscrew', name: 'Leadscrew_Stepper_Mount.dxf', filename: 'Leadscrew_Stepper_Mount.dxf', type: 'curves_2d', format: 'dxf', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, boundingBox: BBOX,
    layers2d: [
      { id: '0', name: '0', color: '#ffffff', visible: true },
      { id: 'OUTLINE', name: 'OUTLINE', color: '#ffffff', visible: true },
      { id: 'HOLES', name: 'HOLES', color: '#ffffff', visible: true },
    ],
    loops: [square('l1', 'OUTLINE', 0), square('l2', 'HOLES', 20)],
  } as ImportedGeometry
}

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, '', '/?newui=1')
  useCamStore.setState({
    workspace: 'cam', activeModal: null, activeSketch: null, activeModelItemId: null, sketchBlockEditId: null, sketchEntrySnapshot: null,
    project: { ...base.project, geometry: [threeLayerDxf()], modelItems: [] },
    viewer: { ...base.viewer, mode: 'setup', selectedGeometryId: null, selectedLayerId: null },
  })
})
afterEach(() => { cleanup(); openingMod?.endPartOpening(); setModelPort(undefined); useCamStore.setState(base, true); vi.restoreAllMocks(); vi.useRealTimers() })

// One part editor (the owner 11-02, replaces step 1 (a)'s sketch-editor route): a drawing opens as a
// part in the part editor, the same editor a part with a solid uses, never the CAM sketch editor.
describe('one part editor: a 2D drawing opens as a part, like every part', () => {
  /** The store's open and checkpoint, as the part editor would answer them. */
  function stubPartOpen() {
    const opened: string[] = []
    useCamStore.setState({
      flushModelItemDocument: async () => true,
      openModelItem: (id: string) => { opened.push(id); useCamStore.setState({ workspace: 'part', activeModelItemId: id }) },
    })
    return opened
  }
  const settle = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0)) })

  it('Edit part opens the drawing in the part editor with every layer in one sketch, never the CAM sketch editor', async () => {
    const opened = stubPartOpen()
    expect(design.canEditPart({ partId: 'leadscrew', partKind: 'geometry' })).toBe(true)
    act(() => { design.editPart({ partId: 'leadscrew', partKind: 'geometry' }) })
    await settle()
    expect(state().activeSketch, 'no CAM sketch session').toBeNull()
    expect(state().viewer.mode).not.toBe('sketch')
    const row = state().project.geometry.find(g => g.id === 'leadscrew')!
    const partId = row.partItemId
    expect(partId, 'the drawing is a part, same row').toBeDefined()
    expect(opened).toEqual([partId])
    expect(state().workspace).toBe('part')
    // its history's sketch holds all of its drawing layers, each piece on the layer it came from
    const sketch = row.sketches?.[0]
    expect(sketch?.layers.map(l => l.id)).toEqual(['0', 'OUTLINE', 'HOLES'])
    expect(new Set(sketch?.entities.map(e => e.layerId))).toEqual(new Set(['OUTLINE', 'HOLES']))
    // loose, pickable lines: the outline is not wrapped up as one locked block
    expect(sketch?.entities.some(e => e.kind === 'block')).toBe(false)
    // CAM still reads the row's loops, untouched
    expect(row.loops?.map(l => l.id)).toEqual(['l1', 'l2'])
  })

  it('a body row of an older project (no part id on it) offers Edit part too', () => {
    useCamStore.setState(s => ({
      project: {
        ...s.project,
        modelItems: [{ id: 'legacy', name: 'Modeled Part', documentState: 'authored' }],
        geometry: [...s.project.geometry, { ...threeLayerDxf(), id: 'modelbody:F1', name: 'Extrude F1', format: 'model', type: 'mesh', layers2d: [], loops: [] } as ImportedGeometry],
      },
    }))
    expect(design.canEditPart({ partId: 'modelbody:F1', partKind: 'geometry' })).toBe(true)
  })
})

describe('step 1 (b): opening a part shows a bar at once', () => {
  it('Edit in Design on a model shows "Opening <name>..." before the store answers, and it ends on a refusal', async () => {
    expect(openingMod, 'src/ui2/model/partOpening.ts').toBeDefined()
    expect(barMod, 'src/ui2/model/PartOpeningBar.tsx').toBeDefined()
    let answer!: () => void
    const openModelItem = vi.fn(() => new Promise<void>(r => { answer = r }))
    useCamStore.setState({
      openModelItem: openModelItem as never,
      project: { ...state().project, modelItems: [{ id: 'm1', name: 'Bracket' }] },
    })
    const Bar = barMod!.PartOpeningBar
    render(<Bar />)
    expect(screen.queryByTestId('ui2-part-opening')).toBeNull()
    vi.useFakeTimers()
    act(() => { design.editPart({ partId: 'm1', partKind: 'model-item' }) })
    expect(openModelItem).toHaveBeenCalledWith('m1')
    expect(screen.getByTestId('ui2-part-opening-words').textContent).toBe('Opening Bracket...')
    expect(screen.getByTestId('ui2-part-opening').getAttribute('role')).toBe('status')
    // the store answers without opening it (a refusal): the bar goes within the grace
    await act(async () => { answer(); await Promise.resolve() })
    await act(async () => { vi.advanceTimersByTime(6_000) })
    expect(screen.queryByTestId('ui2-part-opening')).toBeNull()
  })

  it('the bar ends once the part is open in the view and its model is ready', async () => {
    expect(openingMod, 'src/ui2/model/partOpening.ts').toBeDefined()
    const runtime = await import('../../components/model3d/runtime/modelRuntimeTools')
    const { workbenchText } = await import('../../components/model3d/runtime/workbenchBasics')
    const ready = { mounted: true, status: workbenchText('SolidsWorkbenchPage.ready'), busy: false, mode: null, picking: false, sections: [] }
    const spy = vi.spyOn(runtime, 'getModelRuntimeState').mockReturnValue({ ...ready, mounted: false })
    useCamStore.setState({ project: { ...state().project, modelItems: [{ id: 'm1', name: 'Bracket' }] } })
    setModelPort({ snapshot: () => ({ ...EMPTY_SNAPSHOT, loading: true }), subscribe: () => () => {}, actions: {} })
    vi.useFakeTimers()
    openingMod!.openModelWithProgress('Bracket', 'm1', () => { useCamStore.setState({ workspace: 'part', activeModelItemId: 'm1' }) })
    expect(openingMod!.partOpening()?.name).toBe('Bracket')
    // committed and mounted, but the first rebuild is still running: the bar stays
    spy.mockReturnValue(ready)
    vi.advanceTimersByTime(300)
    expect(openingMod!.partOpening()).not.toBeNull()
    // the rebuild finished
    setModelPort({ snapshot: () => EMPTY_SNAPSHOT, subscribe: () => () => {}, actions: {} })
    vi.advanceTimersByTime(300)
    expect(openingMod!.partOpening()).toBeNull()
  })

  it('a snapshot read between polls does not swallow the change: the model\'s groups still hear "loaded"', async () => {
    // the bar reads the port while it waits; the runtime port then never told its screens the
    // model had finished opening, and Construction kept saying "Loading Model..."
    const { createRuntimeModelPort } = await import('../../components/model3d/runtime/useModelPort')
    const { workbenchText } = await import('../../components/model3d/runtime/workbenchBasics')
    let status = 'booting'
    const scope = () => ({
      folders: { list: () => [] }, dialog: { kind: 'none' }, dressUpPickMode: { kind: 'none' }, displayMode: 'shaded', zebra: false, curvature: false,
      visibilityStoreRef: { current: { snapshot: () => ({ hiddenBodyIds: new Set(), hiddenFaceIds: new Set(), isolate: null }), isolateActive: false } },
      selectedFaceIdsForUi4: [], selectedBodyIdsForVisibility: [], selectedId: null, workbenchText, status,
      geometryInitFailed: false, documentSeedRef: { current: null }, documentLoadStatus: null, initialDebugScene: undefined, debugSceneLoadStatus: null,
    })
    const p = createRuntimeModelPort(() => scope() as never)
    const heard = vi.fn()
    const off = p.subscribe(heard)
    p.refresh()
    expect(p.snapshot().loading).toBe(true)
    heard.mockClear()
    status = workbenchText('SolidsWorkbenchPage.ready')
    expect(p.snapshot().loading, 'a reader sees it first').toBeUndefined()
    p.refresh()
    expect(heard, 'the screens are still told').toHaveBeenCalled()
    off()
  })

  it('no bar when that part is already the one open', () => {
    expect(openingMod, 'src/ui2/model/partOpening.ts').toBeDefined()
    useCamStore.setState({ workspace: 'part', activeModelItemId: 'm1' })
    const open = vi.fn()
    openingMod!.openModelWithProgress('Bracket', 'm1', open)
    expect(open).toHaveBeenCalled()
    expect(openingMod!.partOpening()).toBeNull()
  })
})

const feature = (id: string, name: string, over: Partial<FeatureRow> = {}): FeatureRow =>
  ({ id, kind: 'feature', name, suppressed: false, inheritedSuppressed: false, rolledBack: false, hidden: false, degraded: false, genesis: false, ...over })

function port(over: Partial<ModelSnapshot>, actions: ModelActions) {
  const snap: ModelSnapshot = { ...EMPTY_SNAPSHOT, ...over }
  setModelPort({ snapshot: () => snap, subscribe: () => () => {}, actions })
}

describe('step 1 (d): a history chip has a right-click menu at the cursor', () => {
  const rows = [feature('s1', 'Sketch 1', { kind: 'sketch' }), feature('e1', 'Extrude 1'), feature('f1', 'Fillet 1', { suppressed: true })]

  it('right-click lists Edit, Roll to here, Switch off, Delete, opened at the pointer', () => {
    port({ features: rows }, { editFeature: vi.fn(), moveMarker: vi.fn(), toggleSuppress: vi.fn(), deleteFeature: vi.fn() })
    render(<HistoryStrip />)
    const chip = screen.getByTestId('model-history-chip-e1')
    fireEvent.contextMenu(chip, { clientX: 300, clientY: 500 })
    const menu = screen.getByTestId('model-history-menu')
    const items = within(menu).getAllByRole('menuitem').map(i => i.textContent)
    expect(items).toEqual(['Edit', 'Roll to here', 'Switch off', 'Delete'])
    expect(menu.getAttribute('aria-label')).toContain('Extrude 1')
  })

  it('each entry runs its action on that chip', async () => {
    const act1: ModelActions = { editFeature: vi.fn(), moveMarker: vi.fn(), toggleSuppress: vi.fn(), deleteFeature: vi.fn(), dependentsOf: () => [] }
    port({ features: rows }, act1)
    render(<HistoryStrip />)
    const pick = (chip: string, entry: string) => {
      fireEvent.contextMenu(screen.getByTestId(`model-history-chip-${chip}`), { clientX: 10, clientY: 10 })
      fireEvent.click(screen.getByTestId(`model-history-menu-${entry}`))
    }
    pick('e1', 'edit')
    expect(act1.editFeature).toHaveBeenCalledWith('e1')
    pick('e1', 'roll')
    expect(act1.moveMarker).toHaveBeenCalledWith({ kind: 'after', nodeId: 'e1' })
    pick('e1', 'switch')
    expect(act1.toggleSuppress).toHaveBeenCalledWith('e1')
    const confirm = vi.fn(async () => true)
    useCamStore.setState({ requestConfirm: confirm as never })
    pick('e1', 'delete')
    await act(async () => { await Promise.resolve() })
    expect(confirm).toHaveBeenCalled()
    expect(act1.deleteFeature).toHaveBeenCalledWith('e1')
  })

  it('a switched-off chip offers Switch on; the last chip rolls to the end', () => {
    const moveMarker = vi.fn()
    port({ features: rows }, { moveMarker, toggleSuppress: vi.fn() })
    render(<HistoryStrip />)
    fireEvent.contextMenu(screen.getByTestId('model-history-chip-f1'), { clientX: 10, clientY: 10 })
    expect(within(screen.getByTestId('model-history-menu')).getAllByRole('menuitem').map(i => i.textContent)).toEqual(['Roll to here', 'Switch on'])
    fireEvent.click(screen.getByTestId('model-history-menu-roll'))
    expect(moveMarker).toHaveBeenCalledWith({ kind: 'end' })
  })

  it('the Menu key opens it from the keyboard', () => {
    port({ features: rows }, { moveMarker: vi.fn() })
    render(<HistoryStrip />)
    fireEvent.keyDown(screen.getByTestId('model-history-chip-s1'), { key: 'ContextMenu' })
    expect(screen.getByTestId('model-history-menu')).toBeTruthy()
  })
})
