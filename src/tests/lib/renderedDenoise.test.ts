import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import {
  chooseTraceDenoise, denoiseReference, DENOISE_WGSL, RASTER_REFINEMENT_SAMPLES, TRACE_DENOISED_SAMPLES, TRACE_RANDOM_TYPE, useIndependentTraceNoise,
  type DenoiseInput, type GpuDeviceLike, type GpuLike,
} from '../../lib/viewport/renderedDenoise'
import { createTraceAovMaterial, TraceAovPass, type AovRenderer } from '../../lib/viewport/renderedTraceAovs'

// ---- fallback selection ----------------------------------------------------

function fakeDevice(fail?: 'pipeline') {
  const entryPoints: string[] = []
  const device = {
    lost: new Promise(() => {}),
    queue: { writeTexture() {}, writeBuffer() {}, submit() {} },
    createShaderModule: vi.fn(() => ({})),
    createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}),
    createComputePipelineAsync: vi.fn(async (d: { compute: { entryPoint: string } }) => {
      if (fail === 'pipeline') throw new Error('WGSL compile error')
      entryPoints.push(d.compute.entryPoint); return {}
    }),
    createTexture: () => ({ createView: () => ({}), destroy() {} }),
    createBuffer: () => ({ async mapAsync() {}, getMappedRange: () => new ArrayBuffer(0), unmap() {}, destroy() {} }),
    createBindGroup: () => ({}),
    createCommandEncoder: () => { throw new Error('unused') },
    destroy: vi.fn(),
  }
  return { device: device as unknown as GpuDeviceLike & { destroy: ReturnType<typeof vi.fn> }, entryPoints }
}
const gpuWith = (adapter: unknown): GpuLike => ({ requestAdapter: async () => adapter as never })

describe('chooseTraceDenoise', () => {
  it('stays off on software WebGL, even with WebGPU present', async () => {
    const requestAdapter = vi.fn()
    const route = await chooseTraceDenoise({ software: true, gpu: { requestAdapter } })
    expect(route.kind).toBe('off')
    expect(requestAdapter).not.toHaveBeenCalled()
  })

  it('falls back to the 32-sample raster refinement without WebGPU', async () => {
    for (const gpu of [undefined, null]) {
      expect(await chooseTraceDenoise({ software: false, gpu })).toEqual({ kind: 'raster', samples: RASTER_REFINEMENT_SAMPLES, reason: 'no WebGPU in this browser' })
    }
    expect(RASTER_REFINEMENT_SAMPLES).toBe(32)
  })

  it('falls back when there is no adapter or only a software adapter', async () => {
    expect(await chooseTraceDenoise({ software: false, gpu: gpuWith(null) })).toMatchObject({ kind: 'raster', reason: 'no WebGPU adapter' })
    const requestDevice = vi.fn()
    for (const adapter of [{ info: { isFallbackAdapter: true }, requestDevice }, { isFallbackAdapter: true, requestDevice }]) {
      expect(await chooseTraceDenoise({ software: false, gpu: gpuWith(adapter) })).toMatchObject({ kind: 'raster', reason: 'WebGPU adapter is software' })
    }
    expect(requestDevice).not.toHaveBeenCalled()
  })

  it('falls back, never throws, when the adapter, device or shader fails', async () => {
    const rejecting: GpuLike = { requestAdapter: async () => { throw new Error('adapter crashed') } }
    expect(await chooseTraceDenoise({ software: false, gpu: rejecting })).toMatchObject({ kind: 'raster', reason: expect.stringContaining('adapter crashed') })
    const noDevice = { requestDevice: async () => { throw new Error('device refused') } }
    expect(await chooseTraceDenoise({ software: false, gpu: gpuWith(noDevice) })).toMatchObject({ kind: 'raster', reason: expect.stringContaining('device refused') })
    const { device } = fakeDevice('pipeline')
    const route = await chooseTraceDenoise({ software: false, gpu: gpuWith({ requestDevice: async () => device }) })
    expect(route).toMatchObject({ kind: 'raster', samples: 32, reason: expect.stringContaining('WGSL compile error') })
    expect(device.destroy).toHaveBeenCalledOnce()
  })

  it('takes the denoised trace at its low sample target on a real adapter', async () => {
    const { device, entryPoints } = fakeDevice()
    const adapter = { info: { isFallbackAdapter: false, vendor: 'nvidia', architecture: 'ampere' }, requestDevice: async () => device }
    const route = await chooseTraceDenoise({ software: false, gpu: gpuWith(adapter) })
    expect(route.kind).toBe('webgpu')
    if (route.kind !== 'webgpu') return
    expect(route.samples).toBe(TRACE_DENOISED_SAMPLES)
    expect(TRACE_DENOISED_SAMPLES).toBeLessThan(RASTER_REFINEMENT_SAMPLES)
    expect(route.adapter).toBe('nvidia ampere')
    expect(entryPoints.sort()).toEqual(['atrous', 'finish', 'prepare', 'residual', 'variance'])
    expect((device.createShaderModule as ReturnType<typeof vi.fn>).mock.calls[0][0].code).toBe(DENOISE_WGSL)
    route.denoiser.dispose()
    expect(device.destroy).toHaveBeenCalledOnce()
  })

  it('a software adapter can be allowed explicitly (probe correctness checks only)', async () => {
    const { device } = fakeDevice()
    const route = await chooseTraceDenoise({ software: false, allowFallbackAdapter: true, gpu: gpuWith({ info: { isFallbackAdapter: true }, requestDevice: async () => device }) })
    expect(route.kind).toBe('webgpu')
  })
})

