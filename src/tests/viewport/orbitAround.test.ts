// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { CNCViewport } from '../../lib/viewport/CNCViewport'
import { createNavPresetController } from '../../lib/viewport/navPresetController'
import { installCncViewportNav } from '../../lib/viewport/cncViewportNav'
import { orbitModelCenter } from '../../lib/viewport/orbitPivot'
import { createWorkbenchNavController, installFreeOrbit } from '../../components/model3d/sceneRuntime'
import { persistMerge, persistPartialize, useCamStore } from '../../store'
import type { OrbitAround } from '../../types'
import legacy from '../fixtures/cube-orbit/legacy-default.json'

const original = useCamStore.getState().appSettings
const cleanups: Array<() => void> = []
afterEach(() => { cleanups.splice(0).forEach(f => f()); useCamStore.setState({ appSettings: original }) })

export function rig(mode?: OrbitAround, perspective = false, live = false, workbench = false) {
  const el = document.createElement('canvas')
  document.body.append(el)
  Object.defineProperties(el, { clientWidth: { value: 800 }, clientHeight: { value: 600 } })
  el.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }) as DOMRect
  el.setPointerCapture = () => {}; el.releasePointerCapture = () => {}
  const camera = perspective ? new THREE.PerspectiveCamera(50, 4 / 3, .1, 10000) : new THREE.OrthographicCamera(-80, 80, 60, -60, .1, 10000)
  camera.position.set(0, 0, 120)
  const controls = new OrbitControls(camera, el)
  controls.enableDamping = false
  controls.update()
  const scene = new THREE.Group()
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(90, 70, 10), new THREE.MeshBasicMaterial())
  mesh.position.set(12, 5, 2); scene.add(mesh)
  const options = { zoomToCursor: true, getOrbitAround: () => mode ?? 'last-zoom-point', getOrbitObjects: () => [scene] }
  const nav = workbench ? createWorkbenchNavController(controls, el, options)
    : live ? installCncViewportNav(controls, el, options) : createNavPresetController(controls, el, options)
  const controller = 'controller' in nav ? nav.controller : nav
  controller.apply('liencnc-default', false, false)
  const free = workbench ? installFreeOrbit(controls, camera, el) : undefined
  cleanups.push(() => { free?.dispose(); nav.dispose(); controls.dispose(); mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); el.remove() })
  const pointer = (type: string, x: number, y: number, button = 2, mods = {}) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button, clientX: x, clientY: y, ...mods })
    Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: 'mouse' } })
    el.dispatchEvent(event)
  }
  const zoom = () => el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 570, clientY: 210, deltaY: -250 }))
  const project = (v: THREE.Vector3) => { camera.updateMatrixWorld(); return v.clone().project(camera) }
  const orbit = () => { pointer('pointerdown', 470, 280); pointer('pointermove', 505, 310); pointer('pointerup', 505, 310) }
  const state = () => ({ target: controls.target.toArray(), position: camera.position.toArray(), quaternion: camera.quaternion.toArray(), zoom: camera.zoom })
  return { el, camera, controls, scene, mesh, pointer, zoom, project, orbit, state, controller }
}

