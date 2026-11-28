// V5-DENOISE probe: WebGPU denoise of the ray-traced Render stage.
//
//   node src/components/viewport/renderedDenoise.probe.mjs --check [--out <json>]
//     No lab needed. Runs the WGSL filter in Chromium WebGPU on a synthetic
//     noisy image and compares it with the CPU reference (renderedDenoise.ts).
//     Software WebGPU is allowed here, for correctness only.
//
//   node src/components/viewport/renderedDenoise.probe.mjs --lab <lab-dir> [--size 1680x979] [--out <json>] [--capture <dir>]
//     Dev box GPU timing and look. Same isolated lab as renderedRaytrace.probe.mjs
//     (pinned three-gpu-pathtracer 0.0.24). For each scene the trace is lit by
//     the app's own conversion of the lab's raster rig (renderedTraceLighting),
//     traced over black, denoised with the app's module, scored against a long
//     reference trace AND against the raster image (lookVsRaster), and with
//     --capture shown through the app's TracePresenter with edges and toolpath
//     lines on (pictures: <scene>-raster32 / -denoised16 / -noisy16 .png).
//     Normals: data/tray-normals.f32 (production tessellation) when present,
//     else crease-angle normals; never the lab's flat per-face normals.
//     Timing uses a 1-pixel synchronous read (gl.finish does not wait everywhere).
//     Never changes the app backend, ANGLE choice or dependencies.
//   Extra: --scenes a,b  --targets 4,16  --smoke (software GPU plumbing run; timings meaningless)
//   Round 4: --split (second independent trace per target; reports split.denoisedRms / denoisedMottle,
//   the per-pixel and 9x9-averaged error of one image), --trace-env room|flat|blur:<deg>, --glossy-filter <f>,
//   --denoise sigmaNormal=8,sigmaLuminance=4,iterations=5
//   V5-OIDN: --denoiser oidn (default, as the app: Open Image Denoise, weights from public/oidn) | atrous
//
//   node src/components/viewport/renderedDenoise.probe.mjs --export-tray "Sample Parts/Tray.step" <lab-dir>/data
//     Writes tray-tris.f32 + tray-normals.f32 from the STEP through occt-wasm
//     (deflection 0.05 / 0.2 rad, as stepPartColors.ts), raised to sit on Z 0.
import { chromium } from 'playwright'
import http from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const arg = (n, fallback) => { const i = process.argv.indexOf(n); return i < 0 ? fallback : process.argv[i + 1] }
const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '../../..')
const { buildSync } = createRequire(import.meta.url)('esbuild')
// The lab resolves 'three' through its import map; the check page needs no three.
const bundle = withAovs => buildSync({
  stdin: { resolveDir: repo, contents: `export * from './src/lib/viewport/renderedDenoise.ts'` + (withAovs ? ['renderedTraceAovs', 'renderedTraceLighting', 'renderedTracePresent', 'renderedRefinement', 'renderedOidn'].map(m => `; export * from './src/lib/viewport/${m}.ts'`).join('') : '') },
  bundle: true, format: 'esm', write: false, external: ['three', 'three/*'], define: { 'import.meta.env.BASE_URL': '"/"' },
}).outputFiles[0].contents
const source = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim() } catch { return null } })()

/** Sample targets and scenes the Architect times. Reference = 1024 spp or 90 s. */
const TARGETS = [4, 8, 16, 32]
const REFERENCE_SAMPLES = 1024
const SCENES = [
  { name: 'tray-grey-iso', material: 'today', finish: 0, angle: 0 },
  { name: 'tray-metal-iso', material: 'metal', finish: 0, angle: 0 },
  { name: 'tray-metal-iso-90', material: 'metal', finish: 0, angle: Math.PI / 2 },
  // Lighting match checks: no occlusion, so trace and raster must agree.
  { name: 'sphere-grey', material: 'today', finish: 0, angle: 0, geometry: 'sphere' },
  { name: 'sphere-metal', material: 'metal', finish: 0, angle: 0, geometry: 'sphere' },
]

