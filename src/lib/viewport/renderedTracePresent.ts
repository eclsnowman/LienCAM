import * as THREE from 'three'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'

/** Show a finished (denoised) trace in the live viewport with every overlay
 * intact, in the same layer order as the raster refinement:
 *   1. the live background (scene.background) only;
 *   2. the traced surfaces, premultiplied by coverage, through the same tone
 *      mapping and exposure as raster (OutputPass);
 *   3. the surfaces again, depth only, so overlays are hidden where a part is
 *      in front of them;
 *   4. every non-surface object (edges, toolpaths, grid, gizmos, contact
 *      shadow), drawn normally on top.
 * Rows are bottom-up, as any WebGL readback. Restores all state it touches. */
export function traceImageTexture(color: Float32Array, coverage: Float32Array, width: number, height: number, into?: THREE.DataTexture) {
  if (color.length !== width * height * 4 || coverage.length !== width * height * 4) throw new Error(`Trace image must be ${width}x${height} RGBA float`)
  const data = into && into.image.width === width && into.image.height === height ? into.image.data as Float32Array : new Float32Array(width * height * 4)
  for (let p = 0; p < width * height; p++) {
    // Colour is already coverage x surface (traced over black); alpha is the
    // AOV coverage, so the output divide and blend give surface over background.
    data[p * 4] = color[p * 4]; data[p * 4 + 1] = color[p * 4 + 1]; data[p * 4 + 2] = color[p * 4 + 2]
    data[p * 4 + 3] = coverage[p * 4 + 3]
  }
  const texture = into && into.image.data === data ? into : new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType)
  if (texture !== into) into?.dispose()
  texture.colorSpace = THREE.LinearSRGBColorSpace
  texture.minFilter = texture.magFilter = THREE.NearestFilter
  texture.needsUpdate = true
  return texture
}

type Drawable = THREE.Mesh | THREE.Line | THREE.Points | THREE.Sprite
const isDrawable = (o: THREE.Object3D): o is Drawable =>
  o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.Points || o instanceof THREE.Sprite

export type PresentRenderer = Pick<THREE.WebGLRenderer, 'render' | 'setRenderTarget' | 'getRenderTarget' | 'getClearColor' | 'getClearAlpha'
  | 'setClearColor' | 'autoClear' | 'clear'>

export class TracePresenter {
  private output = new OutputPass()
  private backgroundScene = new THREE.Scene()
  constructor() {
    this.output.renderToScreen = true
    this.output.material.transparent = true
    this.output.material.depthTest = false; this.output.material.depthWrite = false
    this.output.material.fragmentShader = this.output.material.fragmentShader.replace(
      'gl_FragColor = texture2D( tDiffuse, vUv );',
      'gl_FragColor = texture2D( tDiffuse, vUv ); gl_FragColor.rgb /= max(gl_FragColor.a, 0.00001);',
    )
  }

  present(renderer: PresentRenderer, scene: THREE.Scene, camera: THREE.Camera, surfaces: ReadonlySet<THREE.Object3D>, image: THREE.Texture) {
    const autoClear = renderer.autoClear, target = renderer.getRenderTarget()
    const background = scene.background
    const masks: Array<[Drawable, number]> = []
    const writes = new Map<THREE.Material, boolean>()
    scene.traverse(o => { if (isDrawable(o)) masks.push([o, o.layers.mask]) })
    try {
      renderer.setRenderTarget(null)
      // 1. Background only.
      this.backgroundScene.background = background
      renderer.autoClear = true
      renderer.render(this.backgroundScene, camera)
      renderer.autoClear = false
      // 2. Traced surfaces through raster's tone mapping.
      this.output.render(renderer as THREE.WebGLRenderer, null as unknown as THREE.WebGLRenderTarget, { texture: image } as THREE.WebGLRenderTarget, 0, false)
      // 3. Surfaces, depth only.
      scene.background = null
      for (const [o] of masks) if (!surfaces.has(o)) o.layers.mask = 0
      for (const [o] of masks) if (surfaces.has(o)) for (const material of ([] as THREE.Material[]).concat((o as THREE.Mesh).material)) {
        if (!writes.has(material)) writes.set(material, material.colorWrite)
        material.colorWrite = false
      }
      renderer.render(scene, camera)
      for (const [material, write] of writes) material.colorWrite = write
      // 4. Overlays on top, depth-tested against the surfaces.
      for (const [o, mask] of masks) o.layers.mask = surfaces.has(o) ? 0 : mask
      renderer.render(scene, camera)
    } finally {
      for (const [material, write] of writes) material.colorWrite = write
      for (const [o, mask] of masks) o.layers.mask = mask
      scene.background = background
      this.backgroundScene.background = null
      renderer.autoClear = autoClear
      renderer.setRenderTarget(target)
    }
  }

  dispose() { this.output.dispose() }
}
