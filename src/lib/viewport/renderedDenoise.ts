/**
 * V5-DENOISE: OIDN-style denoising for the ray-traced Render stage.
 *
 * Same inputs as Open Image Denoise: noisy linear colour plus first-hit
 * albedo and normal AOVs. The filter divides the albedo out (so texture and
 * finish detail never blur), runs an edge-avoiding a-trous wavelet on the
 * remaining lighting guided by normal, albedo and local noise, then multiplies
 * the albedo back. No learned weights: small, deterministic, and the WGSL and
 * the CPU reference below are the same arithmetic, pass for pass.
 *
 * Route (chooseTraceDenoise): a real WebGPU adapter -> denoised trace at a low
 * sample target; no WebGPU, a software WebGPU adapter, or any device/shader
 * failure -> the existing 32-sample Halton raster refinement; software WebGL
 * -> neither (Rendered stays the live raster frame). Ray tracing stays OFF.
 */

/** three-gpu-pathtracer's default sampler (RANDOM_TYPE 2, "stratified list")
 * hands every pixel the SAME stratified sample set, shifted by one scalar from
 * a 64x64 tiled blue-noise texture. Neighbouring pixels then make nearly the
 * same path choices, so their noise is shared. A spatial denoiser cannot tell
 * shared noise from signal: it keeps it as soft blotches at any sample count
 * (V5 round 3, GB10: still there at 64 spp), and the image mean swings at
 * low counts. Independent per-pixel PCG noise (RANDOM_TYPE 0) is what a
 * denoiser needs. Call on the tracer's materials before the first sample. */
export const TRACE_RANDOM_TYPE = 0
export function useIndependentTraceNoise(materials: ReadonlyArray<{ setDefine(name: string, value: number): unknown } | null | undefined>) {
  let changed = 0
  for (const material of materials) if (material) { material.setDefine('RANDOM_TYPE', TRACE_RANDOM_TYPE); changed++ }
  return changed
}

/** Trace samples per pixel before the denoised image is shown. The Architect
 * times 4/8/16/32 on the dev box GPU (renderedDenoise.probe.mjs); 16 holds
 * until those numbers pick another. */
export const TRACE_DENOISED_SAMPLES = 16
/** The raster refinement's sample count, shown when there is no denoiser. */
export const RASTER_REFINEMENT_SAMPLES = 32

export interface DenoiseOptions {
  /** A-trous passes; the footprint reaches 2^iterations pixels. */
  iterations: number
  /** Normal edge sharpness: weight = max(0, n.nq)^sigmaNormal. */
  sigmaNormal: number
  /** Albedo distance at which a neighbour's weight falls to 1/e. */
  sigmaAlbedo: number
  /** Lighting edge stop, in local noise standard deviations. */
  sigmaLuminance: number
}

export const DEFAULT_DENOISE_OPTIONS: Readonly<DenoiseOptions> = { iterations: 5, sigmaNormal: 32, sigmaAlbedo: 0.1, sigmaLuminance: 4 }

/** Albedo floor for demodulation: exact inverse on the way back. */
const ALBEDO_FLOOR = 0.05
/** Coverage at or below this is background: passed through untouched. Every
 * partly covered rim pixel is filtered (V5-DENOISE round 2: leaving the
 * under-half rim pixels out left their grain in the picture). */
const COVERAGE = 0.001
const KERNEL = [1 / 16, 1 / 4, 3 / 8, 1 / 4, 1 / 16]

/** RGBA float images, row-major, 4 floats per pixel, any row order as long
 * as all three agree (WebGL readback is bottom-up; that is fine). */
export interface DenoiseInput {
  width: number
  height: number
  /** Traced linear colour over a BLACK background, so a rim pixel is
   * coverage x surface (premultiplied), the same as the AOVs. */
  color: Float32Array
  /** First-hit base colour; alpha = coverage (MSAA-resolved, premultiplied). */
  albedo: Float32Array
  /** First-hit normal packed as n * 0.5 + 0.5; alpha = coverage. */
  normal: Float32Array
  /** The same trace's colour at HALF the samples (round 3). Its difference
   * from `color` is pure noise (the signal cancels), so the filter learns
   * how noisy each pixel really is instead of mistaking a reflection's real
   * gradient for noise. Without it the variance is estimated spatially. */
  half?: Float32Array
}

const luminance = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b

