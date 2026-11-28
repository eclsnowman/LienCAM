import * as THREE from 'three'
import type { TraceDenoiseRoute } from './renderedDenoise'

/** P2-19: the Experimental ray-traced stage of the Rendered look. Off unless
 * Settings > Performance turns it on. When on, a still Rendered view that has
 * finished its raster refinement keeps improving by itself: the path tracer
 * (three-gpu-pathtracer, loaded only when first needed) samples a few tiles a
 * frame, and at each mark the traced picture (denoised when WebGPU is there)
 * replaces the raster one, overlays drawn on top as raster does. Any change
 * (camera, part, light, exposure) drops back to raster at once.
 *
 * Never blocks: the scene's BVH is built in a worker, the shaders compile in
 * the background (raster stays live meanwhile), and per frame the stage spends
 * at most FRAME_BUDGET_MS. If it cannot start, or one tile cannot fit a frame
 * even at the finest tiling, it says why in the console once and stays off.
 *
 * P2-30: the frame budget alone measured only the CPU's time to queue a tile,
 * not the GPU's time to trace it, so a slower card got seconds of tracing
 * queued per frame and the whole app (the Settings switch included) waited for
 * it. Each frame's tiles now end with a GPU fence, and no more tiles are queued
 * until the card has finished the last ones: at most one batch is ever waiting.
 * The batch grows while the card keeps up and shrinks when it does not. */

/** Samples at which a traced picture is shown (each a better one). */
export const TRACE_MARKS = [16, 32, 64, 128, 256] as const
export const TRACE_MAX_SAMPLES = TRACE_MARKS[TRACE_MARKS.length - 1]
/** Time per frame the stage may spend tracing. */
export const FRAME_BUDGET_MS = 8
/** A tile slower than this to QUEUE (CPU) gets the image cut into more tiles. */
export const TILE_LIMIT_MS = 16
/** A single tile the GPU takes longer than this to TRACE stalls the screen
 * that long: cut finer, and at the finest tiling give up with the reason. */
export const GPU_TILE_LIMIT_MS = 100
export const START_TILES = 4
export const MAX_TILES = 8
/** Most tiles queued in one frame, however fast the card. */
export const MAX_BATCH = 16

/** The part of the path tracer this stage uses (three-gpu-pathtracer 0.0.24). */
export interface PathTracerLike {
  readonly samples: number
  readonly isCompiling: boolean
  readonly target: THREE.WebGLRenderTarget
  readonly tiles: THREE.Vector2
  renderToCanvas: boolean
  renderDelay: number
  minSamples: number
  fadeDuration: number
  dynamicLowRes: boolean
  rasterizeScene: boolean
  setBVHWorker(worker: unknown): void
  setSceneAsync(scene: THREE.Scene, camera: THREE.Camera): Promise<unknown>
  setCamera(camera: THREE.Camera): void
  renderSample(): void
  reset(): void
  dispose(): void
}

export interface TraceTools {
  createTracer(renderer: THREE.WebGLRenderer): PathTracerLike
  /** A worker that builds the BVH off the main thread, or undefined. */
  createBvhWorker(): { dispose(): void } | undefined
}

/** What the Rendered display lends the stage. */
export interface TraceHost {
  readonly renderer: THREE.WebGLRenderer
  readonly camera: THREE.Camera
  readonly software: boolean
  /** Changes whenever what the bodies look like changes (geometry, finish, light, exposure). */
  readonly sceneKey: string
  createTraceScene(): { scene: THREE.Scene; dispose(): void }
  lightTraceScene(scene: THREE.Scene): { dispose(): void }
  traceDenoiseRoute(): Promise<TraceDenoiseRoute>
  readAovs(): Promise<{ width: number; height: number; albedo: Float32Array; normal: Float32Array }>
  present(color: Float32Array, aovs: { width: number; height: number; albedo: Float32Array }): void
  /** A fence after the work queued so far; done() turns true once the GPU has
   * finished it. Undefined when the browser has no fences (one tile a frame then). */
  gpuFence?(): GpuFence | undefined
  /** Ask the host for one more frame (a traced picture arrived after the host stopped drawing). */
  requestFrame?(): void
}

