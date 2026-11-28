// Pick preview (owner 11-05): every pick shows what a click will pick, and snaps, before the click.
//
// One shared rule for the Model workspace's viewport picks. While a tool waits for a pick, the
// pointer hover runs the SAME resolver, with the SAME filter, as the click, so hover and click can
// never disagree:
//   - a face hit tints the face, an edge hit highlights the edge (pickHighlightSelection),
//   - a vertex hit shows a snap marker at the vertex (pickVertexHover -> a preview point glyph).
// The Point palette's vertex type picks exactly that vertex, so the marker is also the ghost of
// the point the click will make.
//
// The census (src/tests/model3d/pickPreviewCensus.test.ts) lists every pick mode and fails on one
// whose click is not mirrored by a hover preview.
import * as THREE from 'three'
import { asNumber } from '../../../theme/viewportColors'
import type { PickHit, SelectionFilterMode } from '../../../viewport3d'
import type { DialogState } from './previewTypes'

/** The palettes whose viewport picks are datum picks: Axis, Plane (picked) and Point, in create. */
export function datumPickArmed(dialog: DialogState): boolean {
  return (dialog.kind === 'axis' || dialog.kind === 'picked-plane' || dialog.kind === 'point-datum') && dialog.mode === 'create'
}

/** The filters a datum palette's click tries, in order; the first that hits wins. */
export function datumPickFilters(dialog: DialogState): readonly SelectionFilterMode[] {
  if (dialog.kind === 'axis' && dialog.mode === 'create') {
    return [dialog.axisType === 'cylinder' ? 'face' : dialog.axisType === 'edge' ? 'edge' : 'vertex']
  }
  if (dialog.kind === 'picked-plane' && dialog.mode === 'create') {
    // LATER-6: a vertex first (the point), else what the other pick wants: a flat face, or the edge
    if (dialog.planeType === 'point-parallel') return ['vertex', 'face']
    if (dialog.planeType === 'edge-normal') return ['vertex', 'edge']
    return [dialog.planeType === 'three-points' ? 'vertex' : dialog.planeType === 'two-edges' ? 'edge' : 'face']
  }
  if (dialog.kind === 'point-datum' && dialog.mode === 'create') {
    // a vertex by itself; otherwise an edge, and failing that the face under the pointer
    return dialog.pointType === 'vertex' ? ['vertex'] : ['edge', 'face']
  }
  return []
}

/** The hit a datum palette's click would take: one resolver for click and hover. */
export function datumPickHit(dialog: DialogState, pickBy: (filter: SelectionFilterMode) => PickHit | null): PickHit | null {
  for (const filter of datumPickFilters(dialog)) {
    const hit = pickBy(filter)
    if (hit !== null) return hit
  }
  return null
}

/** What the shared hover layer shows for a hit: a face tint or edge highlight (by id), or a
 *  vertex snap marker (by point). */
export type PickPreviewTarget =
  | { kind: 'face' | 'edge'; id: string; ownerId: string }
  | { kind: 'vertex'; point: { x: number; y: number; z: number }; ownerId: string }

export function pickPreviewTarget(hit: PickHit | null): PickPreviewTarget | null {
  if (hit === null) return null
  if (hit.kind === 'face' || hit.kind === 'edge') return { kind: hit.kind, id: hit.id, ownerId: hit.bodyId }
  if (hit.kind === 'vertex') return { kind: 'vertex', point: { x: hit.point.x, y: hit.point.y, z: hit.point.z }, ownerId: hit.bodyId }
  return null
}

/** The snap marker: a ring with a dot, a fixed size on screen, drawn over the part (no depth test)
 *  in the B-rep hover colour the CAM viewport's picks use. */
