// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { MAX_TILES, TRACE_MARKS, TRACE_MAX_SAMPLES, TraceStage, type PathTracerLike, type TraceHost, type TraceTools } from '../../lib/viewport/renderedTraceStage'
import type { TraceDenoiseRoute } from '../../lib/viewport/renderedDenoise'
import { getRayTraceEnabled, setRayTraceEnabled } from '../../lib/viewport/renderedPreferences'

const W = 4, H = 2
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve() }

function fakeTracer(opts: { compileSteps?: number; tileMs?: number } = {}) {
  let compile = opts.compileSteps ?? 0
  const tracer = {
    samples: 0,
    get isCompiling() { return compile-- > 0 },
    target: { width: W, height: H } as THREE.WebGLRenderTarget,
    tiles: new THREE.Vector2(),
    renderToCanvas: true, renderDelay: 100, minSamples: 5, fadeDuration: 500, dynamicLowRes: true, rasterizeScene: true,
    setBVHWorker: vi.fn(),
    setSceneAsync: vi.fn(async () => undefined),
    setCamera: vi.fn(),
    renderSample: vi.fn(() => {
      if (opts.tileMs) { const until = performance.now() + opts.tileMs; while (performance.now() < until) { /* busy tile */ } }
      tracer.samples += 1
    }),
    reset: vi.fn(() => { tracer.samples = 0 }),
    dispose: vi.fn(),
  }
  return tracer
}

function fakeHost(opts: { software?: boolean; route?: TraceDenoiseRoute } = {}) {
  const present = vi.fn()
  const host = {
    key: 'a',
    renderer: { readRenderTargetPixelsAsync: vi.fn(async (_t: unknown, _x: number, _y: number, _w: number, _h: number, out: Float32Array) => { out.fill(0.5) }) } as unknown as THREE.WebGLRenderer,
    camera: new THREE.PerspectiveCamera(),
    software: opts.software ?? false,
    get sceneKey(): string { return host.key },
    createTraceScene: vi.fn(() => ({ scene: new THREE.Scene(), dispose: vi.fn() })),
    lightTraceScene: vi.fn(() => ({ dispose: vi.fn() })),
    traceDenoiseRoute: vi.fn(async (): Promise<TraceDenoiseRoute> => opts.route ?? { kind: 'raster', samples: 32, reason: 'no WebGPU in this browser' }),
    readAovs: vi.fn(async () => ({ width: W, height: H, albedo: new Float32Array(W * H * 4).fill(1), normal: new Float32Array(W * H * 4) })),
    present,
  } satisfies TraceHost & { key: string }
  return host
}

async function started(host: TraceHost, tracer: ReturnType<typeof fakeTracer>) {
  const tools: TraceTools = { createTracer: () => tracer as unknown as PathTracerLike, createBvhWorker: () => ({ dispose: vi.fn() }) }
  const stage = new TraceStage(host, async () => tools)
  expect(stage.step()).toBe(false) // loading
  await flush()
  expect(stage.state).toBe('building')
  stage.step() // builds the scene in the background
  await flush()
  expect(stage.state).toBe('tracing')
  return stage
}

/** Step until the stage shows a picture or gives up. */
async function runTo(stage: TraceStage, until: () => boolean, frames = 400) {
  for (let i = 0; i < frames && !until(); i++) { stage.step(); await flush() }
}