describe('Owner 11-07: orbit around', () => {
  it('defaults coasting off, persists the choice, and stops at release without changing the drag', () => {
    expect(useCamStore.getInitialState().appSettings.orbitCoasting).toBe(false)
    const old = { ...original } as Partial<typeof original>; delete old.orbitCoasting
    expect(persistMerge({ appSettings: old }, useCamStore.getInitialState()).appSettings.orbitCoasting).toBe(false)
    const r = rig(undefined, false, true)
    r.controls.enableDamping = true
    r.controls.dampingFactor = .06
    const initial = r.camera.position.clone()
    r.pointer('pointerdown', 470, 280)
    r.pointer('pointermove', 505, 310)
    const dragging = r.state()
    expect(r.camera.position.distanceTo(initial)).toBeGreaterThan(0)
    r.pointer('pointerup', 505, 310)
    expect(r.state()).toEqual(dragging)
    for (let frame = 0; frame < 240; frame++) r.controls.update()
    expect(r.camera.position.distanceTo(new THREE.Vector3(...dragging.position))).toBeLessThan(1e-12)
    expect(r.controls.target.toArray()).toEqual(dragging.target)
    expect(r.camera.quaternion.angleTo(new THREE.Quaternion(...dragging.quaternion))).toBeLessThan(1e-7)
    useCamStore.getState().setOrbitCoasting(true)
    const saved = persistPartialize(useCamStore.getState())
    expect(persistMerge(saved, useCamStore.getInitialState()).appSettings.orbitCoasting).toBe(true)
    r.camera.position.copy(initial); r.controls.target.set(0, 0, 0); r.controls.update()
    r.pointer('pointerdown', 470, 280)
    r.pointer('pointermove', 505, 310)
    expect(r.state()).toEqual(dragging)
    r.pointer('pointerup', 505, 310)
    const released = r.camera.position.clone(); r.controls.update()
    expect(r.camera.position.distanceTo(released)).toBeGreaterThan(0)
  })
  for (const perspective of [false, true]) {
    const kind = perspective ? 'perspective' : 'orthographic'
    it(`${kind}: default is equivalent to the pre-change controller after zoom and orbit`, () => {
      const r = rig(undefined, perspective); r.zoom(); r.orbit()
      const expected = legacy[perspective ? 'perspective' : 'orthographic']
      const actual = r.state()
      for (const key of ['target', 'position', 'quaternion'] as const) actual[key].forEach((n, i) => expect(n).toBeCloseTo(expected[key][i], 10))
      expect(actual.zoom).toBe(expected.zoom)
    })
    it(`${kind}: Last zoom point keeps the zoom target`, () => {
      const r = rig('last-zoom-point', perspective); r.zoom()
      const target = r.controls.target.clone(); expect(target.length()).toBeGreaterThan(0)
      r.orbit(); expect(r.controls.target.distanceTo(target)).toBeLessThan(1e-8)
    })
    for (const hit of [true, false]) it(`${kind}: Mouse pointer ${hit ? 'raycasts visible geometry' : 'falls back to the target depth plane'} without a jump`, () => {
      const r = rig('mouse-pointer', perspective); r.zoom()
      if (!hit) r.scene.visible = false
      r.camera.updateMatrixWorld(); r.scene.updateMatrixWorld(true)
      const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2(470 / 800 * 2 - 1, -(280 / 600 * 2 - 1)), r.camera)
      const expected = hit ? ray.intersectObject(r.mesh)[0].point : ray.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(r.camera.getWorldDirection(new THREE.Vector3()), r.controls.target), new THREE.Vector3())!
      const probes = [new THREE.Vector3(-20, 5, -10), new THREE.Vector3(12, 7, 10), expected]
      const before = probes.map(r.project)
      r.pointer('pointerdown', 470, 280)
      expect(r.controls.target.distanceTo(expected)).toBeLessThan(1e-8)
      r.controls.update()
      probes.forEach((p, i) => expect(r.project(p).distanceTo(before[i])).toBeLessThan(1e-8))
      r.pointer('pointermove', 505, 310)
      expect(r.project(expected).distanceTo(before[2])).toBeLessThan(1e-8)
      r.pointer('pointerup', 505, 310)
      // Native zoom resumes from the compensated eye without a rebase jump.
      const eye = r.camera.position.clone(); r.el.dispatchEvent(new WheelEvent('wheel', { deltaY: 0, clientX: 470, clientY: 280 }))
      expect(r.camera.position.distanceTo(eye)).toBeLessThan(1e-8)
    })
    it(`${kind}: Model centre ignores the zoom target and hidden extents`, () => {
      const r = rig('model-centre', perspective); r.zoom()
      const hidden = r.mesh.clone(); hidden.position.set(10000, 10000, 10000); hidden.visible = false; r.scene.add(hidden)
      const center = new THREE.Vector3(12, 5, 2)
      expect(orbitModelCenter([r.scene])?.distanceTo(center)).toBeLessThan(1e-8)
      const screen = r.project(center)
      r.orbit()
      expect(r.controls.target.distanceTo(center)).toBeLessThan(1e-8)
      expect(r.project(center).distanceTo(screen)).toBeLessThan(1e-8)
    })
  }
  it('persists with navigation preferences, backfills old settings, and reaches an open Control preview', () => {
    expect(useCamStore.getInitialState().appSettings.orbitAround).toBe('last-zoom-point')
    const old = { ...original } as Partial<typeof original>; delete old.orbitAround
    expect(persistMerge({ appSettings: old }, useCamStore.getState()).appSettings.orbitAround).toBe('last-zoom-point')
    const preview = rig(undefined, false, true); preview.zoom()
    useCamStore.getState().setOrbitAround('model-centre')
    preview.orbit(); expect(preview.controls.target.toArray()).toEqual([12, 5, 2])
    const saved = persistPartialize(useCamStore.getState())
    expect(saved.appSettings.orbitAround).toBe('model-centre')
    expect(persistMerge(saved, useCamStore.getInitialState()).appSettings.orbitAround).toBe('model-centre')
    useCamStore.getState().setOrbitAround('mouse-pointer')
    preview.pointer('pointerdown', 470, 280)
    expect(preview.controls.target.distanceTo(new THREE.Vector3(12, 5, 2))).toBeGreaterThan(1)
  })
  it('workbench free orbit retains its style and the selected pointer pivot', () => {
    useCamStore.getState().setOrbitAround('mouse-pointer')
    const r = rig(undefined, true, false, true); r.zoom()
    r.pointer('pointerdown', 470, 280)
    const pivot = r.controls.target.clone(), before = r.project(pivot)
    r.pointer('pointermove', 505, 310); r.pointer('pointerup', 505, 310)
    expect(r.project(pivot).distanceTo(before)).toBeLessThan(1e-8)
    expect(r.controls.target.distanceTo(pivot)).toBeLessThan(1e-8)
  })
  it('selection, pan and disabled rotation do not acquire a pointer pivot; programmatic Fit still owns its target', () => {
    const r = rig('mouse-pointer'); r.zoom(); const target = r.controls.target.clone()
    for (const button of [0, 1]) { r.pointer('pointerdown', 470, 280, button); r.pointer('pointerup', 470, 280, button); expect(r.controls.target.distanceTo(target)).toBeLessThan(1e-8) }
    r.controls.enableRotate = false; r.orbit(); expect(r.controls.target.distanceTo(target)).toBeLessThan(1e-8)
    r.controls.enableRotate = true; r.orbit()
    r.controls.target.set(2, 3, 4); r.camera.position.set(2, 3, 120); r.camera.lookAt(r.controls.target); r.controls.update()
    expect(r.controls.target.distanceTo(new THREE.Vector3(2, 3, 4))).toBeLessThan(1e-8); expect(r.camera.position.distanceTo(new THREE.Vector3(2, 3, 120))).toBeLessThan(1e-8)
  })
})