// ---- the filter (CPU reference of the WGSL) --------------------------------

/** 64x48: two planes meeting at a crease, a checker albedo on the left plane,
 * background on the right 8 columns. Smooth true lighting; noisy colour. */
function scene(noise: number, ramp = 0.2, checker = true, seed = 7) {
  const width = 64, height = 48, n = width * height
  const color = new Float32Array(n * 4), albedo = new Float32Array(n * 4), normal = new Float32Array(n * 4), truth = new Float32Array(n * 4)
  let s = seed
  const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = y * width + x
    if (x >= 56) { color[p * 4] = 0.2; color[p * 4 + 1] = 0.25; color[p * 4 + 2] = 0.3; color[p * 4 + 3] = 1; continue }
    const left = x < 28
    const a = left && checker ? (((x >> 2) + (y >> 2)) & 1 ? 0.9 : 0.25) : 0.6
    const nrm = left ? [0, 0, 1] : [0.7071, 0, 0.7071]
    const light = (left ? 0.8 : 0.4) + ramp * y / height
    for (let c = 0; c < 3; c++) {
      albedo[p * 4 + c] = a; normal[p * 4 + c] = nrm[c] * 0.5 + 0.5
      truth[p * 4 + c] = a * light
      color[p * 4 + c] = a * light * Math.max(0, 1 + noise * (rand() * 2 - 1) * 1.732)
    }
    albedo[p * 4 + 3] = normal[p * 4 + 3] = color[p * 4 + 3] = 1
  }
  return { input: { width, height, color, albedo, normal } satisfies DenoiseInput, truth }
}
const rmse = (a: Float32Array, b: Float32Array, width: number, cover: (x: number) => boolean) => {
  let sum = 0, k = 0
  for (let p = 0; p < a.length / 4; p++) if (cover(p % width)) for (let c = 0; c < 3; c++) { sum += (a[p * 4 + c] - b[p * 4 + c]) ** 2; k++ }
  return Math.sqrt(sum / k)
}