/** CPU reference of the WGSL filter. Used by tests and by the probe to check
 * the GPU result; never on the live path (far too slow at 1080p). */
export function denoiseReference(input: DenoiseInput, options: Partial<DenoiseOptions> = {}): Float32Array {
  const o = { ...DEFAULT_DENOISE_OPTIONS, ...options }
  const { width: w, height: h, color } = input
  const n = w * h
  checkSizes(input)
  const cover = new Float32Array(n), albedo = new Float32Array(n * 3), normal = new Float32Array(n * 3)
  for (let p = 0; p < n; p++) {
    const ca = input.albedo[p * 4 + 3], cn = input.normal[p * 4 + 3]
    if (!(ca > COVERAGE && cn > COVERAGE)) continue
    cover[p] = ca
    for (let c = 0; c < 3; c++) albedo[p * 3 + c] = Math.max(input.albedo[p * 4 + c] / ca, ALBEDO_FLOOR)
    let x = (input.normal[p * 4] / cn) * 2 - 1, y = (input.normal[p * 4 + 1] / cn) * 2 - 1, z = (input.normal[p * 4 + 2] / cn) * 2 - 1
    const len = Math.hypot(x, y, z) || 1
    x /= len; y /= len; z /= len
    normal[p * 3] = x; normal[p * 3 + 1] = y; normal[p * 3 + 2] = z
  }
  // Prepare: lighting = colour / (coverage x albedo), and its luminance. The
  // guides are un-premultiplied, so a rim pixel gathers from the face it is on.
  const irr = new Float32Array(n * 3)
  const lum = new Float32Array(n)
  for (let p = 0; p < n; p++) if (cover[p]) {
    for (let c = 0; c < 3; c++) irr[p * 3 + c] = color[p * 4 + c] / (albedo[p * 3 + c] * cover[p])
    lum[p] = luminance(irr[p * 3], irr[p * 3 + 1], irr[p * 3 + 2])
  }
  // Variance of each pixel's mean, averaged over its covered 3x3. With a
  // half-sample image A and the full mean M (= (A + B) / 2 for independent
  // halves), Var(M) = E[(A - M)^2]: noise only. Otherwise the spatial
  // variance of the lighting (which also counts real shading gradients).
  const half = input.half
  const halfLum = new Float32Array(n)
  if (half) for (let p = 0; p < n; p++) if (cover[p]) {
    const d = cover[p]
    halfLum[p] = luminance(half[p * 4] / (albedo[p * 3] * d), half[p * 4 + 1] / (albedo[p * 3 + 1] * d), half[p * 4 + 2] / (albedo[p * 3 + 2] * d))
  }
  const variance = new Float32Array(n)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x
    if (!cover[p]) continue
    let s = 0, s2 = 0, k = 0
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const qx = x + dx, qy = y + dy
      if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue
      const q = qy * w + qx
      if (!cover[q]) continue
      if (half) { const d = halfLum[q] - lum[q]; s2 += d * d } else { s += lum[q]; s2 += lum[q] * lum[q] }
      k++
    }
    const mean = s / k
    variance[p] = half ? s2 / k : Math.max(0, s2 / k - mean * mean)
  }
  // A-trous iterations. The luminance stop keeps detail but is biased: a
  // bright sample is refused by its dark neighbours more than it takes them
  // in, so energy drains (round 3: ~9% on a 16 spp field of fireflies). The
  // residual (input - filtered) is then filtered once more WITHOUT the
  // luminance stop and added back: the lost energy returns at low frequency,
  // still bounded by normal and albedo edges, with no speckle.
  const ia2 = 1 / (o.sigmaAlbedo * o.sigmaAlbedo)
  const atrous = (start: Float32Array, startVariance: Float32Array, luminanceStop: boolean) => {
    let irr = start, variance = startVariance
    for (let i = 0; i < o.iterations; i++) {
      const step = 1 << i
      const nextIrr = new Float32Array(n * 3), nextVar = new Float32Array(n)
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const p = y * w + x
        if (!cover[p]) continue
        const lp = luminance(irr[p * 3], irr[p * 3 + 1], irr[p * 3 + 2])
        let sr = 0, sg = 0, sb = 0, sv = 0, sw = 0
        for (let j = 0; j < 5; j++) for (let k = 0; k < 5; k++) {
          const qx = x + (k - 2) * step, qy = y + (j - 2) * step
          if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue
          const q = qy * w + qx
          if (!cover[q]) continue
          const dot = normal[p * 3] * normal[q * 3] + normal[p * 3 + 1] * normal[q * 3 + 1] + normal[p * 3 + 2] * normal[q * 3 + 2]
          const wn = Math.pow(Math.max(0, dot), o.sigmaNormal)
          const ar = albedo[p * 3] - albedo[q * 3], ag = albedo[p * 3 + 1] - albedo[q * 3 + 1], ab = albedo[p * 3 + 2] - albedo[q * 3 + 2]
          const wa = Math.exp(-(ar * ar + ag * ag + ab * ab) * ia2)
          const lq = luminance(irr[q * 3], irr[q * 3 + 1], irr[q * 3 + 2])
          // Symmetric edge stop: both pixels' noise. A bright outlier is noisy
          // itself, so its neighbours still take its energy in.
          const wl = luminanceStop ? Math.exp(-Math.abs(lp - lq) / (o.sigmaLuminance * Math.sqrt(variance[p] + variance[q]) + 1e-4)) : 1
          // A rim pixel holds coverage x the samples of a full one: trust it that much.
          const weight = KERNEL[j] * KERNEL[k] * wn * wa * wl * cover[q]
          sr += irr[q * 3] * weight; sg += irr[q * 3 + 1] * weight; sb += irr[q * 3 + 2] * weight
          sv += variance[q] * weight * weight; sw += weight
        }
        // The centre always contributes (its own weight is the kernel centre), so sw > 0.
        nextIrr[p * 3] = sr / sw; nextIrr[p * 3 + 1] = sg / sw; nextIrr[p * 3 + 2] = sb / sw
        nextVar[p] = sv / (sw * sw)
      }
      irr = nextIrr; variance = nextVar
    }
    return irr
  }
  const filtered = atrous(irr, variance, true)
  const residual = new Float32Array(n * 3)
  for (let i = 0; i < n * 3; i++) residual[i] = irr[i] - filtered[i]
  const lost = atrous(residual, variance, false)
  for (let i = 0; i < n * 3; i++) irr[i] = Math.max(0, filtered[i] + lost[i])
  // Finish: lighting x albedo; background keeps the traced colour.
  const out = new Float32Array(color)
  for (let p = 0; p < n; p++) if (cover[p]) for (let c = 0; c < 3; c++) out[p * 4 + c] = irr[p * 3 + c] * albedo[p * 3 + c] * cover[p]
  return out
}

