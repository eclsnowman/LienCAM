// @vitest-environment jsdom
// P2-30: the ray-traced Rendered look paces itself by the graphics card (never
// more than one batch of tiles waiting on it), lets go at once when switched
// off, survives on/off/on, and shows its final picture without another nudge.
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { compileForTarget, GPU_TILE_LIMIT_MS, MAX_BATCH, MAX_TILES, START_TILES, TRACE_MAX_SAMPLES, TraceStage, type GpuFence, type PathTracerLike, type TraceHost, type TraceTools } from '../../lib/viewport/renderedTraceStage'
import type { TraceDenoiseRoute } from '../../lib/viewport/renderedDenoise'

const W = 4, H = 2
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve() }

function fakeTracer() {
  const tracer = {
    samples: 0,
    isCompiling: false,
    target: { width: W, height: H } as THREE.WebGLRenderTarget,
    tiles: new THREE.Vector2(),
    renderToCanvas: true, renderDelay: 100, minSamples: 5, fadeDuration: 500, dynamicLowRes: true, rasterizeScene: true,
    setBVHWorker: vi.fn(),
    setSceneAsync: vi.fn(async () => undefined),
    setCamera: vi.fn(),
    renderSample: vi.fn(() => { tracer.samples += 1 }),
    reset: vi.fn(() => { tracer.samples = 0 }),
    dispose: vi.fn(),
  }
  return tracer
}

/** A GPU the test drives: each fence is done only when the test says so. */
function fakeGpu() {
  const fences: Array<GpuFence & { finished: boolean; disposed: boolean }> = []
  return {
    fences,
    make: () => {
      const fence = { finished: false, disposed: false, done: () => fence.finished, dispose: () => { fence.disposed = true } }
      fences.push(fence)
      return fence
    },
    finishAll: () => { for (const f of fences) f.finished = true },
    outstanding: () => fences.filter(f => !f.finished && !f.disposed).length,
  }
}

function fakeHost(gpu?: ReturnType<typeof fakeGpu>, read?: () => Promise<void>) {
  const host = {
    renderer: { readRenderTargetPixelsAsync: vi.fn(async (_t: unknown, _x: number, _y: number, _w: number, _h: number, out: Float32Array) => { await read?.(); out.fill(0.5) }) } as unknown as THREE.WebGLRenderer,
    camera: new THREE.PerspectiveCamera(),
    software: false,
    sceneKey: 'a',
    createTraceScene: vi.fn(() => ({ scene: new THREE.Scene(), dispose: vi.fn() })),
    lightTraceScene: vi.fn(() => ({ dispose: vi.fn() })),
    traceDenoiseRoute: vi.fn(async (): Promise<TraceDenoiseRoute> => ({ kind: 'raster', samples: 32, reason: 'no WebGPU in this browser' })),
    readAovs: vi.fn(async () => ({ width: W, height: H, albedo: new Float32Array(W * H * 4).fill(1), normal: new Float32Array(W * H * 4) })),
    present: vi.fn(),
    requestFrame: vi.fn(),
    ...(gpu ? { gpuFence: () => gpu.make() } : {}),
  } satisfies TraceHost
  return host
}

function toolsFor(tracer: ReturnType<typeof fakeTracer>, worker = { dispose: vi.fn() }): TraceTools {
  return { createTracer: () => tracer as unknown as PathTracerLike, createBvhWorker: () => worker }
}

async function started(host: TraceHost, tracer: ReturnType<typeof fakeTracer>) {
  const stage = new TraceStage(host, async () => toolsFor(tracer))
  stage.step(); await flush()
  stage.step(); await flush()
  expect(stage.state).toBe('tracing')
  return stage
}

