// @vitest-environment jsdom
//
// WO-3368 round 2 (the owner, 2026-11-03): "We have to think about how it gets
// used across all of the different modes and try and not have it change under
// the user because that's disconcerting."
//
// Oracle: the Settings gesture table (navGestureRows, read from the one
// NAV_PRESETS table) is what every mouse gesture does in EVERY viewport mode.
// Each mode is built from the code that mode runs:
//   - CNCViewport (CAM view, Simulate, and the Control tab's program preview,
//     which has no Viewport.tsx bridge): installCncViewportNav, the seam the
//     CNCViewport constructor calls, fed from the real store.
//   - CAM sketch: the same, plus the sketcher's OrbitArbiter under CNCViewport's
//     policy (orbitPolicy omitted -> 'session').
//   - Part editor (workbench): applyWorkbenchNav, the composition the scene
//     runtime's applyNav calls, with the real right-drag gate.
//   - Part editor sketch: the same with the session flag on, plus the
//     OrbitArbiter under the workbench's 'drag' policy, pressed on every left
//     pointerdown exactly as SketchInteraction does.
//   - Mesh viewer (Control > probing flatness viewer, round 2b):
//     createMeshViewerControls, the controls the modal builds.
// Every drag runs through a REAL OrbitControls and is classified by what the
// camera did. Two stated exceptions, neither of which gives a button a
// DIFFERENT action: inside a sketch session a left press belongs to the sketch
// (it may not orbit), and the CAM sketch view is locked normal to the sketch
// plane (its plane picking assumes the top view), so nothing orbits there.
import { describe, it, expect, afterEach } from 'vitest'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { useCamStore } from '../../store'
import { NAV_PRESETS, navGestureRows, type NavButtonAction, type NavPresetId } from '../../types'
import { installCncViewportNav } from '../../lib/viewport/cncViewportNav'
import {
  applyWorkbenchNav,
  createSketchRightDragOrbitGate,
  createWorkbenchNavController,
} from '../../components/model3d/sceneRuntime'
import { OrbitArbiter } from '../../lib/sketch/sketcher/orbitArbiter'
import { createMeshViewerControls } from '../../components/machine/MeshViewerModal'

type Mods = { shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean }
type Mode = 'CAM view / Control preview' | 'CAM sketch' | 'Part editor' | 'Part editor sketch' | 'Mesh viewer'
const MODES: Mode[] = ['CAM view / Control preview', 'CAM sketch', 'Part editor', 'Part editor sketch', 'Mesh viewer']

function pointer(type: string, x: number, y: number, button: number, mods: Mods): MouseEvent {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button, ...mods })
  Object.defineProperty(e, 'pointerId', { value: 1 })
  Object.defineProperty(e, 'pointerType', { value: 'mouse' })
  return e
}

function makeCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  document.body.appendChild(canvas)
  Object.defineProperty(canvas, 'clientWidth', { value: 800, configurable: true })
  Object.defineProperty(canvas, 'clientHeight', { value: 600, configurable: true })
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0 }) as DOMRect
  ;(canvas as unknown as { setPointerCapture(id: number): void }).setPointerCapture = () => {}
  ;(canvas as unknown as { releasePointerCapture(id: number): void }).releasePointerCapture = () => {}
  return canvas
}

interface Rig {
  camera: THREE.Camera & { zoom: number }
  controls: OrbitControls
  canvas: HTMLCanvasElement
  dispose(): void
}

function buildMode(mode: Mode): Rig {
  const canvas = makeCanvas()
  if (mode === 'Mesh viewer') {
    // The modal's camera: perspective, Y up, looking at the mesh centre.
    const camera = new THREE.PerspectiveCamera(45, 800 / 600, 0.1, 100000)
    camera.position.set(240, 210, 270)
    camera.lookAt(0, 0, 0)
    const { controls, dispose } = createMeshViewerControls(camera, canvas)
    controls.update()
    return { camera, controls, canvas, dispose: () => { dispose(); canvas.remove() } }
  }
  const cnc = mode === 'CAM view / Control preview' || mode === 'CAM sketch'
  // CNCViewport's camera is orthographic; the workbench starts perspective.
  const camera = cnc
    ? new THREE.OrthographicCamera(-400, 400, 300, -300, 0.1, 10000)
    : new THREE.PerspectiveCamera(45, 800 / 600, 0.1, 2000)
  camera.up.set(0, 0, 1)
  camera.position.set(85, -85, 65)
  const controls = new OrbitControls(camera, canvas)
  controls.target.set(0, 0, 0)
  controls.enableDamping = false
  controls.update()
  const cleanups: Array<() => void> = []
  if (cnc) {
    const nav = installCncViewportNav(controls, canvas)
    cleanups.push(() => nav.dispose())
  } else {
    const nav = createWorkbenchNavController(controls, canvas)
    const gate = createSketchRightDragOrbitGate(controls, canvas)
    const a = useCamStore.getState().appSettings
    applyWorkbenchNav(controls, nav, gate, { presetId: a.navPreset, invertZoom: a.invertZoom, invertPan: a.invertPan }, mode === 'Part editor sketch')
    cleanups.push(() => { gate.dispose(); nav.dispose() })
  }
  if (mode === 'CAM sketch' || mode === 'Part editor sketch') {
    const arbiter = new OrbitArbiter({ controls, orbitPolicy: mode === 'Part editor sketch' ? 'drag' : undefined })
    arbiter.enterSession()
    // SketchInteraction presses the arbiter on EVERY left pointerdown (bubble
    // phase, after OrbitControls' own listener) and releases it on pointer-up.
    const down = (e: Event) => { if ((e as MouseEvent).button === 0) arbiter.beginSketchPress() }
    const up = () => arbiter.endSketchPress()
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointerup', up)
    cleanups.push(() => { arbiter.exitSession(); canvas.removeEventListener('pointerdown', down); canvas.removeEventListener('pointerup', up) })
  }
  return { camera, controls, canvas, dispose: () => { cleanups.forEach((c) => c()); controls.dispose(); canvas.remove() } }
}