export const PICK_SNAP_MARKER_NAME = 'pick-preview:vertex'
export const PICK_SNAP_MARKER_PX = 28
export function buildPickSnapMarker(point: { x: number; y: number; z: number }): THREE.Object3D {
  const color = asNumber('--vp-brep-hover')
  const over = (c: number, opacity: number) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity, depthTest: false, depthWrite: false, side: THREE.DoubleSide })
  // unit sizes: the group is scaled to PICK_SNAP_MARKER_PX on screen each frame
  const halo = new THREE.Mesh(new THREE.RingGeometry(0.36, 0.5, 40), over(0x000000, 0.5))
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.39, 0.47, 40), over(color, 1))
  const dot = new THREE.Mesh(new THREE.CircleGeometry(0.11, 20), over(color, 1))
  const marker = new THREE.Group()
  marker.name = PICK_SNAP_MARKER_NAME
  marker.position.set(point.x, point.y, point.z)
  for (const [i, part] of [halo, ring, dot].entries()) {
    part.renderOrder = 10 + i
    part.frustumCulled = false
    marker.add(part)
  }
  // A fixed size on screen, facing the camera, under a perspective or an orthographic camera.
  const at = new THREE.Vector3()
  ring.onBeforeRender = (renderer, _scene, camera) => {
    const height = Math.max(1, renderer.domElement.clientHeight || renderer.domElement.height)
    let worldPerPx: number
    if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
      const ortho = camera as THREE.OrthographicCamera
      worldPerPx = (ortho.top - ortho.bottom) / ortho.zoom / height
    } else {
      const persp = camera as THREE.PerspectiveCamera
      const distance = camera.position.distanceTo(marker.getWorldPosition(at))
      worldPerPx = (2 * distance * Math.tan((persp.fov * Math.PI) / 360)) / persp.zoom / height
    }
    const size = PICK_SNAP_MARKER_PX * worldPerPx
    marker.scale.set(size, size, size)
    marker.quaternion.copy(camera.quaternion)
    marker.updateMatrixWorld(true)
  }
  return marker
}

export function disposePickSnapMarker(marker: THREE.Object3D): void {
  marker.traverse((object) => {
    const mesh = object as THREE.Mesh
    mesh.geometry?.dispose()
    const material = mesh.material as THREE.Material | undefined
    material?.dispose()
  })
}

/** Every pick mode in the app, and the hover that previews it. The census test checks each
 *  `click` branch in its source has its `hover` wired in the same file's pointer-move path. */
export interface PickModeCensusRow {
  readonly id: string
  readonly area: 'Design' | 'Setup' | 'Sketch' | 'Toolpath' | 'Probing'
  /** Source file (from src/) that owns the click. */
  readonly file: string
  /** Text of the click entry in that file. */
  readonly click: string
  /** Text of the hover preview that mirrors it (same file unless `hoverFile`). */
  readonly hover: string
}

