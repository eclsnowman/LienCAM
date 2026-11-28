import { describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { chooseTraceDenoise, TRACE_OIDN_SAMPLES, type GpuDeviceLike, type GpuLike, type TraceDenoiser } from '../../lib/viewport/renderedDenoise'
import { OIDN_WEIGHTS, OidnDenoiser, oidnGuides, type OidnLib } from '../../lib/viewport/renderedOidn'

function fakeDevice() {
  return {
    lost: new Promise(() => {}), queue: { writeTexture() {}, writeBuffer() {}, submit() {} },
    createShaderModule: () => ({}), createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}),
    createComputePipelineAsync: async () => ({}), createTexture: () => ({ createView: () => ({}), destroy() {} }),
    createBuffer: () => ({ async mapAsync() {}, getMappedRange: () => new ArrayBuffer(0), unmap() {}, destroy() {} }),
    createBindGroup: () => ({}), createCommandEncoder: () => { throw new Error('unused') }, destroy: vi.fn(),
  } as unknown as GpuDeviceLike
}
const gpu = (fallback = false): GpuLike & { requestDevice: ReturnType<typeof vi.fn> } => {
  const requestDevice = vi.fn(async () => fakeDevice())
  return { requestDevice, requestAdapter: async () => ({ info: { isFallbackAdapter: fallback, vendor: 'nvidia' }, requestDevice }) as never }
}
const oidnStub = (): TraceDenoiser => ({ name: 'oidn', lost: false, denoise: vi.fn(), dispose: vi.fn() })

describe('V5-OIDN route', () => {
  it('takes Open Image Denoise first on a real adapter, without opening the a-trous device', async () => {
    const g = gpu(), denoiser = oidnStub()
    const route = await chooseTraceDenoise({ software: false, gpu: g, oidn: async () => denoiser })
    expect(route).toMatchObject({ kind: 'webgpu', samples: TRACE_OIDN_SAMPLES, adapter: 'nvidia' })
    if (route.kind === 'webgpu') expect(route.denoiser).toBe(denoiser)
    expect(g.requestDevice).not.toHaveBeenCalled()
  })

  it('falls back to the a-trous WebGPU filter when OIDN fails, keeping the reason', async () => {
    const route = await chooseTraceDenoise({ software: false, gpu: gpu(), oidn: async () => { throw new Error('weights 404') } })
    expect(route.kind).toBe('webgpu')
    if (route.kind !== 'webgpu') return
    expect(route.denoiser.name).toBe('atrous')
    expect(route.oidnReason).toContain('weights 404')
  })

  it('never loads OIDN on software WebGL, without WebGPU, or on a software adapter', async () => {
    const oidn = vi.fn(async () => oidnStub())
    expect((await chooseTraceDenoise({ software: true, gpu: gpu(), oidn })).kind).toBe('off')
    expect((await chooseTraceDenoise({ software: false, gpu: null, oidn })).kind).toBe('raster')
    expect((await chooseTraceDenoise({ software: false, gpu: gpu(true), oidn })).kind).toBe('raster')
    expect(oidn).not.toHaveBeenCalled()
  })
})

describe('OidnDenoiser', () => {
  it('feeds OIDN the HDR colour with 8-bit albedo and zero-centred normal guides', () => {
    // Pixel 0 fully covered, normal +Z; pixel 1 rim (cover 0.5), normal +X; pixel 2 background.
    const albedo = new Float32Array([0.8, 0.4, 0.2, 1, 0.3, 0.3, 0.3, 0.5, 0, 0, 0, 0])
    const normal = new Float32Array([0.5, 0.5, 1, 1, 0.5, 0.25, 0.25, 0.5, 0, 0, 0, 0])
    const { albedo: a, normal: n } = oidnGuides(albedo, normal, 3, 1)
    expect([...a.data.slice(0, 4)]).toEqual([204, 102, 51, 255])
    expect([...n.data.slice(0, 3)]).toEqual([128, 128, 255])        // (0, 0, 1)
    expect([...n.data.slice(4, 7)]).toEqual([191, 128, 128])        // 0.5 x (1, 0, 0): premultiplied
    expect([...n.data.slice(8, 11)]).toEqual([128, 128, 128])       // background: zero normal, not -1
  })

  it('runs the HDR + albedo + normal model and returns a premultiplied image', async () => {
    let options: unknown, url = ''
    const tileExecute = vi.fn((o: { color: { data: Float32Array }; done(out: { data: Float32Array }): void }) => {
      o.done({ data: o.color.data.map((v, i) => (i % 4 === 3 ? 1 : v * 0.5)) }); return () => {}
    })
    const lib: OidnLib = { initUNetFromURL: async (u, _b, o) => { url = u; options = o; return { tileExecute, dispose: vi.fn() } as never } }
    const d = await OidnDenoiser.load(async () => lib, '/w.tza')
    expect(url).toBe('/w.tza'); expect(options).toEqual({ aux: true, hdr: true })
    const color = new Float32Array([2, 4, 6, 1, 0, 0, 0, 0])
    const { image } = await d.denoise({ width: 2, height: 1, color, albedo: new Float32Array(8), normal: new Float32Array(8) })
    expect([...image]).toEqual([1, 2, 3, 1, 0, 0, 0, 0])
    expect(tileExecute).toHaveBeenCalledOnce()
  })

  it('rejects, and marks itself lost, when OIDN reports an error (device loss)', async () => {
    const lib: OidnLib = { initUNetFromURL: async () => ({ tileExecute: (o: { error?(r: unknown): void }) => { o.error?.('device lost'); return () => {} }, dispose() {} }) as never }
    const d = await OidnDenoiser.load(async () => lib, '/w.tza')
    await expect(d.denoise({ width: 1, height: 1, color: new Float32Array(4), albedo: new Float32Array(4), normal: new Float32Array(4) })).rejects.toThrow('device lost')
    expect(d.lost).toBe(true)
  })

  it('ships the upstream weights file unchanged (RenderKit/oidn-weights LFS oid)', () => {
    const file = `public/${OIDN_WEIGHTS}`
    expect(existsSync(file)).toBe(true)
    expect(createHash('sha256').update(readFileSync(file)).digest('hex')).toBe('e586ef2ff48d7fbb7611986405220ed8fc5c13ca79bfc40be4dc742fbf959e1a')
    expect(readFileSync('public/oidn/LICENSE-oidn-weights.txt', 'utf8')).toContain('Apache License')
  })
})
