// UI M3 lane B2: the 3D view draws the active bed. Other beds' table gear is hidden, gear the
// setup turns off is hidden, only the active setup's stock shows, linked parts sit at their link
// pose (turned over about the block centre, Z up), unlinked parts are hidden, pattern copies are
// placed beside the part, and a setup without saved links keeps today's drawing.
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { CNCViewport } from '../../lib/viewport/CNCViewport'
import type { Project, Setup, WorkholdingInstance } from '../../types'
import type { Bed, PartLink } from '../../types/beds'
import { planBedScene } from '../../ui2/view/bedScene'

vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined })

const zero = { x: 0, y: 0, z: 0 }
const setup = (id: string, extra: Partial<Setup> = {}): Setup =>
  ({ id, name: id, operations: [], notes: '', wcs: { origin: zero }, stock: {}, ...extra } as unknown as Setup)
const instance = (id: string, definitionId: string, setupIds?: string[]): WorkholdingInstance => ({
  id, definitionId, definitionRevision: 1,
  setupScope: setupIds ? { kind: 'setups', setupIds } : { kind: 'all' },
  worldPose: { position: zero, rotation: zero },
  jointValuesMm: { jaw: 40 },
})
const part = (id: string, position = zero) => ({ id, name: id, format: 'stl', position, rotation: zero })
const link = (id: string, extra: Partial<PartLink> = {}): PartLink => ({
  id: `l-${id}`, partId: id, partKind: 'geometry', pose: { position: { x: 10, y: 20, z: 0 }, rotation: zero }, turn: 'none', ...extra,
})

function project(extra: Partial<Project> = {}): Project {
  return {
    machine: { id: 'm', travel: { x: 600, y: 400, z: 100 } },
    activeSetupId: 'A',
    setups: [setup('A'), setup('B')],
    sceneStock: { mode: 'auto', autoStocks: [], fixedStocks: [] },
    stocks: [],
    geometry: [part('bracket'), part('plate'), { ...part('vise-body'), format: 'stl' }],
    workholding: {
      definitions: [
        { id: 'vise', revision: 1, name: 'Vise', kind: 'vise', components: [{ id: 'body', name: 'Body', geometryId: 'vise-body', localPose: { position: zero, rotation: zero } }] },
        { id: 'clamp', revision: 1, name: 'Clamp', kind: 'clamp', components: [{ id: 'toe', name: 'Toe', geometryId: 'toe-shape', localPose: { position: zero, rotation: zero } }] },
      ],
      instances: [instance('v1', 'vise'), instance('c1', 'clamp', ['C'])],
    },
    ...extra,
  } as unknown as Project
}

const twoBeds: Bed[] = [
  { id: 'b1', name: 'Bed 1', setupIds: ['A', 'B'], tableItemIds: ['v1'] },
  { id: 'b2', name: 'Bed 2', setupIds: ['C'], tableItemIds: [], machine: { id: 'm2', travel: { x: 1200, y: 800, z: 100 } } as unknown as Bed['machine'] },
]