function checkSizes({ width, height, color, albedo, normal, half }: DenoiseInput) {
  const size = width * height * 4
  if (!(width > 0 && height > 0) || color.length !== size || albedo.length !== size || normal.length !== size || (half && half.length !== size)) {
    throw new Error(`Denoise: images must be ${width}x${height} RGBA float`)
  }
}

/** The same filter in WGSL. One module, five entry points; one bind layout. */
export const DENOISE_WGSL = /* wgsl */ `
struct Params { width: u32, height: u32, step: u32, hasHalf: u32, sigmaNormal: f32, invSigmaAlbedo2: f32, sigmaLuminance: f32, pad2: f32 }
@group(0) @binding(0) var colorTex: texture_2d<f32>;
@group(0) @binding(1) var albedoTex: texture_2d<f32>;
@group(0) @binding(2) var normalTex: texture_2d<f32>;
@group(0) @binding(3) var stateIn: texture_2d<f32>;
@group(0) @binding(4) var stateOut: texture_storage_2d<rgba32float, write>;
@group(0) @binding(5) var<uniform> params: Params;
@group(0) @binding(6) var halfTex: texture_2d<f32>;
@group(0) @binding(7) var keepTex: texture_2d<f32>;

const FLOOR = ${ALBEDO_FLOOR.toFixed(4)};
const COVERAGE = ${COVERAGE.toFixed(4)};

fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn covered(p: vec2i) -> bool {
  return textureLoad(albedoTex, p, 0).a > COVERAGE && textureLoad(normalTex, p, 0).a > COVERAGE;
}
fn coverageAt(p: vec2i) -> f32 { return textureLoad(albedoTex, p, 0).a; }
fn albedoAt(p: vec2i) -> vec3f {
  let a = textureLoad(albedoTex, p, 0);
  return max(a.rgb / a.a, vec3f(FLOOR));
}
fn normalAt(p: vec2i) -> vec3f {
  let t = textureLoad(normalTex, p, 0);
  let n = t.rgb / t.a * 2.0 - 1.0;
  let len = length(n);
  return select(n, n / len, len > 0.0);
}
fn inside(p: vec2i) -> bool { return p.x >= 0 && p.y >= 0 && p.x < i32(params.width) && p.y < i32(params.height); }

// stateOut = (lighting, luminance)
@compute @workgroup_size(8, 8) fn prepare(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  if (!covered(p)) { textureStore(stateOut, p, vec4f(0.0)); return; }
  let irr = textureLoad(colorTex, p, 0).rgb / (albedoAt(p) * coverageAt(p));
  textureStore(stateOut, p, vec4f(irr, lum(irr)));
}

// stateIn = (lighting, luminance) -> stateOut = (lighting, variance)
@compute @workgroup_size(8, 8) fn variance(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  let c = textureLoad(stateIn, p, 0);
  if (!covered(p)) { textureStore(stateOut, p, vec4f(0.0)); return; }
  var s = 0.0; var s2 = 0.0; var k = 0.0;
  for (var dy = -1; dy <= 1; dy++) { for (var dx = -1; dx <= 1; dx++) {
    let q = p + vec2i(dx, dy);
    if (!inside(q) || !covered(q)) { continue; }
    let l = textureLoad(stateIn, q, 0).a;
    if (params.hasHalf != 0u) {
      // Half-sample image: the difference is noise only.
      let d = lum(textureLoad(halfTex, q, 0).rgb / (albedoAt(q) * coverageAt(q))) - l;
      s2 += d * d;
    } else { s += l; s2 += l * l; }
    k += 1.0;
  } }
  let mean = s / k;
  let v = select(max(0.0, s2 / k - mean * mean), s2 / k, params.hasHalf != 0u);
  textureStore(stateOut, p, vec4f(c.rgb, v));
}

var<private> KERNEL: array<f32, 5> = array<f32, 5>(${KERNEL.map(v => v.toFixed(6)).join(', ')});

// One a-trous pass at params.step: (lighting, variance) -> (lighting, variance)
@compute @workgroup_size(8, 8) fn atrous(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  if (!covered(p)) { textureStore(stateOut, p, vec4f(0.0)); return; }
  let centre = textureLoad(stateIn, p, 0);
  let np = normalAt(p); let ap = albedoAt(p);
  let lp = lum(centre.rgb);
  let stride = i32(params.step);
  var sum = vec3f(0.0); var sv = 0.0; var sw = 0.0;
  for (var j = 0; j < 5; j++) { for (var k = 0; k < 5; k++) {
    let q = p + vec2i(k - 2, j - 2) * stride;
    if (!inside(q) || !covered(q)) { continue; }
    let s = textureLoad(stateIn, q, 0);
    let wn = pow(max(0.0, dot(np, normalAt(q))), params.sigmaNormal);
    let da = ap - albedoAt(q);
    let wa = exp(-dot(da, da) * params.invSigmaAlbedo2);
    // sigmaLuminance 0 = no luminance stop (the residual passes).
    let wl = select(1.0, exp(-abs(lp - lum(s.rgb)) / (params.sigmaLuminance * sqrt(centre.a + s.a) + 1e-4)), params.sigmaLuminance > 0.0);
    let weight = KERNEL[j] * KERNEL[k] * wn * wa * wl * coverageAt(q);
    sum += s.rgb * weight; sv += s.a * weight * weight; sw += weight;
  } }
  textureStore(stateOut, p, vec4f(sum / sw, sv / (sw * sw)));
}

// (filtered lighting, variance) -> (input lighting - filtered, variance): the
// energy the luminance stop dropped, plus noise, for the residual passes.
@compute @workgroup_size(8, 8) fn residual(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  if (!covered(p)) { textureStore(stateOut, p, vec4f(0.0)); return; }
  let s = textureLoad(stateIn, p, 0);
  let irr = textureLoad(colorTex, p, 0).rgb / (albedoAt(p) * coverageAt(p));
  textureStore(stateOut, p, vec4f(irr - s.rgb, s.a));
}

// keep = filtered lighting, stateIn = filtered residual -> final colour;
// background keeps the traced colour.
@compute @workgroup_size(8, 8) fn finish(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (!inside(p)) { return; }
  let c = textureLoad(colorTex, p, 0);
  if (!covered(p)) { textureStore(stateOut, p, c); return; }
  let irr = max(textureLoad(keepTex, p, 0).rgb + textureLoad(stateIn, p, 0).rgb, vec3f(0.0));
  textureStore(stateOut, p, vec4f(irr * albedoAt(p) * coverageAt(p), c.a));
}
`