/** Drag 80 px and name what the camera did. */
function gestureAction(rig: Rig, button: number, mods: Mods): NavButtonAction {
  const { camera, controls, canvas } = rig
  const dir0 = camera.position.clone().sub(controls.target).normalize()
  const dist0 = camera.position.distanceTo(controls.target)
  const zoom0 = camera.zoom
  const target0 = controls.target.clone()
  canvas.dispatchEvent(pointer('pointerdown', 400, 300, button, mods))
  for (const [x, y] of [[420, 320], [440, 340], [460, 360]]) canvas.dispatchEvent(pointer('pointermove', x, y, button, mods))
  canvas.dispatchEvent(pointer('pointerup', 460, 360, button, mods))
  // Zoom first: the workbench zooms toward the cursor, which moves the target
  // too; only a zoom changes the camera distance (or the ortho zoom).
  if (Math.abs(camera.position.distanceTo(controls.target) - dist0) > 1e-6 || Math.abs(camera.zoom - zoom0) > 1e-9) return 'zoom'
  if (controls.target.distanceTo(target0) > 1e-6) return 'pan'
  const dir1 = camera.position.clone().sub(controls.target).normalize()
  if (dir1.angleTo(dir0) > 1e-6) return 'orbit'
  return 'none'
}

function parseGesture(gesture: string): { button: number; mods: Mods } {
  const parts = gesture.toLowerCase().split(' + ')
  const last = parts[parts.length - 1]
  const button = last.startsWith('left') ? 0 : last.startsWith('middle') ? 1 : 2
  return { button, mods: { shiftKey: parts.includes('shift'), ctrlKey: parts.includes('ctrl'), altKey: parts.includes('alt') } }
}

/** What the gesture must do in `mode`: the Settings row, with the two stated
 *  exceptions (a sketch owns the left press; the CAM sketch view never orbits). */
function expected(mode: Mode, button: number, tableAction: NavButtonAction): NavButtonAction {
  if (tableAction !== 'orbit') return tableAction
  if (mode === 'CAM sketch') return 'none'
  if (mode === 'Part editor sketch' && button === 0) return 'none'
  return 'orbit'
}

const original = useCamStore.getState().appSettings
afterEach(() => {
  useCamStore.setState((s) => ({ appSettings: { ...s.appSettings, navPreset: original.navPreset, invertZoom: original.invertZoom, invertPan: original.invertPan } }))
})

describe('WO-3368 round 2: one mouse mapping in every viewport mode', () => {
  for (const presetId of Object.keys(NAV_PRESETS) as NavPresetId[]) {
    it(`${presetId}: every drag gesture in the Settings table does the same thing in every mode`, () => {
      useCamStore.getState().setNavPreset(presetId)
      const table: string[] = []
      const mismatches: string[] = []
      for (const row of navGestureRows(presetId)) {
        if (row.button === 'WHEEL') continue
        const { button, mods } = parseGesture(row.gesture)
        const cells: string[] = []
        for (const mode of MODES) {
          const rig = buildMode(mode)
          const got = gestureAction(rig, button, mods)
          rig.dispose()
          const want = expected(mode, button, row.action)
          cells.push(got === want ? got : `${got} (want ${want})`)
          if (got !== want) mismatches.push(`${mode} / ${row.gesture}: ${got}, Settings says ${row.action}`)
        }
        table.push(`| ${row.gesture} | ${row.action} | ${cells.join(' | ')} |`)
      }
      console.log(`\n${presetId}\n| gesture | Settings | ${MODES.join(' | ')} |\n${table.join('\n')}`)
      expect(mismatches, `${presetId} mapping changes between modes`).toEqual([])
    })
  }

  it('the default: left never orbits in any mode, right drag orbits wherever the view can orbit', () => {
    useCamStore.getState().setNavPreset('liencnc-default')
    for (const mode of MODES) {
      const left = buildMode(mode)
      expect(gestureAction(left, 0, {}), `${mode} left drag`).not.toBe('orbit')
      left.dispose()
      const right = buildMode(mode)
      expect(gestureAction(right, 2, {}), `${mode} right drag`).toBe(mode === 'CAM sketch' ? 'none' : 'orbit')
      right.dispose()
    }
  })

  it('a Settings change reaches an already-open CNCViewport (the Control preview has no other bridge)', () => {
    useCamStore.getState().setNavPreset('liencnc-default')
    const rig = buildMode('CAM view / Control preview')
    expect(gestureAction(rig, 0, {})).toBe('none')
    useCamStore.getState().setNavPreset('left-orbit')
    expect(gestureAction(rig, 0, {})).toBe('orbit')
    rig.dispose()
  })
})