describe('3D view of the active bed (UI M3 B2)', () => {
  it('keeps today\'s drawing for a project with no beds and no links', () => {
    const plan = planBedScene(project())
    expect(plan).toMatchObject({ bedId: 'bed-1', hiddenIds: [], stockIds: null, poses: [], copies: [], travel: null })
  })

  it('hides the other bed\'s table gear and its clamps, and uses the bed\'s own machine', () => {
    const p = project({ beds: twoBeds, setups: [setup('A'), setup('B'), setup('C')], activeSetupId: 'C' })
    const plan = planBedScene(p)
    expect(plan.bedId).toBe('b2')
    expect(plan.hiddenIds).toEqual(['vise-body'])
    expect(plan.travel).toEqual({ x: 1200, y: 800, z: 100 })
    expect(planBedScene({ ...p, activeSetupId: 'A' }).travel).toBeNull()
  })

  it('hides table gear the active setup turns off, only in that setup', () => {
    const p = project({ setups: [setup('A', { gear: [{ equipmentId: 'v1', off: true }] }), setup('B')] })
    expect(planBedScene(p).hiddenIds).toEqual(['vise-body'])
    expect(planBedScene({ ...p, activeSetupId: 'B' }).hiddenIds).toEqual([])
  })

  it('shows only the stock the active setup is bound to', () => {
    const p = project({ setups: [setup('A', { wcs: { origin: zero, stockId: 'sheet-1' } as Setup['wcs'] }), setup('B')] })
    expect(planBedScene(p).stockIds).toEqual(['sheet-1'])
  })

  it('draws linked parts at their link pose and hides the parts the setup does not link', () => {
    const p = project({ setups: [setup('A', { partLinks: [link('bracket')] }), setup('B')] })
    const plan = planBedScene(p)
    expect(plan.poses).toEqual([{ id: 'bracket', position: { x: 10, y: 20, z: 0 }, rotation: zero }])
    expect(plan.hiddenIds).toEqual(['plate'])
  })

  it('draws a part turned over about X with Z still up: Y and Z mirror about the pose point', () => {
    const p = project({ setups: [setup('A', { partLinks: [link('bracket', { turn: 'x' })] }), setup('B')] })
    const [pose] = planBedScene(p).poses
    expect(pose.position).toEqual({ x: 10, y: 20, z: 0 })
    expect(Math.abs(pose.rotation.x) % 360).toBeCloseTo(180)
  })

  it('draws a link hidden by its eye as hidden, and places pattern copies on the bed grid', () => {
    const p = project({ setups: [setup('A', {
      partLinks: [link('bracket', { hidden: true }), link('plate', { pattern: { columns: 2, rows: 2, pitchXMm: 50, pitchYMm: 30 } })],
    }), setup('B')] })
    const plan = planBedScene(p)
    expect(plan.hiddenIds).toEqual(['bracket'])
    expect(plan.copies).toEqual([{ id: 'plate', poses: [
      { position: { x: 60, y: 20, z: 0 }, rotation: zero },
      { position: { x: 10, y: 50, z: 0 }, rotation: zero },
      { position: { x: 60, y: 50, z: 0 }, rotation: zero },
    ] }])
  })

  it('hides a row whose eye is off: the stock, a hold-down, a table item, a part, a whole setup', () => {
    const p = project({ setups: [setup('A', { wcs: { origin: zero, stockId: 'sheet-1' } as Setup['wcs'] }), setup('B')],
      workholding: { ...project().workholding!, instances: [instance('v1', 'vise'), instance('c1', 'clamp', ['A'])] },
      hiddenObjects: ['stock:A', 'hold-down:A:c1', 'table-item:bed-1:v1', 'part:geometry:plate'] })
    const plan = planBedScene(p)
    expect(plan.stockIds).toEqual([])
    expect(plan.hiddenIds).toEqual(['plate', 'vise-body', 'wh-clamp:c1/toe'])
    const whole = planBedScene({ ...p, hiddenObjects: ['setup:A'] })
    expect(whole.stockIds).toEqual([])
    expect(whole.hiddenIds).toEqual(['bracket', 'plate', 'vise-body', 'wh-clamp:c1/toe'])
  })

  it('draws a second side with its first side\'s saved links turned over about its axis', () => {
    const p = project({ activeSetupId: 'B', setups: [setup('A', { partLinks: [link('bracket')] }),
      setup('B', { flipOf: { setupId: 'A', axis: 'y' } })] })
    const plan = planBedScene(p)
    expect(plan.hiddenIds).toEqual(['plate'])
    expect(plan.poses.map(x => x.id)).toEqual(['bracket'])
    const r = plan.poses[0].rotation
    const drawn = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...[r.x, r.y, r.z].map(THREE.MathUtils.degToRad) as [number, number, number], 'XYZ'))
    const halfTurnY = new THREE.Matrix4().makeRotationY(Math.PI)
    drawn.elements.forEach((v, i) => expect(v).toBeCloseTo(halfTurnY.elements[i]))
  })

  it('hides everything on a bed hidden by its eye', () => {
    const p = project({ beds: [{ ...twoBeds[0], hidden: true }], setups: [setup('A'), setup('B')] })
    const plan = planBedScene(p)
    expect(plan.stockIds).toEqual([])
    expect(plan.hiddenIds).toEqual(['bracket', 'plate', 'vise-body'])
  })
})

