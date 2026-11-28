// @vitest-environment jsdom
//
// WO-3377: pick what lies under or behind something else. Through the production viewport class
// (CNCViewport's own click handler and pick sessions, on a small scene: a plate outline with a hole
// in it and a loop on a lower plane under both, a solid with a top face over a hidden floor face,
// and two parts stacked one over the other) and the New UI's right-click (ViewMenuBridge) and its
// Select other list:
//   1. Clicking again at the same spot moves to the next item under it: in plain selection, in an
//      operation card's hole pick box (startHolePick) and in a face pick.
//   2. Right-click while a pick box is armed lists everything under the pointer, hidden ones
//      included; the pointer on an entry lights it; choosing one puts exactly that item in the box.
//   3. In plain selection, the view's menu offers "Select other…" when two things are under the
//      pointer, and the list selects exactly the chosen part.
//
// The list and the pick stack are new modules; they load through import.meta.glob so the tree
// before the change fails at an assertion here, not at an import.
import * as THREE from 'three'
import type { ComponentType } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CNCViewport } from '../../lib/viewport/CNCViewport'
import { startHolePick } from '../../ui2/operation-card/holes'
import { ViewMenuBridge } from '../../ui2/view/ViewMenuBridge'
import { ContextMenuHost } from '../../ui2/context-menu/ContextMenuHost'
import { useCamStore } from '../../store'

type SelectOtherModule = { SelectOtherHost: ComponentType }
const SELECT_OTHER = import.meta.glob<SelectOtherModule>('../../ui2/view/selectOther.tsx')
async function selectOtherModule(): Promise<SelectOtherModule> {
  const load = SELECT_OTHER['../../ui2/view/selectOther.tsx']
  expect(load, 'the view has a Select other list').toBeDefined()
  return load!()
}

// ── the scene ──────────────────────────────────────────────────────────────

function square(id: string, half: number, z: number): THREE.Line {
  const pts = [[-half, -half], [half, -half], [half, half], [-half, half], [-half, -half]].map(([x, y]) => new THREE.Vector3(x, y, z))
  const material = new THREE.LineBasicMaterial({ color: 0x2468ac })
  material.userData.origColor = 0x2468ac
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), material)
  line.name = id
  return line
}

/** Two flat faces of one solid, a top over a floor, as occt-model meshes carry them. */
function solid(geoId: string): THREE.Mesh {
  const quad = (z: number) => [-4, -4, z, 4, -4, z, 4, 4, z, -4, -4, z, 4, 4, z, -4, 4, z]
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([...quad(5), ...quad(1)], 3))
  geometry.userData.faceRanges = new Uint32Array([0, 6, 6, 6])
  geometry.userData.faceTypes = new Uint8Array([0, 0])
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
  mesh.userData.isBrepMesh = true
  mesh.userData.brepGeoId = geoId
  return mesh
}

