// @vitest-environment jsdom
// M3-B2 round 6: one place for view options, the Show card (the lead's drawing view-options.png).
// The card in the lower right of every workspace with the 3D view has the Look on top, the same
// "In the view" rows (stock, parts, fixtures and clamps, work origin, the grid with its spacing),
// the toolpath moves folded into one counted row, and fold-out rows; rows that do not apply are left
// out. The Display button, the cube's sliders icon and the show toggles of the toolbars are gone;
// the cube only turns the view, and right-click on it sets and goes to the home view.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentType } from 'react'
import { useCamStore } from '../../store'
import { createWorkspaceRegistry, WorkspaceRegistryProvider, type ShowRowRegistration, type Workspace } from '../../ui2/registry'
import { shellRegistration } from '../../ui2/registry/builtin'
import { registration as viewRegistration } from '../../ui2/view/registration'
import { registration as toolpathRegistration } from '../../ui2/toolpath/registration'
import { registration as simulateRegistration } from '../../ui2/simulate/registration'
import { ShowCard } from '../../components/kit'
import { ViewportContextMenu } from '../../components/viewport/ViewportContextMenu'
import * as viewShow from '../../ui2/model/viewShow'
import { EMPTY_SNAPSHOT, setModelPort, type ModelActions, type ModelSnapshot } from '../../ui2/model/modelPort'
import { createRuntimeModelPort } from '../../components/model3d/runtime/useModelPort'
import { useUiPrefs } from '../../store/uiPrefs'
import { setRenderedEnabled } from '../../lib/viewport/renderedPreferences'
import { useRenderedPreferences } from '../../components/viewport/useRenderedPreferences'
import { RenderedDisplayRegistration } from '../../components/viewport/RenderedDisplayRegistration'

type HostModule = { WorkspaceShowCard: ComponentType<{ workspace: Workspace; look?: { value: string; onChange(v: string): void }; defaultOpen?: boolean }> }
type HomeModule = { setHomeView(): void; goHomeView(): void }

const base = useCamStore.getState()
const later = <T,>(path: string): Promise<T | null> => import(/* @vite-ignore */ path).then(m => m as T, () => null)

beforeEach(() => useCamStore.setState({ project: base.project, viewer: base.viewer }))
afterEach(() => { cleanup(); setRenderedEnabled(false); Reflect.deleteProperty(window, '__cncViewport') })

async function card(workspace: Workspace, extra: ShowRowRegistration[] = [], look?: { value: string; onChange(v: string): void }) {
  const host = await later<HostModule>('../../ui2/shell/ShowCardHost')
  expect(host, 'the one Show card of a workspace (ShowCardHost)').not.toBeNull()
  const registry = createWorkspaceRegistry()
  registry.register(shellRegistration)
  registry.register(viewRegistration)
  registry.register(toolpathRegistration)
  registry.register(simulateRegistration)
  if (extra.length > 0) registry.register({ owner: 'probe', showRows: extra })
  const Card = host!.WorkspaceShowCard
  render(<WorkspaceRegistryProvider registry={registry}><RenderedDisplayRegistration /><Card workspace={workspace} defaultOpen {...(look ? { look } : {})} /></WorkspaceRegistryProvider>)
  return screen.getByTestId('ui2-showcard')
}

// 11-05: each row's on/off is the kit Toggle, whose text is the row's label
const eyes = (el: HTMLElement) => within(el).queryAllByRole('checkbox').map(c => c.closest('.kit-showcard-row')?.querySelector('.kit-toggle-text')?.textContent)
const folds = (el: HTMLElement) => [...el.querySelectorAll('.kit-showcard-out .kit-showcard-fold')].map(b => b.textContent)

