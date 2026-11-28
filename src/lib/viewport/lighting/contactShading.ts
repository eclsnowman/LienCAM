// V2-CONTACT-AO: screen-space contact shading for BODIES ONLY, as an option.
//
// The baked per-vertex AO (vertexAO.ts) stays the default and the overlay-safe
// fallback. This pass is off unless the operator turns it on, and while it is off
// the host draws exactly as before: one renderer.render(scene, camera).
//
// How overlays stay untouched (the G2 rule vertexAO.ts states): the frame is drawn
// in layers, never as one image that is darkened afterwards.
//   1. G pass (half resolution): the bodies alone, as view-space normals + depth.
//   2. AO pass (half resolution): normal-hemisphere occlusion from that buffer, a
//      depth-aware blur, then accumulated over still frames (16 samples at rest).
//   3. Body pass: the bodies alone, drawn as today, to the screen.
//   4. Composite: AO multiplied over the screen. Only bodies have been drawn yet.
//   5. Everything else (selection markers, sketch overlays, toolpath lines, the
//      deviation overlay, stock, grid, section caps) drawn on top, against the
//      body depth, with no clear. Nothing in step 5 is ever darkened.
// Overlays never enter the G buffer either, so they cast no contact shading.
//
// At rest the AO is converged, so steps 1-2 are skipped and a still frame costs
// the composite only.

import * as THREE from 'three'

/** Contact distance as a fraction of the visible bodies' bounding-box diagonal. */
export const CONTACT_RADIUS_FACTOR = 0.035
/** Darkest a fully enclosed corner gets (1 = no darkening). */
export const CONTACT_MIN = 0.35
/** Still frames accumulated before the result is treated as converged. */
export const CONTACT_FRAMES = 16
/** Hemisphere samples per pixel per frame. */
export const CONTACT_SAMPLES = 12

/** A body the pass may shade: the same flags Rendered mode uses for "a body". Ghosted
 *  (see-through) bodies are left to the overlay layer so nothing behind them darkens. */
export function isContactBody(o: THREE.Object3D): o is THREE.Mesh {
  if (!(o as THREE.Mesh).isMesh) return false
  const u = o.userData
  if (!(u.isBodyPresentationMesh || u.isBrepMesh || u.isModelBodyMesh)) return false
  const m = (o as THREE.Mesh).material
  const materials = Array.isArray(m) ? m : [m]
  return materials.every(x => x.visible && !(x.transparent && x.opacity < 1))
}

function isRenderable(o: THREE.Object3D) {
  const r = o as THREE.Mesh & { isLine?: boolean; isPoints?: boolean; isSprite?: boolean }
  return r.isMesh === true || r.isLine === true || r.isPoints === true || r.isSprite === true
}

function visibleChain(o: THREE.Object3D) {
  for (let a: THREE.Object3D | null = o; a; a = a.parent) if (!a.visible) return false
  return true
}

/** What a host's renderer must offer (WebGLRenderer does; tests pass a recorder). */
export type ContactRenderer = Pick<THREE.WebGLRenderer,
  'render' | 'setRenderTarget' | 'getRenderTarget' | 'getDrawingBufferSize' | 'getClearColor' | 'setClearColor'
  | 'getClearAlpha' | 'autoClear' | 'shadowMap'>

const QUAD_VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }'