/* Minimal structural WebGPU types. The app's TS lib carries no WebGPU
 * declarations and this module needs only these few calls. */
type GpuTexture = { createView(): unknown; destroy(): void }
type GpuBuffer = { mapAsync(mode: number): Promise<void>; getMappedRange(): ArrayBuffer; unmap(): void; destroy(): void }
type GpuPass = { setPipeline(p: unknown): void; setBindGroup(i: number, g: unknown): void; dispatchWorkgroups(x: number, y: number): void; end(): void }
type GpuEncoder = {
  beginComputePass(): GpuPass
  copyTextureToBuffer(src: { texture: GpuTexture }, dst: { buffer: GpuBuffer; bytesPerRow: number }, size: [number, number]): void
  copyTextureToTexture(src: { texture: GpuTexture }, dst: { texture: GpuTexture }, size: [number, number]): void
  finish(): unknown
}
export interface GpuDeviceLike {
  lost: Promise<unknown>
  queue: {
    writeTexture(dst: { texture: GpuTexture }, data: Float32Array, layout: { bytesPerRow: number }, size: [number, number]): void
    writeBuffer(buffer: GpuBuffer, offset: number, data: ArrayBuffer | ArrayBufferView): void
    submit(commands: unknown[]): void
  }
  createShaderModule(d: { code: string }): unknown
  createBindGroupLayout(d: { entries: unknown[] }): unknown
  createPipelineLayout(d: { bindGroupLayouts: unknown[] }): unknown
  createComputePipelineAsync(d: { layout: unknown; compute: { module: unknown; entryPoint: string } }): Promise<unknown>
  createTexture(d: { size: [number, number]; format: string; usage: number }): GpuTexture
  createBuffer(d: { size: number; usage: number }): GpuBuffer
  createBindGroup(d: { layout: unknown; entries: unknown[] }): unknown
  createCommandEncoder(): GpuEncoder
  destroy(): void
}
interface GpuAdapterLike {
  info?: { isFallbackAdapter?: boolean; vendor?: string; architecture?: string; description?: string }
  isFallbackAdapter?: boolean
  requestDevice(): Promise<GpuDeviceLike>
}
export interface GpuLike { requestAdapter(o?: { powerPreference?: string }): Promise<GpuAdapterLike | null> }

