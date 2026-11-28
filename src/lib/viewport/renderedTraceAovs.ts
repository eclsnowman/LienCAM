import * as THREE from 'three'
import { injectRenderedAppearance } from './renderedAppearance'

/** Albedo and normal AOVs for the denoiser (renderedDenoise.ts).
 *
 * These are first-hit attributes, so a raster pass of the same camera gives
 * exactly what the tracer's primary rays see, noise-free and in one draw each.
 * Linear float targets: the renderer applies tone mapping and output colour
 * space only when drawing to the screen, never into a render target.
 * Only the given surfaces draw; lines, points, sprites and every other mesh are
 * masked out for the pass and restored afterwards. */
export type TraceAovKind = 'albedo' | 'normal'

type Source = THREE.Material & Partial<Pick<THREE.MeshStandardMaterial,
  'color' | 'map' | 'normalMap' | 'normalScale' | 'normalMapType' | 'flatShading'>>

/** Override material that writes one AOV for a surface's own material. */
export function createTraceAovMaterial(source: THREE.Material, kind: TraceAovKind): THREE.Material {
  const s = source as Source
  const shared = { side: s.side, clippingPlanes: s.clippingPlanes, clipIntersection: s.clipIntersection, clipShadows: false, alphaTest: s.alphaTest }
  if (kind === 'albedo') {
    // Metal's albedo is its reflectance tint, which is the same base colour.
    const material = new THREE.MeshBasicMaterial({ ...shared, color: s.color?.clone() ?? new THREE.Color(1, 1, 1), map: s.map ?? null,
      vertexColors: s.vertexColors, toneMapped: false, fog: false })
    material.name = 'trace-aov-albedo'
    if (s.userData.renderedAppearance) {
      material.onBeforeCompile = injectRenderedAppearance
      material.customProgramCacheKey = () => 'trace-aov-painted-v1'
    }
    return material
  }
  const material = new THREE.MeshNormalMaterial({ ...shared, normalMap: s.normalMap ?? null, flatShading: s.flatShading ?? false })
  if (s.normalScale) material.normalScale.copy(s.normalScale)
  if (s.normalMapType !== undefined) material.normalMapType = s.normalMapType
  material.name = 'trace-aov-normal'
  return material
}

type Drawable = THREE.Mesh | THREE.Line | THREE.Points | THREE.Sprite
const isDrawable = (o: THREE.Object3D): o is Drawable =>
  o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.Points || o instanceof THREE.Sprite

/** The renderer calls this pass needs; a WebGLRenderer satisfies it. */
export type AovRenderer = Pick<THREE.WebGLRenderer, 'getDrawingBufferSize' | 'getRenderTarget' | 'setRenderTarget' | 'getClearColor'
  | 'getClearAlpha' | 'setClearColor' | 'render' | 'autoClear' | 'clear'> & Partial<Pick<THREE.WebGLRenderer, 'readRenderTargetPixelsAsync'>>

export class TraceAovPass {
  readonly albedo = new THREE.WebGLRenderTarget(1, 1, { type: THREE.FloatType, samples: 4 })
  readonly normal = new THREE.WebGLRenderTarget(1, 1, { type: THREE.FloatType, samples: 4 })
  private materials = new WeakMap<THREE.Material, Record<TraceAovKind, THREE.Material>>()
  private owned = new Set<THREE.Material>()

  private overrideFor(source: THREE.Material, kind: TraceAovKind) {
    let pair = this.materials.get(source)
    if (!pair) {
      pair = { albedo: createTraceAovMaterial(source, 'albedo'), normal: createTraceAovMaterial(source, 'normal') }
      this.materials.set(source, pair); this.owned.add(pair.albedo); this.owned.add(pair.normal)
    }
    // Surface edits change the source in place (colour, baked maps): follow them.
    const s = source as Source, albedo = pair.albedo as THREE.MeshBasicMaterial, normal = pair.normal as THREE.MeshNormalMaterial
    if (s.color) albedo.color.copy(s.color)
    if ((s.map ?? null) !== albedo.map) { albedo.map = s.map ?? null; albedo.needsUpdate = true }
    if ((s.normalMap ?? null) !== normal.normalMap) { normal.normalMap = s.normalMap ?? null; normal.needsUpdate = true }
    if (s.normalScale) normal.normalScale.copy(s.normalScale)
    albedo.side = normal.side = s.side
    albedo.clippingPlanes = normal.clippingPlanes = s.clippingPlanes
    return pair[kind]
  }

  /** Draw both AOVs at the drawing-buffer size. Restores every material, mask,
   * clear setting, background and render target, even when a draw throws. */
  render(renderer: AovRenderer, scene: THREE.Scene, camera: THREE.Camera, surfaces: ReadonlySet<THREE.Object3D>) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2())
    for (const rt of [this.albedo, this.normal]) if (rt.width !== size.x || rt.height !== size.y) rt.setSize(size.x, size.y)
    const target = renderer.getRenderTarget(), autoClear = renderer.autoClear
    const clearColor = renderer.getClearColor(new THREE.Color()), clearAlpha = renderer.getClearAlpha()
    const background = scene.background, overrideMaterial = scene.overrideMaterial
    const masks: Array<[Drawable, number]> = []
    const materials: Array<[THREE.Mesh, THREE.Material | THREE.Material[]]> = []
    scene.traverse(o => {
      if (!isDrawable(o)) return
      masks.push([o, o.layers.mask])
      if (!(o instanceof THREE.Mesh) || !surfaces.has(o)) o.layers.mask = 0
      else materials.push([o, o.material])
    })
    try {
      scene.background = null; scene.overrideMaterial = null
      renderer.setClearColor(0, 0); renderer.autoClear = true
      for (const kind of ['albedo', 'normal'] as const) {
        for (const [mesh, source] of materials) {
          mesh.material = Array.isArray(source) ? source.map(m => this.overrideFor(m, kind)) : this.overrideFor(source, kind)
        }
        renderer.setRenderTarget(this[kind])
        renderer.render(scene, camera)
      }
    } finally {
      for (const [mesh, source] of materials) mesh.material = source
      for (const [o, mask] of masks) o.layers.mask = mask
      scene.background = background; scene.overrideMaterial = overrideMaterial
      renderer.setClearColor(clearColor, clearAlpha); renderer.autoClear = autoClear
      renderer.setRenderTarget(target)
    }
  }

  /** Read both AOVs back as RGBA float (bottom-up rows, like any GL readback). */
  async read(renderer: AovRenderer) {
    const { width, height } = this.albedo
    const albedo = new Float32Array(width * height * 4), normal = new Float32Array(width * height * 4)
    if (!renderer.readRenderTargetPixelsAsync) throw new Error('AOV readback needs WebGL2')
    await renderer.readRenderTargetPixelsAsync(this.albedo, 0, 0, width, height, albedo)
    await renderer.readRenderTargetPixelsAsync(this.normal, 0, 0, width, height, normal)
    return { width, height, albedo, normal }
  }

  dispose() {
    this.albedo.dispose(); this.normal.dispose()
    for (const m of this.owned) m.dispose()
    this.owned.clear(); this.materials = new WeakMap()
  }
}
