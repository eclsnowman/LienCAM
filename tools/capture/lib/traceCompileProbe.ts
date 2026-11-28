// P2-34: time the ray tracer's shader compile on this computer's graphics card,
// counting how many compiles one switch-on starts. Uses the app's own tracer
// set-up (compileForTarget) or the library as it comes, on a small scene.
import * as THREE from 'three'
import { WebGLPathTracer } from 'three-gpu-pathtracer'
import { GenerateMeshBVHWorker } from 'three-mesh-bvh/worker'
import { compileForTarget } from '../../../src/lib/viewport/renderedTraceStage'

export interface ProbeOptions { variant: 'library' | 'app'; mis?: boolean; timeoutMs?: number }

export async function runTraceCompileProbe(options: ProbeOptions) {
  const canvas = document.createElement('canvas')
  canvas.width = 1680; canvas.height = 979
  document.body.appendChild(canvas)
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false })
  renderer.setSize(1680, 979, false)
  const gl = renderer.getContext()
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  const compiles: Array<{ at: number; defines: string }> = []
  const t0 = performance.now()
  const compileAsync = renderer.compileAsync.bind(renderer)
  renderer.compileAsync = ((...args: Parameters<typeof renderer.compileAsync>) => {
    const material = (args[0] as THREE.Mesh).material as THREE.ShaderMaterial | undefined
    compiles.push({ at: performance.now() - t0, defines: JSON.stringify(material?.defines ?? {}) })
    return compileAsync(...args)
  }) as typeof renderer.compileAsync

  const raw = new WebGLPathTracer(renderer)
  const tracer = options.variant === 'app' ? compileForTarget(raw, renderer) : raw
  tracer.renderToCanvas = false; tracer.renderDelay = 0; tracer.minSamples = 0; tracer.fadeDuration = 0
  tracer.dynamicLowRes = false; tracer.rasterizeScene = false
  tracer.tiles.set(4, 4)
  if (options.mis === false) tracer.multipleImportanceSampling = false
  const worker = new GenerateMeshBVHWorker()
  tracer.setBVHWorker(worker)

  const scene = new THREE.Scene()
  const metal = new THREE.MeshStandardMaterial({ color: 0xb0b4b8, metalness: 1, roughness: 0.35 })
  const box = new THREE.Mesh(new THREE.BoxGeometry(80, 50, 12), metal)
  const pin = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 30, 48), new THREE.MeshStandardMaterial({ color: 0x404850, roughness: 0.6 }))
  pin.position.set(20, 10, 15)
  scene.add(box, pin, new THREE.DirectionalLight(0xffffff, 2))
  const camera = new THREE.OrthographicCamera(-100, 100, 58, -58, 0.1, 1000)
  camera.position.set(120, 120, 120); camera.lookAt(0, 0, 0); camera.updateMatrixWorld()

  await tracer.setSceneAsync(scene, camera)
  const sceneReadyMs = performance.now() - t0

  let longestGapMs = 0, longestSampleCallMs = 0, firstSampleMs: number | undefined, compileDoneMs: number | undefined
  let last = performance.now()
  const timeoutMs = options.timeoutMs ?? 300000
  await new Promise<void>(resolve => {
    const frame = () => {
      const now = performance.now()
      longestGapMs = Math.max(longestGapMs, now - last); last = now
      if (!tracer.isCompiling) {
        compileDoneMs ??= now - t0
        const s = performance.now()
        tracer.renderSample()
        longestSampleCallMs = Math.max(longestSampleCallMs, performance.now() - s)
        if (tracer.samples >= 1 && firstSampleMs === undefined) firstSampleMs = performance.now() - t0
      }
      if (firstSampleMs !== undefined || now - t0 > timeoutMs) { resolve(); return }
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
  // Make the first sample's GPU work finish before reading the clock.
  const px = new Float32Array(4)
  await renderer.readRenderTargetPixelsAsync(tracer.target, 0, 0, 1, 1, px)
  const firstSampleDoneMs = performance.now() - t0
  const result = {
    variant: options.variant, mis: options.mis !== false,
    gpu: info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'unknown',
    parallelCompile: !!gl.getExtension('KHR_parallel_shader_compile'),
    compilesStarted: compiles.length, compiles,
    sceneReadyMs, compileDoneMs, firstSampleMs, firstSampleDoneMs,
    longestFrameGapMs: longestGapMs, longestSampleCallMs,
    timedOut: firstSampleMs === undefined,
  }
  tracer.dispose(); worker.dispose(); renderer.dispose(); canvas.remove()
  return result
}