const AO_FRAG = /* glsl */`
uniform sampler2D tNormal, tDepth;
uniform mat4 projection, projectionInverse;
uniform vec2 texel;
uniform float radius, frame, minAo;
uniform vec3 kernel[${CONTACT_SAMPLES}];
varying vec2 vUv;
vec3 viewAt(vec2 uv, float d) {
  vec4 v = projectionInverse * vec4(uv * 2. - 1., d * 2. - 1., 1.);
  return v.xyz / v.w;
}
void main() {
  vec4 n4 = texture2D(tNormal, vUv);
  float d = texture2D(tDepth, vUv).x;
  if (n4.a < .5 || d >= 1.) { gl_FragColor = vec4(1.); return; }
  vec3 p = viewAt(vUv, d);
  vec3 n = normalize(n4.xyz * 2. - 1.);
  // interleaved gradient noise, rotated each still frame so accumulation converges
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))) + frame * .618034);
  float a = noise * 6.2831853;
  vec3 r = vec3(cos(a), sin(a), 0.);
  vec3 t = normalize(r - n * dot(r, n));
  if (dot(t, t) < .5) t = normalize(cross(n, vec3(0., 1., 0.)));
  mat3 tbn = mat3(t, cross(n, t), n);
  float occlusion = 0.;
  for (int i = 0; i < ${CONTACT_SAMPLES}; i++) {
    vec3 s = p + tbn * kernel[i] * radius;
    vec4 c = projection * vec4(s, 1.);
    vec2 uv = c.xy / c.w * .5 + .5;
    if (uv.x < 0. || uv.y < 0. || uv.x > 1. || uv.y > 1.) continue;
    float sd = texture2D(tDepth, uv).x;
    if (sd >= 1.) continue;
    float sz = viewAt(uv, sd).z;
    float range = smoothstep(0., 1., radius / max(abs(p.z - sz), 1e-6));
    occlusion += (sz >= s.z + radius * .02 ? 1. : 0.) * range;
  }
  float ao = 1. - occlusion / float(${CONTACT_SAMPLES});
  gl_FragColor = vec4(vec3(max(minAo, ao * ao)), 1.);
}`

const BLUR_FRAG = /* glsl */`
uniform sampler2D tAo, tDepth;
uniform vec2 texel;
uniform mat4 projectionInverse;
varying vec2 vUv;
float viewZ(vec2 uv) {
  vec4 v = projectionInverse * vec4(uv * 2. - 1., texture2D(tDepth, uv).x * 2. - 1., 1.);
  return v.z / v.w;
}
void main() {
  float z = viewZ(vUv);
  float sum = 0., weight = 0.;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
    vec2 uv = vUv + vec2(float(x), float(y)) * texel;
    float w = 1. / (1e-4 + abs(viewZ(uv) - z));
    sum += texture2D(tAo, uv).r * w; weight += w;
  }
  gl_FragColor = vec4(vec3(sum / weight), 1.);
}`

const BLEND_FRAG = 'uniform sampler2D tNew, tOld; uniform float weight; varying vec2 vUv; void main(){ gl_FragColor = mix(texture2D(tOld, vUv), texture2D(tNew, vUv), weight); }'
const COMPOSITE_FRAG = 'uniform sampler2D tAo; varying vec2 vUv; void main(){ gl_FragColor = vec4(vec3(texture2D(tAo, vUv).r), 1.); }'

/** Fixed hemisphere kernel (tangent space, +Z = normal), denser near the surface. */
function hemisphereKernel(): THREE.Vector3[] {
  const out: THREE.Vector3[] = []
  const golden = Math.PI * (3 - Math.sqrt(5))
  for (let i = 0; i < CONTACT_SAMPLES; i++) {
    const z = 1 - (i + 0.5) / CONTACT_SAMPLES
    const r = Math.sqrt(1 - z * z)
    const scale = 0.15 + 0.85 * ((i + 1) / CONTACT_SAMPLES) ** 2
    out.push(new THREE.Vector3(Math.cos(i * golden) * r, Math.sin(i * golden) * r, Math.max(z, 0.1)).normalize().multiplyScalar(scale))
  }
  return out
}

function quadMaterial(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, blend = false) {
  return new THREE.ShaderMaterial({
    uniforms, vertexShader: QUAD_VERT, fragmentShader, depthTest: false, depthWrite: false,
    ...(blend ? { transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor } : {}),
  })
}