describe('M3-B2 r6 one Show card', () => {
  it('Setup, Design and Toolpath list the same In the view rows, the grid with its spacing; a row that does not apply is left out', async () => {
    for (const w of ['setup', 'sketch', 'toolpath'] as const) {
      const el = await card(w)
      const rows = eyes(el)
      expect(rows.slice(0, 2), w).toEqual(['Stock', 'Parts'])
      expect(rows, w).toEqual(expect.arrayContaining(['Work origin', 'Grid']))
      // no fixture and no toolpath in the project: no fixtures row and no move rows, not greyed ones
      expect(rows, w).not.toContain('Fixtures and clamps')
      expect(el.querySelectorAll('[aria-disabled="true"], :disabled')).toHaveLength(0)
      expect(within(el).getByTestId('show-grid-spacing')).toBeTruthy()
      // the section view folds out; height planes need an operation, the seed outline a nest
      // Owner 2026-11-07 9:45 AM Central: the header checkbox directly reveals settings.
      expect(folds(el), w).toEqual([])
      expect(within(el).getByRole('checkbox', { name: 'Section view' })).toBeTruthy()
      cleanup()
    }
    useCamStore.setState({ project: { ...base.project, workholding: { definitions: [], instances: [{ id: 'v' } as never] } } })
    expect(eyes(await card('setup'))).toContain('Fixtures and clamps')
  })

  it('the Look selects Rendered without changing the shade, and + Edges leaves it', async () => {
    const onChange = vi.fn()
    const el = await card('setup', [], { value: 'shaded-edges', onChange })
    function Preference() {
      return <output data-testid="rendered-enabled">{String(useRenderedPreferences().enabled)}</output>
    }
    render(<Preference />)
    const look = within(el).getByRole('radiogroup', { name: 'Look' })
    expect(within(look).getAllByRole('radio').map(r => r.textContent)).toEqual(['Shaded', '+ Edges', 'Wire', 'X-ray', 'Rendered'])
    const edges = within(look).getByRole('radio', { name: '+ Edges' })
    const rendered = within(look).getByRole('radio', { name: 'Rendered' })
    expect(edges.getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('rendered-enabled').textContent).toBe('false')
    fireEvent.click(rendered)
    expect(el.querySelector('[data-fold="viewport-display-modes"]')).toBeNull()
    expect(within(el).queryByLabelText('Rendered metal')).toBeNull()
    expect(within(el).queryByLabelText('Rendered finish')).toBeNull()
    expect(screen.getByTestId('rendered-enabled').textContent).toBe('true')
    expect(rendered.getAttribute('aria-checked')).toBe('true')
    expect(edges.getAttribute('aria-checked')).toBe('false')
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(edges)
    expect(screen.getByTestId('rendered-enabled').textContent).toBe('false')
    expect(edges.getAttribute('aria-checked')).toBe('true')
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(within(look).getByRole('radio', { name: 'Shaded' }))
    expect(onChange).toHaveBeenCalledWith('shaded')
    expect(useCamStore.getState().viewer.shadingMode).toBe(base.viewer.shadingMode)
  })

  it('the header says how much is shown, and a fold-out row opens its controls', async () => {
    const el = await card('setup')
    fireEvent.click(within(el).getByRole('checkbox', { name: 'Stock' }))
    expect(useCamStore.getState().viewer.showStock).toBe(!base.viewer.showStock)
    const header = el.querySelector('.kit-showcard-summary')?.textContent
    // The summary counts view layers; enabled settings now also have header checkboxes (Owner 11-07).
    // V2-CONTACT-AO (1868022ec5): Contact shading is a 'more' row below the view rows, not counted in the header.
    const off = [...el.querySelectorAll<HTMLInputElement>('.kit-showcard-row:not([data-row="view-contact-shading"]) input[type="checkbox"]')].filter(c => !c.closest('.kit-showcard-out') && !c.checked).length
    expect(header).toBe(off === 0 ? 'all' : `all but ${off}`)
    // Owner 2026-11-07: one click, no chevron then enable.
    fireEvent.click(within(el).getByRole('checkbox', { name: 'Section view' }))
    expect(within(el).getByTestId('display-section-axis')).toBeTruthy()
    expect(within(el).queryByTestId('display-section')).toBeNull()
    expect(useCamStore.getState().viewer.sectionEnabled).toBe(true)
  })

  it('enables height planes in one click and remembers individual planes and section settings', async () => {
    // Owner 2026-11-07: compact off rows, directly available settings when on.
    useCamStore.setState({ project: { ...base.project, setups: [{ ...base.project.setups[0], id: 'setup', wcs: { origin: { x: 0, y: 0, z: 0 } }, operations: [{ id: 'op' }] }] as never },
      viewer: { ...base.viewer, showHeightPlanes: false, hiddenHeightPlanes: ['feed'], sectionEnabled: false, sectionPosition: 12, sectionFlip: true } })
    const el = await card('setup')
    expect(within(el).queryByTestId('show-plane-feed')).toBeNull()
    fireEvent.click(within(el).getByRole('checkbox', { name: 'Height planes' }))
    expect((within(within(el).getByTestId('show-plane-feed')).getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
    expect(within(el).queryByText('Show height planes')).toBeNull()
    fireEvent.click(within(el).getByRole('checkbox', { name: 'Height planes' }))
    fireEvent.click(within(el).getByRole('checkbox', { name: 'Height planes' }))
    expect(useCamStore.getState().viewer.hiddenHeightPlanes).toEqual(['feed'])
    fireEvent.click(within(el).getByRole('checkbox', { name: 'Section view' }))
    fireEvent.click(within(el).getByRole('checkbox', { name: 'Section view' }))
    expect(within(el).queryByTestId('display-section-axis')).toBeNull()
    fireEvent.click(within(el).getByRole('checkbox', { name: 'Section view' }))
    expect(useCamStore.getState().viewer).toMatchObject({ sectionPosition: 12, sectionFlip: true })
  })

  it('a row whose lamp reads another source is read again when that source says it changed', async () => {
    let on = false
    const listeners = new Set<() => void>()
    const row: ShowRowRegistration = {
      id: 'probe-bodies', workspace: 'setup', order: 25, group: 'view', labelKey: 'ui2-shell.wo3285:showModel',
      subscribe: n => { listeners.add(n); return () => { listeners.delete(n) } },
      isOn: () => on, toggle: () => undefined,
    }
    const el = await card('setup', [row])
    const box = () => within(el).getByRole('checkbox', { name: 'Part' }) as HTMLInputElement
    expect(box().checked).toBe(false)
    on = true
    act(() => { for (const l of listeners) l() })
    expect(box().checked).toBe(true)
  })
})

describe('Owner 11-07: opening Show lists every move, without a second disclosure', () => {
  it('keeps colour rows and their checkboxes directly available under the counted heading', () => {
    const items = ['Cut', 'Rapid', 'Plunge', 'Lead', 'Finish'].map((label, i) => ({ id: label, label, visible: i !== 1, group: 'Toolpath moves', swatchVar: '--mv-cut' as const }))
    render(<ShowCard title="Show" items={items} onToggle={() => {}} foldedGroup={{ group: 'Toolpath moves', count: '4 of 5' }} testId="s" />)
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(screen.getAllByRole('checkbox')).toHaveLength(5)
    expect(screen.getByText('4 of 5')).toBeTruthy()
    expect(document.querySelectorAll('.kit-showcard-moves .kit-swatch')).toHaveLength(5)
    expect(document.querySelector('[data-fold="group"]')).toBeNull()
  })

  it('persists Edit in view as a user preference and immediately refreshes its checkbox', async () => {
    useUiPrefs.getState().setEditInView(true)
    const el = await card('toolpath')
    fireEvent.click(within(el).getByRole('checkbox', { name: 'Edit in view' }))
    expect(useUiPrefs.getState().editInView).toBe(false)
    expect((within(el).getByRole('checkbox', { name: 'Edit in view' }) as HTMLInputElement).checked).toBe(false)
    await useUiPrefs.persist.rehydrate()
    expect(useUiPrefs.getState().editInView).toBe(false)
    useUiPrefs.getState().setEditInView(true)
  })
})

describe('M3-B2 r6 the cube only turns the view; the Display menu and toolbar toggles are gone', () => {
  it('keeps exactly one display-style button in the toolbar of each CAM view and Model', async () => {
    // Owner 2026-11-07 9:45 AM Central: keep the bottom-centre button, remove the cube duplicate.
    const { ViewOverlays } = await import('../../ui2/shell/ViewOverlays')
    const registry = createWorkspaceRegistry()
    registry.register(viewRegistration)
    for (const workspace of ['setup', 'sketch', 'toolpath', 'simulate'] as const) {
      render(<WorkspaceRegistryProvider registry={registry}><ViewOverlays workspace={workspace} /></WorkspaceRegistryProvider>)
      expect(screen.queryByTestId('ui2-viewcube-look')).toBeNull()
      expect(screen.getAllByTestId('ui2-vtool-look')).toHaveLength(1)
      cleanup()
    }
    const { ModelViewCube, ModelViewToolbar } = await import('../../ui2/model/viewFurniture')
    render(<div className="ui2-overlays"><ModelViewCube /><ModelViewToolbar /></div>)
    expect(screen.queryByTestId('ui2-model-viewcube-look')).toBeNull()
    expect(screen.getAllByTestId('ui2-vtool-model-look')).toHaveLength(1)
  })

  it('registers no Display menu and the view toolbar has no show toggles', async () => {
    expect((viewRegistration.viewOverlays ?? []).map(o => o.id)).not.toContain('view-display')
    const { ViewToolbar } = await import('../../ui2/view/ViewToolbar')
    render(<ViewToolbar />)
    for (const id of ['stock', 'grid', 'model']) expect(screen.queryByTestId(`ui2-vtool-${id}`)).toBeNull()
  })

  it('Set as home view keeps the camera, and Home view puts it back (then offered on the toolbar too)', async () => {
    const home = await later<HomeModule>('../../ui2/shell/homeView')
    expect(home, 'the home view (homeView)').not.toBeNull()
    const pose = { position: { x: 1, y: 2, z: 3 }, target: { x: 0, y: 0, z: 0 }, zoom: 2, frustumSize: 300 }
    const restoreCameraState = vi.fn()
    Object.assign(window, { __cncViewport: { saveCameraState: () => pose, restoreCameraState, markCameraUserPositioned: vi.fn() } })
    const { ViewToolbar } = await import('../../ui2/view/ViewToolbar')
    render(<ViewToolbar />)
    act(() => home!.setHomeView())
    fireEvent.click(screen.getByTestId('ui2-vtool-home'))
    expect(restoreCameraState).toHaveBeenCalledWith(pose)
  })
})

describe('M3-B2 r6 the view\'s empty-space right-click menu opens at the pointer at every scale', () => {
  it('at 125 % the menu sits under the pointer, its place read in its own (zoomed) pixels', () => {
    // the menu is 160 px wide in its own pixels and drawn 200 px wide: the shell zooms it by 1.25
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(160)
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120)
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 200, height: 150, left: 0, top: 0, right: 200, bottom: 150, x: 0, y: 0, toJSON: () => ({}) })
    try {
      render(<ViewportContextMenu at={{ x: 500, y: 400 }} target={{ kind: 'empty' }}
        visibility={{ stock: true, workpiece: true, toolpath: true, grid: true }} onAction={() => {}} onClose={() => {}} />)
      const menu = screen.getByTestId('viewport-context-menu')
      expect([menu.style.left, menu.style.top]).toEqual(['400px', '320px'])
    } finally {
      width.mockRestore(); height.mockRestore(); rect.mockRestore()
    }
  })
})

