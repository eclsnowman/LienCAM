// P2-39: the standard plate, painted through the production Appearance store.
// Run with CAPTURE_PHASE=before before the fix, then CAPTURE_PHASE=after.
import path from 'node:path'
import { CHROMIUM_CAPTURE_ARGS, runCaptureHarness } from './lib/harness.mjs'

if (process.env.CAPTURE_GPU === '1') CHROMIUM_CAPTURE_ARGS.splice(0, CHROMIUM_CAPTURE_ARGS.length,
  '--use-gl=angle', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu',
  ...(process.platform === 'win32' ? ['--use-angle=d3d11', '--disable-gpu-rasterization']
    : ['--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface']))

const phase = process.env.CAPTURE_PHASE || 'after'
await runCaptureHarness({
  port: 5197, outDir: `.test-scratch/p2-39/${phase}`,
  viewport: { width: 1680, height: 979 }, timeoutMs: 300000,
}, async ({ page, capture }) => {
  const renderMessages = []
  page.on('console', message => { if (message.text().startsWith('Rendered:')) renderMessages.push(message.text()) })
  page.setDefaultTimeout(120000)
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
    const s = window.__camStore.getState()
    const id = s.addModelItem()
    s.renameModelItem(id, 'Painted plate')
    await s.openModelItem(id)
  })
  await page.waitForFunction(() => !!window.__solidsWorkbenchHooks?.client)
  await page.evaluate(async () => {
    const { RenderedDisplay } = await import('/src/lib/viewport/renderedDisplay.ts')
    const draw = RenderedDisplay.prototype.render
    RenderedDisplay.prototype.render = function (...args) {
      window.__plateDisplay = this
      return draw.apply(this, args)
    }
  })
  await page.getByTestId('workbench-import-step-input').setInputFiles(path.resolve('src/tests/fixtures/WO-2935/attempt3/Plate-NEMA17.stl'))
  await page.waitForFunction(() => window.__solidsWorkbenchHooks.getExportBodies().some(b => b.visible))
  console.log('Plate imported')
  await page.getByTestId('ui2-vtool-model-iso').click()
  await page.getByTestId('ui2-vtool-model-fit').click()
  const facts = await page.evaluate(() => {
    const h = window.__solidsWorkbenchHooks
    const id = h.getExportBodies().find(b => b.visible).id
    const faces = h.getBodyFaceIds(id)
    const identity = h.getBodyPresentationIdentity(id)
    window.__paintedPlate = { id, faces, mesh: identity.mesh }
    h.appearanceStore.setBodyColor(id, [0.8, 0.025, 0.025])
    // Choose the broad upper face by its triangle normals.
    const c = identity.cache, pos = c.geometry.getAttribute('position'), idx = c.geometry.index
    c.geometry.computeBoundingBox()
    const topZ = c.geometry.boundingBox.max.z
    let face = faces[0], maxArea = 0
    const areas = new Map()
    for (let t = 0; t < c.triFace.length; t++) {
      const a = idx.getX(t*3), b = idx.getX(t*3+1), d = idx.getX(t*3+2)
      if (Math.abs(pos.getZ(a) - topZ) > 0.001) continue
      if (Math.abs(pos.getZ(a) - pos.getZ(b)) > 0.001 || Math.abs(pos.getZ(a) - pos.getZ(d)) > 0.001) continue
      const area = Math.abs((pos.getX(b)-pos.getX(a))*(pos.getY(d)-pos.getY(a)) - (pos.getY(b)-pos.getY(a))*(pos.getX(d)-pos.getX(a)))
      const fid = faces[c.triFace[t]], sum = (areas.get(fid) || 0) + area
      areas.set(fid, sum)
      if (sum > maxArea) { face = fid; maxArea = sum }
    }
    h.appearanceStore.setFaceColor(face, [0.025, 0.18, 0.9])
    window.__paintedPlate.face = face
    return { id, face, faces: faces.length }
  })
  facts.browserVersion = page.context().browser().version()
  facts.browserExecutable = process.env.PW_CHROMIUM || 'Playwright bundled Chromium'
  const show = page.getByTestId('ui2-model-showcard').first()
  if (await show.getAttribute('data-open') !== 'true') await show.locator('.kit-showcard-header').click()
  const shoot = async name => {
    await page.mouse.move(5, 500)
    await page.waitForTimeout(3000)
    await capture(`${name}-1680x979.png`, { provenance: async () => page.evaluate(() =>
      !!window.__paintedPlate.mesh.visible && !!window.__solidsWorkbenchHooks.appearanceStore.bodyColor(window.__paintedPlate.id)) })
  }
  if (phase === 'before') {
    await show.getByRole('radio', { name: 'Shaded', exact: true }).click()
    await shoot('1-painted-shaded')
  }
  await show.getByRole('radio', { name: 'Rendered', exact: true }).click()
  facts.surface = await page.evaluate(() => {
    const mesh = window.__paintedPlate.mesh, g = mesh.geometry
    const p = g.getAttribute('position'), n = g.getAttribute('normal'), index = g.index
    const vertices = new Map()
    let splits = 0, smoothable = 0
    for (let i = 0; i < p.count; i++) {
      const key = [p.getX(i), p.getY(i), p.getZ(i)].map(v => v.toFixed(5)).join(',')
      const normals = vertices.get(key) || []
      const normal = [n.getX(i), n.getY(i), n.getZ(i)]
      for (const other of normals) {
        const dot = normal.reduce((sum, v, k) => sum + v * other[k], 0)
        if (dot < 0.9999) { splits++; if (dot > Math.cos(Math.PI / 6)) smoothable++ }
      }
      normals.push(normal); vertices.set(key, normals)
    }
    const display = window.__plateDisplay, edges = [], lights = []
    display.scene.traverse(o => {
      if (o.userData.isBodyEdgeOverlay || o.userData.isBrepEdges) edges.push({ type: o.type, visible: o.visible, interaction: !!o.userData.isInteractionOverlay })
      if (o.isLight) lights.push({ type: o.type, intensity: o.intensity })
    })
    return { vertices: p.count, triangles: (index?.count ?? p.count) / 3, splits, smoothable,
      flatShading: mesh.material.flatShading, edges, lights }
  })
  if (process.env.CAPTURE_DIAGNOSTICS_ONLY === '1') return facts
  await shoot('2-painted-rendered')
  {
    const traceShot = async name => {
      const software = await page.evaluate(() => window.__plateDisplay.software)
      if (software) { facts.trace = { unavailable: 'Software WebGL; no traced image captured' }; return }
      await page.evaluate(async () => (await import('/src/lib/viewport/renderedPreferences.ts')).setRayTraceEnabled(true))
      await page.waitForFunction(() => window.__plateDisplay.trace?.showing && window.__plateDisplay.rayTraceState?.state === 'done',
        null, { timeout: 300000 })
      await shoot(`${name}-trace`)
      facts[name] = await page.evaluate(async () => {
        const display = window.__plateDisplay
        const route = await display.traceDenoiseRoute()
        const lights = display.trace.traceScene.scene.children.filter(o => o.isLight).map(o => ({
          type: o.type, position: o.position.toArray(), intensity: o.intensity, width: o.width, height: o.height,
        }))
        return { ...display.rayTraceState, denoise: { kind: route.kind, reason: route.reason }, lights }
      })
      await page.evaluate(async () => (await import('/src/lib/viewport/renderedPreferences.ts')).setRayTraceEnabled(false))
    }
    await traceShot('2-painted')
    if (process.env.CAPTURE_STOP_AFTER === 'painted') return { ...facts, renderMessages }
    for (const [name, finish, color] of [
      ['3-red-anodized', 'anodized', [0.8, 0.025, 0.025]],
      ['4-black-paint', 'painted', [0.025, 0.025, 0.025]],
      ['5-blue-powder-coat', 'powderCoat', [0.025, 0.18, 0.9]],
    ]) {
      await page.evaluate(async ({ finish, color }) => {
        const h = window.__solidsWorkbenchHooks, s = window.__camStore
        h.appearanceStore.clearFaceColor(window.__paintedPlate.face)
        h.appearanceStore.setBodyColor(window.__paintedPlate.id, color)
        const { withPartAppearance } = await import('/src/lib/viewport/partAppearance.ts')
        s.setState(v => ({ project: withPartAppearance(v.project, h.modelItemId, { finish: { finish, size: 1, strength: 1, angle: 0 } }) }))
      }, { finish, color })
      await shoot(name)
      await traceShot(name)
    }
    const gpu = await page.evaluate(() => {
      // Record the actual GPU; software renderers deliberately cannot trace.
      const canvas = document.querySelector('[data-testid="solids-workbench-canvas"]')
      const gl = canvas.getContext('webgl2'), ext = gl.getExtension('WEBGL_debug_renderer_info')
      return { renderer: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) }
    })
    facts.trace = { ...facts.trace, ...gpu }
  }
  return { ...facts, renderMessages }
})