it('Control model centre uses the same cutting-point extents as Fit, in the moving program frame', () => {
  const r = rig()
  const viewport = Object.create(CNCViewport.prototype) as CNCViewport
  const program = new THREE.Group()
  program.position.set(100, 200, 300)
  Object.assign(viewport, { camera: r.camera, controls: r.controls, container: { clientWidth: 800, clientHeight: 600 }, toolpathGroup: program })
  expect(viewport.fitProgramPointsPreservingView([{ x: 0, y: 10, z: -4 }, { x: 40, y: 30, z: 0 }])).toBe(true)
  const center = (viewport as unknown as { programOrbitCenter: THREE.Vector3 }).programOrbitCenter
  expect(center.distanceTo(new THREE.Vector3(20, 20, -2))).toBeLessThan(1e-8)
  program.position.x += 50
  expect(program.localToWorld(center.clone()).distanceTo(new THREE.Vector3(170, 220, 298))).toBeLessThan(1e-8)
})

it('the CNC scene pivot roots include visible simulated/carved stock and program content', () => {
  const viewport = Object.create(CNCViewport.prototype) as CNCViewport
  const roots = [new THREE.Group(), new THREE.Group(), new THREE.Group(), new THREE.Group(), new THREE.Group(), new THREE.Group(), new THREE.Group(), new THREE.Group()]
  Object.assign(viewport, {
    workpieceGroup: roots[0], stockGroup: roots[1], programFrameGroup: roots[2],
    stockSimGroup: roots[3], voxelSimGroup: roots[4],
    carvedStockGroups: new Map([['carved', roots[5]]]),
    _worldPlaneLoopGroups: new Map([['loop', roots[6]]]), bedCopyGroups: new Map([['copy', roots[7]]]),
  })
  const getRoots = () => (viewport as unknown as { orbitGeometryRoots(): THREE.Object3D[] }).orbitGeometryRoots()
  expect(getRoots()).toEqual(roots)
  const r = rig('mouse-pointer')
  r.scene.remove(r.mesh)
  roots[3].add(r.mesh)
  const nav = createNavPresetController(r.controls, r.el, { getOrbitAround: () => 'mouse-pointer', getOrbitObjects: getRoots })
  nav.apply('liencnc-default', false, false)
  cleanups.push(() => nav.dispose())
  r.pointer('pointerdown', 470, 280)
  // Front surface of the simulated stock is z=7, rather than the target's z=0 depth plane.
  expect(r.controls.target.z).toBeCloseTo(7, 10)
})

it('acquiring a pointer pivot preserves the perspective image at distance limits', () => {
  for (const limit of ['near', 'far']) {
    const r = rig('mouse-pointer', true)
    r.zoom()
    if (limit === 'near') r.controls.minDistance = 200
    else r.controls.maxDistance = 20
    const probes = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(12, 5, 7)]
    const before = probes.map(r.project)
    r.pointer('pointerdown', 470, 280)
    r.controls.update()
    probes.forEach((p, i) => expect(r.project(p).distanceTo(before[i])).toBeLessThan(1e-8))
  }
})