describe('viewport setBedScene (UI M3 B2)', () => {
  function harness() {
    const vp = Object.create(CNCViewport.prototype) as CNCViewport
    const bracket = new THREE.Group()
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
    mesh.userData.isBodyPresentationMesh = true
    bracket.add(mesh)
    const plate = new THREE.Group()
    const workpiece = new THREE.Group()
    workpiece.add(bracket, plate)
    const stockA = new THREE.Group()
    stockA.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()))
    const stockB = new THREE.Group()
    Object.assign(vp, {
      partGroups: new Map([['bracket', bracket], ['plate', plate]]),
      geometry2dGroups: new Map(),
      fixedStockBoxes: new Map([['A', stockA], ['B', stockB]]),
      nestGroups: new Map(), _worldPlaneLoopGroups: new Map(), _geoLocalLoopGroups: new Map(),
      selectableObjects: [], fixturesVisible: true,
      bedHidden: new Set(), bedCopyGroups: new Map(), bedScene: null,
    })
    return { vp, bracket, plate, workpiece, stockA, stockB }
  }

  it('hides bodies and stocks, holds poses, draws copies, and puts it all back on null', () => {
    const h = harness()
    h.vp.setBedScene({
      hiddenIds: ['plate'], stockIds: ['A'],
      poses: [{ id: 'bracket', position: { x: 5, y: 6, z: 0 }, rotation: { x: 180, y: 0, z: 0 } }],
      copies: [{ id: 'bracket', poses: [{ position: { x: 55, y: 6, z: 0 }, rotation: zero }] }],
      stockStyle: 'outline',
    })
    expect(h.stockA.children[0].visible).toBe(false)
    expect(h.plate.visible).toBe(false)
    expect(h.stockA.visible).toBe(true)
    expect(h.stockB.visible).toBe(false)
    expect(h.bracket.position.toArray()).toEqual([5, 6, 0])
    expect(h.bracket.rotation.x).toBeCloseTo(Math.PI)
    expect(h.workpiece.children.map(c => c.name)).toContain('bed-copies:bracket')
    const selectable = (h.vp as unknown as { selectableObjects: THREE.Object3D[] }).selectableObjects
    expect(selectable).toContain(h.bracket.children[0])

    h.vp.setBedScene(null)
    expect(h.plate.visible).toBe(true)
    expect(h.stockB.visible).toBe(true)
    expect(h.stockA.children[0].visible).toBe(true)
    expect(h.workpiece.children.map(c => c.name)).not.toContain('bed-copies:bracket')
  })
})


// Owner 2026-11-08: adding a bed shows the empty table of its own machine.
it('frames an empty bed machine table after leaving a close model camera', () => {
  const vp = Object.create(CNCViewport.prototype) as CNCViewport
  const table = new THREE.Group()
  table.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-203, -203, 0), new THREE.Vector3(203, 203, 0),
  ])))
  const fit = vi.fn()
  Object.assign(vp, {
    cameraUserPositioned: true, bedFitListening: true,
    bedScene: { stockIds: [] }, partGroups: new Map(), fixedStockBoxes: new Map(),
    bedCopyGroups: new Map(), machineTravelBorderGroup: table, fitBoundsPreservingView: fit,
  })
  vp.frameBedScene(2500, true)
  expect(fit).toHaveBeenCalledTimes(1)
  const bounds = fit.mock.calls[0][0]
  expect(bounds.min.x).toBeLessThanOrEqual(-203)
  expect(bounds.max.x).toBeGreaterThanOrEqual(203)
  expect(bounds.max.x - bounds.min.x).toBeLessThan(738)
})