const check = /* js */ `
  const D = await import('/denoise.js')
  const w = 317, h = 239, n = w * h   // odd: exercises 256-byte row padding
  const color = new Float32Array(n * 4), albedo = new Float32Array(n * 4), normal = new Float32Array(n * 4), half = new Float32Array(n * 4)
  let s = 7; const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x
    if (x > 280 || (x - 60) ** 2 + (y - 60) ** 2 < 400) { color.set([0.2, 0.25, 0.3, 1], p * 4); half.set([0.2, 0.25, 0.3, 1], p * 4); continue }
    const left = x < 140, a = left ? (((x >> 3) + (y >> 3)) & 1 ? 0.9 : 0.25) : 0.6
    const nrm = left ? [0, 0, 1] : [0.7071, 0, 0.7071], light = (left ? 0.8 : 0.4) + 0.3 * y / h
    const cov = x === 280 ? 0.6 : 1
    for (let c = 0; c < 3; c++) {
      albedo[p * 4 + c] = a * cov; normal[p * 4 + c] = (nrm[c] * 0.5 + 0.5) * cov
      // Two independent halves, with sparse fireflies: exercises the
      // half-sample variance and the residual (energy) passes.
      const fa = rand() < 0.01 ? 20 : 0
      const ha = a * light * Math.max(0, 1 + 0.6 * (rand() * 2 - 1) * 1.732 + fa)
      const hb = a * light * Math.max(0, 1 + 0.6 * (rand() * 2 - 1) * 1.732)
      half[p * 4 + c] = ha; color[p * 4 + c] = (ha + hb) / 2
    }
    albedo[p * 4 + 3] = normal[p * 4 + 3] = cov; color[p * 4 + 3] = half[p * 4 + 3] = 1
  }
  const route = await D.chooseTraceDenoise({ software: false, gpu: navigator.gpu, allowFallbackAdapter: true })
  if (route.kind !== 'webgpu') return { route }
  const input = { width: w, height: h, color, albedo, normal, half }
  const t = performance.now(); const ref = D.denoiseReference(input); const cpuMs = performance.now() - t
  const runs = []
  for (let i = 0; i < 3; i++) runs.push(await route.denoiser.denoise(input))
  const gpu = runs[2].image
  let maxAbs = 0, maxRel = 0, changed = 0
  for (let i = 0; i < gpu.length; i++) {
    const d = Math.abs(gpu[i] - ref[i]); maxAbs = Math.max(maxAbs, d); maxRel = Math.max(maxRel, d / Math.max(Math.abs(ref[i]), 1e-3))
    if (Math.abs(ref[i] - color[i]) > 1e-6) changed++
  }
  route.denoiser.dispose()
  return { adapter: route.adapter, size: [w, h], maxAbs, maxRel, changedValues: changed, cpuReferenceMs: cpuMs, gpuTimings: runs.map(r => r.timing) }
`

