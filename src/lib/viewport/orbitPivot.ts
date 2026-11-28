import * as THREE from 'three'
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { OrbitAround } from '../../types'

export interface OrbitPivotOptions {
  getOrbitAround?: () => OrbitAround
  /** Model/program roots only; grids, axes and machine furniture are excluded. */
  getOrbitObjects?: () => THREE.Object3D[]
  getOrbitCenter?: () => THREE.Vector3 | null
}

export function visibleOrbitGeometry(roots: THREE.Object3D[]): THREE.Object3D[] {
  const objects = new Set<THREE.Object3D>()
  for (const root of roots) {
    root.updateWorldMatrix(true, true)
    let ancestor: THREE.Object3D | null = root.parent
    while (ancestor?.visible) ancestor = ancestor.parent
    if (ancestor) continue
    root.traverseVisible(obj => {
      const drawable = obj as THREE.Mesh
      const materials = Array.isArray(drawable.material) ? drawable.material : [drawable.material]
      if (drawable.geometry && materials.some(m => m?.visible)) objects.add(obj)
    })
  }
  return [...objects]
}

export function orbitModelCenter(roots: THREE.Object3D[]): THREE.Vector3 | null {
  const box = new THREE.Box3()
  for (const object of visibleOrbitGeometry(roots)) {
    const geometry = (object as THREE.Mesh).geometry
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    if (geometry.boundingBox) box.union(geometry.boundingBox.clone().applyMatrix4(object.matrixWorld))
  }
  return box.isEmpty() ? null : box.getCenter(new THREE.Vector3())
}

const virtualPositions = new WeakMap<OrbitControls, () => THREE.Vector3>()
/** Free-orbit's gesture seed uses the same centred eye as OrbitControls.update. */
export function orbitCameraPosition(controls: OrbitControls): THREE.Vector3 {
  return virtualPositions.get(controls)?.() ?? controls.object.position.clone()
}

/** Keep an off-centre pivot at its existing screen location. OrbitControls
 * normally aims the optical axis at target; simply changing target would jump.
 * Run its existing orbit math with a centred eye, then carry the eye's local
 * offset through the resulting rotation. No projection/frustum changes, and
 * the native damping, angular speed and workspace orbit style are preserved.
 * Last-zoom mode never enters this path. */
export function installOrbitPivot(
  controls: OrbitControls,
  element: HTMLElement,
  options: OrbitPivotOptions,
  isOrbit: (event: PointerEvent) => boolean,
): { dispose(): void } {
  const camera = controls.object as THREE.Camera
  const localOffset = new THREE.Vector3()
  const lastPosition = new THREE.Vector3()
  const lastQuaternion = new THREE.Quaternion()
  const lastTarget = new THREE.Vector3()
  let active = false
  let baseUpdate: typeof controls.update | undefined
  const remember = () => {
    lastPosition.copy(camera.position)
    lastQuaternion.copy(camera.quaternion)
    lastTarget.copy(controls.target)
  }
  const externallyMoved = () => !camera.position.equals(lastPosition) || !camera.quaternion.equals(lastQuaternion) || !controls.target.equals(lastTarget)
  const virtualPosition = () => camera.position.clone().sub(localOffset.clone().applyQuaternion(camera.quaternion))
  virtualPositions.set(controls, () => active ? virtualPosition() : camera.position.clone())
  const reset = () => {
    if (!active) return
    if (!externallyMoved()) {
      // Return to the optical axis before native pan/zoom, preserving the eye
      // and image. A programmatic Fit/view restore owns its own target.
      const depth = virtualPosition().distanceTo(controls.target)
      controls.target.copy(camera.position).addScaledVector(camera.getWorldDirection(new THREE.Vector3()), depth)
    }
    active = false
    localOffset.set(0, 0, 0)
  }
  const update: typeof controls.update = (deltaTime) => {
    if (active && externallyMoved()) { active = false; localOffset.set(0, 0, 0) }
    if (!active) return baseUpdate!(deltaTime)
    camera.position.copy(virtualPosition())
    // Change observers must see the compensated production camera, including
    // the workbench's free-orbit wrapper (installed before our first gesture).
    const dispatch = controls.dispatchEvent
    let changed = false
    controls.dispatchEvent = event => { if (event.type === 'change') changed = true; else dispatch.call(controls, event) }
    let result: boolean | undefined
    try { result = baseUpdate!(deltaTime) } finally {
      controls.dispatchEvent = dispatch
      camera.position.add(localOffset.clone().applyQuaternion(camera.quaternion))
      camera.updateMatrixWorld()
      remember()
    }
    if (changed) controls.dispatchEvent({ type: 'change' })
    return result
  }
  const onDown = (event: PointerEvent) => {
    if (!controls.enabled || event.pointerType === 'touch') return
    const orbit = controls.enableRotate && isOrbit(event)
    const mode = options.getOrbitAround?.() ?? 'last-zoom-point'
    if (!orbit || mode === 'last-zoom-point') { reset(); return }
    if (active && externallyMoved()) { active = false; localOffset.set(0, 0, 0) }
    camera.updateMatrixWorld()
    const direction = camera.getWorldDirection(new THREE.Vector3())
    let pivot: THREE.Vector3 | null = null
    if (mode === 'model-centre') {
      pivot = options.getOrbitCenter?.() ?? orbitModelCenter(options.getOrbitObjects?.() ?? [])
    } else {
      const rect = element.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      const raycaster = new THREE.Raycaster()
      raycaster.setFromCamera(new THREE.Vector2(
        (event.clientX - rect.left) / rect.width * 2 - 1,
        -(event.clientY - rect.top) / rect.height * 2 + 1,
      ), camera)
      const hits = raycaster.intersectObjects(visibleOrbitGeometry(options.getOrbitObjects?.() ?? []), false)
        .filter(hit => camera.layers.test(hit.object.layers))
      pivot = hits[0]?.point.clone() ?? raycaster.ray.intersectPlane(
        new THREE.Plane().setFromNormalAndCoplanarPoint(direction, controls.target), new THREE.Vector3(),
      )
    }
    if (!pivot || !pivot.toArray().every(Number.isFinite)) return
    const depth = THREE.MathUtils.clamp(
      pivot.clone().sub(camera.position).dot(direction),
      Math.max(1e-6, controls.minDistance), controls.maxDistance,
    )
    const centredEye = pivot.clone().addScaledVector(direction, -depth)
    localOffset.copy(camera.position).sub(centredEye).applyQuaternion(camera.quaternion.clone().invert())
    controls.target.copy(pivot)
    active = true
    remember()
    if (!baseUpdate) {
      // Install outside the workspace's existing orbit wrapper; both modes
      // therefore keep that workspace's established rotation math.
      baseUpdate = controls.update.bind(controls)
      controls.update = update
    }
  }
  const onWheel = () => { if (controls.enabled && controls.enableZoom) reset() }
  element.addEventListener('pointerdown', onDown, true)
  element.addEventListener('wheel', onWheel, { capture: true, passive: true })
  return { dispose: () => {
    reset()
    if (controls.update === update && baseUpdate) controls.update = baseUpdate
    virtualPositions.delete(controls)
    element.removeEventListener('pointerdown', onDown, true)
    element.removeEventListener('wheel', onWheel, true)
  } }
}
