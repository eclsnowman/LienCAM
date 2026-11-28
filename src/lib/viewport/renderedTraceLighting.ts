import * as THREE from 'three'

/** V5-DENOISE round 2: the ray-traced stage lit by the SAME rig as raster.
 *
 * Raster Rendered = studio room (PMREM, scaled by the material's
 * envMapIntensity) + hemisphere + ambient + directional key/fill/rim. The
 * tracer reads one equirect environment and directional lights, so:
 * - the room is baked to an equirect (same radiance, x envMapIntensity);
 * - hemisphere and ambient light are folded into that equirect as the
 *   radiance that gives the raster's exact irradiance (three.js: diffuse =
 *   albedo / PI x irradiance; a radiance L everywhere gives albedo x L);
 *   in raster they light diffuse only, here metal also reflects them (small:
 *   the studio hemisphere is 0.30 against a room of up to 2.5);
 * - directional lights are copied at their world direction, colour, intensity.
 * Nothing here changes the rig: it reads whatever lights the scene holds. */

/** The tracer's equirect convention (three-gpu-pathtracer equirectUvToDirection,
 * Y up in its own frame): v = 0 is the first data row, flipY false. */
export function equirectDirection(u: number, v: number, out = new THREE.Vector3()) {
  const theta = (u - 0.5) * 2 * Math.PI, phi = (1 - v) * Math.PI
  const s = Math.sin(phi)
  return out.set(s * Math.cos(theta), Math.cos(phi), s * Math.sin(theta))
}

const EQUIRECT_GLSL = /* glsl */ `
vec3 equirectDirection(vec2 uv) {
  float theta = (uv.x - 0.5) * 6.283185307179586, phi = (1.0 - uv.y) * 3.141592653589793;
  return vec3(sin(phi) * cos(theta), cos(phi), sin(phi) * sin(theta));
}`

export type DiffuseLight = THREE.HemisphereLight | THREE.AmbientLight

/** Radiance that reproduces a light's raster irradiance exactly. A sky
 * hemisphere of radiance S and a ground one of G give, at angle t from up,
 * E = PI (G + (S - G)(1 + cos t) / 2): three.js's hemisphere formula
 * mix(ground, sky, 0.5 n.up + 0.5) x I when S = sky x I / PI, G = ground x I / PI.
 * Ambient E = colour x I is a uniform radiance E / PI. */
export function diffuseLightRadiance(light: DiffuseLight) {
  const up = new THREE.Vector3()
  if (light instanceof THREE.HemisphereLight) {
    light.updateMatrixWorld(true)
    up.setFromMatrixPosition(light.matrixWorld)
    if (up.lengthSq() === 0) up.copy(THREE.Object3D.DEFAULT_UP)
    up.normalize()
    return { up, sky: light.color.clone().multiplyScalar(light.intensity / Math.PI), ground: light.groundColor.clone().multiplyScalar(light.intensity / Math.PI) }
  }
  const c = light.color.clone().multiplyScalar(light.intensity / Math.PI)
  return { up, sky: c, ground: c }
}

/** Add hemisphere/ambient radiance to an RGBA float equirect, in place. */
export function foldDiffuseLights(data: Float32Array, width: number, height: number, lights: readonly DiffuseLight[]) {
  const terms = lights.map(diffuseLightRadiance), d = new THREE.Vector3()
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    equirectDirection((i + 0.5) / width, (j + 0.5) / height, d)
    const p = (j * width + i) * 4
    for (const t of terms) {
      const k = d.dot(t.up), c = k > 0 ? t.sky : k < 0 ? t.ground : null
      if (c) { data[p] += c.r; data[p + 1] += c.g; data[p + 2] += c.b }
      else { data[p] += (t.sky.r + t.ground.r) / 2; data[p + 1] += (t.sky.g + t.ground.g) / 2; data[p + 2] += (t.sky.b + t.ground.b) / 2 }
    }
  }
  return data
}

const isLive = (o: THREE.Object3D) => { for (let a: THREE.Object3D | null = o; a; a = a.parent) if (!a.visible) return false; return true }

/** The raster rig as the scene holds it right now (visible lights only). */
export function collectRasterLights(scene: THREE.Scene) {
  const directional: THREE.DirectionalLight[] = [], area: THREE.RectAreaLight[] = [], diffuse: DiffuseLight[] = []
  scene.updateMatrixWorld(true)
  scene.traverse(o => {
    if (!(o instanceof THREE.Light) || !isLive(o) || o.intensity <= 0) return
    if (o instanceof THREE.DirectionalLight) directional.push(o)
    else if (o instanceof THREE.RectAreaLight) area.push(o)
    else if (o instanceof THREE.HemisphereLight || o instanceof THREE.AmbientLight) diffuse.push(o)
  })
  return { directional, area, diffuse }
}

