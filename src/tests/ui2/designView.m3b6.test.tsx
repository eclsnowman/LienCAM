// @vitest-environment jsdom
//
// M3-B6 round 3: Design's Model view carries the view furniture of the other workspaces: the kit
// View cube (lower left), the view toolbar (bottom centre) and the Show card (lower right) with the
// Model rows (Bodies, Sketches, Origin planes, Construction) through the registry's Show row API.
// No Display menu: the Show card is the one place for view options. The runtime's port turns the
// camera, frames the shown bodies and sets the view style.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import * as THREE from 'three'
import { createDefaultRegistry, WorkspaceRegistryProvider } from '../../ui2/registry'
import { registration as modelRegistration } from '../../ui2/model/registration'
import { EMPTY_SNAPSHOT, setModelPort, type FeatureRow, type ModelActions, type ModelPort, type ModelSnapshot } from '../../ui2/model/modelPort'
import { createRuntimeModelPort } from '../../components/model3d/runtime/useModelPort'
import { useCamStore } from '../../store'
import { useUiPrefs } from '../../store/uiPrefs'
import { MODEL_SHOW_ROWS } from '../../ui2/model/viewShow'
import { BASE_PLANE_NODE_IDS, ORIGIN_NODE_ID } from '../../doc'

const MODEL_AIDS = ['model-grid', 'model-zebra', 'model-curvature', 'model-projection', 'model-hide-isolate']

const row = (id: string, kind: FeatureRow['kind'], over: Partial<FeatureRow> = {}): FeatureRow =>
  ({ id, kind, name: id, suppressed: false, inheritedSuppressed: false, rolledBack: false, hidden: false, degraded: false, genesis: false, ...over })

const SNAP: ModelSnapshot = {
  ...EMPTY_SNAPSHOT,
  features: [
    row('datum:XY', 'datum', { genesis: true }), row('datum:YZ', 'datum', { genesis: true }),
    row('S1', 'sketch'), row('S2', 'sketch', { hidden: true }), row('F1', 'feature'),
    row('D1', 'datum', { hidden: true }), row('S9', 'sketch', { rolledBack: true }),
  ],
  bodies: [{ id: 'B1', name: 'Body 1', visible: true }, { id: 'B2', name: 'Body 2', visible: false }],
  display: { mode: 'shaded-edges' },
}

function fakePort(snap: ModelSnapshot, actions: ModelActions): ModelPort {
  const port: ModelPort = { snapshot: () => snap, subscribe: () => () => {}, actions }
  setModelPort(port)
  return port
}

/** The Model registration's pieces, looked up the way the shell finds them. */
function modelPieces() {
  const registry = createDefaultRegistry({ modules: {} })
  registry.register(modelRegistration)
  const overlay = (id: string) => {
    const found = [...registry.viewOverlays('model', 'left'), ...registry.viewOverlays('model', 'right')].find(o => o.id === id)
    expect(found, id).toBeDefined()
    return (found as NonNullable<typeof found>).Component
  }
  // the four kinds of the model (M3-B2 adds the view aids after them: zebra, curvature, projection, hide and isolate)
  return { registry, overlay, rows: registry.showRows('model').filter(r => !MODEL_AIDS.includes(r.id)) }
}

const genesisBefore = useUiPrefs.getState().workbenchHiddenGenesisIds
beforeEach(() => { useUiPrefs.setState({ workbenchHiddenGenesisIds: [] }) })
afterEach(() => { cleanup(); setModelPort(undefined); useUiPrefs.setState({ workbenchHiddenGenesisIds: genesisBefore }) })