// GPUTextureUsage / GPUBufferUsage / GPUMapMode / GPUShaderStage bits (spec values).
const TEX = { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8 }
const BUF = { MAP_READ: 1, COPY_DST: 8, UNIFORM: 64 }
const MAP_READ = 1, COMPUTE = 4

export interface DenoiseTiming { uploadMs: number; gpuMs: number; totalMs: number }

/** Either denoiser the trace route can hold: the learned one (Open Image
 * Denoise, renderedOidn.ts) or this module's a-trous filter. */
export interface TraceDenoiser {
  readonly name: 'oidn' | 'atrous'
  readonly lost: boolean
  denoise(input: DenoiseInput): Promise<{ image: Float32Array; timing: DenoiseTiming }>
  dispose(): void
}

/** One device, pipelines compiled once; textures follow the image size. */
export class WebGpuDenoiser implements TraceDenoiser {
  readonly name = 'atrous'
  lost = false
  readonly options: DenoiseOptions
  private textures: { w: number; h: number; color: GpuTexture; albedo: GpuTexture; normal: GpuTexture; half: GpuTexture; keep: GpuTexture; a: GpuTexture; b: GpuTexture; read: GpuBuffer; row: number } | undefined
  private uniforms: GpuBuffer[] = []
  private readonly device: GpuDeviceLike
  private readonly layout: unknown
  private readonly pipelines: Record<'prepare' | 'variance' | 'atrous' | 'residual' | 'finish', unknown>
  private constructor(device: GpuDeviceLike, layout: unknown, pipelines: WebGpuDenoiser['pipelines'], options: DenoiseOptions) {
    this.device = device; this.layout = layout; this.pipelines = pipelines; this.options = options
    void device.lost.then(() => { this.lost = true })
  }