export interface GpuFence { done(): boolean; dispose(): void }

/** A WebGL2 fence for the work queued on this renderer so far. */
export function webglFence(renderer: THREE.WebGLRenderer): GpuFence | undefined {
  const gl = renderer.getContext()
  if (!(typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext)) return undefined
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
  if (!sync) return undefined
  gl.flush()
  let signalled = false
  return {
    done: () => signalled ||= gl.getSyncParameter(sync, gl.SYNC_STATUS) === gl.SIGNALED,
    dispose: () => gl.deleteSync(sync),
  }
}

export type TraceState = 'idle' | 'loading' | 'building' | 'tracing' | 'done' | 'off'

/** Default tools: the real tracer and BVH worker, imported on first use. */
export async function loadTraceTools(): Promise<TraceTools> {
  const [{ WebGLPathTracer }, workers] = await Promise.all([import('three-gpu-pathtracer'), import('three-mesh-bvh/worker')])
  return {
    createTracer: renderer => compileForTarget(new WebGLPathTracer(renderer), renderer) as unknown as PathTracerLike,
    createBvhWorker: () => {
      try { return new workers.GenerateMeshBVHWorker() as unknown as { dispose(): void } }
      catch { return undefined }
    },
  }
}

/** P2-30 (measured on the dev box's RTX A4000, D3D11): the tracer compiles its
 * shader in the background with renderer.compileAsync while the canvas is the
 * current target, so three builds the canvas variant (sRGB output). Every tile
 * then draws into a float target, which needs the linear variant, and that one
 * was compiled synchronously at the first tile: 33.6 s with the app frozen.
 * Compiling with the tracer's own target current builds the variant it draws. */
/**
 * P2-34 (dev box A4000, D3D11): one switch-on started four full compiles of the
 * tracer shader, all running at once on the driver: the main tracer and an
 * unused low-resolution copy at scene build, then one each for depth of field
 * and fog at the first sample (84.7 s and 37.5 s before the first picture).
 * Now the defines are settled exactly as the first sample's onBeforeRender
 * would settle them, compiles asked for within one task fold into one, and the
 * low-resolution copy never compiles. Measured: 4 compiles -> 1.
 *
 * Multiple importance sampling stays on: it holds the only direct-light
 * estimate in the shader, and the traced scene's key lights are directional
 * (renderedTraceLighting.ts), which a bounce ray can never hit. Without it the
 * picture converges to environment light only.
 */

type InnerTracer = { compileMaterial?: () => Promise<unknown>; target?: THREE.WebGLRenderTarget; material?: { defines?: Record<string, unknown>; onBeforeRender?: () => void } }

export function compileForTarget<T>(tracer: T, renderer: THREE.WebGLRenderer): T {
  const { _pathTracer: inner, _lowResPathTracer: lowRes } = tracer as { _pathTracer?: InnerTracer; _lowResPathTracer?: InnerTracer }
  const compile = inner?.compileMaterial
  if (!inner || typeof compile !== 'function') {
    console.warn('Rendered: the ray tracer changed shape; its shader may compile on the first tile (the app can pause then).')
    return tracer
  }
  // The low-resolution preview tracer has its own copy of the shader and
  // compiled it too, in parallel, although this app never draws with it
  // (dynamicLowRes and rasterizeScene are off).
  if (lowRes && typeof lowRes.compileMaterial === 'function') lowRes.compileMaterial = () => Promise.resolve()
  // Whatever the first sample's onBeforeRender would set
  // (depth of field, fog, background map) for the scene as it stands. Forcing
  // those to fixed values instead made every sample ask for a recompile, so the
  // tracer never drew (first dev-box run of this change: 0 samples in 180 s).
  const settle = () => {
    const material = inner.material
    if (!material?.defines) return
    material.onBeforeRender?.()
  }
  let pending: Promise<unknown> | undefined
  inner.compileMaterial = () => pending ??= new Promise<void>(resolve => setTimeout(resolve, 0)).then(() => {
    settle() // may ask for a compile again: it joins this one, which is still pending
    pending = undefined
    const previous = renderer.getRenderTarget()
    renderer.setRenderTarget(inner.target ?? null)
    try { return compile.call(inner) } finally { renderer.setRenderTarget(previous) }
  })
  return tracer
}