describe('M3-B2 r6 parity: nothing the old view had is lost', () => {
  const aids = () => {
    const rows = (viewShow as Record<string, unknown>).MODEL_VIEW_AID_ROWS as readonly ShowRowRegistration[] | undefined
    expect(rows, 'the Model view aids in the Show card').toBeDefined()
    return Object.fromEntries(rows!.map(r => [r.id, r]))
  }
  const port = (display: ModelSnapshot['display'], actions: ModelActions) => {
    const snap = { ...EMPTY_SNAPSHOT, display }
    return setModelPort({ snapshot: () => snap, subscribe: () => () => {}, actions })
  }

  it('Model: zebra stripes and the curvature map are rows, the projection a fold-out, hide and isolate only what can act', () => {
    const setDisplay = vi.fn(), hideSelectedFaces = vi.fn(), isolateSelection = vi.fn(), showAll = vi.fn()
    const off = port({ mode: 'shaded-edges', zebra: false, curvature: true, visibility: { faces: 0, bodies: 0, isolate: false, hidden: false } }, { setDisplay, hideSelectedFaces, isolateSelection, showAll })
    const r = aids()
    const state = useCamStore.getState()
    expect([r['model-zebra'].isOn(state), r['model-curvature'].isOn(state)]).toEqual([false, true])
    r['model-zebra'].toggle()
    expect(setDisplay).toHaveBeenLastCalledWith({ zebra: true })
    // nothing selected and nothing hidden: no hide-and-isolate row at all
    expect(r['model-hide-isolate'].present?.(state)).toBe(false)
    const Projection = r['model-projection'].Fold!
    render(<Projection />)
    fireEvent.click(screen.getByRole('radio', { name: 'Orthographic' }))
    expect(useUiPrefs.getState().workbenchCameraProjection).toBe('orthographic')
    cleanup(); off()
    const on = port({ mode: 'shaded-edges', visibility: { faces: 2, bodies: 0, isolate: true, hidden: true } }, { setDisplay, hideSelectedFaces, isolateSelection, showAll })
    expect(r['model-hide-isolate'].present?.(state)).toBe(true)
    const Hide = r['model-hide-isolate'].Fold!
    render(<Hide />)
    expect(screen.getAllByRole('button').map(b => b.textContent)).toEqual(['Hide 2 selected faces', 'End the isolate', 'Show all'])
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }))
    expect(showAll).toHaveBeenCalled()
    on()
  })

  it("the runtime's port isolates the selection, ends an isolate, hides the selected faces and shows all", () => {
    const store = { isolateActive: false, setFaceHidden: vi.fn(), isolateIds: vi.fn(), clearIsolate: vi.fn(), showAll: vi.fn(),
      snapshot: () => ({ hiddenBodyIds: new Set(), hiddenFaceIds: new Set(['f9']), isolate: null }) }
    const scope = { visibilityStoreRef: { current: store }, selectedFaceIdsForUi4: ['f1'], selectedBodyIdsForVisibility: ['b1'],
      measure: { state: { hoveredBodyId: null } }, setZebraDisplay: vi.fn(), setCurvatureDisplay: vi.fn(), setDisplayMode: vi.fn() }
    const p = createRuntimeModelPort(() => scope as never)
    p.actions.isolateSelection?.()
    expect(store.isolateIds).toHaveBeenCalledWith(['b1'], ['f1'])
    store.isolateActive = true
    p.actions.isolateSelection?.()
    expect(store.clearIsolate).toHaveBeenCalled()
    p.actions.hideSelectedFaces?.()
    expect(store.setFaceHidden).toHaveBeenCalledWith('f1', true)
    p.actions.showAll?.()
    expect(store.showAll).toHaveBeenCalled()
    p.actions.setDisplay?.({ zebra: true, curvature: false })
    expect([scope.setZebraDisplay.mock.calls, scope.setCurvatureDisplay.mock.calls]).toEqual([[[true]], [[false]]])
  })

  it("the selected part's tools, set projection plane among them, are in the view toolbar where a part can move", async () => {
    const tools = await later<{ publishViewportTools(t: unknown): void }>('../../components/viewport/viewportTools')
    expect(tools, 'the viewport publishes its part tools (viewportTools)').not.toBeNull()
    const enterProjectPlane = vi.fn()
    act(() => tools!.publishViewportTools({ interactionMode: 'normal', enterLayOnFace: vi.fn(), exitLayOnFace: vi.fn(), enterProjectPlane, exitProjectPlane: vi.fn() }))
    const project = { ...base.project, geometry: [{ id: 'g1', name: 'Bracket', format: 'stl' } as never] }
    useCamStore.setState({ project, viewer: { ...base.viewer, mode: 'setup', selectedGeometryId: 'g1' } })
    const { ViewToolbar } = await import('../../ui2/view/ViewToolbar')
    render(<ViewToolbar />)
    for (const id of ['part-move', 'part-rotate', 'part-drop', 'part-lay', 'part-settle']) expect(screen.getByTestId(`ui2-vtool-${id}`)).toBeTruthy()
    fireEvent.click(screen.getByTestId('ui2-vtool-part-plane'))
    expect(enterProjectPlane).toHaveBeenCalled()
    // where parts do not move (Toolpath, Play) the bar has none of them
    act(() => useCamStore.setState({ viewer: { ...useCamStore.getState().viewer, mode: 'toolpath' } }))
    expect(screen.queryByTestId('ui2-vtool-part-move')).toBeNull()
    act(() => tools!.publishViewportTools(null))
  })
})

// 11-02 one part editor walk: the Show card opened on one part stayed open on the next one.
describe('the Show card starts fresh on every part', () => {
  it('opened on one part, it is shut again when another part opens', async () => {
    const host = await later<HostModule>('../../ui2/shell/ShowCardHost')
    const toggle = await later<{ toggleShowCard(): void }>('../../ui2/shell/showCardOpen')
    const registry = createWorkspaceRegistry()
    registry.register(shellRegistration)
    registry.register(viewRegistration)
    useCamStore.setState({ activeModelItemId: 'p1' })
    const Card = host!.WorkspaceShowCard
    render(<WorkspaceRegistryProvider registry={registry}><Card workspace="model" /></WorkspaceRegistryProvider>)
    const open = () => screen.getByTestId('ui2-showcard').getAttribute('data-open')
    expect(open(), 'starts shut').toBe('false')
    act(() => { toggle!.toggleShowCard() })
    expect(open(), 'opened by the cube button').toBe('true')
    act(() => { useCamStore.setState({ activeModelItemId: 'p2' }) })
    expect(open(), 'another part: shut again').toBe('false')
    useCamStore.setState({ activeModelItemId: base.activeModelItemId })
  })
})
