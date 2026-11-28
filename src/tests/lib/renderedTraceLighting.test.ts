import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import {
  applyTraceLighting, buildTraceLighting, collectRasterLights, copyDirectionalLights, equirectDirection, foldDiffuseLights,
  prefilterEquirect,
} from '../../lib/viewport/renderedTraceLighting'
import { TracePresenter, traceImageTexture, type PresentRenderer } from '../../lib/viewport/renderedTracePresent'
import { buildModeledBodyStudioRig } from '../../lib/viewport/lighting/workbenchRig'
import { WORKBENCH_HEMISPHERE } from '../../lib/viewport/lighting/rigDescriptors'

const W = 256, H = 128

/** Irradiance at normal n from an RGBA equirect: sum L cos dOmega. */
function irradiance(data: Float32Array, n: THREE.Vector3) {
  const e = [0, 0, 0], d = new THREE.Vector3()
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    equirectDirection((i + 0.5) / W, (j + 0.5) / H, d)
    const phi = (1 - (j + 0.5) / H) * Math.PI
    const w = Math.max(0, d.dot(n)) * (2 * Math.PI / W) * (Math.PI / H) * Math.sin(phi)
    for (let c = 0; c < 3; c++) e[c] += data[(j * W + i) * 4 + c] * w
  }
  return e
}
/** three.js hemisphere irradiance (lights_pars_begin getHemisphereLightIrradiance). */
function threeHemisphere(light: THREE.HemisphereLight, n: THREE.Vector3) {
  const up = new THREE.Vector3().setFromMatrixPosition(light.matrixWorld).normalize()
  const t = 0.5 * n.dot(up) + 0.5
  const c = light.groundColor.clone().lerp(light.color, t).multiplyScalar(light.intensity)
  return [c.r, c.g, c.b]
}
const NORMALS = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [0, -1, 0], [0.6, 0, 0.8], [0, 0.6, -0.8]].map(v => new THREE.Vector3(...v).normalize())