  static async create(device: GpuDeviceLike, options: Partial<DenoiseOptions> = {}) {
    const module = device.createShaderModule({ code: DENOISE_WGSL })
    const texture = (binding: number) => ({ binding, visibility: COMPUTE, texture: { sampleType: 'unfilterable-float' } })
    const layout = device.createBindGroupLayout({ entries: [
      texture(0), texture(1), texture(2), texture(3), texture(6), texture(7),
      { binding: 4, visibility: COMPUTE, storageTexture: { access: 'write-only', format: 'rgba32float' } },
      { binding: 5, visibility: COMPUTE, buffer: { type: 'uniform' } },
    ] })
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] })
    const make = (entryPoint: string) => device.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } })
    const [prepare, variance, atrous, residual, finish] = await Promise.all([make('prepare'), make('variance'), make('atrous'), make('residual'), make('finish')])
    return new WebGpuDenoiser(device, layout, { prepare, variance, atrous, residual, finish }, { ...DEFAULT_DENOISE_OPTIONS, ...options })
  }

  private ensure(w: number, h: number) {
    if (this.textures?.w === w && this.textures.h === h) return this.textures
    this.releaseTextures()
    const d = this.device
    const input = () => d.createTexture({ size: [w, h], format: 'rgba32float', usage: TEX.TEXTURE_BINDING | TEX.COPY_DST })
    const state = () => d.createTexture({ size: [w, h], format: 'rgba32float', usage: TEX.TEXTURE_BINDING | TEX.STORAGE_BINDING | TEX.COPY_SRC })
    // copyTextureToBuffer rows are 256-byte aligned.
    const row = Math.ceil(w * 16 / 256) * 256
    this.textures = { w, h, color: input(), albedo: input(), normal: input(), half: input(), keep: input(), a: state(), b: state(), row,
      read: d.createBuffer({ size: row * h, usage: BUF.MAP_READ | BUF.COPY_DST }) }
    return this.textures
  }

  private uniform(index: number, w: number, h: number, step: number, hasHalf: boolean, luminanceStop = true) {
    this.uniforms[index] ??= this.device.createBuffer({ size: 32, usage: BUF.UNIFORM | BUF.COPY_DST })
    const data = new ArrayBuffer(32), u = new Uint32Array(data), f = new Float32Array(data)
    u[0] = w; u[1] = h; u[2] = step; u[3] = hasHalf ? 1 : 0
    f[4] = this.options.sigmaNormal; f[5] = 1 / (this.options.sigmaAlbedo * this.options.sigmaAlbedo); f[6] = luminanceStop ? this.options.sigmaLuminance : 0
    this.device.queue.writeBuffer(this.uniforms[index], 0, data)
    return this.uniforms[index]
  }

  async denoise(input: DenoiseInput): Promise<{ image: Float32Array; timing: DenoiseTiming }> {
    if (this.lost) throw new Error('Denoise: WebGPU device lost')
    checkSizes(input)
    const t0 = performance.now()
    const { width: w, height: h } = input
    const t = this.ensure(w, h), q = this.device.queue
    const hasHalf = !!input.half
    const uploads: Array<[GpuTexture, Float32Array]> = [[t.color, input.color], [t.albedo, input.albedo], [t.normal, input.normal]]
    if (input.half) uploads.push([t.half, input.half])
    for (const [tex, data] of uploads) {
      q.writeTexture({ texture: tex }, data, { bytesPerRow: w * 16 }, [w, h])
    }
    const t1 = performance.now()
    const encoder = this.device.createCommandEncoder()
    let src = t.b, dst = t.a
    const run = (pipeline: unknown, uniformIndex: number, step: number, luminanceStop = true) => {
      const group = this.device.createBindGroup({ layout: this.layout, entries: [
        { binding: 0, resource: t.color.createView() }, { binding: 1, resource: t.albedo.createView() },
        { binding: 2, resource: t.normal.createView() }, { binding: 3, resource: src.createView() },
        { binding: 4, resource: dst.createView() }, { binding: 5, resource: { buffer: this.uniform(uniformIndex, w, h, step, hasHalf, luminanceStop) } },
        { binding: 6, resource: t.half.createView() }, { binding: 7, resource: t.keep.createView() },
      ] })
      const pass = encoder.beginComputePass()
      pass.setPipeline(pipeline); pass.setBindGroup(0, group)
      pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8)); pass.end()
      ;[src, dst] = [dst, src]
    }
    run(this.pipelines.prepare, 0, 0)
    run(this.pipelines.variance, 1, 0)
    const it = this.options.iterations
    for (let i = 0; i < it; i++) run(this.pipelines.atrous, 2 + i, 1 << i)
    // Keep the filtered lighting; filter the residual with no luminance stop.
    encoder.copyTextureToTexture({ texture: src }, { texture: t.keep }, [w, h])
    run(this.pipelines.residual, 2 + it, 0)
    for (let i = 0; i < it; i++) run(this.pipelines.atrous, 3 + it + i, 1 << i, false)
    run(this.pipelines.finish, 3 + 2 * it, 0)
    encoder.copyTextureToBuffer({ texture: src }, { buffer: t.read, bytesPerRow: t.row }, [w, h])
    q.submit([encoder.finish()])
    await t.read.mapAsync(MAP_READ)
    const mapped = new Float32Array(t.read.getMappedRange())
    const image = new Float32Array(w * h * 4), stride = t.row / 4
    for (let y = 0; y < h; y++) image.set(mapped.subarray(y * stride, y * stride + w * 4), y * w * 4)
    t.read.unmap()
    const t2 = performance.now()
    return { image, timing: { uploadMs: t1 - t0, gpuMs: t2 - t1, totalMs: t2 - t0 } }
  }

  private releaseTextures() {
    if (!this.textures) return
    for (const tex of [this.textures.color, this.textures.albedo, this.textures.normal, this.textures.half, this.textures.keep, this.textures.a, this.textures.b]) tex.destroy()
    this.textures.read.destroy()
    this.textures = undefined
  }

  dispose() {
    this.releaseTextures()
    for (const u of this.uniforms) u.destroy()
    this.uniforms = []
    this.device.destroy()
  }
}

