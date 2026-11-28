import * as THREE from 'three'
import { markDepthExtentExempt } from '../../viewport3d/depthExtent'
import { createRenderedEnvironment, createRenderedMaterial, createRenderedRoom, disposeRenderedRoom, DEFAULT_RENDERED_SURFACE, type RenderedSurface } from './renderedMaterials'
import { RenderedRefinement, withTransmissionClear } from './renderedRefinement'
import { bakeRenderedEnvironment, DEFAULT_RENDERED_ENVIRONMENT, exposureScale, type RenderedEnvironmentId } from './renderedEnvironments'
import { browserGpu, chooseTraceDenoise, type TraceDenoiseRoute } from './renderedDenoise'
import { TraceAovPass } from './renderedTraceAovs'
import { loadOidnDenoiser } from './renderedOidn'
import { TracePresenter, traceImageTexture } from './renderedTracePresent'
import { applyTraceLighting, createTraceLighting } from './renderedTraceLighting'
import { createTraceMesh, disposeTraceMaterial } from './renderedTraceFinish'
import { TraceStage, webglFence } from './renderedTraceStage'
import { getRayTraceEnabled, subscribeRayTrace } from './renderedPreferences'
import { APPEARANCE_COLOR_ATTRIBUTE } from './renderedAppearance'
import { createRenderedGeometry, disposeRenderedGeometry } from './renderedGeometry'
import { createRenderedStudio } from './renderedStudio'

type Body = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
type Entry = { rendered: ReturnType<typeof createRenderedMaterial>; source: THREE.MeshStandardMaterial; partId: string;
  geometry?: THREE.BufferGeometry; geometryKey?: string }

export function isSoftwareRenderer(renderer: THREE.WebGLRenderer) {
  const gl = renderer.getContext()
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : ''
  return /swiftshader|llvmpipe|softpipe|software|microsoft basic render/i.test(name)
}

/** Shared fitted shadows for the default and Rendered looks. Only Rendered
 * substitutes materials/refines; stored materials and overlays stay intact. */
