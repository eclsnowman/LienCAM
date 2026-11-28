import * as THREE from 'three'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'

function halton(i: number, base: number) {
  let f = 1, result = 0
  while (i > 0) { f /= base; result += f * (i % base); i = Math.floor(i / base) }
  return result
}

const isTransmissive = (o: THREE.Object3D) => {
  const material = (o as THREE.Mesh).material
  return !Array.isArray(material) && ((material as THREE.MeshPhysicalMaterial | undefined)?.transmission ?? 0) > 0
}

/** Three's transmission pass clears the glass backdrop (a linear target) with
 * whatever GL clear value is current, before anything sets one for it:
 * - its shadow-map pass sets that value to white on every render it runs, so
 *   glass read milky whenever shadows were on. When nothing needs a new shadow
 *   map, skip that pass for a frame that draws glass; the map already drawn is kept.
 * - with no scene background, the current value is the canvas colour encoded
 *   for the screen (sRGB), which reads several times too bright in a linear
 *   target, so glass over empty space read grey. Encode it for that target. */
export function withTransmissionClear<T>(renderer: THREE.WebGLRenderer, transmissive: boolean, key: THREE.DirectionalLight | undefined, draw: () => T): T {
  if (!transmissive) return draw()
  const map = renderer.shadowMap
  const skipShadow = map.enabled && map.autoUpdate && !map.needsUpdate && !key?.shadow.needsUpdate
  const color = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha()
  const autoClear = renderer.autoClear
  // The screen keeps its own clear; only the glass backdrop takes the linear value.
  if (autoClear) renderer.clear(renderer.autoClearColor, renderer.autoClearDepth, renderer.autoClearStencil)
  // setClearColor encodes for the screen; pre-decode so the GL value is linear.
  if (renderer.outputColorSpace === THREE.SRGBColorSpace) renderer.setClearColor(color.clone().convertSRGBToLinear(), 1)
  renderer.autoClear = false
  if (skipShadow) map.autoUpdate = false
  try { return draw() } finally {
    if (skipShadow) map.autoUpdate = true
    renderer.autoClear = autoClear
    renderer.setClearColor(color, alpha)
  }
}

/** Linear HDR accumulation of surfaces only. Background and decorations keep
 * their live color pipeline; a depth-only surface pass occludes decorations.
 * Transmissive (glass) bodies are not accumulated: they draw in the live pass,
 * after the decorations, so whatever is behind them shows through. */