/** World-space copies the tracer can own (it reads matrixWorld and target). */
export function copyDirectionalLights(lights: readonly THREE.DirectionalLight[]) {
  return lights.map(source => {
    const light = new THREE.DirectionalLight(source.color.clone(), source.intensity)
    light.name = `trace-${source.name || 'directional'}`
    source.getWorldPosition(light.position)
    source.target.updateMatrixWorld(true)
    source.target.getWorldPosition(light.target.position)
    light.updateMatrixWorld(true); light.target.updateMatrixWorld(true)
    return light
  })
}

/** Render the studio room to an RGBA float equirect (linear radiance). */
export function bakeRoomEquirect(renderer: THREE.WebGLRenderer, room: THREE.Scene, width = 256) {
  const height = width / 2
  const cube = new THREE.WebGLCubeRenderTarget(width / 2, { type: THREE.HalfFloatType })
  const camera = new THREE.CubeCamera(0.01, 1000, cube)
  // The room is authored Z up; CubeCamera faces follow the world axes, so the
  // equirect stays in world coordinates whatever the default up vector is.
  camera.update(renderer, room)
  const target = new THREE.WebGLRenderTarget(width, height, { type: THREE.FloatType, depthBuffer: false })
  const material = new THREE.ShaderMaterial({
    uniforms: { cube: { value: cube.texture }, size: { value: new THREE.Vector2(width, height) } },
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
    // Render-target cube textures are sampled without the CubeTexture x flip.
    fragmentShader: `uniform samplerCube cube; uniform vec2 size; ${EQUIRECT_GLSL}
      void main(){ gl_FragColor = vec4(textureCube(cube, equirectDirection(gl_FragCoord.xy / size)).rgb, 1.0); }`,
    depthTest: false, depthWrite: false, toneMapped: false,
  })
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material), scene = new THREE.Scene(), ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  scene.add(quad)
  const previous = renderer.getRenderTarget()
  const data = new Float32Array(width * height * 4)
  try {
    renderer.setRenderTarget(target)
    renderer.render(scene, ortho)
    renderer.readRenderTargetPixels(target, 0, 0, width, height, data)
  } finally {
    renderer.setRenderTarget(previous)
    cube.dispose(); target.dispose(); material.dispose(); quad.geometry.dispose()
  }
  return { data, width, height }
}

/** Lobe (deg, 1-sigma) of the trace's environment prefilter. 0 = the room as
 * raster sees it. Round 4: the metal mottling is reflection sampling of the
 * room's contrast (a flat environment cuts it 2.5x). A 10 deg prefilter cuts
 * it ~2x but brightens tray metal ~15%; the GPU re-check sets this. */
export const TRACE_ENV_PREFILTER_DEG = 0

/** Prefilter an equirect for the trace: each texel becomes the solid-angle
 * weighted mean of the environment within a Gaussian lobe of `lobeDeg`
 * (1-sigma) around its direction. Total energy is kept (the lobe is
 * normalised), so diffuse lighting barely moves; small bright panels become
 * soft lights a glossy bounce can find with few samples. Raster already sees
 * the room only through PMREM blur. Works on a coarse copy (`coarseWidth`)
 * and writes the full-size result. */
export function prefilterEquirect(data: Float32Array, width: number, height: number, lobeDeg: number, coarseWidth = 64) {
  if (!(lobeDeg > 0)) return data
  const cw = Math.min(coarseWidth, width), ch = Math.max(1, Math.round(cw * height / width))
  // Box-downsample to the coarse grid, remembering each coarse texel's direction and solid angle.
  const coarse = new Float32Array(cw * ch * 3), dirs = new Float32Array(cw * ch * 3), area = new Float32Array(cw * ch), d = new THREE.Vector3()
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const ci = Math.min(cw - 1, Math.floor(i * cw / width)), cj = Math.min(ch - 1, Math.floor(j * ch / height)), c = cj * cw + ci
    const sinPhi = Math.sin((1 - (j + 0.5) / height) * Math.PI), p = (j * width + i) * 4
    coarse[c * 3] += data[p] * sinPhi; coarse[c * 3 + 1] += data[p + 1] * sinPhi; coarse[c * 3 + 2] += data[p + 2] * sinPhi; area[c] += sinPhi
  }
  for (let c = 0; c < cw * ch; c++) {
    if (area[c] > 0) { coarse[c * 3] /= area[c]; coarse[c * 3 + 1] /= area[c]; coarse[c * 3 + 2] /= area[c] }
    equirectDirection(((c % cw) + 0.5) / cw, (Math.floor(c / cw) + 0.5) / ch, d)
    dirs[c * 3] = d.x; dirs[c * 3 + 1] = d.y; dirs[c * 3 + 2] = d.z
  }
  // Gaussian lobe on the sphere: weight = exp((cos a - 1) / s^2), s in radians.
  const s2 = (lobeDeg * Math.PI / 180) ** 2
  const out = new Float32Array(cw * ch * 3)
  for (let a = 0; a < cw * ch; a++) {
    let r = 0, g = 0, b = 0, wsum = 0
    for (let c = 0; c < cw * ch; c++) {
      const cos = dirs[a * 3] * dirs[c * 3] + dirs[a * 3 + 1] * dirs[c * 3 + 1] + dirs[a * 3 + 2] * dirs[c * 3 + 2]
      const k = (cos - 1) / s2
      if (k < -12) continue
      const w = Math.exp(k) * area[c]
      r += coarse[c * 3] * w; g += coarse[c * 3 + 1] * w; b += coarse[c * 3 + 2] * w; wsum += w
    }
    out[a * 3] = r / wsum; out[a * 3 + 1] = g / wsum; out[a * 3 + 2] = b / wsum
  }
  // Bilinear back to full size (wrapping in u).
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const u = (i + 0.5) / width * cw - 0.5, v = Math.min(ch - 1, Math.max(0, (j + 0.5) / height * ch - 0.5))
    const i0 = Math.floor(u), j0 = Math.floor(v), fu = u - i0, fv = v - j0, j1 = Math.min(ch - 1, j0 + 1)
    const ia = ((i0 % cw) + cw) % cw, ib = (ia + 1) % cw, p = (j * width + i) * 4
    for (let k = 0; k < 3; k++) {
      const top = out[(j0 * cw + ia) * 3 + k] * (1 - fu) + out[(j0 * cw + ib) * 3 + k] * fu
      const bottom = out[(j1 * cw + ia) * 3 + k] * (1 - fu) + out[(j1 * cw + ib) * 3 + k] * fu
      data[p + k] = top * (1 - fv) + bottom * fv
    }
  }
  return data
}