describe('denoiseReference', () => {
  it('removes most of the noise', () => {
    const { input, truth } = scene(0.5)
    const out = denoiseReference(input)
    const before = rmse(input.color, truth, 64, x => x < 56), after = rmse(out, truth, 64, x => x < 56)
    expect(after).toBeLessThan(before * 0.3)
  })

  it('keeps albedo (texture/finish) edges sharp: the checker survives', () => {
    const { input, truth } = scene(0.5)
    const out = denoiseReference(input)
    // Every checker square stays on the right side of the midpoint between its two albedos.
    for (let y = 2; y < 46; y++) for (let x = 2; x < 26; x++) {
      const p = (y * 64 + x) * 4
      expect(Math.sign(out[p] - 0.5 * 0.9)).toBe(Math.sign(truth[p] - 0.5 * 0.9))
    }
  })

  it('does not bleed across a normal crease', () => {
    // Same albedo both sides, so only the normal guide can hold the crease.
    const { input, truth } = scene(0.5, 0, false)
    const out = denoiseReference(input)
    for (const x of [26, 27, 28, 29]) {
      let mean = 0
      for (let y = 0; y < 48; y++) mean += out[(y * 64 + x) * 4] / 48
      // Bleeding the 2x brighter left plane across would be tens of percent.
      expect(Math.abs(mean / truth[x * 4] - 1)).toBeLessThan(0.05)
    }
  })

  it('leaves a clean image and the background unchanged', () => {
    const { input } = scene(0, 0)
    const out = denoiseReference(input)
    for (let p = 0; p < out.length; p++) expect(Math.abs(out[p] - input.color[p])).toBeLessThan(1e-5)
    const noisy = scene(0.5).input, outNoisy = denoiseReference(noisy)
    for (let y = 0; y < 48; y++) for (let x = 56; x < 64; x++) for (let c = 0; c < 4; c++) {
      const i = (y * 64 + x) * 4 + c
      expect(outNoisy[i]).toBe(noisy.color[i])
    }
  })

  it('denoises partly covered rim pixels too, staying premultiplied (round 2: rim grain)', () => {
    // A rim: columns 54 and 55 are 0.6 and 0.25 covered, traced over black,
    // so colour and AOVs are all coverage x surface.
    const noisy = scene(0.5, 0), clean = scene(0, 0)
    const rim = [[54, 0.6], [55, 0.25]] as const
    for (const { input } of [noisy, clean]) for (let y = 0; y < 48; y++) for (const [x, cov] of rim) {
      const p = (y * 64 + x) * 4
      for (const img of [input.color, input.albedo, input.normal]) for (let c = 0; c < 4; c++) img[p + c] *= cov
    }
    const out = denoiseReference(noisy.input)
    for (const [x, cov] of rim) {
      let before = 0, after = 0
      for (let y = 0; y < 48; y++) {
        const p = (y * 64 + x) * 4, truth = clean.input.color[p]
        before += (noisy.input.color[p] - truth) ** 2; after += (out[p] - truth) ** 2
        expect(out[p + 3]).toBe(noisy.input.color[p + 3])
      }
      expect(after, `column ${x} at coverage ${cov}`).toBeLessThan(before * 0.3)
    }
    // A clean rim stays exactly what was traced (premultiplied in, premultiplied out).
    const same = denoiseReference(clean.input)
    for (let y = 0; y < 48; y++) for (const [x] of rim) {
      const p = (y * 64 + x) * 4
      expect(Math.abs(same[p] - clean.input.color[p])).toBeLessThan(1e-5)
    }
  })

  // Round 3 (GB10 re-check): soft blotches on metal survived to 64 spp and a
  // 16-spp sphere read dark. Both are pinned here.
  function flatPlane(light: (x: number) => number, noise: number, seed = 11) {
    const width = 64, height = 32, n = width * height
    const albedo = new Float32Array(n * 4), normal = new Float32Array(n * 4), truth = new Float32Array(n * 4)
    const halfA = new Float32Array(n * 4), halfB = new Float32Array(n * 4), color = new Float32Array(n * 4)
    let r = seed
    const gauss = () => { let u = 0; for (let i = 0; i < 6; i++) { r = (r * 1664525 + 1013904223) >>> 0; u += r / 2 ** 32 } return (u - 3) * Math.SQRT2 }
    for (let p = 0; p < n; p++) {
      const L = light(p % width), na = 1 + noise * Math.SQRT2 * gauss(), nb = 1 + noise * Math.SQRT2 * gauss()
      for (let c = 0; c < 3; c++) {
        albedo[p * 4 + c] = 0.6; normal[p * 4 + c] = c === 2 ? 1 : 0.5; truth[p * 4 + c] = 0.6 * L
        halfA[p * 4 + c] = 0.6 * L * na; halfB[p * 4 + c] = 0.6 * L * nb; color[p * 4 + c] = (halfA[p * 4 + c] + halfB[p * 4 + c]) / 2
      }
      albedo[p * 4 + 3] = normal[p * 4 + 3] = color[p * 4 + 3] = halfA[p * 4 + 3] = 1
    }
    return { input: { width, height, color, albedo, normal } satisfies DenoiseInput, half: halfA, truth }
  }

  it('with the half-sample image, keeps a real highlight that the spatial noise estimate smears (metal blotches)', () => {
    // A narrow glossy highlight is signal: same albedo, same normal, only the lighting changes.
    const { input, half, truth } = flatPlane(x => 0.4 + 2.5 * Math.exp(-(((x - 30) / 2.5) ** 2)), 0.05)
    const err = (img: Float32Array) => { let e = 0; for (let y = 0; y < 32; y++) for (let x = 22; x < 39; x++) e += (img[(y * 64 + x) * 4] - truth[(y * 64 + x) * 4]) ** 2; return Math.sqrt(e / (32 * 17)) }
    const spatial = err(denoiseReference(input)), dual = err(denoiseReference({ ...input, half }))
    expect(dual).toBeLessThan(spatial * 0.5)
    expect(dual).toBeLessThan(err(input.color))
  })

  it('keeps a bright outlier\'s energy instead of dropping it (dark 16 spp)', () => {
    const { input, half } = flatPlane(() => 1, 0.02)
    // One pixel caught a bright light in one half of its samples.
    const p = (16 * 64 + 32) * 4
    for (let c = 0; c < 3; c++) { half[p + c] = 0.6 * 29; input.color[p + c] = 0.6 * 15 }
    const sum = (img: Float32Array) => { let t = 0; for (let i = 0; i < img.length; i += 4) t += img[i]; return t }
    const out = denoiseReference({ ...input, half })
    expect(Math.abs(sum(out) / sum(input.color) - 1)).toBeLessThan(0.01)
    expect(out[p]).toBeLessThan(input.color[p] * 0.5)   // and it is spread, not kept as a speck
  })

  it('keeps the energy of a field of fireflies (symmetric luminance stop; dark 16 spp sphere)', () => {
    // 16 spp of a small bright light: most pixels miss it, a few catch it in
    // one half of their samples. A one-sided stop (centre variance only) lets
    // dark pixels refuse the bright ones but not the reverse, so energy drains.
    const { input, half } = flatPlane(() => 1, 0.1, 5)
    let r = 3
    const rand = () => { r = (r * 1664525 + 1013904223) >>> 0; return r / 2 ** 32 }
    for (let p = 0; p < 64 * 32; p++) {
      if (rand() > 0.06) continue
      const k = 8 + 24 * rand(), inHalf = rand() < 0.5
      for (let c = 0; c < 3; c++) {
        const other = 2 * input.color[p * 4 + c] - half[p * 4 + c]
        if (inHalf) half[p * 4 + c] += 0.6 * k
        input.color[p * 4 + c] = (half[p * 4 + c] + other + (inHalf ? 0 : 0.6 * k)) / 2
      }
    }
    const sum = (img: Float32Array) => { let t = 0; for (let i = 0; i < img.length; i += 4) t += img[i]; return t }
    const ratio = sum(denoiseReference({ ...input, half })) / sum(input.color)
    expect(ratio).toBeGreaterThan(0.94)
  })

  it('uses independent per-pixel trace noise (tracer RANDOM_TYPE 0, not its shared stratified list)', () => {
    const a = { setDefine: vi.fn() }, b = { setDefine: vi.fn() }
    expect(useIndependentTraceNoise([a, null, b, undefined])).toBe(2)
    for (const m of [a, b]) expect(m.setDefine).toHaveBeenCalledWith('RANDOM_TYPE', 0)
    expect(TRACE_RANDOM_TYPE).toBe(0)
  })

  it('refuses mismatched image sizes', () => {
    const { input } = scene(0)
    expect(() => denoiseReference({ ...input, albedo: input.albedo.subarray(4) })).toThrow(/64x48/)
  })

  it('the WGSL carries the same constants as the reference', () => {
    expect(DENOISE_WGSL).toContain('const FLOOR = 0.0500;')
    expect(DENOISE_WGSL).toContain('const COVERAGE = 0.0010;')
    expect(DENOISE_WGSL).toContain('0.062500, 0.250000, 0.375000, 0.250000, 0.062500')
    for (const entry of ['fn prepare', 'fn variance', 'fn atrous', 'fn residual', 'fn finish', '@binding(6) var halfTex', '@binding(7) var keepTex', 'sqrt(centre.a + s.a)', 'params.sigmaLuminance > 0.0']) expect(DENOISE_WGSL).toContain(entry)
  })
})

