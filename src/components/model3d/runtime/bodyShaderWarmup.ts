// Part-open speed, plan step 1 (Architect YES 11-03): link the body shaders while the kernel boots.
//
// A part's first body draw used to wait for its GL programs to compile and link (about 0.85 s on
// the machine PC's real GPU, inside the "Rebuilding steps" phase). Those programs depend only on
// the body material, the edge overlay and the scene's lights and environment, never on the part's
// geometry. So once the scene runtime is mounted, a tiny stand-in body built through the SAME
// helpers as a real one (createModeledBodyMaterial, createBodyPresentationPair,
// modeledBodyEdgeOverlayOptions, attachHighlightAttributes) is handed to the runtime to compile,
// in parallel where the GPU allows (KHR_parallel_shader_compile). Nothing is added to the scene
// and nothing is drawn: the stand-in is never rendered.
//
// The stand-in's MATERIALS are deliberately never disposed. three frees a program when the last
// material using it is disposed, which would throw the warmed program away before the real body
// asks for it. They are a few small objects per runtime, released with the renderer.
import * as THREE from 'three'
import { createBodyPresentationPair } from '../../../viewport3d/bodyPresentation'
import { attachHighlightAttributes } from '../../../viewport3d/highlight'
import type { CachedBody } from '../../../viewport3d'
import { DEFAULT_SHADING_MODE } from '../../../lib/viewport/displayModes'
import type { ShadingMode } from '../../../types'
import { createModeledBodyMaterial, modeledBodyEdgeOverlayOptions } from '../../../lib/viewport/lighting/bodyVisualStyle'
import { DEFAULT_VIEWPORT_THEME } from '../../../lib/viewport/lighting/viewportThemes'
import type { SceneRuntime } from '../sceneRuntime'

/** Compile the programs a body needs in `runtime`'s scene before the first body arrives. Resolves
 *  when they are ready; null when the runtime cannot precompile (a test runtime). Never throws: a
 *  failed warm-up only means the first draw compiles them itself, as before. */
export function warmBodyShaders(runtime: Pick<SceneRuntime, 'precompile'>, mode: ShadingMode = DEFAULT_SHADING_MODE): Promise<void> | null {
  if (runtime.precompile === undefined) return null
  try {
    const geometry = new THREE.BoxGeometry(1, 1, 1)
    const edgeGeometry = new THREE.BufferGeometry()
    edgeGeometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0], 3))
    attachHighlightAttributes({ geometry, edgeGeometry } as unknown as CachedBody)
    const edgeOptions = modeledBodyEdgeOverlayOptions(DEFAULT_VIEWPORT_THEME, { vertexColors: false, ownsGeometry: false, resolution: { width: 1, height: 1 } }, mode)
    // Two stand-ins, as a body is drawn in both states: the frame right after it joins the scene
    // (its plain material), then once registered as sectionable (the AO-patched material).
    const plain = createBodyPresentationPair(geometry, createModeledBodyMaterial({ vertexColors: true }), edgeGeometry, edgeOptions)
    const sectionable = createBodyPresentationPair(geometry, createModeledBodyMaterial({ vertexColors: true }), edgeGeometry, edgeOptions)
    sectionable.mesh.userData.precompileAsSectionable = true
    const standIn = new THREE.Group()
    standIn.add(plain.mesh, plain.edgeLines, sectionable.mesh, sectionable.edgeLines)
    const freeGeometry = () => {
      geometry.dispose()
      edgeGeometry.dispose()
      for (const lines of [plain.edgeLines, sectionable.edgeLines]) if (lines.geometry !== edgeGeometry) lines.geometry.dispose()
    }
    return runtime.precompile(standIn).then(freeGeometry, freeGeometry)
  } catch {
    return null
  }
}
