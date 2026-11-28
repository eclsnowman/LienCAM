// Speed G7: Toolpath <-> Simulate without GL program links on the switch.
//
// On the tray scallop the switch stalled the page on program links: opening Simulate drew the tool
// marker's Phong materials for the first time, and coming back to Toolpath re-created the open
// operation's part outline (Simulate disposes it, and three frees a program with its last material).
// Their programs depend only on the material settings and the scene's lights, never on the tool or
// the part. So the viewport compiles one stand-in of each with the SAME materials, once, while the
// page is idle, and keeps them: the programs exist before the first switch and are never freed.
// Nothing is added to the scene and nothing is drawn. compile() only issues the compile and link
// calls; settleModeSwitchShaders then lets three read each program once, also at idle, so a driver
// that links on first query (no KHR_parallel_shader_compile) pays for it then, not at the switch.
import * as THREE from 'three'
import { createBodySilhouetteOverlay } from '../../viewport3d/interactionPresentation'

/** The tool marker's surface material: the revolved flutes and body, and (double-sided) their end caps. */
export function toolMarkerMaterial(color: THREE.ColorRepresentation, doubleSided: boolean): THREE.MeshPhongMaterial {
  return new THREE.MeshPhongMaterial({
    color, transparent: true, opacity: 0.55, depthWrite: false, shininess: 60,
    ...(doubleSided ? { side: THREE.DoubleSide } : {}),
  })
}

const warmed = new WeakMap<THREE.WebGLRenderer, THREE.Group>()

/** Compile the mode-switch programs in `renderer` against `scene`'s lights, once per renderer.
 *  Returns the kept stand-ins (never disposed; released with the renderer), or null when the
 *  renderer cannot compile (a test renderer). Never throws: a miss only means the first draw links. */
export function warmModeSwitchShaders(renderer: THREE.WebGLRenderer, camera: THREE.Camera, scene: THREE.Scene): THREE.Group | null {
  const done = warmed.get(renderer)
  if (done !== undefined) return done
  if (typeof renderer.compile !== 'function') return null
  try {
    const geometry = new THREE.BoxGeometry(1, 1, 1)
    const keep = new THREE.Group()
    keep.add(
      new THREE.Mesh(geometry, toolMarkerMaterial(0xffffff, false)),
      new THREE.Mesh(geometry, toolMarkerMaterial(0xffffff, true)),
      createBodySilhouetteOverlay({ geometry, resolution: { width: 1, height: 1 }, clippingPlanes: [] }),
    )
    renderer.compile(keep, camera, scene)
    warmed.set(renderer, keep)
    return keep
  } catch {
    return null
  }
}

type WarmableProgram = { isReady(): boolean | null; getUniforms(): unknown }

/** Finish the warmed programs at idle: read each one whose link is done (or every one, where the
 *  GPU cannot report that), as its first draw would. True once all are read; false to try again
 *  on a later idle callback. Never throws. */
export function settleModeSwitchShaders(renderer: THREE.WebGLRenderer, keep: THREE.Group): boolean {
  try {
    const parallel = renderer.extensions?.has?.('KHR_parallel_shader_compile') === true
    let settled = true
    keep.traverse(o => {
      const material = (o as THREE.Mesh).material as THREE.Material | undefined
      if (material === undefined) return
      // A transparent double-sided material has two programs (its back and front passes).
      const state = renderer.properties.get(material) as { programs?: Map<string, WarmableProgram>; currentProgram?: WarmableProgram }
      for (const program of state.programs?.values() ?? (state.currentProgram ? [state.currentProgram] : [])) {
        if (parallel && !program.isReady()) { settled = false; continue }
        program.getUniforms()
      }
    })
    return settled
  } catch {
    return true
  }
}