/** Slow tiles in a row before the stage reacts: one slow tile is often a warm-up. */
export const SLOW_TILES_IN_A_ROW = 3

export class TraceStage {
  state: TraceState = 'idle'
  /** Why the stage is off, for the console and tests. */
  reason = ''
  private tools: Promise<TraceTools> | undefined
  private tracer: PathTracerLike | undefined
  private worker: { dispose(): void } | undefined
  private traceScene: { scene: THREE.Scene; dispose(): void } | undefined
  private lighting: { dispose(): void } | undefined
  private builtKey: string | undefined
  private building: Promise<void> | undefined
  private generation = 0
  private nextMark = 0
  private shown: { color: Float32Array; aovs: { width: number; height: number; albedo: Float32Array } } | undefined
  private aovs: Promise<{ width: number; height: number; albedo: Float32Array; normal: Float32Array }> | undefined
  private snapping = false
  private tiles = START_TILES
  /** Tiles queued per frame; grows while the GPU keeps up (P2-30). */
  private batch = 1
  private fence: { fence: GpuFence; at: number; polls: number; tiles: number } | undefined
  private startedAt = 0
  private slowInARow = 0
  private gpuSlowInARow = 0
  private compileStartedAt: number | undefined
  private reported = new Set<string>()
  private host: TraceHost
  private load: () => Promise<TraceTools>
  constructor(host: TraceHost, load: () => Promise<TraceTools> = loadTraceTools) { this.host = host; this.load = load }

  /** True while the stage still wants frames: the host keeps drawing (each
   * frame shows the converged raster or the last traced picture) until done. */
  get wanted() { return this.state === 'loading' || this.state === 'building' || this.state === 'tracing' }
  /** A traced picture for the current view is on screen. */
  get showing() { return this.shown !== undefined }
  get samples() { return this.tracer?.samples ?? 0 }

  /** Anything changed: drop the traced picture and start over from the raster one. */
  reset() {
    this.generation++
    this.shown = undefined; this.aovs = undefined; this.nextMark = 0; this.startedAt = performance.now()
    if (this.tracer) { this.tracer.setCamera(this.host.camera); this.tracer.reset() }
    if (this.state === 'done') this.state = 'tracing'
  }