export class RenderedDisplay {
  active = false
  readonly software: boolean
  private entries = new Map<Body, Entry>()
  private surfaces = new Map<string, RenderedSurface>()
  private signature = ''
  private shadowSignature = ''
  private cameraSignature = ''
  private warmSignature = ''
  private warmTimer: ReturnType<typeof setTimeout> | undefined
  private disposed = false
  private studio: ReturnType<typeof createRenderedStudio> | undefined
  private contextGeneration = 0
  private refinement: RenderedRefinement | undefined
  private groundRadius = { value: 1 }
  /** Every light baked so far, kept until dispose: switching back is a texture
   * swap, never a second bake (and never a per-frame one). */
  private baked = new Map<RenderedEnvironmentId, THREE.WebGLRenderTarget>()
  private baking = new Map<RenderedEnvironmentId, Promise<THREE.WebGLRenderTarget | undefined>>()
  private environmentId: RenderedEnvironmentId = DEFAULT_RENDERED_ENVIRONMENT
  /** Operator exposure, linear scale on body radiance only (1 = 0 stops). One
   * uniform shared by every rendered material, so a change recompiles nothing. */
  private exposure = { value: 1 }
  private receiver = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({
    color: 0x000000, opacity: 0.65, depthWrite: false,
  }))
  private light: THREE.DirectionalLight | undefined
  private shadowDirty = true
  private lastInput = 0
  private reportedRayTracing = false
  private compiling = false
  private warming = new Set<THREE.Material>()
  private transmissionTarget: THREE.WebGLRenderTarget | undefined
  private retired = new Set<THREE.Material>()
  private renderer: THREE.WebGLRenderer
  private scene: THREE.Scene
  private camera: THREE.OrthographicCamera | THREE.PerspectiveCamera
  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.OrthographicCamera | THREE.PerspectiveCamera) {
    this.renderer = renderer; this.scene = scene; this.camera = camera
    this.software = isSoftwareRenderer(renderer)
    this.studio = createRenderedStudio()
    scene.add(this.studio.group)
    this.unsubscribeRayTrace = subscribeRayTrace(() => this.rayTraceSwitched())
    this.environment = createRenderedEnvironment(renderer)
    // A black, transparent catcher only darkens the existing canvas. Outside
    // the contact shadow it leaves the main background and bed grid intact.
    this.receiver.material.onBeforeCompile = shader => {
      shader.uniforms.uGroundRadius = this.groundRadius
      // Dense, deterministic PCF on the floor only; body bias/filtering stays intact.
      const shadow = THREE.ShaderChunk.shadowmap_pars_fragment
        .replace('float radius = shadowRadius * texelSize.x;', 'float radius = uGroundRadius * texelSize.x;')
        .replace(/float phi = interleavedGradientNoise\( gl_FragCoord.xy \) \* PI2;/, 'float phi = 0.0;')
        .replace(/shadow = \(\s*texture\( shadowMap, vec3\( shadowCoord.xy \+ vogelDiskSample\( 0, 5, phi \)[\s\S]*?\) \* 0.2;/,
          'shadow = (' + Array.from({ length: 16 }, (_, i) =>
            `texture(shadowMap, vec3(shadowCoord.xy + vogelDiskSample(${i}, 16, phi) * radius, shadowCoord.z))`).join(' + ') + ') / 16.0;')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uGroundRadius;')
        .replace('#include <shadowmap_pars_fragment>', shadow)
    }
    this.receiver.material.customProgramCacheKey = () => 'studio-shadow-catcher-v1'
    this.baked.set(DEFAULT_RENDERED_ENVIRONMENT, this.environment)
    this.receiver.receiveShadow = true
    this.receiver.visible = false
    // The virtual bed is drawing context, not content to frame in full. Keep
    // its distant corners out of the camera slab so coplanar detail stays precise.
    markDepthExtentExempt(this.receiver)
    scene.add(this.receiver)
    scene.traverse(o => { if (o instanceof THREE.DirectionalLight && o.castShadow) this.light ??= o })
  }

  setActive(active: boolean) {
    if (active === this.active) return
    this.active = active
    this.shadowDirty = true // Rendered fills a source that may currently be wireframe.
    this.reset()
    if (active) {
      // Warm again with the look on, so glass's transmission programs are ready.
      this.warmSignature = ''
      this.reportSoftwareTrace()
      // R6 runs only when the operator turns on the Experimental switch (P2-19).
      if (!this.reportedRayTracing && !getRayTraceEnabled()) {
        console.info('Rendered: ray tracing off (Settings > Performance > Ray-traced Rendered look, Experimental).')
        this.reportedRayTracing = true
      }
    }
  }

  setSurface(partId: string, surface: Partial<RenderedSurface>) {
    const next = { ...DEFAULT_RENDERED_SURFACE, ...surface }
    if (JSON.stringify(this.surfaces.get(partId)) === JSON.stringify(next)) return
    this.surfaces.set(partId, next)
    this.reset()
  }

  /** The light every rendered body samples: the picked one once baked, else Default. */
  private environment: THREE.WebGLRenderTarget
  get environmentShown(): RenderedEnvironmentId { return this.baked.has(this.environmentId) ? this.environmentId : DEFAULT_RENDERED_ENVIRONMENT }

  /** Pick the Rendered light. A light baked before is applied at once; a new
   * one keeps the current light until its one bake finishes, then calls
   * `ready` so the host draws again. Returns true when applied now. */
  setEnvironment(id: RenderedEnvironmentId, ready?: () => void): boolean {
    if (this.disposed) return false
    const before = this.environmentShown
    this.environmentId = id
    const cached = this.baked.get(id)
    if (cached) {
      this.environment = cached
      if (before !== id) this.reset()
      return true
    }
    if (id === DEFAULT_RENDERED_ENVIRONMENT) return true
    if (!this.baking.has(id)) {
      const generation = this.contextGeneration
      const bake = bakeRenderedEnvironment(this.renderer, id).then(target => {
        if (this.disposed || generation !== this.contextGeneration) { target.dispose(); return undefined }
        this.baked.set(id, target)
        return target
      }, error => { console.warn('Rendered light not loaded:', id, error); return undefined })
        .finally(() => { if (generation === this.contextGeneration) this.baking.delete(id) })
      this.baking.set(id, bake)
    }
    void this.baking.get(id)!.then(target => {
      if (!target || this.disposed || this.environmentId !== id) return
      this.environment = target
      this.reset(); ready?.()
    })
    return false
  }

  /** Exposure in stops (0 = unchanged). Applies to rendered bodies only, so
   * toolpaths, overlays and the background keep their colours. */
  setExposure(stops: number) {
    const scale = exposureScale(stops)
    if (scale === this.exposure.value) return
    this.exposure.value = scale
    this.reset()
  }
  get exposureScale() { return this.exposure.value }

  /** Recreate generated GPU contents; CPU materials, look choices and bodies survive. */
  restoreContext() {
    ++this.contextGeneration
    for (const target of this.baked.values()) target.dispose()
    this.baked.clear(); this.baking.clear()
    this.environment = createRenderedEnvironment(this.renderer)
    this.baked.set(DEFAULT_RENDERED_ENVIRONMENT, this.environment)
    this.setEnvironment(this.environmentId, () => this.onFrameWanted?.())
    this.refinement?.dispose(); this.refinement = undefined
    this.trace?.dispose(); this.trace = undefined
    this.traceAovs?.dispose(); this.traceAovs = undefined
    this.tracePresenter?.dispose(); this.tracePresenter = undefined
    this.traceImage?.dispose(); this.traceImage = undefined
    this.transmissionTarget?.dispose(); this.transmissionTarget = undefined
    this.shadowDirty = true
    if (this.light) {
      this.light.shadow.map?.dispose(); this.light.shadow.map = null
      this.light.shadow.needsUpdate = true
    }
    clearTimeout(this.warmTimer); this.warmTimer = undefined
    this.warmSignature = ''
    this.compiling = false; this.warming.clear()
    for (const material of this.retired) material.dispose()
    this.retired.clear()
    this.reset()
  }

  reset() { this.refinement?.reset(); this.trace?.reset(); this.lastInput = performance.now() }
  /** A host that swaps projection (perspective <-> orthographic) hands over its new camera. */
  setCamera(camera: THREE.OrthographicCamera | THREE.PerspectiveCamera) {
    if (camera === this.camera) return
    this.camera = camera; this.reset()
  }
  get refining() {
    if (!this.active || this.software) return false
    if ((this.refinement?.count ?? 0) < 32) return true
    // Experimental ray tracing (P2-19): keep drawing while the traced picture improves.
    return getRayTraceEnabled() && (this.trace?.wanted ?? true)
  }

  /** The host's way to ask for one more frame when nothing else moved (a
   * traced picture arrived, or the switch changed). */
  onFrameWanted: (() => void) | undefined
  private unsubscribeRayTrace: () => void
  /** P2-30: switching the Experimental look off drops the tracer at once (its
   * GPU memory, worker and any half-built scene) and draws raster again;
   * switching it on asks for a frame so tracing starts without a nudge. */
  private rayTraceSwitched() {
    if (!getRayTraceEnabled() && this.trace) {
      const started = performance.now()
      this.trace.dispose(); this.trace = undefined
      console.info(`Rendered: ray tracing switched off; tracer released in ${(performance.now() - started).toFixed(0)} ms.`)
    }
    this.reportSoftwareTrace()
    if (this.active) this.onFrameWanted?.()
  }
  private reportedSoftwareTrace = false
  /** Software WebGL never starts the traced stage (refining stays off), so say so here, once. */
  private reportSoftwareTrace() {
    if (!this.software || !this.active || !getRayTraceEnabled() || this.reportedSoftwareTrace) return
    this.reportedSoftwareTrace = true
    console.warn('Rendered: Experimental ray tracing could not run: software WebGL draws this view, so the traced look stays off (raster stays).')
  }

  /** P2-19: the ray-traced stage, made on first use when the Experimental switch is on. */
  private trace: TraceStage | undefined
  private traceStage() {
    const display = this
    return this.trace ??= new TraceStage({
      get renderer() { return display.renderer },
      get camera() { return display.camera },
      get software() { return display.software },
      get sceneKey() { return display.traceSceneKey() },
      createTraceScene: () => this.createTraceScene(),
      lightTraceScene: scene => this.lightTraceScene(scene),
      traceDenoiseRoute: () => this.traceDenoiseRoute(),
      readAovs: () => this.renderTraceAovs().read(this.renderer),
      present: (color, aovs) => this.presentTrace(color, aovs),
      gpuFence: () => webglFence(this.renderer),
      requestFrame: () => { if (this.active && !this.disposed) this.onFrameWanted?.() },
    })
  }
  /** What the traced bodies look like; a new key rebuilds the trace scene. */
  private traceSceneKey() {
    return [this.signature, this.environmentShown, this.exposure.value, JSON.stringify([...this.surfaces])].join('#')
  }
  /** The ray-traced stage's state, for the console and tests. */
  get rayTraceState() { return this.trace ? { state: this.trace.state, samples: this.trace.samples, reason: this.trace.reason } : undefined }

  private traceRoute: Promise<TraceDenoiseRoute> | undefined
  private traceAovs: TraceAovPass | undefined
  /** How the (still off) ray-traced stage would converge: Open Image Denoise
   * on WebGPU, else the a-trous WebGPU denoise at a
   * low sample target, else this 32-sample raster refinement, never on
   * software WebGL. Chosen once; nothing calls this while trace is off. */
  traceDenoiseRoute() {
    return this.traceRoute ??= chooseTraceDenoise({ software: this.software, gpu: browserGpu(), oidn: loadOidnDenoiser })
  }
  /** Albedo + normal AOVs of the rendered bodies for the denoiser. */
  renderTraceAovs() {
    this.traceAovs ??= new TraceAovPass()
    this.withMaterials(() => this.traceAovs!.render(this.renderer, this.scene, this.camera, new Set(this.entries.keys())))
    return this.traceAovs
  }
  private tracePresenter: TracePresenter | undefined
  private traceImage: THREE.DataTexture | undefined
  /** Show a denoised trace (premultiplied, traced over black; bottom-up rows)
   * with the live background under it and every overlay (edges, toolpaths,
   * grid, gizmos, contact shadow) composited over it, as raster does. */
  presentTrace(color: Float32Array, aovs: { width: number; height: number; albedo: Float32Array }) {
    this.tracePresenter ??= new TracePresenter()
    this.traceImage = traceImageTexture(color, aovs.albedo, aovs.width, aovs.height, this.traceImage)
    this.withMaterials(() => this.tracePresenter!.present(this.renderer, this.scene, this.camera, new Set(this.entries.keys()), this.traceImage!))
  }
  /** Light a trace scene with this display's raster rig: the same studio room
   * x the bodies' envMapIntensity, hemisphere/ambient folded in, the same
   * directional lights, black background. Returns an undo + dispose. */
  lightTraceScene(traceScene: THREE.Scene) {
    const intensities = [...this.entries.values()].map(e => e.rendered.material.envMapIntensity)
    // Raster gives metal 0.50 and non-metal 0.40; the tracer has one scene
    // value. Mixed scenes take the mean (off by at most 12.5% for either kind).
    const envMapIntensity = intensities.length ? intensities.reduce((a, b) => a + b) / intensities.length : 0.4
    const room = createRenderedRoom()
    try {
      const lighting = createTraceLighting(this.renderer, this.scene, room, envMapIntensity)
      const undo = applyTraceLighting(traceScene, lighting)
      return { lighting, dispose: () => { undo(); lighting.dispose() } }
    } finally { disposeRenderedRoom(room) }
  }

  /** Cheap per-object change detection, never scans triangles. Shadow updates
   * depend on geometry/placement/light, not camera or selection. */
  sync(groups: Iterable<readonly [string, THREE.Object3D]>) {
    const live = new Set<Body>(), keys: string[] = [], shadowKeys: string[] = []
    this.scene.updateMatrixWorld(true)
    for (const [id, group] of groups) group.traverse(o => {
      if (!(o instanceof THREE.Mesh) || !(o.material instanceof THREE.MeshStandardMaterial)
        || !(o.userData.isBodyPresentationMesh || o.userData.isBrepMesh || o.userData.isModelBodyMesh || o.userData.isRenderedBody)) return
      const body = o as Body
      live.add(body)
      let entry = this.entries.get(body)
      if (entry?.source !== body.material) {
        if (entry) this.retire(entry)
        entry = { rendered: createRenderedMaterial(body.material, this.exposure), source: body.material, partId: id }
        this.entries.set(body, entry)
      }
      entry!.partId = id
      if (this.active) {
        const g = body.geometry, p = g.getAttribute('position') as THREE.BufferAttribute, n = g.getAttribute('normal') as THREE.BufferAttribute | undefined
        const key = [g.uuid, p.version, n?.version, g.index?.version].join('|')
        if (entry!.geometryKey !== key) {
          if (entry!.geometry) disposeRenderedGeometry(entry!.geometry)
          entry!.geometry = createRenderedGeometry(g); entry!.geometryKey = key
        }
        // Paint and AO may replace an attribute without replacing the mesh.
        const normals = entry!.geometry!.getAttribute('normal')
        entry!.geometry!.attributes = { ...g.attributes, normal: normals }
      }
      const surface = this.surfaces.get(id) ?? DEFAULT_RENDERED_SURFACE
      // Auto wood grain follows the body's longest side, so measure it only when needed.
      entry!.rendered.update(surface, surface.finish === 'wood' && (!surface.grain || surface.grain === 'auto')
        ? new THREE.Box3().setFromObject(body).getSize(new THREE.Vector3()) : undefined)
      for (const material of entry!.rendered.materials) material.envMap = this.environment.texture
      const p = body.geometry.getAttribute('position') as THREE.BufferAttribute
      const index = body.geometry.index
      let visible = true
      for (let ancestor: THREE.Object3D | null = body; ancestor; ancestor = ancestor.parent) visible &&= ancestor.visible
      shadowKeys.push(body.uuid, body.geometry.uuid, String(p.version), String(index?.version), String(visible), body.matrixWorld.elements.join(','),
        String(body.material.visible), String(body.material.opacity), String(body.material.wireframe),
        (body.material.clippingPlanes ?? []).map(p => [...p.normal.toArray(), p.constant].join(',')).join(';'))
      keys.push(
        String((body.geometry.getAttribute(APPEARANCE_COLOR_ATTRIBUTE) as THREE.BufferAttribute | undefined)?.version),
        String((body.geometry.getAttribute('geo23Ao') as THREE.BufferAttribute | undefined)?.version), body.material.emissive.getHexString(), String(body.material.emissiveIntensity),
        body.material.uuid)
    })
    for (const [body, entry] of this.entries) if (!live.has(body)) { this.retire(entry); this.entries.delete(body) }
    // Directional illumination depends on direction. Internal shadow fitting
    // translates the source/target together; round away normalization noise so
    // fitting cannot invalidate its own cache on each orbit frame.
    if (this.light) shadowKeys.push(this.light.position.clone().sub(this.light.target.position).normalize()
      .toArray().map(value => value.toFixed(8)).join(','))
    const shadowSignature = shadowKeys.join('|')
    if (shadowSignature !== this.shadowSignature) {
      this.shadowSignature = shadowSignature; this.shadowDirty = true
    }
    const signature = shadowSignature + '|' + keys.join('|')
    if (signature !== this.signature) {
      this.signature = signature; this.reset()
    }
    // Overlays can request a draw on every playback tick without changing a
    // surface. Keep the converged image, but invalidate it on any camera edit,
    // including programmatic views that do not emit an OrbitControls event.
    this.camera.updateMatrixWorld()
    const cameraSignature = this.camera.matrixWorld.elements.join(',') + '|' + this.camera.projectionMatrix.elements.join(',')
    if (cameraSignature !== this.cameraSignature) { this.cameraSignature = cameraSignature; this.reset() }
    if (signature !== this.warmSignature && !this.warmTimer && !this.compiling && this.entries.size) {
      this.warmTimer = setTimeout(() => {
        this.warmTimer = undefined
        if (this.disposed) return
        this.warmSignature = this.signature
        this.compiling = true
        // Only compile owned materials. The application can dispose its own
        // overlays/old bodies during an async project load, including while
        // Three's compileAsync readiness poll still holds a material reference.
        // Every variant warms, so a later metal or finish switch is a program
        // cache hit and never a compile on the interaction frame.
        const warmScene = new THREE.Scene()
        for (const [body, entry] of this.entries) for (const material of entry.rendered.materials) {
          const warmBody = new THREE.Mesh(body.geometry, material)
          warmBody.receiveShadow = true; warmBody.castShadow = true
          warmBody.matrixAutoUpdate = false; warmBody.matrix.copy(body.matrixWorld)
          warmScene.add(warmBody); this.warming.add(material)
        }
        const generation = this.contextGeneration
        const compiling = this.renderer.compileAsync(warmScene, this.camera, this.scene)
        if (this.active || [...this.entries.values()].some(e => e.rendered.kind === 'glass')) this.warmTransmission(warmScene)
        void compiling
          .catch(() => { if (generation === this.contextGeneration) this.warmSignature = '' })
          .finally(() => {
            if (generation !== this.contextGeneration) return
            this.compiling = false; this.warming.clear()
            for (const material of this.retired) material.dispose()
            this.retired.clear()
          })
      }, 150)
    }
  }

  /** Glass draws the opaque scene into a linear, untone-mapped target first
   * (Three's transmission pass), and draws double-sided glass back faces first.
   * Both use program variants a normal frame never builds; build them here, off
   * the interaction frame, so choosing glass compiles nothing when it is shown.
   * Synchronous compile only: it holds no material past this call. */
  private warmTransmission(warmScene: THREE.Scene) {
    const renderer = this.renderer
    this.transmissionTarget ??= new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, colorSpace: THREE.ColorManagement.workingColorSpace as THREE.ColorSpace })
    const backFaces = new THREE.Scene()
    const flipped: THREE.Material[] = []
    const previous = renderer.getRenderTarget()
    try {
      renderer.setRenderTarget(this.transmissionTarget)
      renderer.compile(warmScene, this.camera, this.scene)
      this.withMaterials(() => renderer.compile(this.scene, this.camera))
      // Double-sided glass back faces are drawn into the same target.
      for (const [body, entry] of this.entries) {
        const glass = entry.rendered.variants.glass
        if (glass.side !== THREE.DoubleSide || flipped.includes(glass)) continue
        glass.side = THREE.BackSide; glass.needsUpdate = true; flipped.push(glass)
        const mesh = new THREE.Mesh(body.geometry, glass)
        mesh.matrixAutoUpdate = false; mesh.matrix.copy(body.matrixWorld); backFaces.add(mesh)
      }
      if (flipped.length) renderer.compile(backFaces, this.camera, this.scene)
    } finally {
      for (const glass of flipped) { glass.side = THREE.DoubleSide; glass.needsUpdate = true }
      renderer.setRenderTarget(previous)
    }
  }

  private retire(entry: Entry) {
    if (entry.geometry) disposeRenderedGeometry(entry.geometry)
    for (const material of entry.rendered.materials) {
      if (this.warming.has(material)) this.retired.add(material)
      else material.dispose()
    }
  }

  private withMaterials<T>(draw: () => T): T {
    const originals: Array<[Body, THREE.MeshStandardMaterial, boolean, boolean, THREE.Side | null]> = []
    const geometries: Array<[Body, THREE.BufferGeometry]> = []
    const edges: THREE.Object3D[] = []
    const studioVisible = this.studio?.group.visible
    if (this.studio) this.studio.group.visible = this.active
    if (this.active) this.scene.traverse(o => {
      // Resting topology is useful in +Edges, but makes a rendered STL look
      // wireframed. Selection/hover keep their independent feedback overlay.
      if ((o.userData.isBodyEdgeOverlay || o.userData.isBrepEdges) && !o.userData.isInteractionOverlay && o.visible) {
        edges.push(o); o.visible = false
      }
    })
    for (const [body, entry] of this.entries) {
      originals.push([body, body.material, body.castShadow, body.receiveShadow, body.material.shadowSide])
      if (this.active) body.material = entry.rendered.material
      if (this.active && entry.geometry) { geometries.push([body, body.geometry]); body.geometry = entry.geometry }
      // Clear glass neither casts nor takes the key's hard shadow map.
      const glass = this.active && entry.rendered.kind === 'glass'
      body.castShadow = body.receiveShadow = !glass && body.material.visible && body.material.opacity > 0 && !body.material.wireframe
      // Body materials are DoubleSide for inspection/section views. Casting the
      // back shell avoids front-face self-shadowing at grazing light angles.
      body.material.shadowSide = THREE.BackSide
    }
    try { return draw() } finally {
      if (this.studio) this.studio.group.visible = studioVisible!
      for (const edge of edges) edge.visible = true
      for (const [body, geometry] of geometries.reverse()) body.geometry = geometry
      // Bed copies share source materials; unwind their temporary side in reverse.
      for (const [body, material, cast, receive, side] of originals.reverse()) {
        body.material = material; body.material.shadowSide = side
        body.castShadow = cast; body.receiveShadow = receive
      }
    }
  }

  private fitShadow() {
    if (!this.shadowDirty) return
    const box = new THREE.Box3(), world = new THREE.Box3(), local = new THREE.Box3()
    const visibleBodies: Body[] = []
    for (const [body, entry] of this.entries) {
      let visible = true
      for (let o: THREE.Object3D | null = body; o; o = o.parent) visible &&= o.visible
      const material = this.active ? entry.rendered.material : body.material
      if (!visible || !material.visible || material.opacity <= 0 || material.wireframe) continue
      if (!body.geometry.boundingBox) body.geometry.computeBoundingBox()
      local.copy(body.geometry.boundingBox!).applyMatrix4(body.matrixWorld)
      world.union(local)
      visibleBodies.push(body)
    }
    this.receiver.visible = !!this.light && !world.isEmpty()
    this.studio?.fit(world)
    if (!this.light || world.isEmpty()) { this.shadowDirty = false; return }
    const light = this.light
    const size = world.getSize(new THREE.Vector3()), center = world.getCenter(new THREE.Vector3())
    this.receiver.position.set(center.x, center.y, world.min.z - 0.05)
    // The drawing plane covers the bed; only the body's potential shadow
    // footprint belongs in the map fit, preserving texel density for small parts.
    const floorSize = new THREE.Vector3(size.x + size.z * 4 + 20, size.y + size.z * 4 + 20, 0)
    const floor = new THREE.Box3().setFromCenterAndSize(this.receiver.position, floorSize)
    this.receiver.scale.setScalar(Math.max(100000, size.length() * 100))
    this.receiver.updateMatrixWorld(true)
    // Move the virtual source along its fixed direction, in front of the entire
    // scene. Merely widening XY bounds leaves translated bodies behind the key
    // clipped by a positive near plane. Include the receiving floor in the fit.
    world.union(floor)
    const direction = light.position.clone().sub(light.target.position).normalize()
    world.getCenter(center)
    const radius = world.getSize(size).length() / 2
    const padding = Math.max(2, radius * 0.04)
    light.target.position.copy(center)
    light.position.copy(center).addScaledVector(direction, radius * 2 + padding)
    light.updateMatrixWorld(true); light.target.updateMatrixWorld(true)
    light.shadow.updateMatrices(light)
    const view = light.shadow.camera.matrixWorldInverse
    for (const body of visibleBodies) {
      local.copy(body.geometry.boundingBox!).applyMatrix4(body.matrixWorld).applyMatrix4(view)
      box.union(local)
    }
    // Include the receiving floor, so the projection does not clip cast shadows.
    local.copy(floor).applyMatrix4(view); box.union(local)
    const c = light.shadow.camera
    c.left = box.min.x-padding; c.right = box.max.x+padding
    c.bottom = box.min.y-padding; c.top = box.max.y+padding
    c.near = Math.max(0.1, -box.max.z-padding); c.far = Math.max(c.near+1, -box.min.z+padding)
    c.updateProjectionMatrix()
    // Bias follows texel size instead of detaching a small part's contact shadow.
    const texel = Math.max((c.right - c.left) / light.shadow.mapSize.x, (c.top - c.bottom) / light.shadow.mapSize.y)
    light.shadow.normalBias = Math.max(0.005, Math.min(0.15, texel * 0.75))
    light.shadow.bias = -0.0001
    light.shadow.radius = 1
    this.groundRadius.value = 6 / texel
    light.shadow.autoUpdate = false; light.shadow.needsUpdate = true
    this.shadowDirty = false
  }

  render(refine: boolean) {
    this.fitShadow()
    this.withMaterials(() => {
      if (this.active && (refine || this.refinement?.count === 32) && !this.software && performance.now() - this.lastInput >= 64) {
        this.refinement ??= new RenderedRefinement()
        // Experimental (P2-19): once raster has converged, the traced stage takes over the still view.
        if (this.refinement.count === 32 && getRayTraceEnabled() && this.traceStage().step()) return
        const start = performance.now()
        let steps = 0
        // CPU submission can outrun the GPU. Limit queued work as well as CPU
        // time so an input never sits behind a burst of refinement samples.
        // Glass is not accumulated: it draws live over the converged image.
        const surfaces = new Set<THREE.Object3D>([this.receiver])
        for (const [body, entry] of this.entries) if (entry.rendered.kind !== 'glass') surfaces.add(body)
        do { this.refinement.step(this.renderer, this.scene, this.camera, surfaces, this.light, this.refinement.count < 32); steps++ }
        while (steps < 2 && this.refinement.count < 32 && performance.now() - start < 6)
      } else this.renderRaster()
    })
  }

  private renderRaster() {
    // Glass draws only in the full scene pass. It samples Three's transmission
    // target, which must clear to the background, not the shadow map's white.
    const glass = new Set<THREE.Object3D>()
    if (this.active) for (const [body, entry] of this.entries) if (entry.rendered.kind === 'glass') glass.add(body)
    const draw = () => withTransmissionClear(this.renderer, glass.size > 0, this.light, () => this.renderer.render(this.scene, this.camera))
    if (!this.receiver.visible) { draw(); return }
    // Draw body depth and the receiver first, then the original scene order.
    // This keeps the receiver off decorations without changing how selection
    // overlays blend with the Toolpath workspace's translucent bodies.
    const masks: Array<[THREE.Object3D, number, boolean]> = []
    const writes = new Map<THREE.Material, boolean>()
    const autoClear = this.renderer.autoClear, background = this.scene.background
    this.scene.traverse(o => {
      if (!(o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.Points || o instanceof THREE.Sprite)) return
      const surface = (this.entries.has(o as Body) && !glass.has(o)) || o === this.receiver
      masks.push([o, o.layers.mask, surface])
      if (!surface) o.layers.mask = 0
      else if (o !== this.receiver) {
        const material = (o as Body).material
        if (!writes.has(material)) writes.set(material, material.colorWrite)
        material.colorWrite = false
      }
    })
    try {
      this.renderer.render(this.scene, this.camera)
      for (const [material, write] of writes) material.colorWrite = write
      for (const [o, mask] of masks) o.layers.mask = o === this.receiver ? 0 : mask
      this.renderer.autoClear = false; this.scene.background = null
      draw()
    } finally {
      for (const [material, write] of writes) material.colorWrite = write
      for (const [o, mask] of masks) o.layers.mask = mask
      this.renderer.autoClear = autoClear; this.scene.background = background
    }
  }

  /** Trace-ready copies of the visible bodies, finishes baked into standard
   * maps (renderedTraceFinish.ts). Used by the Experimental ray-traced stage
   * (renderedTraceStage.ts). The caller disposes the returned scene. */
  createTraceScene() {
    const scene = new THREE.Scene()
    for (const [body, entry] of this.entries) {
      let visible = true
      for (let o: THREE.Object3D | null = body; o; o = o.parent) visible &&= o.visible
      if (!visible) continue
      scene.add(createTraceMesh(body, this.surfaces.get(entry.partId) ?? DEFAULT_RENDERED_SURFACE, this.environment.texture))
    }
    const dispose = () => scene.traverse(o => {
      if (o instanceof THREE.Mesh) { o.geometry.dispose(); disposeTraceMaterial(o.material) }
    })
    return { scene, dispose }
  }

  dispose() {
    this.disposed = true; clearTimeout(this.warmTimer); this.setActive(false); this.unsubscribeRayTrace()
    for (const entry of this.entries.values()) this.retire(entry)
    this.entries.clear(); this.refinement?.dispose(); this.transmissionTarget?.dispose(); this.traceAovs?.dispose(); this.tracePresenter?.dispose(); this.traceImage?.dispose(); this.trace?.dispose()
    this.studio?.dispose()
    void this.traceRoute?.then(route => { if (route.kind === 'webgpu') route.denoiser.dispose() })
    this.scene.remove(this.receiver); this.receiver.geometry.dispose(); this.receiver.material.dispose()
    for (const target of this.baked.values()) target.dispose()
    this.baked.clear()
  }
}
