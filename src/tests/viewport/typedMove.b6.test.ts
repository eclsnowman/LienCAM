// In-view handles B6 (Architect YES 11-03): Setup Move's typed position. A typed move must land
// exactly where the equivalent gizmo drag lands: the same onPartTransformChange call (so the same
// vise / clamp / model item / part link routing in Viewport.tsx) once, which is one undo step.
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { CNCViewport } from '../../lib/viewport/CNCViewport'
import type { ModelBodyDisplay } from '../../types'
import { typedPosition } from '../../ui2/setup/moveBox'

vi.stubGlobal('window', {
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
})

class FakeTransformControls {
  object: THREE.Object3D | undefined
  attach(object: THREE.Object3D) { this.object = object; return this }
  detach() { this.object = undefined; return this }
  setMode(): void {}
}

interface VpUnderTest {
  addSTL: CNCViewport['addSTL']
  addBrepModel: CNCViewport['addBrepModel']
  addModelBody: CNCViewport['addModelBody']
  setSelectedPart: CNCViewport['setSelectedPart']
  setPartTransform: CNCViewport['setPartTransform']
  setSTLVisible: CNCViewport['setSTLVisible']
  partGroups: Map<string, THREE.Group>
  geometry2dGizmoProxy: THREE.Object3D | null
  selectedPartId: string | null
  transformControls: FakeTransformControls
  handleTransformControlsChange: () => void
  handleTransformDraggingChanged: (event: { value: boolean }) => void
  getTransformGizmoAnchor: CNCViewport['getTransformGizmoAnchor']
  moveSelectedPartTo: CNCViewport['moveSelectedPartTo']
}

// Same Object.create harness as geometryMoveGizmoPivot.test.ts: real prototype
// methods over hand-assigned instance state (class-field initializers are
// bypassed, so every field a driven method dereferences must be listed here).
function makeVp(onTransform?: (...args: unknown[]) => void): VpUnderTest {
  const vp = Object.create(CNCViewport.prototype)
  Object.assign(vp, {
    partGroups: new Map<string, THREE.Group>(),
    partMaterials: new Map(),
    geometry2dGroups: new Map<string, THREE.Group>(),
    geometry2dLayerMats: new Map(),
    layer2dRequestedVisible: new Map(),
    selectedPartId: null,
    geometry2dGizmoProxy: null,
    geometry2dGizmoGroup: null,
    geometry2dGizmoLastWorld: new THREE.Matrix4(),
    workpieceGroup: new THREE.Group(),
    scene: new THREE.Scene(),
    // add* / paintPartHighlight material colors (DARK_COLORS is module-private).
    colors: { workpiece: 0x8899aa, workpieceEdge: 0x223344, selectedPart: 0xffaa00 },
    // GEO-25: viewport display theme bookkeeping addSTL/addBrepModel/
    // addModelBody now write unconditionally (resolvePartTheme() itself
    // degrades a missing/invalid viewportThemeId to classic on its own; only
    // these two Maps are hard-required by the `.set()` calls).
    viewportThemeId: 'classic',
    partUsesThemeColor: new Map<string, boolean>(),
    partEdgePositions: new Map<string, Float32Array>(),
    // paintPartHighlight -> nest-membership branch state
    partPickPresentation: 'standard',
    partPickSelectedIds: new Set<string>(),
    partPickGlowGroups: new Map<string, THREE.Group>(),
    partPickHoverId: null,
    // clearBrepStateFor state (replace-in-place paths)
    pickedBrepKeys: new Set<string>(),
    brepHighlights: new Map<string, THREE.Object3D>(),
    brepHoverKey: null,
    _geoLocalLoopGroups: new Map<string, THREE.Group>(),
    transformControls: new FakeTransformControls(),
    controls: { enabled: true },
    interactionMode: 'normal',
    sketcher: { isActive: () => false },
    wcsGizmoSphere: null,
    stockGizmoSphere: null,
    stockGizmoId: null,
    rebuildStock: () => {},
    updateSelectableObjects: () => {},
    maybeAutoFit: () => {},
    highlight2D: () => {},
    highlightProjectedLoops: () => {},
    onPartTransformChange: onTransform,
    requestRender: () => {},
  })
  vp.scene.add(vp.workpieceGroup)
  return vp as VpUnderTest
}