  /** One frame, called once raster refinement has converged and the view is still.
   * Returns true when it drew the picture itself (raster must not draw). */
  step(): boolean {
    if (this.state === 'off') return false
    if (this.host.software) { this.stop('software WebGL draws this view, so the traced look stays off (raster stays)'); return false }
    if (!this.tools) {
      this.state = 'loading'
      this.info('Rendered: Experimental ray tracing is on; loading the tracer.')
      this.tools = this.load()
      const generation = this.generation
      void this.tools.then(tools => {
        if (this.state !== 'loading' || generation !== this.generation) return
        const tracer = tools.createTracer(this.host.renderer)
        tracer.renderToCanvas = false; tracer.renderDelay = 0; tracer.minSamples = 0; tracer.fadeDuration = 0
        tracer.dynamicLowRes = false; tracer.rasterizeScene = false
        tracer.tiles.set(this.tiles, this.tiles)
        this.worker = tools.createBvhWorker()
        if (this.worker) tracer.setBVHWorker(this.worker)
        this.tracer = tracer
        this.state = 'building'
      }).catch(error => { if (generation === this.generation) this.stop(`the ray tracer did not start: ${message(error)}`) })
      return false
    }
    if (!this.tracer) return false
    if (this.builtKey !== this.host.sceneKey) { this.build(); return this.present() }
    if (this.building) return this.present()
    if (this.tracer.isCompiling) {
      this.info('Rendered: ray tracer is compiling its shaders in the background; the raster picture stays until it is ready.')
      const now = performance.now()
      this.compileStartedAt ??= now
      const waited = Math.floor((now - this.compileStartedAt) / 30000) * 30
      if (waited > 0) this.info(`Rendered: ray tracer still compiling its shaders after ${waited} s; no traced picture until it finishes (this graphics card's driver is slow at it).`)
      return this.present()
    }
    if (this.compileStartedAt !== undefined) {
      this.info(`Rendered: ray tracer shaders compiled in ${((performance.now() - this.compileStartedAt) / 1000).toFixed(1)} s.`)
      this.compileStartedAt = undefined
      this.startedAt = performance.now()
    }
    if (this.state !== 'done') this.state = 'tracing'
    // The last picture is read back and shown before the stage calls itself done.
    if (this.tracer.samples >= TRACE_MAX_SAMPLES) { this.markReached(); return this.present() }
    if (!this.gpuCaughtUp()) return this.present()
    const start = performance.now()
    let queued = 0
    do {
      const tileStart = performance.now()
      this.tracer.renderSample(); queued++
      const tileMs = performance.now() - tileStart
      if (tileMs > TILE_LIMIT_MS) {
        if (++this.slowInARow >= SLOW_TILES_IN_A_ROW) { if (!this.tooSlow(tileMs)) return this.present(); break }
      } else this.slowInARow = 0
    } while (queued < this.batch && performance.now() - start < FRAME_BUDGET_MS && this.tracer.samples < (TRACE_MARKS[this.nextMark] ?? TRACE_MAX_SAMPLES))
    const fence = this.host.gpuFence?.()
    if (fence) this.fence = { fence, at: performance.now(), polls: 0, tiles: queued }
    this.markReached()
    return this.present()
  }

  private markReached() {
    const mark = TRACE_MARKS[this.nextMark]
    if (mark !== undefined && this.tracer!.samples >= mark && !this.snapping) void this.snapshot(mark)
  }

  /** True when the GPU has finished the tiles queued before, so more may be
   * queued. Sizes the next batch from how long the last one took (P2-30). */
  private gpuCaughtUp() {
    const pending = this.fence
    if (!pending) return true
    pending.polls++
    const ms = performance.now() - pending.at
    if (!pending.fence.done()) {
      // Still tracing: a single tile this slow stalls every frame that long.
      if (pending.tiles === 1 && ms > GPU_TILE_LIMIT_MS) {
        this.dropFence()
        if (++this.gpuSlowInARow >= SLOW_TILES_IN_A_ROW) this.tooSlow(ms, 'GPU')
        else return true // let the next tile show whether this one was a warm-up
      }
      return false
    }
    this.dropFence()
    if (pending.tiles === 1 && ms > GPU_TILE_LIMIT_MS) {
      if (++this.gpuSlowInARow >= SLOW_TILES_IN_A_ROW) return this.tooSlow(ms, 'GPU')
      return true
    }
    this.gpuSlowInARow = 0
    // Done by the very next frame: the card has room. Needed 3 or more: too much at once.
    if (pending.polls <= 1) this.batch = Math.min(MAX_BATCH, this.batch * 2)
    else if (pending.polls >= 3) this.batch = Math.max(1, Math.floor(this.batch / 2))
    return true
  }

  private dropFence() { this.fence?.fence.dispose(); this.fence = undefined }

  /** A tile took too long: cut finer, or give up when already at the finest. Returns false when off. */
  private tooSlow(tileMs: number, where: 'CPU' | 'GPU' = 'CPU') {
    this.batch = 1; this.slowInARow = 0; this.gpuSlowInARow = 0
    const limit = where === 'GPU' ? GPU_TILE_LIMIT_MS : TILE_LIMIT_MS
    if (this.tiles >= MAX_TILES) {
      this.stop(`one tile took ${tileMs.toFixed(0)} ms at ${MAX_TILES}x${MAX_TILES} tiles (limit ${limit} ms${where === 'GPU' ? ' on this graphics card' : ''}), so tracing would make the screen stutter`)
      return false
    }
    this.tiles = Math.min(MAX_TILES, this.tiles * 2)
    this.tracer!.tiles.set(this.tiles, this.tiles)
    this.tracer!.reset(); this.nextMark = 0; this.shown = undefined; this.generation++
    return true
  }

