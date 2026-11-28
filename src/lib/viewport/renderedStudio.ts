import * as THREE from 'three'
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js'

/** Finite softboxes give even an orthographic flat plate local reflection
 * and illumination falloff. The private rig is visible only during Rendered
 * draws; its dimensions follow the part, in world millimetres. */
export function createRenderedStudio() {
  RectAreaLightUniformsLib.init()
  const key = new THREE.RectAreaLight(0xffffff, 4)
  const strip = new THREE.RectAreaLight(0xffffff, 3)
  key.name = 'rendered-softbox'; strip.name = 'rendered-strip'
  const group = new THREE.Group()
  group.name = 'rendered-studio'; group.visible = false
  group.add(key, strip)
  const fit = (bounds: THREE.Box3) => {
    if (bounds.isEmpty()) return
    const center = bounds.getCenter(new THREE.Vector3()), size = bounds.getSize(new THREE.Vector3())
    const span = Math.max(size.x, size.y, size.z, 0.01)
    key.width = span * 1.1; key.height = span * 0.65
    key.position.copy(center).add(new THREE.Vector3(-0.5, 0.6, 0.7).multiplyScalar(span))
    strip.width = span * 0.25; strip.height = span * 1.4
    strip.position.copy(center).add(new THREE.Vector3(0.9, 0.3, 0.5).multiplyScalar(span))
    key.lookAt(center); strip.lookAt(center)
    group.updateMatrixWorld(true)
  }
  return { group, fit, dispose: () => { group.removeFromParent(); key.dispose(); strip.dispose() } }
}
