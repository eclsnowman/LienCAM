// Owner 11-05: "trying to move the model by selecting it and choosing the gizmo moves the gizmo but
// not the model, and not the auto stock tied to it." In a setup that keeps its own part list, the
// bed scene holds each part at its link's pose, every frame (enforceBedScene). A gizmo drag moved
// the part's group, and the next frame put it straight back: only the gizmo moved. These drive the
// real gizmo route (TransformControls' change and dragging-changed handlers, then the frame's
// enforceBedScene) on a STEP-style part (the bounds pivot proxy) and an STL-style one (direct).
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { CNCViewport } from '../../lib/viewport/CNCViewport'

vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined })

class FakeTransformControls {
  object: THREE.Object3D | undefined
  dragging = false
  mode = 'translate'
  axis: string | null = 'X'
  attach(object: THREE.Object3D) { this.object = object; return this }
  detach() { this.object = undefined; return this }
  setMode(mode: string): void { this.mode = mode }
}

interface Vp {
  partGroups: Map<string, THREE.Group>
  transformControls: FakeTransformControls
  selectedPartId: string | null
  geometry2dGizmoProxy: THREE.Object3D | null
  setBedScene: CNCViewport['setBedScene']
  enforceBedScene: () => void
  attach2DGizmoProxy: (group: THREE.Group) => void
  handleTransformControlsChange: () => void
  handleTransformDraggingChanged: (event: { value: boolean }) => void
  moveSelectedPartTo: CNCViewport['moveSelectedPartTo']
}

const PART = 'step-part'

function makeVp(direct: boolean) {
  const drops: Array<{ id: string; position: { x: number; y: number; z: number } }> = []
  const vp = Object.create(CNCViewport.prototype)
  const scene = new THREE.Scene()
  const workpiece = new THREE.Group()
  scene.add(workpiece)
  const group = new THREE.Group()
  group.name = PART
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(80, 60, 20), new THREE.MeshBasicMaterial())
  mesh.position.set(40, 30, 10)
  group.add(mesh)
  group.position.set(-40, -30, 0)
  workpiece.add(group)
  Object.assign(vp, {
    scene,
    workpieceGroup: workpiece,
    partGroups: new Map([[PART, group]]),
    geometry2dGroups: new Map(),
    bedHidden: new Set<string>(),
    bedCopyGroups: new Map(),
    fixedStockBoxes: new Map(),
    bedFitUntil: 0,
    bedSeeThroughIds: [],
    operationFocus: null,
    partMaterials: new Map(),
    selectedPartId: PART,
    geometry2dGizmoProxy: null,
    geometry2dGizmoGroup: null,
    geometry2dGizmoLastWorld: new THREE.Matrix4(),
    partMovePlaneDrag: null,
    partMoveShiftHeld: false,
    transformControls: new FakeTransformControls(),
    controls: { enabled: true },
    stockGizmoSphere: null,
    stockGizmoId: null,
    loadRenderRequested: false,
    rebuildStock: () => {},
    requestRender: () => {},
    syncPartOpacity: () => {},
    setBedHoles: () => {},
    setBedKeepOuts: () => {},
    updateSelectableObjects: () => {},
    onPartTransformChange: (id: string, position: { x: number; y: number; z: number }) => { drops.push({ id, position }) },
  })
  const v = vp as Vp
  if (direct) v.transformControls.attach(group)
  else v.attach2DGizmoProxy(group)
  // the setup's link pose, where the bed scene holds the part
  v.setBedScene({ hiddenIds: [], stockIds: null, poses: [{ id: PART, position: { x: -40, y: -30, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }], copies: [] })
  return { v, group, drops }
}

/** One drag of the gizmo by +25 mm in X: press, a few frames of motion, release. */
function drag(v: Vp, dx: number): void {
  const tc = v.transformControls
  tc.dragging = true
  v.handleTransformDraggingChanged({ value: true })
  const handle = tc.object!
  for (let i = 1; i <= 5; i++) {
    handle.position.x += dx / 5
    handle.updateMatrixWorld(true)
    v.handleTransformControlsChange()
    v.enforceBedScene()
  }
  tc.dragging = false
  v.handleTransformDraggingChanged({ value: false })
  v.enforceBedScene()
}

describe('the Move gizmo moves a part the setup holds at its link pose', () => {
  for (const direct of [false, true]) {
    const kind = direct ? 'an STL part (gizmo on the part)' : 'a STEP part (gizmo on its pivot)'
    it(`${kind}: the part follows the gizmo while dragging`, () => {
      const { v, group } = makeVp(direct)
      const tc = v.transformControls
      tc.dragging = true
      v.handleTransformDraggingChanged({ value: true })
      tc.object!.position.x += 25
      tc.object!.updateMatrixWorld(true)
      v.handleTransformControlsChange()
      v.enforceBedScene()
      expect(group.position.x).toBeCloseTo(-15, 6)
    })

    it(`${kind}: the release reports where it was dropped, and the part stays there`, () => {
      const { v, group, drops } = makeVp(direct)
      drag(v, 25)
      expect(drops).toHaveLength(1)
      expect(drops[0].position.x).toBeCloseTo(-15, 6)
      // frames before the store's new link pose arrives keep it where it was dropped
      v.enforceBedScene()
      expect(group.position.x).toBeCloseTo(-15, 6)
    })
  }

  it('a position typed beside the gizmo is held too', () => {
    const { v, group, drops } = makeVp(false)
    expect(v.moveSelectedPartTo({ x: 10, y: -30, z: 0 })).toBe(true)
    v.enforceBedScene()
    expect(group.position.x).toBeCloseTo(10, 6)
    expect(drops[0].position.x).toBeCloseTo(10, 6)
  })

  it('a part nobody holds still goes back to its pose (the bed scene keeps its job)', () => {
    const { v, group } = makeVp(false)
    group.position.x = 99
    v.enforceBedScene()
    expect(group.position.x).toBeCloseTo(-40, 6)
  })
})