export interface TraceLighting {
  environment: THREE.DataTexture
  lights: Array<THREE.DirectionalLight | THREE.RectAreaLight>
  /** What was folded, for the record. */
  envMapIntensity: number
  folded: number
  dispose(): void
}

/** Build trace lighting from the raster rig. `room` is the scene the raster
 * PMREM was made from; `envMapIntensity` the bodies' raster value. */
export function createTraceLighting(renderer: THREE.WebGLRenderer, scene: THREE.Scene, room: THREE.Scene, envMapIntensity: number, width = 256, prefilterDeg = TRACE_ENV_PREFILTER_DEG): TraceLighting {
  const baked = bakeRoomEquirect(renderer, room, width)
  return buildTraceLighting(baked, scene, envMapIntensity, prefilterDeg)
}

/** GPU-free half of createTraceLighting (tests feed a synthetic room). */
export function buildTraceLighting(baked: { data: Float32Array; width: number; height: number }, scene: THREE.Scene, envMapIntensity: number, prefilterDeg = TRACE_ENV_PREFILTER_DEG): TraceLighting {
  const { data, width, height } = baked
  for (let p = 0; p < data.length; p += 4) { data[p] *= envMapIntensity; data[p + 1] *= envMapIntensity; data[p + 2] *= envMapIntensity; data[p + 3] = 1 }
  const rig = collectRasterLights(scene)
  foldDiffuseLights(data, width, height, rig.diffuse)
  prefilterEquirect(data, width, height, prefilterDeg)
  const environment = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType)
  environment.mapping = THREE.EquirectangularReflectionMapping
  environment.colorSpace = THREE.LinearSRGBColorSpace
  environment.minFilter = environment.magFilter = THREE.LinearFilter
  environment.flipY = false
  environment.needsUpdate = true
  const lights: TraceLighting['lights'] = copyDirectionalLights(rig.directional)
  for (const source of rig.area) {
    const light = new THREE.RectAreaLight(source.color.clone(), source.intensity, source.width, source.height)
    light.name = `trace-${source.name || 'softbox'}`
    source.getWorldPosition(light.position); source.getWorldQuaternion(light.quaternion)
    light.updateMatrixWorld(true); lights.push(light)
  }
  return { environment, lights, envMapIntensity, folded: rig.diffuse.length, dispose: () => environment.dispose() }
}

/** Put the lighting on a trace scene: environment at intensity 1 (the
 * envMapIntensity is already in it), the copied lights, and a BLACK
 * background so the traced image is premultiplied by coverage, as the
 * denoiser and the overlay compositing expect. Returns an undo. */
export function applyTraceLighting(traceScene: THREE.Scene, lighting: TraceLighting) {
  const before = { environment: traceScene.environment, intensity: traceScene.environmentIntensity, background: traceScene.background }
  traceScene.environment = lighting.environment
  traceScene.environmentIntensity = 1
  traceScene.background = new THREE.Color(0, 0, 0)
  for (const light of lighting.lights) {
    traceScene.add(light)
    if (light instanceof THREE.DirectionalLight) traceScene.add(light.target)
  }
  return () => {
    for (const light of lighting.lights) {
      traceScene.remove(light)
      if (light instanceof THREE.DirectionalLight) traceScene.remove(light.target)
    }
    traceScene.environment = before.environment; traceScene.environmentIntensity = before.intensity; traceScene.background = before.background
  }
}