describe('trace lighting matches the raster rig', () => {
  it('uses the tracer\'s equirect convention (inverse of equirectDirectionToUv)', () => {
    // three-gpu-pathtracer util_functions: uv = (atan(z, x) / 2PI + 0.5, 1 - acos(y) / PI)
    for (const [u, v] of [[0.1, 0.2], [0.5, 0.5], [0.9, 0.75], [0.3, 0.95]]) {
      const d = equirectDirection(u, v)
      expect(d.length()).toBeCloseTo(1, 12)
      expect(Math.atan2(d.z, d.x) / (2 * Math.PI) + 0.5).toBeCloseTo(u, 10)
      expect(1 - Math.acos(d.y) / Math.PI).toBeCloseTo(v, 10)
    }
  })

  it('folds a hemisphere light into radiance with three.js\'s exact irradiance', () => {
    const light = new THREE.HemisphereLight(0xffffff, 0x8899aa, 0.3)
    light.position.set(0, 0, 1); light.updateMatrixWorld(true)
    const data = foldDiffuseLights(new Float32Array(W * H * 4), W, H, [light])
    for (const n of NORMALS) {
      const got = irradiance(data, n), want = threeHemisphere(light, n)
      for (let c = 0; c < 3; c++) expect(got[c]).toBeCloseTo(want[c], 3)
    }
  })

  it('the shipped studio hemisphere is reproduced (sky and ground hemispheres, no approximation)', () => {
    const { hemisphere } = buildModeledBodyStudioRig()
    hemisphere.updateMatrixWorld(true)
    expect(hemisphere.intensity).toBe(WORKBENCH_HEMISPHERE.intensity)
    const data = foldDiffuseLights(new Float32Array(W * H * 4), W, H, [hemisphere])
    for (const n of NORMALS) {
      const got = irradiance(data, n), want = threeHemisphere(hemisphere, n)
      for (let c = 0; c < 3; c++) expect(Math.abs(got[c] / want[c] - 1)).toBeLessThan(0.01)
    }
  })

  it('folds an ambient light as constant radiance E / PI', () => {
    const light = new THREE.AmbientLight(0xffeedd, 0.22)
    const data = foldDiffuseLights(new Float32Array(W * H * 4), W, H, [light])
    for (const n of NORMALS) {
      const got = irradiance(data, n)
      expect(got[0]).toBeCloseTo(light.color.r * 0.22, 3)
      expect(got[2]).toBeCloseTo(light.color.b * 0.22, 3)
    }
  })

  it('collects only visible, lit lights and copies directionals to world space without touching the rig', () => {
    const scene = new THREE.Scene(), rig = buildModeledBodyStudioRig()
    const group = new THREE.Group(); group.position.set(10, 20, 30)
    scene.add(group, rig.hemisphere)
    for (const light of rig.accents) group.add(light, light.target)
    const hidden = new THREE.DirectionalLight(0xffffff, 1); hidden.visible = false
    const dark = new THREE.AmbientLight(0xffffff, 0)
    scene.add(hidden, dark)
    const { directional, diffuse } = collectRasterLights(scene)
    expect(directional).toEqual(rig.accents)
    expect(diffuse).toEqual([rig.hemisphere])
    const before = rig.accents.map(l => [l.position.clone(), l.intensity, l.color.getHex()])
    const copies = copyDirectionalLights(directional)
    copies.forEach((copy, i) => {
      const source = rig.accents[i]
      expect(copy).not.toBe(source)
      expect(copy.intensity).toBe(source.intensity)
      expect(copy.color.getHex()).toBe(source.color.getHex())
      const dirSource = source.getWorldPosition(new THREE.Vector3()).sub(source.target.getWorldPosition(new THREE.Vector3())).normalize()
      const dirCopy = copy.position.clone().sub(copy.target.position).normalize()
      expect(dirCopy.distanceTo(dirSource)).toBeLessThan(1e-12)
    })
    expect(rig.accents.map(l => [l.position.clone(), l.intensity, l.color.getHex()])).toEqual(before)
  })

  it('scales the room by the bodies\' envMapIntensity, folds the rig in, and lights a trace scene with a black background', () => {
    const scene = new THREE.Scene(), rig = buildModeledBodyStudioRig()
    scene.add(rig.hemisphere, ...rig.accents)
    const room = new Float32Array(W * H * 4).fill(2)
    const lighting = buildTraceLighting({ data: room, width: W, height: H }, scene, 0.5)
    expect(lighting.environment).toBeInstanceOf(THREE.DataTexture)
    expect(lighting.environment.type).toBe(THREE.FloatType)
    expect(lighting.environment.mapping).toBe(THREE.EquirectangularReflectionMapping)
    expect(lighting.environment.flipY).toBe(false)
    expect(lighting.lights).toHaveLength(3)
    expect(lighting.folded).toBe(1)
    // Up: room 2 x 0.5 = radiance 1 -> irradiance PI, plus the sky-side hemisphere.
    const up = irradiance(lighting.environment.image.data as Float32Array, new THREE.Vector3(0, 0, 1))
    rig.hemisphere.updateMatrixWorld(true)
    expect(up[1]).toBeCloseTo(Math.PI + threeHemisphere(rig.hemisphere, new THREE.Vector3(0, 0, 1))[1], 2)
    const trace = new THREE.Scene(); trace.background = new THREE.Color(0x123456)
    const undo = applyTraceLighting(trace, lighting)
    expect(trace.environment).toBe(lighting.environment)
    expect(trace.environmentIntensity).toBe(1)
    expect((trace.background as THREE.Color).getHex()).toBe(0)
    expect(trace.children.filter(o => o instanceof THREE.DirectionalLight)).toHaveLength(3)
    undo()
    expect(trace.environment).toBeNull()
    expect((trace.background as THREE.Color).getHex()).toBe(0x123456)
    expect(trace.children).toHaveLength(0)
    lighting.dispose()
  })
})

// ---- overlays composited over the trace ----------------------------------