const labProbe = /* js */ `
  async ptDenoise(o) {
    const { WebGLPathTracer } = await import('three-gpu-pathtracer')
    const D = await import('/denoise.js')
    // V5-OIDN: Open Image Denoise first (as the app), --denoiser atrous forces the a-trous filter.
    const oidn = o.denoiser === 'atrous' ? undefined : () => D.OidnDenoiser.load(undefined, '/oidn/rt_hdr_alb_nrm.tza')
    const route = await D.chooseTraceDenoise({ software: false, gpu: navigator.gpu, allowFallbackAdapter: o.allowFallbackAdapter, oidn })
    const out = { gpu: window.lab.info.gpu, size: window.lab.info.size, triangles: window.lab.info.triangles, normals: window.__probeNormals,
      route: { kind: route.kind, adapter: route.adapter, reason: route.reason, denoiser: route.denoiser?.name, oidnReason: route.oidnReason }, scenes: [] }
    if (route.kind !== 'webgpu') return out
    // gl.finish() does not wait on every browser (V5 evidence round 1); a 1-pixel read does.
    const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
    const pt = new WebGLPathTracer(renderer)
    pt.tiles.set(1, 1); pt.minSamples = 0; pt.renderDelay = 0; pt.dynamicLowRes = false; pt.fadeDuration = 0; pt.renderToCanvas = false
    // Independent per-pixel noise (renderedDenoise.useIndependentTraceNoise); --sampler stratified keeps the tracer default.
    out.sampler = o.sampler === 'stratified' ? 'stratified (tracer default)' : 'pcg (independent per pixel)'
    if (o.sampler !== 'stratified') D.useIndependentTraceNoise([pt._pathTracer.material, pt._lowResPathTracer?.material])
    // Round 4 experiments: --trace-env room|flat|blur:<deg> (prefilterEquirect), --glossy-filter <f>, --denoise k=v,...
    if (o.denoise) { Object.assign(route.denoiser.options, o.denoise); out.denoise = o.denoise }
    out.traceEnv = o.traceEnv; if (o.glossyFilter != null) { pt.filterGlossyFactor = o.glossyFilter; out.glossyFilter = o.glossyFilter }
    const refine = new D.RenderedRefinement()
    const aovs = new D.TraceAovPass(), presenter = new D.TracePresenter()
    const tone = v => v / (1 + v), lum = (a, p) => 0.2126 * a[p] + 0.7152 * a[p + 1] + 0.0722 * a[p + 2]
    const psnr = (a, b, cover) => { let se = 0, k = 0
      for (let p = 0; p < cover.length; p++) if (cover[p]) for (let c = 0; c < 3; c++) { se += (tone(a[p*4+c]) - tone(b[p*4+c])) ** 2; k++ }
      return 10 * Math.log10(1 / Math.max(se / k, 1e-12)) }
    const linear = new THREE.WebGLRenderTarget(1, 1, { type: THREE.FloatType, samples: 4 })
    const trayGeometry = part.geometry, sphere = new THREE.SphereGeometry(70, 128, 64).translate(center.x, center.y, center.z)
    for (const sc of o.scenes) {
      window.lab.setMode({ material: sc.material, finish: sc.finish, shadows: false, ao: false, toolpath: true })
      // Lighting check: a sphere has no occlusion and no shadow, so raster and
      // trace must agree there if the rig conversion is right.
      part.geometry = sc.geometry === 'sphere' ? sphere : trayGeometry; edges.visible = sc.geometry !== 'sphere'
      orbitAngle = sc.angle; placeCamera(sc.angle)
      // The APP's raster refinement (RenderedRefinement) at the SAME view: the
      // no-WebGPU image, background drawn live and edges/toolpath on top, as in
      // the app. (The lab's own accumulator tone-maps its background.)
      refine.reset(); const tr32 = performance.now(); for (let i = 0; i < 32; i++) { refine.step(renderer, scene, camera, new Set([part]), key, true); sync() } const raster32Ms = performance.now() - tr32
      if (o.capture) { await raf(); await window.probeShot(sc.name + '-raster32') }
      // Linear raster surfaces for the look comparison.
      edges.visible = false; toolpath.visible = false
      const size = renderer.getDrawingBufferSize(new THREE.Vector2()); linear.setSize(size.x, size.y)
      renderer.setRenderTarget(linear); renderer.render(scene, camera); renderer.setRenderTarget(null)
      const raster = new Float32Array(size.x * size.y * 4); await renderer.readRenderTargetPixelsAsync(linear, 0, 0, size.x, size.y, raster)
      // Trace scene: the part only, lit by the app's own conversion of THIS raster rig.
      const traceScene = new THREE.Scene(), traced = new THREE.Mesh(part.geometry, part.material)
      part.updateMatrixWorld(true); traced.matrixAutoUpdate = false; traced.matrix.copy(part.matrixWorld); traceScene.add(traced)
      const room = new RoomEnvironment()
      const lighting = D.createTraceLighting(renderer, scene, room, scene.environmentIntensity)
      { const env = lighting.environment.image, e = env.data
        if (o.traceEnv === 'flat') { const m = [0, 0, 0]; let wsum = 0
          for (let j = 0; j < env.height; j++) { const sw = Math.sin((1 - (j + 0.5) / env.height) * Math.PI); wsum += sw * env.width
            for (let i = 0; i < env.width; i++) for (let c = 0; c < 3; c++) m[c] += e[(j * env.width + i) * 4 + c] * sw }
          for (let p = 0; p < e.length; p += 4) for (let c = 0; c < 3; c++) e[p + c] = m[c] / wsum }
        else if (o.traceEnv?.startsWith('blur:')) D.prefilterEquirect(e, env.width, env.height, Number(o.traceEnv.slice(5)))
        lighting.environment.needsUpdate = true }
      const undo = D.applyTraceLighting(traceScene, lighting)
      { const e = lighting.environment.image.data; let sum = 0, max = 0; for (let i = 0; i < e.length; i += 4) { sum += e[i + 1]; max = Math.max(max, e[i + 1]) }
        console.log('trace environment', JSON.stringify({ meanGreen: sum / (e.length / 4), maxGreen: max, w: lighting.environment.image.width })) }
      const tb = performance.now(); pt.setScene(traceScene, camera); const sceneMs = performance.now() - tb
      while (pt.isCompiling) await raf()
      const tw = performance.now(); pt.renderSample(); sync(); const firstSampleMs = performance.now() - tw; pt.reset()
      const ta = performance.now(); aovs.render(renderer, scene, camera, new Set([part])); const aov = await aovs.read(renderer); const aovMs = performance.now() - ta
      const W = aov.width, H = aov.height, target = pt.target ?? pt._pathTracer.target
      const snap = async () => { const c = new Float32Array(W * H * 4); await renderer.readRenderTargetPixelsAsync(target, 0, 0, W, H, c); return c }
      const cover = new Uint8Array(W * H), solid = new Uint8Array(W * H)
      for (let p = 0; p < cover.length; p++) { cover[p] = aov.albedo[p*4+3] > 0.001 ? 1 : 0; solid[p] = aov.albedo[p*4+3] > 0.999 ? 1 : 0 }
      const noisy = {}, msToSamples = {}
      // Snapshot each target and half of it: the half image gives the denoiser
      // each pixel's true noise (DenoiseInput.half).
      // --split also traces samples s+1..2s: a second, independent image at s
      // (2 M2s - Ms; its half 3 M(3s/2) - 2 Ms). Their difference is pure error.
      const marks = [...new Set(o.targets.flatMap(s => o.split ? [s / 2, s, 3 * s / 2, 2 * s] : [s / 2, s]).filter(s => s >= 1 && Number.isInteger(s)))].sort((a, b) => a - b)
      const t1 = performance.now()
      for (const s of marks) {
        while (pt.samples < s) { pt.renderSample(); sync(); if (Math.floor(pt.samples) % 4 === 0) await raf() }
        msToSamples[s] = performance.now() - t1; noisy[s] = await snap()
      }
      let reference = null, referenceSamplesReached = 0
      if (o.referenceSamples > 0) {
        const tr = performance.now()
        while (pt.samples < o.referenceSamples && performance.now() - tr < 90000) { pt.renderSample(); if (Math.floor(pt.samples) % 8 === 0) { sync(); await raf() } }
        reference = await snap(); referenceSamplesReached = pt.samples
      }
      const rows = []
      let last = null
      for (const s of o.targets) {
        const input = { width: W, height: H, color: noisy[s], albedo: aov.albedo, normal: aov.normal, half: noisy[s / 2] }
        await route.denoiser.denoise(input)   // warm
        const { image, timing } = await route.denoiser.denoise(input)
        last = { s, image }
        let tl = 0, rl = 0, nl = 0
        for (let p = 0; p < solid.length; p++) if (solid[p]) { tl += lum(image, p * 4); rl += lum(raster, p * 4); nl += lum(noisy[s], p * 4) }
        let split = null
        if (o.split) {
          const mix = (a, b, ka, kb) => { const r = new Float32Array(a.length); for (let i = 0; i < a.length; i++) r[i] = ka * a[i] + kb * b[i]; return r }
          const second = { ...input, color: mix(noisy[2 * s], noisy[s], 2, -1), half: mix(noisy[3 * s / 2], noisy[s], 3, -2) }
          const other = (await route.denoiser.denoise(second)).image
          // Error of one image = difference / sqrt 2, in display (tone-mapped) units, fully covered pixels.
          const diffRms = (a, b, box) => { const d = new Float32Array(W * H)
            for (let p = 0; p < d.length; p++) d[p] = solid[p] ? tone(lum(a, p * 4)) - tone(lum(b, p * 4)) : 0
            let se = 0, k = 0
            for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { if (!solid[y * W + x]) continue
              let v = d[y * W + x]
              if (box) { let t = 0, n = 0; for (let dy = -box; dy <= box; dy++) for (let dx = -box; dx <= box; dx++) { const q = (y + dy) * W + x + dx
                  if (y + dy >= 0 && y + dy < H && x + dx >= 0 && x + dx < W && solid[q]) { t += d[q]; n++ } } v = t / n }
              se += v * v; k++ }
            return Math.sqrt(se / k / 2) }
          split = { denoisedRms: diffRms(image, other, 0), denoisedMottle: diffRms(image, other, 4), noisyRms: diffRms(noisy[s], second.color, 0), noisyMottle: diffRms(noisy[s], second.color, 4) }
        }
        rows.push({ samples: s, split, traceMs: msToSamples[s], denoise: timing, aovMs, readyMs: msToSamples[s] + aovMs + timing.totalMs,
          psnrNoisy: reference ? psnr(noisy[s], reference, cover) : null, psnrDenoised: reference ? psnr(image, reference, cover) : null,
          lookVsRaster: { psnr: psnr(image, raster, solid), luminanceRatio: tl / rl, noisyLuminanceRatio: nl / rl } })
      }
      out.scenes.push({ ...sc, sceneMs, firstSampleMs, raster32Ms, envMapIntensity: lighting.envMapIntensity, foldedLights: lighting.folded,
        directionalLights: lighting.lights.length, referenceSamples: referenceSamplesReached, rows })
      console.log(JSON.stringify(out.scenes.at(-1)))
      // Present the last target the way the app does: live background, traced
      // surfaces, then edges and toolpath lines composited over them.
      edges.visible = sc.geometry !== 'sphere'; toolpath.visible = true
      if (o.capture) {
        for (const [label, color] of [['denoised' + last.s, last.image], ['noisy' + last.s, noisy[last.s]]]) {
          presenter.present(renderer, scene, camera, new Set([part]), D.traceImageTexture(color, aov.albedo, W, H)); sync()
          await window.probeShot(sc.name + '-' + label)
        }
      }
      undo(); lighting.dispose(); room.traverse(m => { m.geometry?.dispose(); m.material?.dispose?.() })
    }
    part.geometry = trayGeometry; edges.visible = true; sphere.dispose()
    refine.dispose(); linear.dispose(); aovs.dispose(); presenter.dispose(); route.denoiser.dispose(); pt.dispose()
    return out
  },
`