function plate(z: number): THREE.Mesh {
  return new THREE.Mesh(new THREE.PlaneGeometry(16, 16).translate(0, 0, z), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
}

function makeViewport() {
  const vp = Object.create(CNCViewport.prototype) as CNCViewport
  const outer = square('loop-outer', 8, 0)
  const hole = square('loop-hole', 3, 0)
  const under = square('loop-under', 3, -6)
  const loops = new THREE.Group()
  loops.name = '__wplane_geo-a'
  loops.add(outer, hole, under)
  const solidGroup = new THREE.Group()
  solidGroup.name = 'solid-a'
  solidGroup.add(solid('solid-a'))
  const topGroup = new THREE.Group()
  topGroup.name = 'part-top'
  topGroup.add(plate(9))
  const bottomGroup = new THREE.Group()
  bottomGroup.name = 'part-bottom'
  bottomGroup.add(plate(7))
  for (const g of [loops, solidGroup, topGroup, bottomGroup]) g.updateMatrixWorld(true)
  const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 100)
  camera.position.set(0, 0, 20)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld(true)
  camera.updateProjectionMatrix()
  const domElement = document.createElement('canvas')
  domElement.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) })
  const onPartSelect = vi.fn()
  Object.assign(vp, {
    renderer: { domElement },
    camera,
    mouse: new THREE.Vector2(),
    raycaster: new THREE.Raycaster(),
    mouseDownPos: { x: 50, y: 50 },
    sketcher: { isActive: () => false },
    interactionMode: 'normal',
    selectedPartId: null,
    selectableObjects: [outer, hole, under, topGroup.children[0], bottomGroup.children[0]],
    partGroups: new Map<string, THREE.Group>([['solid-a', solidGroup], ['part-top', topGroup], ['part-bottom', bottomGroup]]),
    geometry2dGroups: new Map<string, THREE.Group>([['geo-a', loops]]),
    projectedLoopGroups: new Map(),
    _worldPlaneLoopGroups: new Map(),
    _geoLocalLoopGroups: new Map(),
    nestGroups: new Map(),
    loopPickCallback: null,
    loopPickAllowedGeoId: null,
    loopPickHoverId: null,
    pickedLoopIds: new Set<string>(),
    pickedBrepKeys: new Set<string>(),
    brepHoverKey: null,
    selectionGlow: 'signature',
    viewportThemeId: 'classic',
    onPartSelect,
    onFaceSelect: vi.fn(),
    onStockSelect: vi.fn(),
    // drawing the picked and hovered overlays needs a GL renderer; what is picked is the state
    rebuildBrepHighlights: () => {},
    refreshBrepHoverOverlay: () => {},
    paintPartHighlight: vi.fn(),
    clearPartPickHover: () => {},
    consumeRightButtonWasDrag: () => false,
    pickOperationAtClientPosition: () => null,
  })
  return { vp, onPartSelect, priv: vp as unknown as Record<string, unknown> }
}

/** A plain left click at window (x, y) through the viewport's own click handler. */
function click(vp: CNCViewport, x = 50, y = 50) {
  const p = vp as unknown as { mouseDownPos: { x: number; y: number }; clickAt?(e: MouseEvent): void }
  expect(typeof p.clickAt, 'the view click runs through the viewport class').toBe('function')
  p.mouseDownPos = { x, y }
  p.clickAt!(new MouseEvent('click', { clientX: x, clientY: y }))
}

beforeEach(() => {
  window.history.replaceState(null, '', '/?newui=1')
  act(() => { useCamStore.setState({ workspace: 'cam' }) })
})
afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, '__cncViewport')
})

// ── 1. click-cycling ───────────────────────────────────────────────────────

describe('WO-3377 clicking again at the same spot picks the next thing under it', () => {
  it('in an operation card hole pick box: hole, then the outline around it, then the loop under both, then back', () => {
    const { vp } = makeViewport()
    Reflect.set(window, '__cncViewport', vp)
    const picked: string[][] = []
    const stop = startHolePick('geo-a', ['loop-outer', 'loop-hole', 'loop-under'], [], ids => picked.push(ids))
    expect(stop).not.toBeNull()
    click(vp)
    expect(picked.at(-1), 'the first click takes the hole, as it always has').toEqual(['loop-hole'])
    click(vp)
    expect(picked.at(-1), 'the second click on the spot takes the outline instead').toEqual(['loop-outer'])
    click(vp)
    expect(picked.at(-1), 'the third takes the loop under both').toEqual(['loop-under'])
    click(vp)
    expect(picked.at(-1), 'and round again').toEqual(['loop-hole'])
    click(vp, 80, 80)
    expect(picked.at(-1), 'a click elsewhere is a fresh pick: it adds the outline there').toEqual(['loop-outer', 'loop-hole'])
    stop!()
  })

  it('in a face pick: the top face, then the hidden floor face behind it', () => {
    const { vp } = makeViewport()
    const faces: { geoId: string; index: number; nowSelected: boolean }[] = []
    vp.setBrepPickMode('face', (sel, nowSelected) => faces.push({ geoId: sel.geoId, index: sel.index, nowSelected }), 'solid-a')
    click(vp)
    click(vp)
    expect(faces, 'the floor behind the top is reached by clicking again, with its exact solid and face').toEqual([
      { geoId: 'solid-a', index: 0, nowSelected: true },
      { geoId: 'solid-a', index: 0, nowSelected: false },
      { geoId: 'solid-a', index: 1, nowSelected: true },
    ])
  })

  it('in plain selection: the part in front, then the part behind it', () => {
    const { vp, onPartSelect } = makeViewport()
    click(vp, 20, 20)
    click(vp, 21, 20)
    expect(onPartSelect.mock.calls.map(c => c[0])).toEqual(['part-top', 'part-bottom'])
  })
})