const SCENE = 'components/model3d/runtime/view/SceneView.tsx'
export const PICK_MODE_CENSUS: readonly PickModeCensusRow[] = [
  // Design: the Model workspace's own pick modes (SceneView's canvas click and pointer move).
  { id: 'point-datum', area: 'Design', file: SCENE, click: 'handleCanvasClick', hover: 'datumPickArmed(dialog)' },
  { id: 'axis', area: 'Design', file: SCENE, click: 'handleCanvasClick', hover: 'datumPickArmed(dialog)' },
  { id: 'picked-plane', area: 'Design', file: SCENE, click: 'handleCanvasClick', hover: 'datumPickArmed(dialog)' },
  { id: 'push-pull', area: 'Design', file: SCENE, click: 'handlePushPullPick', hover: 'handlePickHover' },
  { id: 'fillet-chamfer-shell-draft', area: 'Design', file: SCENE, click: 'handleDressUpPick', hover: 'handlePickHover' },
  { id: 'resize-move-hole', area: 'Design', file: SCENE, click: 'handleResizeHolePick', hover: 'handlePickHover' },
  { id: 'defeature', area: 'Design', file: SCENE, click: 'handleDefeaturePick', hover: 'handleDefeaturePickHover' },
  { id: 'normal-to', area: 'Design', file: SCENE, click: 'handleNormalToFacePick', hover: 'handlePickHover' },
  { id: 'hole-point', area: 'Design', file: SCENE, click: 'holePointCandidateAt', hover: 'setHolePointHover' },
  { id: 'profile', area: 'Design', file: SCENE, click: 'handleProfilePickClick', hover: 'handleProfilePickHover' },
  // P1-86: Extrude open with no armed pick: a click inside a sketch region takes it (profileTarget.ts)
  { id: 'extrude-viewport-profile', area: 'Design', file: SCENE, click: 'offerViewportProfile', hover: 'hoverViewportProfile' },
  { id: 'boolean-body', area: 'Design', file: SCENE, click: 'handleBooleanBodyPick', hover: 'handleBooleanBodyPickHover' },
  { id: 'extrude-target', area: 'Design', file: SCENE, click: 'handleExtrudeTargetPick', hover: 'handleExtrudeTargetPickHover' },
  { id: 'extrude-end-target', area: 'Design', file: SCENE, click: 'handleExtrudeEndTargetPick', hover: 'handleExtrudeEndTargetPickHover' },
  { id: 'stl-chamfer', area: 'Design', file: SCENE, click: 'toggleStlChamferEdgeAt', hover: 'hoverStlChamferEdgeAt' },
  { id: 'stl-fillet', area: 'Design', file: SCENE, click: 'toggleStlFilletEdgeAt', hover: 'hoverStlFilletEdgeAt' },
  { id: 'stl-shell-draft', area: 'Design', file: SCENE, click: 'toggleStlShellFaceAt', hover: "dialog.kind === 'stl-shell' || dialog.kind === 'stl-draft'" },
  { id: 'stl-tool', area: 'Design', file: SCENE, click: 'stlTools.pick', hover: 'stlTools.hover' },
  { id: 'stl-draft', area: 'Design', file: SCENE, click: 'pickStlDraftFaceAt', hover: "dialog.kind === 'stl-shell' || dialog.kind === 'stl-draft'" },
  { id: 'boolean-stl-target', area: 'Design', file: SCENE, click: 'handleBooleanStlTargetPick', hover: 'handleBooleanStlTargetHover' },
  { id: 'relief-face', area: 'Design', file: SCENE, click: 'relief.pickAt', hover: 'relief.hoverAt' },
  { id: 'stl-hole', area: 'Design', file: SCENE, click: 'placeStlHoleAt', hover: 'hoverStlHoleAt' },
  { id: 'stl-body', area: 'Design', file: SCENE, click: 'handleStlBodyClick', hover: 'handleStlBodyHover' },
  // Sketch: New sketch's plane-or-face pick, and the sketch-on-face repair pick.
  { id: 'sketch-plane', area: 'Sketch', file: SCENE, click: 'handleSketchPlanePickClick', hover: 'handleSketchPlanePickHover' },
  { id: 'sketch-face', area: 'Sketch', file: SCENE, click: "sketchMode.kind === 'pick-face'", hover: "sketchMode.kind === 'pick-face'" },
  // The sketch tools click on the snapped point the pointer move previewed.
  { id: 'sketch-tools', area: 'Sketch', file: 'lib/sketch/sketcher/toolController.ts', click: 'clickUsesSnap', hover: 'findSnap' },
]

/** Setup, Toolpath and Probing pick in the CAM viewport (lib/viewport/CNCViewport.ts). Each of its
 *  pick-mode entry points is found by name in the census test and must arm a pointer-move hover;
 *  this is the list as of 11-05, which the census also requires to stay complete. */
export const CAM_PICK_MODE_CENSUS: readonly { readonly method: string; readonly area: PickModeCensusRow['area']; readonly use: string }[] = [
  { method: 'setPartPickMode', area: 'Setup', use: 'whole-part picks (setup parts, nest membership)' },
  { method: 'enterStockCornerPickMode', area: 'Setup', use: 'stock corner' },
  { method: 'enterLayOnFaceMode', area: 'Setup', use: 'lay a part on a face' },
  { method: 'enterSeatFacePickMode', area: 'Setup', use: 'seat a part in the vise' },
  { method: 'enterProjectPlaneMode', area: 'Toolpath', use: 'project onto a plane' },
  { method: 'enterTargetPlaneMode', area: 'Toolpath', use: 'target plane' },
  { method: 'setLoopPickMode', area: 'Toolpath', use: 'boundary loops' },
  { method: 'setBrepPickMode', area: 'Toolpath', use: 'faces and edges (floors, holes, regions)' },
  { method: 'enterVertexPickMode', area: 'Probing', use: 'vertex picks (work zero, probe points)' },
]