// ---- AOV generation ---------------------------------------------------------

function aovScene() {
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x223344)
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 3)
  const normalMap = new THREE.DataTexture(new Uint8Array(4), 1, 1)
  const map = new THREE.DataTexture(new Uint8Array(4), 1, 1)
  const steel = new THREE.MeshStandardMaterial({ color: 0x8090a0, metalness: 1, roughness: 0.3, normalMap, map, side: THREE.DoubleSide, clippingPlanes: [plane] })
  steel.normalScale.set(0.4, 0.4)
  const body = new THREE.Mesh(new THREE.BoxGeometry(), steel)
  const other = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())
  const edges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial())
  scene.add(body, other, edges)
  return { scene, body, other, edges, steel, plane, normalMap, map }
}

function mockRenderer(onRender?: (scene: THREE.Scene, target: THREE.WebGLRenderTarget | null) => void) {
  let target: THREE.WebGLRenderTarget | null = null
  let clear = new THREE.Color(0x111111), alpha = 1
  const renderer = {
    autoClear: false,
    getDrawingBufferSize: (v: THREE.Vector2) => v.set(32, 16),
    getRenderTarget: () => target,
    setRenderTarget: (t: THREE.WebGLRenderTarget | null) => { target = t },
    getClearColor: (c: THREE.Color) => c.copy(clear),
    getClearAlpha: () => alpha,
    setClearColor: (c: THREE.ColorRepresentation, a = 1) => { clear = new THREE.Color(c); alpha = a },
    clear() {},
    render: vi.fn((scene: THREE.Scene) => onRender?.(scene, target)),
  }
  return renderer as unknown as AovRenderer & { render: ReturnType<typeof vi.fn> }
}