type V3 = [number, number, number]

/** 8-corner box tessellation payload for addModelBody. Bounds are what matter
 *  (the pivot derives from Box3), so two triangles suffice. No edges. */
function boxDisplay(min: V3, max: V3): ModelBodyDisplay {
  const [x0, y0, z0] = min
  const [x1, y1, z1] = max
  const positions = [
    x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0,
    x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1,
  ]
  return {
    positions,
    normals: new Array(positions.length).fill(0),
    indices: [0, 1, 2, 4, 5, 6],
    edgePositions: [],
    edgeOffsets: [],
    bbox: { min, max },
  }
}


describe('typed Move = gizmo drag (B6)', () => {
  const setup = () => {
    const calls: unknown[][] = []
    const vp = makeVp((...args) => calls.push(args))
    vp.addModelBody('modelbody:B1', boxDisplay([40, -10, 0], [60, 0, 20]), 'Body', { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 })
    vp.setSelectedPart('modelbody:B1')
    return { vp, calls }
  }

  it('reports the gizmo anchor (the pivot) and the part position a drag writes', () => {
    const { vp } = setup()
    const a = vp.getTransformGizmoAnchor()!
    expect(a.world).toEqual({ x: 50, y: -5, z: 0 })
    expect(a.position).toEqual({ x: 0, y: 0, z: 0 })
  })

  it('a typed move and the same drag store the same pose, each in one commit', () => {
    const drag = setup()
    // drag the pivot proxy by (12, -3, 4) and release
    drag.vp.handleTransformDraggingChanged({ value: true })
    drag.vp.geometry2dGizmoProxy!.position.add(new THREE.Vector3(12, -3, 4))
    drag.vp.geometry2dGizmoProxy!.updateMatrixWorld(true)
    drag.vp.handleTransformControlsChange()
    drag.vp.handleTransformDraggingChanged({ value: false })

    const typed = setup()
    const at = typed.vp.getTransformGizmoAnchor()!.position
    expect(typed.vp.moveSelectedPartTo({ x: at.x + 12, y: at.y - 3, z: at.z + 4 })).toBe(true)

    expect(drag.calls).toHaveLength(1)
    expect(typed.calls).toHaveLength(1)
    const [dId, dPos, dRot] = drag.calls[0] as [string, { x: number; y: number; z: number }, { x: number; y: number; z: number }]
    const [tId, tPos, tRot] = typed.calls[0] as [string, { x: number; y: number; z: number }, { x: number; y: number; z: number }]
    expect(tId).toBe(dId)
    for (const k of ['x', 'y', 'z'] as const) {
      expect(tPos[k]).toBeCloseTo(dPos[k], 9)
      expect(tRot[k]).toBeCloseTo(dRot[k], 9)
    }
    // the gizmo follows the typed move
    expect(typed.vp.getTransformGizmoAnchor()!.world).toEqual({ x: 62, y: -8, z: 4 })
  })

  it('refuses with no selected part or a position that is not a number', () => {
    const { vp, calls } = setup()
    expect(vp.moveSelectedPartTo({ x: NaN, y: 0, z: 0 })).toBe(false)
    vp.setSelectedPart(null)
    expect(vp.getTransformGizmoAnchor()).toBeNull()
    expect(vp.moveSelectedPartTo({ x: 1, y: 0, z: 0 })).toBe(false)
    expect(calls).toHaveLength(0)
  })
})

describe('typedPosition (the box)', () => {
  it('takes each typed axis and keeps the rest', () => {
    expect(typedPosition({ x: 1, y: 2, z: 3 }, { y: '10' })).toEqual({ x: 1, y: 10, z: 3 })
    expect(typedPosition({ x: 1, y: 2, z: 3 }, {})).toEqual({ x: 1, y: 2, z: 3 })
  })
  it('refuses text that is not a length', () => {
    expect(typedPosition({ x: 1, y: 2, z: 3 }, { x: 'abc' })).toBeNull()
  })
})