/** Production normals: data/tray-normals.f32 (OCC tessellation normals,
 * matching the tris file) when present; else crease-angle normals (30 deg),
 * as a B-rep tessellation gives. The lab's own flat per-face normals caused
 * the curved-surface faceting in V5 evidence round 1 (#1238). */
const normalsPatch = /* js */ `geo.computeVertexNormals()
{ const n = await fetch('data/tray-normals.f32').then(r => r.ok ? r.arrayBuffer() : null).catch(() => null)
  if (n && n.byteLength === tris.byteLength) {
    // Orient each vertex normal to its triangle's outward winding (a raw OCC
    // tessellation leaves reversed faces' normals pointing in).
    const v = new Float32Array(n), e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), g = new THREE.Vector3()
    for (let i = 0; i < tris.length; i += 9) {
      e1.set(tris[i+3]-tris[i], tris[i+4]-tris[i+1], tris[i+5]-tris[i+2]); e2.set(tris[i+6]-tris[i], tris[i+7]-tris[i+1], tris[i+8]-tris[i+2]); g.crossVectors(e1, e2)
      for (let j = i; j < i + 9; j += 3) if (g.x*v[j] + g.y*v[j+1] + g.z*v[j+2] < 0) { v[j] = -v[j]; v[j+1] = -v[j+1]; v[j+2] = -v[j+2] }
    }
    geo.setAttribute('normal', new THREE.BufferAttribute(v, 3)); window.__probeNormals = 'production (data/tray-normals.f32)' }
  else { const { toCreasedNormals } = await import('three/addons/utils/BufferGeometryUtils.js')
    geo.setAttribute('normal', toCreasedNormals(geo, Math.PI / 6).getAttribute('normal')); window.__probeNormals = 'creased 30 deg' } }`