export type TraceDenoiseRoute =
  | { kind: 'webgpu'; denoiser: TraceDenoiser; samples: number; adapter: string; oidnReason?: string }
  | { kind: 'raster'; samples: number; reason: string }
  | { kind: 'off'; reason: string }

/** Samples before the learned denoiser (V5-OIDN) shows the trace. */
export const TRACE_OIDN_SAMPLES = 16

/** Pick the convergence route once per display. Never throws. On a real
 * WebGPU adapter: Open Image Denoise first (when `oidn` loads it), else the
 * a-trous filter (the reason is kept as oidnReason); any WebGPU failure lands
 * on the raster refinement with the reason in one line. */
export async function chooseTraceDenoise(env: { software: boolean; gpu?: GpuLike | null; allowFallbackAdapter?: boolean; oidn?: () => Promise<TraceDenoiser> }): Promise<TraceDenoiseRoute> {
  if (env.software) return { kind: 'off', reason: 'software WebGL: Rendered stays the live raster frame' }
  const raster = (reason: string): TraceDenoiseRoute => ({ kind: 'raster', samples: RASTER_REFINEMENT_SAMPLES, reason })
  if (!env.gpu) return raster('no WebGPU in this browser')
  try {
    const adapter = await env.gpu.requestAdapter({ powerPreference: 'high-performance' })
    if (!adapter) return raster('no WebGPU adapter')
    const fallback = adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter ?? false
    if (fallback && !env.allowFallbackAdapter) return raster('WebGPU adapter is software')
    const info = adapter.info
    const name = [info?.vendor, info?.architecture, info?.description].filter(Boolean).join(' ')
    let oidnReason: string | undefined
    if (env.oidn) {
      try { return { kind: 'webgpu', denoiser: await env.oidn(), samples: TRACE_OIDN_SAMPLES, adapter: name } }
      catch (error) { oidnReason = `Open Image Denoise failed to start: ${error instanceof Error ? error.message : String(error)}` }
    }
    const device = await adapter.requestDevice()
    try {
      const denoiser = await WebGpuDenoiser.create(device)
      return { kind: 'webgpu', denoiser, samples: TRACE_DENOISED_SAMPLES, adapter: name, ...(oidnReason ? { oidnReason } : {}) }
    } catch (error) {
      device.destroy()
      throw error
    }
  } catch (error) {
    return raster(`WebGPU denoiser failed to start: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** The browser's WebGPU entry point, when there is one. */
export function browserGpu(): GpuLike | null {
  return typeof navigator !== 'undefined' ? (navigator as Navigator & { gpu?: GpuLike }).gpu ?? null : null
}