describe('ray-traced Rendered look: paced by the card, quick to switch off (P2-30)', () => {
  afterEach(() => { vi.restoreAllMocks() })
  vi.spyOn(console, 'info').mockImplementation(() => {})

  it('never queues more tiles while the card is still tracing the last ones', async () => {
    const gpu = fakeGpu(), tracer = fakeTracer(), host = fakeHost(gpu)
    const stage = await started(host, tracer)
    stage.step()
    const queued = tracer.renderSample.mock.calls.length
    expect(queued).toBe(1) // the first frame queues one tile
    for (let i = 0; i < 20; i++) stage.step() // the card is slow: twenty frames pass
    expect(tracer.renderSample.mock.calls.length).toBe(queued)
    expect(gpu.outstanding()).toBe(1)
    gpu.finishAll()
    stage.step()
    expect(tracer.renderSample.mock.calls.length).toBeGreaterThan(queued)
  })

  it('queues more per frame while the card keeps up, fewer when it falls behind', async () => {
    const gpu = fakeGpu(), tracer = fakeTracer(), host = fakeHost(gpu)
    const stage = await started(host, tracer)
    tracer.renderSample.mockImplementation(() => {}) // tiles only: no picture marks in the way
    const perFrame: number[] = []
    for (let i = 0; i < 6; i++) {
      const before = tracer.renderSample.mock.calls.length
      stage.step(); gpu.finishAll()
      perFrame.push(tracer.renderSample.mock.calls.length - before)
    }
    expect(perFrame.slice(0, 4)).toEqual([1, 2, 4, 8])
    expect(Math.max(...perFrame)).toBeLessThanOrEqual(MAX_BATCH)
    // Now the card needs three frames for one batch: the next batch is smaller.
    const before = tracer.renderSample.mock.calls.length
    stage.step()
    const big = tracer.renderSample.mock.calls.length - before
    stage.step(); stage.step(); gpu.finishAll(); stage.step()
    const after = tracer.renderSample.mock.calls.length - before - big
    expect(after).toBeLessThan(big)
  })

  it('a card too slow for one tile cuts finer, then stops with a plain reason', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const gpu = fakeGpu(), tracer = fakeTracer(), host = fakeHost(gpu)
    const stage = await started(host, tracer)
    expect(tracer.tiles.x).toBe(START_TILES)
    for (let i = 0; i < 20 && stage.state !== 'off'; i++) {
      stage.step()
      now += GPU_TILE_LIMIT_MS + 50 // the card has not finished one tile in this long
    }
    expect(stage.state).toBe('off')
    expect(tracer.tiles.x).toBe(MAX_TILES)
    expect(warn.mock.calls[0][0]).toMatch(/could not run: one tile took \d+ ms at 8x8 tiles \(limit 100 ms on this graphics card\)/)
    expect(host.requestFrame).toHaveBeenCalled() // raster is drawn again
  })

  it('without GPU fences it queues one tile a frame', async () => {
    const tracer = fakeTracer(), host = fakeHost()
    const stage = await started(host, tracer)
    for (let i = 0; i < 5; i++) stage.step()
    expect(tracer.renderSample.mock.calls.length).toBe(5)
  })

  it('the final traced picture is shown and asks for its frame; done only after it is on screen', async () => {
    let release: (() => void) | undefined
    let hold = false
    const gpu = fakeGpu(), tracer = fakeTracer()
    const host = fakeHost(gpu, () => hold ? new Promise<void>(r => { release = r }) : Promise.resolve())
    const stage = await started(host, tracer)
    // Up to the 128-sample picture (read back at once), then hold the last read-back.
    for (let i = 0; i < 2000 && tracer.samples <= TRACE_MAX_SAMPLES / 2; i++) { stage.step(); gpu.finishAll(); await flush() }
    expect(stage.state).toBe('tracing')
    hold = true
    for (let i = 0; i < 200 && tracer.samples < TRACE_MAX_SAMPLES; i++) { stage.step(); gpu.finishAll() }
    expect(tracer.samples).toBeGreaterThanOrEqual(TRACE_MAX_SAMPLES)
    await flush()
    // The last picture is still being read back: the host must keep drawing.
    stage.step()
    expect(stage.wanted).toBe(true)
    expect(stage.state).not.toBe('done')
    host.requestFrame.mockClear()
    release!(); await flush()
    expect(stage.state).toBe('done')
    expect(host.requestFrame).toHaveBeenCalledTimes(1)
    host.present.mockClear()
    expect(stage.step()).toBe(true)
    expect(host.present).toHaveBeenCalledTimes(1)
  })

  it('switching off lets go of everything at once, even mid-build, and a late build is ignored', async () => {
    let finishBuild: (() => void) | undefined
    const tracer = fakeTracer(), worker = { dispose: vi.fn() }, host = fakeHost(fakeGpu())
    tracer.setSceneAsync.mockImplementation(() => new Promise<undefined>(r => { finishBuild = () => r(undefined) }))
    const stage = new TraceStage(host, async () => toolsFor(tracer, worker))
    stage.step(); await flush()
    stage.step(); await flush()
    expect(stage.state).toBe('building')
    // P2-30 requires disposal before the pending build finishes. Assert it
    // synchronously, independent of the host's scheduling latency.
    stage.dispose()
    expect(stage.state).toBe('idle')
    expect(stage.showing).toBe(false)
    expect(tracer.dispose).toHaveBeenCalledTimes(1)
    expect(worker.dispose).toHaveBeenCalledTimes(1)
    finishBuild!(); await flush()
    expect(stage.state).toBe('idle')
    expect(stage.showing).toBe(false)
  })

  it('on, off, on: the second start is a fresh tracer that traces', async () => {
    const first = fakeTracer(), second = fakeTracer(), host = fakeHost(fakeGpu())
    let n = 0
    const stage = new TraceStage(host, async () => toolsFor(n++ === 0 ? first : second))
    stage.step() // loading
    stage.dispose() // off before the tracer even loaded
    await flush()
    expect(stage.state).toBe('idle')
    stage.step(); await flush() // on again
    stage.step(); await flush()
    expect(stage.state).toBe('tracing')
    stage.step()
    expect(second.renderSample).toHaveBeenCalled()
    expect(first.renderSample).not.toHaveBeenCalled()
  })

  it('compiles the tracer shader with its float target current, so the first tile does not compile again (33.6 s freeze on D3D11)', async () => {
    const target = { isWebGLRenderTarget: true } as unknown as THREE.WebGLRenderTarget
    let current: THREE.WebGLRenderTarget | null = null
    const seen: Array<THREE.WebGLRenderTarget | null> = []
    const renderer = { getRenderTarget: () => current, setRenderTarget: (t: THREE.WebGLRenderTarget | null) => { current = t } } as unknown as THREE.WebGLRenderer
    const inner = { target, compileMaterial: vi.fn(async () => { seen.push(current) }) }
    const tracer = compileForTarget({ _pathTracer: inner }, renderer)
    void tracer._pathTracer.compileMaterial()
    await new Promise(r => setTimeout(r, 0)); await flush() // P2-34: compiles are folded into one, a task later
    expect(seen).toEqual([target]) // compiled while the float target was current
    expect(current).toBe(null) // and the canvas is current again afterwards
  })

  it('one slow tile (a warm-up) does not stop or cut the tracer', async () => {
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const gpu = fakeGpu(), tracer = fakeTracer(), host = fakeHost(gpu)
    const stage = await started(host, tracer)
    stage.step(); now += GPU_TILE_LIMIT_MS + 50; gpu.finishAll() // first tile slow
    for (let i = 0; i < 10; i++) { stage.step(); now += 5; gpu.finishAll() }
    expect(stage.state).toBe('tracing')
    expect(tracer.tiles.x).toBe(START_TILES)
  })

  it('a picture read back after tracing stopped is never shown', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    let release: (() => void) | undefined
    const gpu = fakeGpu(), tracer = fakeTracer()
    const host = fakeHost(gpu, () => new Promise<void>(r => { release = r }))
    const stage = await started(host, tracer)
    for (let i = 0; i < 50 && !release; i++) { stage.step(); gpu.finishAll(); await flush() }
    expect(release).toBeDefined() // the 16-sample read-back is in flight
    ;(stage as unknown as { stop(reason: string): void }).stop('test refusal')
    release!(); await flush()
    expect(stage.state).toBe('off')
    expect(stage.showing).toBe(false)
  })

  it('says how long the shader compile took, and when it is still going', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const tracer = fakeTracer(), host = fakeHost(fakeGpu())
    const stage = await started(host, tracer)
    tracer.isCompiling = true
    stage.step(); now += 31000; stage.step()
    tracer.isCompiling = false; now += 4000; stage.step()
    const lines = info.mock.calls.flat().join('\n')
    expect(lines).toMatch(/still compiling its shaders after 30 s/)
    expect(lines).toMatch(/shaders compiled in 35\.0 s/)
  })
})