export class RenderedRefinement {
  count = 0
  private frame = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 })
  private a = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false })
  private b = this.a.clone()
  private quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private blend = new THREE.ShaderMaterial({
    uniforms: { tNew: { value: this.frame.texture }, tOld: { value: this.a.texture }, weight: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){vUv=uv; gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: 'uniform sampler2D tNew,tOld; uniform float weight; varying vec2 vUv; void main(){gl_FragColor=mix(texture2D(tOld,vUv),texture2D(tNew,vUv),weight);}',
    depthTest: false, depthWrite: false,
  })
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.blend)
  private quadScene = new THREE.Scene()
  private output = new OutputPass()
  private backgroundScene = new THREE.Scene()
  constructor() {
    this.quadScene.add(this.quad); this.output.renderToScreen = true
    this.output.material.transparent = true
    this.output.material.depthTest = false; this.output.material.depthWrite = false
    this.output.material.fragmentShader = this.output.material.fragmentShader.replace(
      'gl_FragColor = texture2D( tDiffuse, vUv );',
      'gl_FragColor = texture2D( tDiffuse, vUv ); gl_FragColor.rgb /= max(gl_FragColor.a, 0.00001);',
    )
  }
  reset() { this.count = 0 }

  step(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.OrthographicCamera | THREE.PerspectiveCamera, surfaces: ReadonlySet<THREE.Object3D>, key?: THREE.DirectionalLight, sample = true) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2())
    if (this.frame.width !== size.x || this.frame.height !== size.y) {
      for (const rt of [this.frame, this.a, this.b]) rt.setSize(size.x, size.y)
      this.reset()
      sample = true
    }
    const view = camera.view ? { ...camera.view } : null
    const activeView = view?.enabled ? view : null
    const fullWidth = activeView?.fullWidth ?? size.x, fullHeight = activeView?.fullHeight ?? size.y
    const autoClear = renderer.autoClear
    const clearColor = renderer.getClearColor(new THREE.Color())
    const clearAlpha = renderer.getClearAlpha()
    const background = scene.background
    const keyPosition = key?.position.clone()
    const writes = new Map<THREE.Material, boolean>()
    const masks: Array<[THREE.Object3D, number, boolean]> = []
    let transmissive = false
    scene.traverse(o => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.Points || o instanceof THREE.Sprite) {
        const surface = surfaces.has(o)
        masks.push([o, o.layers.mask, surface])
        if (!surface) o.layers.mask = 0
        if (!surface && o.visible && isTransmissive(o)) transmissive = true
      }
    })
    const hooks = new Map<THREE.Object3D, THREE.Object3D['onBeforeRender']>()
    try {
      scene.background = null
      renderer.setClearColor(0, 0)
      const n = sample ? ++this.count : this.count
      if (sample && key && keyPosition) {
        const direction = keyPosition.clone().sub(key.target.position)
        const distance = direction.length()
        direction.normalize()
        const tangent = new THREE.Vector3().crossVectors(direction, new THREE.Vector3(0, 0, 1)).normalize()
        const bitangent = new THREE.Vector3().crossVectors(direction, tangent)
        const angle = halton(n, 5) * Math.PI * 2, radius = Math.sqrt(halton(n, 7)) * 0.015
        key.position.copy(direction).addScaledVector(tangent, Math.cos(angle) * radius)
          .addScaledVector(bitangent, Math.sin(angle) * radius).normalize().multiplyScalar(distance).add(key.target.position)
        key.shadow.needsUpdate = true
      }
      if (sample) {
        camera.setViewOffset(fullWidth, fullHeight,
          (activeView?.offsetX ?? 0) + (halton(n, 2) - 0.5) * fullWidth / size.x,
          (activeView?.offsetY ?? 0) + (halton(n, 3) - 0.5) * fullHeight / size.y,
          activeView?.width ?? size.x, activeView?.height ?? size.y)
        renderer.setRenderTarget(this.frame)
        renderer.autoClear = true
        renderer.render(scene, camera)
        this.blend.uniforms.tNew.value = this.frame.texture
        this.blend.uniforms.tOld.value = this.a.texture
        this.blend.uniforms.weight.value = 1 / n
        renderer.setRenderTarget(this.b)
        renderer.render(this.quadScene, this.quadCamera)
        ;[this.a, this.b] = [this.b, this.a]
      }
      camera.view = view
      camera.updateProjectionMatrix()
      renderer.setRenderTarget(null)
      renderer.setClearColor(clearColor, clearAlpha)
      this.backgroundScene.background = background
      renderer.render(this.backgroundScene, camera)
      renderer.autoClear = false
      this.output.render(renderer, this.b, this.a, 0, false)
      // Finish with the live shadow cache at convergence. Orbiting from the
      // completed image then needs no shadow pass at all.
      if (sample && n === 32 && key && keyPosition) { key.position.copy(keyPosition); key.shadow.needsUpdate = true }
      // Reconstruct unjittered depth without changing accumulated color.
      for (const [o, , surface] of masks) if (surface) {
        const material = (o as THREE.Mesh).material as THREE.Material
        if (!writes.has(material)) writes.set(material, material.colorWrite)
        material.colorWrite = false
      }
      renderer.render(scene, camera)
      for (const [material, write] of writes) material.colorWrite = write
      if (key && keyPosition) key.position.copy(keyPosition)
      for (const [o, mask, surface] of masks) o.layers.mask = surface && !transmissive ? 0 : mask
      if (transmissive) {
        // Glass samples what is behind it from Three's transmission pass, an
        // opaque-scene render into its own target before the glass is drawn.
        // The accumulated surfaces must reach that target, but must not draw
        // over the converged image on screen: write their colour only there.
        for (const [o, , surface] of masks) if (surface && o instanceof THREE.Mesh) {
          const material = o.material as THREE.Material
          if (!writes.has(material)) writes.set(material, material.colorWrite)
          hooks.set(o, o.onBeforeRender)
          const previous = o.onBeforeRender
          o.onBeforeRender = (r, ...rest) => {
            material.colorWrite = r.getRenderTarget() !== null
            previous.call(o, r, ...rest)
          }
        }
        // The transmission target clears with the canvas colour, so glass over
        // empty space shows the canvas.
        if (background instanceof THREE.Color) renderer.setClearColor(background, 1)
        else renderer.setClearColor(clearColor, clearAlpha)
      }
      withTransmissionClear(renderer, transmissive, key, () => renderer.render(scene, camera))
      renderer.setClearColor(clearColor, clearAlpha)
    } finally {
      for (const [o, hook] of hooks) o.onBeforeRender = hook
      for (const [material, write] of writes) material.colorWrite = write
      if (key && keyPosition) { key.position.copy(keyPosition); key.shadow.needsUpdate = this.count !== 32 }
      for (const [o, mask] of masks) o.layers.mask = mask
      camera.view = view
      camera.updateProjectionMatrix()
      scene.background = background
      renderer.autoClear = autoClear
      renderer.setClearColor(clearColor, clearAlpha)
      renderer.setRenderTarget(null)
    }
  }

  dispose() {
    for (const rt of [this.frame, this.a, this.b]) rt.dispose()
    this.quad.geometry.dispose(); this.blend.dispose(); this.output.dispose()
  }
}
