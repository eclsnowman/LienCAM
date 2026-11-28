// UI M3 lane B2, round 4 (first-time-user review): the view frames the active setup's stock and
// parts (on open and on Fit), a part turned over in a second setup is drawn see-through, a
// selected part has no move gizmo in Toolpath and Simulate, and Escape clears the view's selection
// unless a field, menu or dialog takes it.
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { CNCViewport } from '../../lib/viewport/CNCViewport'
import type { Project, Setup } from '../../types'
import type { PartLink } from '../../types/beds'
import { planBedScene } from '../../ui2/view/bedScene'
import { escapeTakenElsewhere } from '../../ui2/view/viewMenu'

vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined })

const zero = { x: 0, y: 0, z: 0 }
const setup = (id: string, extra: Partial<Setup> = {}): Setup =>
  ({ id, name: id, operations: [], notes: '', wcs: { origin: zero }, stock: {}, ...extra } as unknown as Setup)
const link = (turn: PartLink['turn']): PartLink => ({ id: 'l1', partId: 'bracket', partKind: 'geometry', pose: { position: zero, rotation: zero }, turn })

function project(setups: Setup[]): Project {
  return {
    machine: { id: 'm', travel: { x: 600, y: 400, z: 100 } },
    activeSetupId: setups[setups.length - 1].id,
    setups,
    sceneStock: { mode: 'auto', autoStocks: [], fixedStocks: [] },
    stocks: [],
    geometry: [{ id: 'bracket', name: 'Bracket', format: 'stl', position: zero, rotation: zero }],
  } as unknown as Project
}

function harness() {
  const vp = Object.create(CNCViewport.prototype) as CNCViewport
  const body = (size: number, at: number) => {
    const group = new THREE.Group()
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), new THREE.MeshStandardMaterial())
    mesh.userData.isBodyPresentationMesh = true
    group.add(mesh)
    group.position.set(at, 0, 0)
    return group
  }
  const bracket = body(10, 0)
  const farGear = body(10, 900)
  const stock = body(20, 0)
  const workpiece = new THREE.Group()
  workpiece.add(bracket, farGear)
  Object.assign(vp, {
    partGroups: new Map([['bracket', bracket], ['wh-clamp:c1/body', farGear]]),
    geometry2dGroups: new Map(), fixedStockBoxes: new Map([['s1', stock]]),
    nestGroups: new Map(), _worldPlaneLoopGroups: new Map(), _geoLocalLoopGroups: new Map(),
    selectableObjects: [], fixturesVisible: true, workpieceGroup: workpiece,
    bedHidden: new Set(), bedCopyGroups: new Map(), bedScene: null,
  })
  return { vp, bracket }
}

describe('a part turned over in a second setup (UI M3 B2)', () => {
  it('is drawn see-through; a part linked as designed is not', () => {
    expect(planBedScene(project([setup('A', { partLinks: [link('x')] })])).seeThrough).toEqual(['bracket'])
    expect(planBedScene(project([setup('A', { partLinks: [link('none')] })])).seeThrough).toEqual([])
    // a second side without saved links draws its parts turned over
    const flip = setup('B', { flipOf: { setupId: 'A', axis: 'x' } } as Partial<Setup>)
    expect(planBedScene(project([setup('A'), flip])).seeThrough).toEqual(['bracket'])
  })

  it('the viewport lowers the body faces and gives them back when the scene ends', () => {
    const h = harness()
    const material = (h.bracket.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial
    h.vp.setBedScene({ hiddenIds: [], stockIds: null, poses: [], copies: [], seeThrough: ['bracket'] })
    expect(material.opacity).toBeLessThan(1)
    expect(material.transparent).toBe(true)
    expect(material.depthWrite).toBe(false)
    h.vp.setBedScene(null)
    expect([material.opacity, material.transparent, material.depthWrite]).toEqual([1, false, true])
  })
})

describe('framing the bed (UI M3 B2)', () => {
  it('Fit frames the shown stock and parts, not gear far off on the table', () => {
    const h = harness()
    const fit = vi.spyOn(h.vp, 'fitBoundsPreservingView').mockReturnValue(true)
    vi.spyOn(h.vp, 'fitCameraToObject').mockImplementation(() => undefined)
    h.vp.setBedScene({ hiddenIds: [], stockIds: ['s1'], poses: [], copies: [] })
    h.vp.fitAll()
    expect(fit).toHaveBeenCalledTimes(1)
    const box = fit.mock.calls[0][0]
    // stock 20 mm and part 10 mm about the origin, with room round them; the clamp at x 900 is out
    expect(box.max.x).toBeLessThan(100)
    expect(box.min.x).toBeLessThan(-10)
  })
})

describe('the move gizmo (UI M3 B2)', () => {
  it('is not put on a selected part while gizmos are off; the part still shows selected', () => {
    const h = harness()
    const attach = vi.fn()
    const paint = vi.fn()
    h.bracket.userData.originIsVisiblePivot = true
    Object.assign(h.vp, {
      transformControls: { attach, detach: vi.fn(), object: null },
      interactionMode: 'normal', wcsGizmoSphere: null, stockGizmoSphere: null, selectedPartId: null, partPickSelectedIds: new Set(),
      inSketchView: () => false, clear2DGizmoProxy: () => undefined, paintPartHighlight: paint,
    })
    expect(typeof h.vp.setPartGizmoAllowed).toBe('function')
    h.vp.setPartGizmoAllowed(false)
    h.vp.setSelectedPart('bracket')
    expect(attach).not.toHaveBeenCalled()
    expect(paint).toHaveBeenCalledWith('bracket', true)
    h.vp.setPartGizmoAllowed(true)
    expect(attach).toHaveBeenCalledWith(h.bracket)
  })
})

describe('Escape in the view (UI M3 B2)', () => {
  it('belongs to a field, an open menu or a dialog first', () => {
    expect(typeof escapeTakenElsewhere).toBe('function')
    const none = { querySelector: () => null }
    const menu = { querySelector: () => ({}) as Element }
    expect(escapeTakenElsewhere({ tagName: 'INPUT', isContentEditable: false } as unknown as EventTarget, none)).toBe(true)
    expect(escapeTakenElsewhere({ tagName: 'DIV', isContentEditable: false } as unknown as EventTarget, menu)).toBe(true)
    expect(escapeTakenElsewhere({ tagName: 'DIV', isContentEditable: false } as unknown as EventTarget, none)).toBe(false)
  })
})