describe('Experimental ray-traced Rendered look (P2-19)', () => {
  afterEach(() => { vi.restoreAllMocks(); setRayTraceEnabled(false) })

  it('the Settings switch is off by default and remembers the choice on this computer', () => {
    expect(getRayTraceEnabled()).toBe(false)
    setRayTraceEnabled(true)
    expect(getRayTraceEnabled()).toBe(true)
    expect(localStorage.getItem('liencam.rendered.rayTrace')).toBe('1')
    setRayTraceEnabled(false)
    expect(localStorage.getItem('liencam.rendered.rayTrace')).toBe('0')
  })

  it('sets the tracer up to draw nothing itself: no canvas draw, no delay, no fade, no raster stand-in', async () => {
    const tracer = fakeTracer(), host = fakeHost()
    await started(host, tracer)
    expect(tracer).toMatchObject({ renderToCanvas: false, renderDelay: 0, minSamples: 0, fadeDuration: 0, dynamicLowRes: false, rasterizeScene: false })
    expect(tracer.setBVHWorker).toHaveBeenCalledTimes(1) // BVH built off the main thread
    expect(host.lightTraceScene).toHaveBeenCalledTimes(1) // same light rig as raster
  })

  it('keeps the raster picture until the first mark, then shows the traced one and stops at the last mark', async () => {
    const tracer = fakeTracer(), host = fakeHost()
    const stage = await started(host, tracer)
    expect(host.present).not.toHaveBeenCalled()
    await runTo(stage, () => stage.showing)
    expect(stage.showing).toBe(true)
    expect(tracer.samples).toBeGreaterThanOrEqual(TRACE_MARKS[0])
    await runTo(stage, () => stage.state === 'done')
    expect(stage.state).toBe('done')
    expect(stage.wanted).toBe(false)
    expect(tracer.samples).toBeGreaterThanOrEqual(TRACE_MAX_SAMPLES)
    const shown = host.present.mock.calls.length
    expect(stage.step()).toBe(true) // a done stage still draws its picture, without tracing more
    expect(host.present.mock.calls.length).toBe(shown + 1)
  })

  it('any change drops the traced picture at once and starts over', async () => {
    const tracer = fakeTracer(), host = fakeHost()
    const stage = await started(host, tracer)
    await runTo(stage, () => stage.showing)
    stage.reset()
    expect(stage.showing).toBe(false)
    expect(tracer.setCamera).toHaveBeenCalledWith(host.camera)
    expect(tracer.samples).toBe(0)
    expect(stage.step()).toBe(false) // raster draws this frame
  })

  it('a changed part or light rebuilds the traced scene', async () => {
    const tracer = fakeTracer(), host = fakeHost()
    const stage = await started(host, tracer)
    host.key = 'b'
    stage.step(); await flush()
    expect(host.createTraceScene).toHaveBeenCalledTimes(2)
    expect(tracer.setSceneAsync).toHaveBeenCalledTimes(2)
  })

  it('waits for the shader compile with raster on screen, never tracing meanwhile', async () => {
    const tracer = fakeTracer({ compileSteps: 3 }), host = fakeHost()
    const tools: TraceTools = { createTracer: () => tracer as unknown as PathTracerLike, createBvhWorker: () => undefined }
    const stage = new TraceStage(host, async () => tools)
    stage.step(); await flush(); stage.step(); await flush()
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    for (let i = 0; i < 3; i++) expect(stage.step()).toBe(false)
    expect(tracer.renderSample).not.toHaveBeenCalled()
    expect(info.mock.calls.flat().join(' ')).toMatch(/compiling/)
  })

  it('denoises the traced picture when the WebGPU route is there', async () => {
    const denoise = vi.fn(async () => ({ image: new Float32Array(W * H * 4).fill(0.25), timing: { uploadMs: 0, gpuMs: 0, totalMs: 0 } }))
    const route = { kind: 'webgpu', samples: 16, adapter: 'test', denoiser: { name: 'test', denoise, dispose() {} } } as unknown as TraceDenoiseRoute
    const tracer = fakeTracer(), host = fakeHost({ route })
    const stage = await started(host, tracer)
    await runTo(stage, () => stage.showing)
    expect(denoise).toHaveBeenCalled()
    stage.step()
    expect(host.present.mock.calls[0][0][0]).toBe(0.25)
  })

  it('says in the console why it stays off on software WebGL', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const stage = new TraceStage(fakeHost({ software: true }), async () => { throw new Error('must not load') })
    expect(stage.step()).toBe(false)
    expect(stage.state).toBe('off')
    expect(warn.mock.calls[0][0]).toMatch(/could not run: software WebGL/)
  })

  it('says in the console why when the tracer does not load', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const stage = new TraceStage(fakeHost(), async () => { throw new Error('no WebGL2 float targets') })
    stage.step(); await flush()
    expect(stage.state).toBe('off')
    expect(warn.mock.calls[0][0]).toMatch(/did not start: no WebGL2 float targets/)
  })

  it('cuts slow tiles finer, and gives up (with the reason) when even the finest tile cannot fit a frame', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const tracer = fakeTracer({ tileMs: 20 }), host = fakeHost()
    const stage = await started(host, tracer)
    await runTo(stage, () => stage.state === 'off', 10)
    expect(stage.state).toBe('off')
    expect(tracer.tiles.x).toBe(MAX_TILES)
    expect(warn.mock.calls[0][0]).toMatch(/one tile took \d+ ms at 8x8 tiles/)
    expect(stage.step()).toBe(false) // raster from then on
  })
})