// ── 2. Select other with a pick box armed ──────────────────────────────────

function renderView() {
  return render(
    <div data-testid="ui2-view">
      <ViewMenuBridge />
    </div>,
  )
}

describe('WO-3377 Select other', () => {
  it('right-click with a hole pick armed lists every loop under the pointer; the chosen one lands in the pick box', async () => {
    const { SelectOtherHost } = await selectOtherModule()
    const { vp, priv } = makeViewport()
    Reflect.set(window, '__cncViewport', vp)
    const picked: string[][] = []
    startHolePick('geo-a', ['loop-outer', 'loop-hole', 'loop-under'], [], ids => picked.push(ids))
    renderView()
    render(<SelectOtherHost />)
    act(() => { fireEvent.contextMenu(screen.getByTestId('ui2-view'), { clientX: 50, clientY: 50 }) })
    const list = screen.getByTestId('ui2-select-other')
    const entries = [0, 1, 2].map(i => screen.getByTestId(`ui2-select-other-item-${i}`))
    expect(list.textContent).toContain('3 here')
    expect(screen.queryByTestId('ui2-select-other-item-3')).toBeNull()
    fireEvent.pointerOver(entries[2])
    expect(priv.loopPickHoverId, 'the pointer on an entry lights its loop').toBe('loop-under')
    fireEvent.click(entries[2])
    expect(picked.at(-1), 'exactly the chosen loop is picked').toEqual(['loop-under'])
    expect(screen.queryByTestId('ui2-select-other')).toBeNull()
    expect(priv.loopPickHoverId, 'the light goes back when the list closes').toBeNull()
  })

  it('right-click with a face pick armed lists the hidden floor face too', async () => {
    const { SelectOtherHost } = await selectOtherModule()
    const { vp } = makeViewport()
    Reflect.set(window, '__cncViewport', vp)
    const faces: number[] = []
    vp.setBrepPickMode('face', (sel, on) => { if (on) faces.push(sel.index) }, 'solid-a')
    renderView()
    render(<SelectOtherHost />)
    act(() => { fireEvent.contextMenu(screen.getByTestId('ui2-view'), { clientX: 50, clientY: 50 }) })
    expect(screen.getByTestId('ui2-select-other-item-0').textContent).toMatch(/Face 1/)
    expect(screen.getByTestId('ui2-select-other-item-1').textContent).toMatch(/Face 2/)
    fireEvent.click(screen.getByTestId('ui2-select-other-item-1'))
    expect(faces).toEqual([1])
  })

  it('in plain selection the view menu offers Select other…, and the list selects the part behind', async () => {
    const { SelectOtherHost } = await selectOtherModule()
    const { vp, onPartSelect } = makeViewport()
    Reflect.set(window, '__cncViewport', Object.assign(vp, {
      pickAtClientPosition: () => ({ kind: 'part', id: 'part-top' }),
    }))
    act(() => {
      useCamStore.setState(s => ({
        project: {
          ...s.project,
          geometry: [
            { id: 'part-top', name: 'Top plate', type: 'curves_2d', loops: [] },
            { id: 'part-bottom', name: 'Bottom plate', type: 'curves_2d', loops: [] },
          ] as never,
        },
      }))
    })
    renderView()
    render(<><ContextMenuHost /><SelectOtherHost /></>)
    act(() => { fireEvent.contextMenu(screen.getByTestId('ui2-view'), { clientX: 20, clientY: 20 }) })
    const entry = screen.getByTestId('kit-ctxmenu-item-view.selectOther')
    fireEvent.click(entry)
    expect(screen.getByTestId('ui2-select-other-item-0').textContent).toContain('Top plate')
    fireEvent.click(screen.getByTestId('ui2-select-other-item-1'))
    expect(onPartSelect).toHaveBeenLastCalledWith('part-bottom')
  })
})