describe('TracePresenter', () => {
  it('packs the denoised colour with AOV coverage as alpha', () => {
    const color = new Float32Array([0.1, 0.2, 0.3, 1, 0.4, 0.5, 0.6, 1]), cover = new Float32Array([0, 0, 0, 0.25, 0, 0, 0, 1])
    const texture = traceImageTexture(color, cover, 2, 1)
    expect(Array.from(texture.image.data as Float32Array)).toEqual(Array.from(new Float32Array([0.1, 0.2, 0.3, 0, 0.4, 0.5, 0.6, 1])).map((v, i) => i === 3 ? 0.25 : v))
    expect(texture.type).toBe(THREE.FloatType)
    expect(traceImageTexture(color, cover, 2, 1, texture)).toBe(texture)
    expect(() => traceImageTexture(color, cover, 3, 1)).toThrow(/3x1/)
  })

  it('draws background, traced surfaces, surface depth, then edges and toolpaths on top, and restores state', () => {
    const scene = new THREE.Scene(); scene.background = new THREE.Color(0x202830)
    const bodyMaterial = new THREE.MeshStandardMaterial()
    const body = new THREE.Mesh(new THREE.BoxGeometry(), bodyMaterial)
    const edges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial())
    const toolpath = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial())
    const receiver = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.ShadowMaterial())
    scene.add(body, edges, toolpath, receiver)
    const steps: string[] = []
    let target: unknown = 'previous'
    const renderer = {
      autoClear: true, outputColorSpace: THREE.SRGBColorSpace, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.2,
      getRenderTarget: () => target, setRenderTarget: (t: unknown) => { target = t },
      getClearColor: (c: THREE.Color) => c, getClearAlpha: () => 1, setClearColor() {}, clear() {},
      render: vi.fn((what: THREE.Object3D) => {
        if (what === scene) {
          const on = [body, edges, toolpath, receiver].filter(o => o.layers.mask !== 0).map(o => o === body ? 'body' : o === edges ? 'edges' : o === toolpath ? 'toolpath' : 'shadow')
          steps.push(`scene:${on.join('+')}:colorWrite=${bodyMaterial.colorWrite}:bg=${scene.background ? 'on' : 'off'}`)
        } else if (what instanceof THREE.Scene) steps.push(`background:${(what.background as THREE.Color)?.getHex().toString(16)}`)
        else steps.push('traced-image')
      }),
    } as unknown as PresentRenderer
    const masks = [body, edges, toolpath, receiver].map(o => o.layers.mask)
    const presenter = new TracePresenter()
    const image = traceImageTexture(new Float32Array(4), new Float32Array(4), 1, 1)
    presenter.present(renderer, scene, new THREE.OrthographicCamera(), new Set([body]), image)
    expect(steps).toEqual([
      'background:202830',
      'traced-image',
      'scene:body:colorWrite=false:bg=off',
      'scene:edges+toolpath+shadow:colorWrite=true:bg=off',
    ])
    expect([body, edges, toolpath, receiver].map(o => o.layers.mask)).toEqual(masks)
    expect(bodyMaterial.colorWrite).toBe(true)
    expect((scene.background as THREE.Color).getHex()).toBe(0x202830)
    expect(renderer.autoClear).toBe(true)
    expect(target).toBe('previous')
    presenter.dispose()
  })
})

describe('prefilterEquirect (round 4: metal mottling)', () => {
  const w = 128, h = 64
  const energy = (d: Float32Array) => { let e = 0; for (let j = 0; j < h; j++) { const s = Math.sin((1 - (j + 0.5) / h) * Math.PI); for (let i = 0; i < w; i++) e += d[(j * w + i) * 4 + 1] * s } return e }
  it('spreads a small bright panel into a soft light with the same energy', () => {
    const d = new Float32Array(w * h * 4).fill(1)
    for (let j = 20; j < 24; j++) for (let i = 60; i < 66; i++) d[(j * w + i) * 4 + 1] = 100
    const before = energy(d), peak = Math.max(...d.filter((_, k) => k % 4 === 1))
    prefilterEquirect(d, w, h, 10)
    const after = Math.max(...d.filter((_, k) => k % 4 === 1))
    expect(Math.abs(energy(d) / before - 1)).toBeLessThan(0.02)
    expect(after).toBeLessThan(peak / 4)
  })
  it('leaves a flat environment flat, and lobe 0 changes nothing', () => {
    const d = new Float32Array(w * h * 4).fill(2)
    prefilterEquirect(d, w, h, 10)
    for (let k = 0; k < d.length; k += 4) expect(d[k + 1]).toBeCloseTo(2, 4)
    const e = new Float32Array(w * h * 4).map((_, k) => k % 7)
    expect(prefilterEquirect(e.slice(), w, h, 0)).toEqual(e)
  })
})