describe('M3-B6 Model view furniture', () => {
  it('Origin planes hides the three datum squares and leaves the origin triad visible', () => {
    fakePort({ ...SNAP, features: [ORIGIN_NODE_ID, ...BASE_PLANE_NODE_IDS].map(id => row(id, 'datum', { genesis: true })) }, {})
    const planes = MODEL_SHOW_ROWS.find(r => r.id === 'model-planes')!
    planes.toggle()
    expect(useUiPrefs.getState().workbenchHiddenGenesisIds).toEqual(BASE_PLANE_NODE_IDS)
    expect(planes.isOn(useCamStore.getState())).toBe(false)
    planes.toggle()
    expect(useUiPrefs.getState().workbenchHiddenGenesisIds).toEqual([])
  })

  it('Design and its active sketch have the Grid row on the original viewer.showGrid flag', () => {
    fakePort(SNAP, {})
    const { registry, overlay } = modelPieces()
    const ModelShowCard = overlay('model-showcard')
    const initial = useCamStore.getState().viewer.showGrid
    render(<WorkspaceRegistryProvider registry={registry}><ModelShowCard /></WorkspaceRegistryProvider>)
    fireEvent.click(screen.getByTestId('ui2-model-showcard').querySelector('.kit-showcard-header') as HTMLElement)
    const grid = screen.getByRole('checkbox', { name: 'Grid' }) as HTMLInputElement
    try {
      expect(grid.checked).toBe(initial)
      fireEvent.click(grid)
      expect(useCamStore.getState().viewer.showGrid).toBe(!initial)
      fireEvent.click(grid)
      expect(useCamStore.getState().viewer.showGrid).toBe(initial)
    } finally {
      if (useCamStore.getState().viewer.showGrid !== initial) useCamStore.getState().toggleViewerFlag('showGrid')
    }
  })

  it('registers the cube, the view toolbar and the Show card for Model, and no Display menu', () => {
    const registry = createDefaultRegistry({ modules: {} })
    registry.register(modelRegistration)
    expect(registry.viewOverlays('model', 'left').map(o => o.id)).toEqual(['model-viewcube'])
    expect(registry.viewOverlays('model', 'right').map(o => o.id)).toEqual(['model-viewtoolbar', 'model-showcard'])
    expect(registry.showRows('model').map(r => r.id)).toEqual(['model-bodies', 'model-sketches', 'model-planes', 'model-construction', ...MODEL_AIDS])
    expect([...registry.viewOverlays('model', 'left'), ...registry.viewOverlays('model', 'right')].some(o => /display/.test(o.id))).toBe(false)
  })

  it('lists bodies, sketches, origin planes and construction while the model has them; rolled-back features are not counted', () => {
    const { rows } = modelPieces()
    const state = useCamStore.getState()
    fakePort(SNAP, {})
    useUiPrefs.setState({ workbenchHiddenGenesisIds: ['datum:XY', 'datum:YZ'] })
    expect(rows.map(r => [r.id, r.present?.(state) ?? true, r.isOn(state)])).toEqual([
      ['model-bodies', true, true], ['model-sketches', true, true], ['model-planes', true, false], ['model-construction', true, false],
    ])
    fakePort({ ...SNAP, bodies: [], features: [row('S9', 'sketch', { rolledBack: true })] }, {})
    expect(rows.map(r => r.present?.(state) ?? true)).toEqual([false, false, false, false])
  })

  it('a Show row is lit while any of its kind shows; a press hides all of it, the next press shows all of it', () => {
    const toggleBodyVisible = vi.fn(), toggleHidden = vi.fn()
    fakePort(SNAP, { toggleBodyVisible, toggleHidden })
    const rows = Object.fromEntries(modelPieces().rows.map(r => [r.id, r]))
    expect(Object.keys(rows)).toEqual(['model-bodies', 'model-sketches', 'model-planes', 'model-construction'])
    const state = useCamStore.getState()
    expect(rows['model-bodies'].isOn(state)).toBe(true)
    expect(rows['model-construction'].isOn(state)).toBe(false)
    rows['model-bodies'].toggle()
    expect(toggleBodyVisible.mock.calls).toEqual([['B1']])
    rows['model-sketches'].toggle()
    expect(toggleHidden.mock.calls).toEqual([['S1']])
    toggleHidden.mockClear()
    rows['model-construction'].toggle()
    expect(toggleHidden.mock.calls).toEqual([['D1']])
    rows['model-planes'].toggle()
    expect(useUiPrefs.getState().workbenchHiddenGenesisIds).toEqual(['datum:XY', 'datum:YZ'])
    expect(rows['model-planes'].isOn(state)).toBe(false)
    rows['model-planes'].toggle()
    expect(useUiPrefs.getState().workbenchHiddenGenesisIds).toEqual([])
  })

  it('the Show card draws the Model rows and hides the bodies; the toolbar fits and turns to iso', () => {
    const fitView = vi.fn(), setCameraView = vi.fn(), toggleBodyVisible = vi.fn()
    fakePort(SNAP, { fitView, setCameraView, toggleBodyVisible })
    const { registry, overlay } = modelPieces()
    const [ModelViewCube, ModelViewToolbar, ModelShowCard] = ['model-viewcube', 'model-viewtoolbar', 'model-showcard'].map(overlay)
    render(
      <WorkspaceRegistryProvider registry={registry}>
        <div className="ui2-overlays"><ModelViewCube /><ModelViewToolbar /><ModelShowCard /></div>
      </WorkspaceRegistryProvider>,
    )
    expect(screen.getByTestId('ui2-model-viewcube')).toBeTruthy()
    fireEvent.click(screen.getByTestId('ui2-model-showcard').querySelector('.kit-showcard-header') as HTMLElement)
    expect(screen.getByTestId('ui2-model-showcard').textContent).toMatch(/Bodies.*Sketches.*Origin planes.*Construction/)
    fireEvent.click(screen.getByTestId('ui2-vtool-model-fit'))
    expect(fitView).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByTestId('ui2-vtool-model-iso'))
    expect(setCameraView).toHaveBeenCalledWith('iso')
    // M3-B2: what is shown is set in the Show card only (the toolbar's bodies toggle left it)
    expect(screen.queryByTestId('ui2-vtool-model-bodies')).toBeNull()
    fireEvent.click(within(screen.getByTestId('ui2-model-showcard')).getByRole('checkbox', { name: 'Bodies' }))
    expect(toggleBodyVisible).toHaveBeenCalledWith('B1')
  })

  it('the toolbar\'s View style button opens and shuts the Show card at its Look (11-01: the view styles one click from the view)', () => {
    fakePort({ ...SNAP, display: { mode: 'shaded-edges' } }, {})
    const { registry, overlay } = modelPieces()
    const [ModelViewToolbar, ModelShowCard] = ['model-viewtoolbar', 'model-showcard'].map(overlay)
    render(
      <WorkspaceRegistryProvider registry={registry}>
        <div className="ui2-overlays"><ModelViewToolbar /><ModelShowCard /></div>
      </WorkspaceRegistryProvider>,
    )
    const card = screen.getByTestId('ui2-model-showcard')
    const look = screen.getByTestId('ui2-vtool-model-look')
    expect(look.getAttribute('data-tooltip')).toBe('View style')
    expect(card.getAttribute('data-open')).toBe('false')
    fireEvent.click(look)
    expect(card.getAttribute('data-open')).toBe('true')
    expect(within(card).getByRole('radiogroup', { name: 'Look' })).toBeTruthy()
    fireEvent.click(look)
    expect(card.getAttribute('data-open')).toBe('false')
  })

  it("the runtime's port turns its camera, reads its orientation, frames the shown bodies and sets the view style", () => {
    const frameBox = vi.fn(), setCameraView = vi.fn(), setDisplayMode = vi.fn()
    const camera = new THREE.PerspectiveCamera()
    const shownMesh = new THREE.Mesh(new THREE.BoxGeometry(10, 20, 30))
    const hiddenMesh = new THREE.Mesh(new THREE.BoxGeometry(500, 500, 500))
    hiddenMesh.visible = false
    const scope = {
      runtimeRef: { current: { camera, frameBox, setCameraView } },
      meshesRef: { current: new Map([['F1', { mesh: shownMesh }], ['F2', { mesh: hiddenMesh }]]) },
      setDisplayMode,
    }
    const port = createRuntimeModelPort(() => scope as never)
    port.actions.setCameraView?.('top')
    expect(setCameraView).toHaveBeenCalledWith('top')
    expect(port.actions.cameraQuaternion?.()).toEqual([0, 0, 0, 1])
    port.actions.fitView?.()
    const [min, max] = frameBox.mock.calls[0] as [THREE.Vector3, THREE.Vector3]
    expect([min.toArray(), max.toArray()]).toEqual([[-5, -10, -15], [5, 10, 15]])
    port.actions.setDisplay?.({ mode: 'unshaded' })
    expect(setDisplayMode).toHaveBeenCalledWith('unshaded')
  })

  it("the Show card's Look follows the Model view style and sets it (M3-B2: the cube only turns the view)", () => {
    const setDisplay = vi.fn()
    const { registry, overlay } = modelPieces()
    const ModelShowCard = overlay('model-showcard')
    fakePort({ ...SNAP, display: { mode: 'unshaded' } }, { setDisplay })
    render(<WorkspaceRegistryProvider registry={registry}><ModelShowCard /></WorkspaceRegistryProvider>)
    fireEvent.click(screen.getByTestId('ui2-model-showcard').querySelector('.kit-showcard-header') as HTMLElement)
    const look = screen.getByRole('radiogroup', { name: 'Look' })
    // all four looks, as the old Display menu had, under the shared Show-card names (WO-3285 catalog,
    // pinned in showCard.m3b2.r6), plus the shared Rendered effect: X-ray is the runtime's translucent mode
    expect(within(look).getAllByRole('radio').map(r => r.textContent)).toEqual(['Shaded', '+ Edges', 'Wire', 'X-ray', 'Rendered'])
    expect(within(look).getByRole('radio', { name: 'Wire' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(within(look).getByRole('radio', { name: 'Shaded' }))
    expect(setDisplay).toHaveBeenCalledWith({ mode: 'shaded-no-edges' })
    fireEvent.click(within(look).getByRole('radio', { name: 'X-ray' }))
    expect(setDisplay).toHaveBeenCalledWith({ mode: 'translucent' })
  })
})