  private build() {
    if (this.building) return
    const key = this.host.sceneKey, tracer = this.tracer!
    this.state = 'building'
    this.lighting?.dispose(); this.traceScene?.dispose()
    const traceScene = this.host.createTraceScene()
    this.traceScene = traceScene
    this.lighting = this.host.lightTraceScene(traceScene.scene)
    this.building = tracer.setSceneAsync(traceScene.scene, this.host.camera).then(() => {
      if (this.tracer !== tracer) return // switched off meanwhile
      this.builtKey = key; this.reset(); this.state = 'tracing'
      this.info('Rendered: ray-traced scene ready; tracing.')
      this.host.requestFrame?.()
    }, error => this.stop(`the traced scene could not be built: ${message(error)}`))
      .finally(() => { this.building = undefined })
  }

  /** Read the tracer's picture at a mark, denoise when the route allows, show it. */
  private async snapshot(mark: number) {
    const generation = this.generation, tracer = this.tracer!
    this.snapping = true
    try {
      this.aovs ??= this.host.readAovs()
      const aovs = await this.aovs
      if (generation !== this.generation) return
      const { width, height } = aovs
      const target = tracer.target
      if (target.width !== width || target.height !== height) return // window resized; the next mark retries
      const color = new Float32Array(width * height * 4)
      await this.host.renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height, color)
      if (generation !== this.generation) return
      let image: Float32Array = color
      const route = await this.host.traceDenoiseRoute()
      if (route.kind === 'webgpu') {
        try { image = (await route.denoiser.denoise({ width, height, color, albedo: aovs.albedo, normal: aovs.normal })).image }
        catch (error) { this.info(`Rendered: the denoiser failed (${message(error)}); showing the traced picture as it is.`) }
      }
      if (generation !== this.generation) return
      const first = !this.shown
      this.shown = { color: image, aovs }
      this.nextMark = TRACE_MARKS.findIndex(m => m > mark)
      const seconds = ((performance.now() - this.startedAt) / 1000).toFixed(1)
      const denoised = route.kind === 'webgpu' ? 'denoised' : `not denoised: ${route.reason}`
      if (first) this.info(`Rendered: first ray-traced picture on screen (${mark} samples, ${seconds} s, ${denoised}).`)
      if (this.nextMark < 0) {
        this.nextMark = TRACE_MARKS.length; this.state = 'done'
        console.info(`Rendered: ray-traced picture finished (${mark} samples in ${seconds} s, ${this.tiles}x${this.tiles} tiles, ${denoised}).`)
      }
      // The host may have stopped drawing (nothing else moved): show this picture now.
      this.host.requestFrame?.()
    } catch (error) {
      if (generation === this.generation) this.stop(`the traced picture could not be read back: ${message(error)}`)
    } finally { this.snapping = false }
  }

  private present() {
    if (!this.shown) return false
    this.host.present(this.shown.color, this.shown.aovs)
    return true
  }

  private stop(reason: string) {
    if (this.state === 'off') return
    this.state = 'off'; this.reason = reason; this.shown = undefined; this.generation++
    console.warn(`Rendered: Experimental ray tracing could not run: ${reason}.`)
    this.host.requestFrame?.()
  }

  private info(line: string) {
    if (this.reported.has(line)) return
    this.reported.add(line); console.info(line)
  }

  /** Switched off or the view closed: drop everything at once. Nothing waits
   * on the GPU here; a BVH build or tracer load still in flight is ignored when it lands. */
  dispose() {
    this.generation++
    this.dropFence()
    this.lighting?.dispose(); this.traceScene?.dispose()
    this.tracer?.dispose(); this.worker?.dispose()
    this.tracer = undefined; this.worker = undefined; this.shown = undefined
    this.lighting = undefined; this.traceScene = undefined; this.builtKey = undefined
    this.tools = undefined; this.building = undefined
    this.state = 'idle'
  }
}

function message(error: unknown) { return error instanceof Error ? error.message : String(error) }