/** Screen-space contact shading for one host. Create it only when the option is on. */
export class ContactShading {
  /** Still frames accumulated so far (CONTACT_FRAMES = converged). */
  count = 0
  private signature = ''
  private half = new THREE.Vector2()
  private gbuffer = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(1, 1) })
  private raw = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false })
  private blurred = this.raw.clone()
  private a = this.raw.clone()
  private b = this.raw.clone()
  private normals = new WeakMap<THREE.Material, THREE.MeshNormalMaterial>()
  private quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2))
  private quadScene = new THREE.Scene()
  private aoMaterial = quadMaterial(AO_FRAG, {
    tNormal: { value: this.gbuffer.texture }, tDepth: { value: this.gbuffer.depthTexture },
    projection: { value: new THREE.Matrix4() }, projectionInverse: { value: new THREE.Matrix4() },
    texel: { value: new THREE.Vector2() }, radius: { value: 1 }, frame: { value: 0 }, minAo: { value: CONTACT_MIN },
    kernel: { value: hemisphereKernel() },
  })
  private blurMaterial = quadMaterial(BLUR_FRAG, {
    tAo: { value: this.raw.texture }, tDepth: { value: this.gbuffer.depthTexture },
    texel: { value: new THREE.Vector2() }, projectionInverse: { value: new THREE.Matrix4() },
  })
  private blendMaterial = quadMaterial(BLEND_FRAG, { tNew: { value: this.blurred.texture }, tOld: { value: this.a.texture }, weight: { value: 1 } })
  private compositeMaterial = quadMaterial(COMPOSITE_FRAG, { tAo: { value: this.a.texture } }, true)

  constructor() {
    this.quad.name = 'contact-shading-quad'
    this.quad.frustumCulled = false
    this.quadScene.add(this.quad)
  }

  /** More still frames would still improve the image: the host should keep drawing. */
  get refining() { return this.count > 0 && this.count < CONTACT_FRAMES }

  reset() { this.count = 0 }

  private pass(renderer: ContactRenderer, material: THREE.Material, target: THREE.WebGLRenderTarget | null) {
    this.quad.material = material
    renderer.setRenderTarget(target)
    renderer.render(this.quadScene, this.quadCamera)
  }

  private normalFor(source: THREE.Material) {
    let n = this.normals.get(source)
    if (!n) { n = new THREE.MeshNormalMaterial(); this.normals.set(source, n) }
    n.side = source.side
    n.clippingPlanes = source.clippingPlanes
    n.clipIntersection = source.clipIntersection
    n.clipShadows = source.clipShadows
    return n
  }

  /** Draws one frame: the replacement for renderer.render(scene, camera) while the option is on. */
  render(renderer: ContactRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    const bodies: THREE.Mesh[] = []
    const others: THREE.Object3D[] = []
    scene.traverse(o => {
      if (!isRenderable(o)) return
      if (isContactBody(o) && visibleChain(o)) bodies.push(o)
      else others.push(o)
    })
    if (bodies.length === 0) { this.reset(); renderer.render(scene, camera); return }

    scene.updateMatrixWorld()
    camera.updateMatrixWorld()
    const size = renderer.getDrawingBufferSize(new THREE.Vector2())
    const w = Math.max(1, Math.ceil(size.x / 2)), h = Math.max(1, Math.ceil(size.y / 2))
    if (this.half.x !== w || this.half.y !== h) {
      this.half.set(w, h)
      for (const rt of [this.gbuffer, this.raw, this.blurred, this.a, this.b]) rt.setSize(w, h)
      this.reset()
    }
    const box = new THREE.Box3(), local = new THREE.Box3()
    const keys: string[] = [camera.matrixWorld.elements.join(','), camera.projectionMatrix.elements.join(',')]
    for (const body of bodies) {
      const g = body.geometry
      if (!g.boundingBox) g.computeBoundingBox()
      box.union(local.copy(g.boundingBox!).applyMatrix4(body.matrixWorld))
      keys.push(body.uuid, g.uuid, String((g.getAttribute('position') as THREE.BufferAttribute | undefined)?.version), String(g.index?.version), body.matrixWorld.elements.join(','))
    }
    const signature = keys.join('|')
    if (signature !== this.signature) { this.signature = signature; this.reset() }

    const target = renderer.getRenderTarget()
    const autoClear = renderer.autoClear
    const clearColor = renderer.getClearColor(new THREE.Color())
    const clearAlpha = renderer.getClearAlpha()
    const background = scene.background
    const shadow = renderer.shadowMap
    const shadowAuto = shadow.autoUpdate
    const masks = new Map<THREE.Object3D, number>()
    const hide = (list: readonly THREE.Object3D[]) => { for (const o of list) { if (!masks.has(o)) masks.set(o, o.layers.mask); o.layers.mask = 0 } }
    const show = (list: readonly THREE.Object3D[]) => { for (const o of list) o.layers.mask = masks.get(o) ?? o.layers.mask }
    const materials: Array<[THREE.Mesh, THREE.Material | THREE.Material[]]> = []
    const silenced = new Map<THREE.Material, [boolean, boolean]>()
    try {
      if (this.count < CONTACT_FRAMES) {
        // 1. G pass: bodies alone, normals + depth, half resolution. No shadow work.
        hide(others)
        for (const body of bodies) {
          materials.push([body, body.material])
          const m = body.material
          body.material = Array.isArray(m) ? m.map(x => this.normalFor(x)) : this.normalFor(m)
        }
        shadow.autoUpdate = false
        const shadowNeeds = shadow.needsUpdate
        shadow.needsUpdate = false
        scene.background = null
        renderer.setClearColor(0x000000, 0)
        renderer.autoClear = true
        renderer.setRenderTarget(this.gbuffer)
        renderer.render(scene, camera)
        shadow.needsUpdate = shadowNeeds
        for (const [body, m] of materials) body.material = m
        materials.length = 0

        // 2. AO, blur, accumulate.
        const n = ++this.count
        const diagonal = box.isEmpty() ? 1 : box.getSize(new THREE.Vector3()).length()
        const u = this.aoMaterial.uniforms
        u.projection.value.copy(camera.projectionMatrix)
        u.projectionInverse.value.copy(camera.projectionMatrixInverse)
        u.texel.value.set(1 / w, 1 / h)
        u.radius.value = Math.max(1e-4, diagonal * CONTACT_RADIUS_FACTOR)
        u.frame.value = n
        this.pass(renderer, this.aoMaterial, this.raw)
        this.blurMaterial.uniforms.texel.value.set(1 / w, 1 / h)
        this.blurMaterial.uniforms.projectionInverse.value.copy(camera.projectionMatrixInverse)
        this.pass(renderer, this.blurMaterial, this.blurred)
        this.blendMaterial.uniforms.tOld.value = this.a.texture
        this.blendMaterial.uniforms.weight.value = 1 / n
        this.pass(renderer, this.blendMaterial, this.b)
        ;[this.a, this.b] = [this.b, this.a]
        this.compositeMaterial.uniforms.tAo.value = this.a.texture
        show(others)
        scene.background = background
        renderer.setClearColor(clearColor, clearAlpha)
        shadow.autoUpdate = shadowAuto
      }

      // 3. Bodies alone, as today. A non-body that casts a shadow still has to
      // reach the shadow map, so it is drawn with no color and no depth.
      const casters = shadow.enabled && (shadowAuto || shadow.needsUpdate)
        ? others.filter(o => o.castShadow && visibleChain(o)) : []
      const casterSet = new Set(casters)
      hide(others.filter(o => !casterSet.has(o)))
      const bodyMaterials = new Set(bodies.flatMap(b => (Array.isArray(b.material) ? b.material : [b.material])))
      for (const o of casters) {
        const m = (o as THREE.Mesh).material
        for (const x of Array.isArray(m) ? m : [m]) if (!bodyMaterials.has(x) && !silenced.has(x)) {
          silenced.set(x, [x.colorWrite, x.depthWrite]); x.colorWrite = false; x.depthWrite = false
        }
      }
      renderer.setRenderTarget(target)
      renderer.autoClear = autoClear
      renderer.render(scene, camera)
      for (const [x, [color, depth]] of silenced) { x.colorWrite = color; x.depthWrite = depth }
      silenced.clear()
      show(others)

      // 4. Composite over the bodies only.
      renderer.autoClear = false
      this.pass(renderer, this.compositeMaterial, target)

      // 5. Everything else on top, never darkened. The shadow map is already current.
      hide(bodies)
      scene.background = null
      shadow.autoUpdate = false
      shadow.needsUpdate = false
      renderer.render(scene, camera)
    } finally {
      for (const [body, m] of materials) body.material = m
      for (const [x, [color, depth]] of silenced) { x.colorWrite = color; x.depthWrite = depth }
      for (const [o, mask] of masks) o.layers.mask = mask
      scene.background = background
      shadow.autoUpdate = shadowAuto
      renderer.autoClear = autoClear
      renderer.setClearColor(clearColor, clearAlpha)
      renderer.setRenderTarget(target)
    }
  }

  dispose() {
    for (const rt of [this.gbuffer, this.raw, this.blurred, this.a, this.b]) { rt.depthTexture?.dispose(); rt.dispose() }
    for (const m of [this.aoMaterial, this.blurMaterial, this.blendMaterial, this.compositeMaterial]) m.dispose()
    this.quad.geometry.dispose()
  }
}