describe('TraceAovPass', () => {
  it('builds albedo and normal overrides from the surface material', () => {
    const { steel, plane, normalMap, map } = aovScene()
    const albedo = createTraceAovMaterial(steel, 'albedo') as THREE.MeshBasicMaterial
    expect(albedo).toBeInstanceOf(THREE.MeshBasicMaterial)
    expect(albedo.color.getHex()).toBe(0x8090a0)
    expect(albedo.map).toBe(map)
    expect(albedo.toneMapped).toBe(false)
    const normal = createTraceAovMaterial(steel, 'normal') as THREE.MeshNormalMaterial
    expect(normal).toBeInstanceOf(THREE.MeshNormalMaterial)
    expect(normal.normalMap).toBe(normalMap)
    expect(normal.normalScale.x).toBeCloseTo(0.4)
    for (const m of [albedo, normal]) { expect(m.side).toBe(THREE.DoubleSide); expect(m.clippingPlanes).toEqual([plane]) }
  })

  it('draws only the surfaces, albedo then normal, into linear float targets, then restores everything', () => {
    const { scene, body, other, edges, steel } = aovScene()
    const pass = new TraceAovPass()
    const seen: Array<{ target: string; body: string; otherMask: number; edgesMask: number; background: unknown; clearAlpha: number }> = []
    const renderer = mockRenderer((s, target) => seen.push({
      target: target === pass.albedo ? 'albedo' : target === pass.normal ? 'normal' : 'other',
      body: (body.material as THREE.Material).name, otherMask: other.layers.mask, edgesMask: edges.layers.mask,
      background: s.background, clearAlpha: renderer.getClearAlpha(),
    }))
    const masks = [body.layers.mask, other.layers.mask, edges.layers.mask]
    pass.render(renderer, scene, new THREE.OrthographicCamera(), new Set([body]))
    expect(seen).toEqual([
      { target: 'albedo', body: 'trace-aov-albedo', otherMask: 0, edgesMask: 0, background: null, clearAlpha: 0 },
      { target: 'normal', body: 'trace-aov-normal', otherMask: 0, edgesMask: 0, background: null, clearAlpha: 0 },
    ])
    expect([pass.albedo.width, pass.albedo.height, pass.normal.width, pass.normal.height]).toEqual([32, 16, 32, 16])
    for (const rt of [pass.albedo, pass.normal]) { expect(rt.texture.type).toBe(THREE.FloatType); expect(rt.samples).toBe(4) }
    expect(body.material).toBe(steel)
    expect([body.layers.mask, other.layers.mask, edges.layers.mask]).toEqual(masks)
    expect((scene.background as THREE.Color).getHex()).toBe(0x223344)
    expect(renderer.getRenderTarget()).toBeNull()
    expect(renderer.getClearAlpha()).toBe(1)
    expect(renderer.autoClear).toBe(false)
    pass.dispose()
  })

  it('follows in-place surface edits (colour) without rebuilding', () => {
    const { scene, body, steel } = aovScene()
    const pass = new TraceAovPass()
    const colours: number[] = []
    const renderer = mockRenderer(() => {
      const m = body.material as THREE.Material
      if (m instanceof THREE.MeshBasicMaterial) colours.push(m.color.getHex())
    })
    pass.render(renderer, scene, new THREE.OrthographicCamera(), new Set([body]))
    steel.color.set(0xb87333)
    pass.render(renderer, scene, new THREE.OrthographicCamera(), new Set([body]))
    expect(colours).toEqual([0x8090a0, 0xb87333])
    pass.dispose()
  })

  it('restores the scene even when a draw throws', () => {
    const { scene, body, other, steel } = aovScene()
    const pass = new TraceAovPass()
    const renderer = mockRenderer(() => { throw new Error('context lost') })
    const mask = other.layers.mask
    expect(() => pass.render(renderer, scene, new THREE.OrthographicCamera(), new Set([body]))).toThrow('context lost')
    expect(body.material).toBe(steel)
    expect(other.layers.mask).toBe(mask)
    expect(scene.background).not.toBeNull()
    expect(renderer.getRenderTarget()).toBeNull()
    pass.dispose()
  })
})