const exportTray = arg('--export-tray')
if (exportTray) {
  const { OcctKernel } = await import('occt-wasm')
  const outDir = process.argv[process.argv.indexOf('--export-tray') + 2]
  const kernel = await OcctKernel.init()
  const mesh = kernel.tessellate(kernel.importStep(readFileSync(exportTray).buffer), { linearDeflection: 0.05, angularDeflection: 0.2 })
  const { positions: P, normals: N, indices: I } = mesh
  const tris = new Float32Array(I.length * 3), normals = new Float32Array(I.length * 3)
  for (let i = 0; i < I.length; i++) for (let c = 0; c < 3; c++) { tris[i * 3 + c] = P[I[i] * 3 + c]; normals[i * 3 + c] = N[I[i] * 3 + c] }
  let minZ = Infinity; for (let i = 2; i < tris.length; i += 3) minZ = Math.min(minZ, tris[i])
  for (let i = 2; i < tris.length; i += 3) tris[i] -= minZ
  writeFileSync(path.join(outDir, 'tray-tris.f32'), Buffer.from(tris.buffer)); writeFileSync(path.join(outDir, 'tray-normals.f32'), Buffer.from(normals.buffer))
  console.log(JSON.stringify({ triangles: mesh.triangleCount, outDir }))
  process.exit(0)
}
const lab = arg('--lab')
const root = lab ? path.resolve(lab) : null
const denoiseJs = bundle(!!root)
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript' }
const server = http.createServer((req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    if (pathname.startsWith('/oidn/')) { res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end(readFileSync(path.join(repo, 'public', 'oidn', path.basename(pathname)))); return }
    if (pathname === '/denoise.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(denoiseJs); return }
    if (!root) { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>denoise check</title>'); return }
    const file = path.resolve(root, '.' + pathname)
    if (!file.startsWith(root + path.sep)) throw new Error('Outside lab')
    let body = readFileSync(file)
    if (pathname === '/lab.js') {
      const text = body.toString()
      if (!text.includes('geo.computeVertexNormals()')) throw new Error('lab.js changed: normals patch point missing')
      body = text.replace('  async ptBackground() {', labProbe + '  async ptBackground() {').replace('geo.computeVertexNormals()', normalsPatch)
    }
    res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }); res.end(body)
  } catch { res.writeHead(404); res.end() }
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const [width, height] = arg('--size', '1680x979').split('x').map(Number)
const browser = await chromium.launch({ headless: true, executablePath: arg('--chromium'), args: ['--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu'] })
try {
  const page = await browser.newPage({ viewport: { width, height } })
  page.on('console', m => console.log(m.text())); page.on('pageerror', e => console.error(e.stack))
  const url = 'http://127.0.0.1:' + server.address().port
  let result
  if (!root) {
    await page.goto(url + '/')
    result = await page.evaluate(`(async () => { ${check} })()`)
  } else {
    await page.goto(url + '/lab.html')
    await page.waitForFunction(() => window.lab?.ready, null, { timeout: 180000 })
    // --smoke: plumbing only on a machine without a GPU (software WebGPU allowed). Its timings mean nothing.
    // --capture <dir>: 1680x979 pictures of raster-32, denoised and noisy trace, edges and toolpath on.
    const smoke = process.argv.includes('--smoke'), capture = arg('--capture')
    if (capture) await page.exposeFunction('probeShot', name => page.screenshot({ path: path.join(capture, name + '.png') }).then(() => null))
    const params = smoke
      ? { targets: capture ? [16] : [2, 4], referenceSamples: capture ? 0 : 8, scenes: capture ? SCENES : SCENES.filter(sc => sc.geometry === 'sphere'), allowFallbackAdapter: true, capture: !!capture }
      : { targets: TARGETS, referenceSamples: REFERENCE_SAMPLES, scenes: SCENES, allowFallbackAdapter: false, capture: !!capture }
    const only = arg('--scenes'), targets = arg('--targets')
    if (only) params.scenes = SCENES.filter(sc => only.split(',').includes(sc.name))
    if (targets) params.targets = targets.split(',').map(Number)
    params.sampler = arg('--sampler', 'pcg'); params.traceEnv = arg('--trace-env', 'room'); params.split = process.argv.includes('--split'); params.denoiser = arg('--denoiser', 'oidn')
    { const d = arg('--denoise'); params.denoise = d ? Object.fromEntries(d.split(',').map(kv => { const [k, v] = kv.split('='); return [k, Number(v)] })) : null }
    { const g = arg('--glossy-filter'); params.glossyFilter = g == null ? null : Number(g) }
    result = await page.evaluate(p => window.lab.ptDenoise(p), params)
    result.smoke = smoke
  }
  result.source = source
  const json = JSON.stringify(result, null, 2) + '\n'
  const out = arg('--out'); if (out) writeFileSync(out, json)
  console.log(json)
  if (!root && !(result.maxRel < 1e-3 || result.maxAbs < 1e-4)) { console.error('WGSL and CPU reference disagree'); process.exitCode = 1 }
} finally { await browser.close(); server.close() }
