// Focused production-app visual check. Start Vite, then run:
// node src/components/viewport/renderedDisplay.capture.mjs --part-appearance --out <directory> --baseline <before.rgba>
// Only the requested New UI pictures are written. Raw baseline is optional
// on later runs; the round-trip pixel check always runs.
import { chromium } from 'playwright'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i < 0 ? fallback : process.argv[i + 1] }
const out = path.resolve(arg('--out', path.join(process.env.TEMP ?? '/tmp', 'rendered-display')))
const baseUrl = arg('--url', 'http://127.0.0.1:5299')
const partAppearance = process.argv.includes('--part-appearance')
const lookMenu = process.argv.includes('--look-menu') || partAppearance
const software = process.argv.includes('--software')
const negativeControl = process.argv.includes('--negative-part-material') ? 'part-material' : process.argv.includes('--negative-missing-mode') ? 'missing-mode'
  : process.argv.includes('--negative-overlay-mode') ? 'overlay-mode'
  : process.argv.includes('--negative-default-leak') ? 'default-leak' : null
mkdirSync(out, { recursive: true })
const errors = []
const browser = await chromium.launch({ headless: true, args: software
  ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  : ['--enable-gpu', '--ignore-gpu-blocklist'] })
try {
  const page = await browser.newPage({ viewport: software ? { width: 1280, height: 720 } : { width: 1680, height: 979 }, deviceScaleFactor: 1 })
  page.on('pageerror', e => errors.push(e.stack))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  if (negativeControl) {
    // Isolated browser-response mutation: never modify a source file while
    // another focused test is reading it. These runs must exit with a failure.
    const target = negativeControl === 'part-material' ? 'WorkbenchInspectBody.tsx' : negativeControl === 'missing-mode' ? 'DisplayModeControl.tsx' : negativeControl === 'overlay-mode' ? 'Viewport.tsx' : 'renderedDisplay.ts'
    await page.route('**/src/**/' + target + '*', async route => {
      const response = await route.fetch(), original = await response.text()
      const mutated = negativeControl === 'part-material'
        ? original.replace('meshPartId ?? openPartId ?? selectedPartId', 'openPartId ?? selectedPartId')
        : negativeControl === 'missing-mode'
        ? original.replace(/\{\s*value:\s*["']rendered["'],\s*label:\s*["']Rendered["']\s*\},?/, '')
        : negativeControl === 'overlay-mode'
        ? original.replace('viewportRef.current?.setRenderedMode?.(renderedPreferences.enabled)', 'viewportRef.current?.setShadingMode(renderedPreferences.enabled ? "shaded-no-edges" : viewer.shadingMode); viewportRef.current?.setRenderedMode?.(renderedPreferences.enabled)')
        : original.replace('this.savedShadow = undefined;', 'this.savedShadow = undefined; for (const entry of this.entries.values()) entry.source.color.copy(entry.rendered.material.color);')
      if (mutated === original) throw new Error('Negative control mutation did not apply')
      console.log('NEGATIVE MUTATION APPLIED:', negativeControl, target)
      await route.fulfill({ response, body: mutated })
    })
  }
  await page.goto(baseUrl, { timeout: 180000 })
  await page.waitForFunction(() => window.__camStore && window.__cncViewport, null, { timeout: 180000 })
  const home = page.getByTestId('ui2-start-window')
  if (await home.isVisible()) await home.getByRole('button', { name: 'Close', exact: true }).click()
  const report = { source: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), software, gpu: await page.evaluate(() => {
    const gl = window.__cncViewport.renderer.getContext(), e = gl.getExtension('WEBGL_debug_renderer_info')
    return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown'
  }) }
  const pixels = async () => Buffer.from(await page.evaluate(() => {
    const v = window.__cncViewport, gl = v.renderer.getContext()
    v.drawFrame()
    const a = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4)
    gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, a)
    let s = ''; for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode(...a.subarray(i, i + 8192))
    return btoa(s)
  }), 'base64')
  const compare = (a, b) => {
    if (a.length !== b.length) throw new Error('Framebuffer dimensions changed')
    let changedBytes = 0, changedPixels = 0
    for (let i = 0; i < a.length; i += 4) {
      let changed = false
      for (let c = 0; c < 4; c++) if (a[i + c] !== b[i + c]) { changedBytes++; changed = true }
      if (changed) changedPixels++
    }
    return { bytes: a.length, sha256: createHash('sha256').update(b).digest('hex'), changedBytes, changedPixels }
  }
  async function choices() {
    const card = page.getByTestId('ui2-showcard')
    const header = card.locator('.kit-showcard-header')
    if (await header.getAttribute('aria-expanded') !== 'true') await header.click()
    if (lookMenu) return card
    const fold = card.locator('[data-fold="viewport-display-modes"]')
    if (await fold.getAttribute('aria-expanded') !== 'true') await fold.click()
    return card
  }
  async function toggle(mode) {
    await choices()
    const selector = lookMenu ? `[data-testid="ui2-showcard"] [data-testid="show-look"] [role="radio"]:nth-child(${mode === 'rendered' ? 5 : 2})` : mode === 'shaded-edges'
      ? '[data-testid="ui2-showcard"] [data-testid="show-look"] [role="radio"]:nth-child(2)'
      : `[data-testid="ui2-showcard"] [data-testid="shading-${mode}"]`
    // Observe the first production viewport draw after the actual UI click.
    return page.evaluate(selector => new Promise((resolve, reject) => {
      const v = window.__cncViewport, renderer = v.renderer, draw = renderer.render
      let frames = 0, raf
      const tick = () => { frames++; raf = requestAnimationFrame(tick) }
      raf = requestAnimationFrame(tick)
      const timeout = setTimeout(() => { renderer.render = draw; cancelAnimationFrame(raf); reject(new Error('Toggle did not draw')) }, 5000)
      renderer.render = function(scene, camera) {
        const result = draw.call(this, scene, camera)
        if (scene === v.scene && this.getRenderTarget() === null) {
          renderer.render = draw; cancelAnimationFrame(raf); clearTimeout(timeout)
          resolve({ frames, active: v.renderedDisplay.active })
        }
        return result
      }
      const button = document.querySelector(selector)
      if (!button) throw new Error('Rendered mode option is missing from the New UI')
      button.click()
    }), selector)
  }
  async function settle() {
    await page.waitForFunction(() => {
      const r = window.__cncViewport.renderedDisplay
      return !r.compiling && !r.warmTimer && (!r.active || r.software || r.refinement?.count === 32)
    }, null, { timeout: 30000 }).catch(async error => {
      console.log('Unsettled viewport:', await page.evaluate(() => {
        const v = window.__cncViewport, r = v.renderedDisplay
        return { active:r.active, count:r.refinement?.count, compiling:r.compiling, warmTimer:!!r.warmTimer,
          lastInputAge:performance.now()-r.lastInput, sceneChanged:v.sceneChanged, loadRenderRequested:v.loadRenderRequested }
      }))
      throw error
    })
  }
  async function shot(name) {
    console.log('Capture:', name)
    // Close only this flyout. Escape also clears the production selection and
    // properties panel, which would invalidate a whole-window baseline diff.
    const header = page.getByTestId('ui2-showcard').locator('.kit-showcard-header')
    if (!lookMenu && await header.getAttribute('aria-expanded') === 'true') await header.click()
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
    await page.mouse.move(1660, 118)
    await settle()
    await page.waitForTimeout(600)
    if (!software && !negativeControl && !process.argv.includes('--no-shots')) {
      const file = path.join(out, name + '.png'), started = Date.now()
      rmSync(file, { force: true })
      await page.screenshot({ path: file })
      const stat = statSync(file)
      if (stat.size < 1024 || stat.mtimeMs < started - 1000) throw new Error('Capture was not freshly generated: ' + name)
    }
  }
  async function orbit(n = 60) {
    return page.evaluate(async n => {
      const v = window.__cncViewport, renderer = v.renderer, gl = renderer.getContext(), px = new Uint8Array(4)
      const saved = v.saveCameraState(), target = v.controls.target.clone()
      const sample = [], shadowUpdates = []
      for (let i = 0; i < n; i++) {
        await new Promise(requestAnimationFrame)
        const x = v.camera.position.x - target.x, y = v.camera.position.y - target.y
        v.camera.position.x = target.x + x * Math.cos(.01) - y * Math.sin(.01)
        v.camera.position.y = target.y + x * Math.sin(.01) + y * Math.cos(.01)
        v.camera.lookAt(target); v.camera.updateMatrixWorld()
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
        const t = performance.now()
        shadowUpdates.push(v.renderedDisplay.light.shadow.needsUpdate)
        v.drawFrame()
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
        sample.push(performance.now() - t)
      }
      v.restoreCameraState(saved)
      sample.sort((a, b) => a - b)
      return { frames: n, meanMs: sample.reduce((a, b) => a + b) / n, p50Ms: sample[Math.floor(n * .5)], p95Ms: sample[Math.floor(n * .95)], shadowUpdates: shadowUpdates.filter(Boolean).length }
    }, n)
  }
  const overlays = () => page.evaluate(() => {
    const rows = []
    window.__cncViewport.scene.traverse(o => {
      if (!o.material || o.userData.isBodyPresentationMesh || o.userData.isBrepMesh || o.userData.isModelBodyMesh) return
      const materials = Array.isArray(o.material) ? o.material : [o.material]
      // The private floor is the only newly introduced presentation object.
      if (materials.some(m => m.type === 'ShadowMaterial')) return
      let visible = true
      for (let p = o; p; p = p.parent) visible &&= p.visible
      rows.push([o.uuid, visible, o.layers.mask, materials.map(m => [m.type, m.opacity, m.colorWrite, m.depthWrite])])
    })
    return rows
  })
  await page.evaluate(async () => {
    const s = window.__camStore
    await s.getState().loadProjectFromFile(await (await fetch('/Example Projects/Full Suite.camproject')).text(), s.getState().beginProjectOpen())
    s.getState().setMachineChoiceRequired(false)
    s.getState().setShadingMode('shaded-edges')
    window.__cncViewport.fitAll()
  })
  await settle(); await page.waitForTimeout(500)
  if (partAppearance) {
    const before = await pixels()
    report.mainDefaultDiff = compare(readFileSync(arg('--baseline')), before)
    if (report.mainDefaultDiff.changedPixels) throw new Error('Default differs from retained baseline')
    await toggle('rendered'); await settle()
    await toggle('shaded-edges'); await settle()
    report.defaultRoundTrip = compare(before, await pixels())
    if (report.defaultRoundTrip.changedPixels) throw new Error('Default changed after Rendered')
    await choices()
    if (await page.locator('[data-fold="viewport-display-modes"]').count()) throw new Error('Display Mode row remains')
    if (await page.getByLabel('Rendered metal').count()) throw new Error('Material remains in Look')
    await shot('full-suite-look-only')

    // Open the real imported part through Design's production Edit part action.
    await page.evaluate(async () => {
      const { design } = await import('/src/ui2/context-menu/editPart.ts')
      const part = window.__camStore.getState().project.geometry.find(g => g.name === 'Plate')
      design.editPart({ partId: part.id, partKind: 'geometry' })
    })
    await page.waitForFunction(async () => {
      const { getModelRuntimeState } = await import('/src/components/model3d/runtime/modelRuntimeTools.ts')
      const state = getModelRuntimeState()
      return state.mounted && state.status === 'ready' && !state.busy
    }, null, { timeout: 180000 })
    await page.waitForFunction(async () => {
      const { modelPort } = await import('/src/ui2/model/modelPort.ts')
      return modelPort().snapshot().bodies.some(body => body.visible)
    }, null, { timeout: 180000 })
    await page.getByTestId('model-bodies').locator('[data-testid^="model-body-"]').first().click()
    report.modelReady = true
    await page.getByTestId('ui2-group-model-inspect').locator('.kit-ribbongroup-caption').click({ timeout: 180000 })
    await page.getByRole('menuitem', { name: /^Appearance/ }).click()
    await page.getByRole('combobox', { name: 'Material', exact: true }).waitFor({ timeout: 180000 })
    await page.getByRole('combobox', { name: 'Material', exact: true }).selectOption('copper')
    await page.getByRole('combobox', { name: 'Finish', exact: true }).selectOption('brushed')
    await page.getByLabel('Finish angle', { exact: true }).fill('45')
    await page.getByLabel('Finish angle', { exact: true }).press('Tab')
    await page.waitForTimeout(500)
    await shot('full-suite-part-appearance')
    report.appearance = await page.evaluate(() => {
      const part = window.__camStore.getState().project.geometry.find(g => g.name === 'Plate')
      if (!part || part.material !== 'copper' || part.finish?.finish !== 'brushed' || part.finish?.angle !== 45) throw new Error('Appearance did not persist on the STL part')
      return { id: part.id, name: part.name, material: part.material, finish: part.finish }
    })
    await page.getByTestId('ui2-tab-setup').click()
    await page.waitForTimeout(800)
    await page.evaluate(() => window.__cncViewport.fitAll())
    await settle()
    report.materialIgnoredByDefault = compare(before, await pixels())
    if (report.materialIgnoredByDefault.changedPixels) throw new Error('Appearance changed the default look')
    await toggle('rendered'); await settle()
    report.renderedParts = await page.evaluate(async () => {
      const v = window.__cncViewport, project = window.__camStore.getState().project
      const { partRenderedSurface } = await import('/src/lib/viewport/partAppearance.ts')
      const { RENDERED_METALS } = await import('/src/lib/viewport/renderedMaterials.ts')
      const rows = []
      for (const [id, group] of v.getRenderedPartGroups()) group.traverse(body => {
        const entry = v.renderedDisplay.entries.get(body)
        if (!entry) return
        const expected = partRenderedSurface(project, id)
        if (entry.rendered.material.color.getHex() !== RENDERED_METALS[expected.metal].color) throw new Error('Rendered ignored part material: ' + id)
        rows.push({ id, material: expected.metal, finish: expected.finish, color: entry.rendered.material.color.getHexString() })
      })
      if (!rows.some(r => r.material === 'copper') || new Set(rows.map(r => r.material)).size < 2) throw new Error('Two different part materials were not rendered: ' + JSON.stringify({ rows, geometry:project.geometry.map(g => ({id:g.id,name:g.name,pending:g.pendingModelItemId,model:g.modelItemId,material:g.material,format:g.format})),items:project.modelItems }))
      return rows
    })
    await shot('full-suite-two-materials')
  } else if (lookMenu) {
    // Reuse the retained main framebuffer; never start a second main test run.
    const setupPixels = await pixels()
    report.defaultSha256 = createHash('sha256').update(setupPixels).digest('hex')
    if (arg('--baseline')) {
      report.mainDefaultDiff = compare(readFileSync(arg('--baseline')), setupPixels)
      if (report.mainDefaultDiff.changedPixels) throw new Error('Default differs from retained main baseline')
    }
    await toggle('rendered'); await settle()
    await toggle('shaded-edges'); await settle()
    report.defaultRoundTrip = compare(setupPixels, await pixels())
    if (report.defaultRoundTrip.changedPixels) throw new Error('Default changed after Look round trip: ' + JSON.stringify(report.defaultRoundTrip))
    await page.getByTestId('ui2-tab-toolpath').click()
    await page.getByText('Adaptive Clearing 1', { exact: true }).first().click()
    await choices()
    await page.mouse.move(1660, 118)
    await settle(); await page.waitForTimeout(600)
    const layout = () => page.getByTestId('show-look').evaluate(el => {
      const card = el.closest('.kit-showcard').getBoundingClientRect()
      const buttons = [...el.querySelectorAll('[role="radio"]')].map(b => {
        const r = b.getBoundingClientRect()
        return { label: b.textContent, selected: b.getAttribute('aria-checked'), x: r.x, y: r.y, width: r.width, height: r.height }
      })
      return { cardWidth: card.width, buttons, overflow: el.scrollWidth > el.clientWidth }
    })
    report.toggleOn = await toggle('rendered')
    await shot('full-suite-look-rendered')
    report.renderedLook = await layout()
    if (!report.toggleOn.active || report.renderedLook.buttons[4].selected !== 'true') throw new Error('Rendered Look did not activate')
    report.toggleOff = await toggle('shaded-edges')
    await shot('full-suite-look-edges')
    report.edgesLook = await layout()
    if (report.toggleOff.active || report.edgesLook.buttons[1].selected !== 'true') throw new Error('+ Edges did not exit Rendered')
    if (report.edgesLook.overflow || new Set(report.edgesLook.buttons.map(b => b.y)).size !== 1) throw new Error('Look row does not fit')
  } else {
  const before = await pixels()
  if (arg('--baseline')) {
    report.mainDefaultDiff = compare(readFileSync(arg('--baseline')), before)
    if (report.mainDefaultDiff.changedPixels) throw new Error('Default differs from main: ' + JSON.stringify(report.mainDefaultDiff))
  }
  await shot('full-suite-default')
  const defaultOverlays = await overlays()
  report.toggleOn = await toggle('rendered')
  if (!report.toggleOn.active || report.toggleOn.frames > 1) throw new Error('Rendered toggle missed next frame')
  await shot('full-suite-rendered')
  const renderedOverlays = await overlays()
  report.overlays = { objects: defaultOverlays.length, unchanged: JSON.stringify(defaultOverlays) === JSON.stringify(renderedOverlays) }
  if (!report.overlays.unchanged) throw new Error('Rendered changed overlay visibility or materials')
  report.fullSuiteOrbit = await orbit(software ? 12 : 60)
  report.toggleOff = await toggle('shaded-edges')
  if (report.toggleOff.active || report.toggleOff.frames > 1) throw new Error('Default toggle missed next frame')
  await page.keyboard.press('Escape'); await settle()
  report.defaultRoundTrip = compare(before, await pixels())
  if (report.defaultRoundTrip.changedPixels) throw new Error('Default changed after rendered round trip: ' + JSON.stringify(report.defaultRoundTrip))

  // Enter the production Toolpath workspace and select the saved operation.
  await page.getByTestId('ui2-tab-toolpath').click()
  await page.getByText('Adaptive Clearing 1', { exact: true }).first().click()
  await shot('full-suite-toolpaths-default')
  const toolpathOverlays = await overlays()
  await toggle('rendered')
  await shot('full-suite-toolpaths-rendered')
  report.toolpathOverlays = { objects: toolpathOverlays.length, unchanged: JSON.stringify(toolpathOverlays) === JSON.stringify(await overlays()) }
  if (!report.toolpathOverlays.unchanged) {
    const after = await overlays()
    console.log('Toolpath overlay differences:', JSON.stringify(toolpathOverlays.filter(row => !after.some(r => JSON.stringify(r) === JSON.stringify(row)))))
    console.log('Toolpath replacement overlays:', JSON.stringify(after.filter(row => !toolpathOverlays.some(r => JSON.stringify(r) === JSON.stringify(row)))))
    throw new Error('Rendered changed Toolpath overlay visibility or materials')
  }
  report.toolpathRefinementSamples = await page.evaluate(() => window.__cncViewport.renderedDisplay.refinement?.count)
  await toggle('shaded-edges')
  await page.getByTestId('ui2-tab-setup').click()

  // Tray goes through the application's normal importer and setup authoring.
  await page.evaluate(async () => {
    const s = window.__camStore; s.getState().newProject(); s.getState().setMachineChoiceRequired(false)
    const { importGeometryFile } = await import('/src/lib/import/importGeometryFile.ts')
    const picker = setInterval(() => {
      if (s.getState().importStockChoice) s.getState().resolveImportStockChoice({ kind: 'auto' })
    }, 50)
    try { await importGeometryFile(new File([await (await fetch('/examples/12-tray/Tray.step')).arrayBuffer()], 'Tray.step'), s.getState()) }
    finally { clearInterval(picker) }
    const g = s.getState().project.geometry.find(g => g.loaded && !g.workholding)
    const { newSetupAroundParts } = await import('/src/ui2/setup/setupWorkflow.ts')
    newSetupAroundParts([{ partId: g.id, partKind: 'geometry' }])
  })
  await settle(); await page.waitForTimeout(500)
  await page.evaluate(() => { window.__cncViewport.setCameraView('iso'); window.__cncViewport.fitAll() })
  await shot('tray-default')
  await toggle('rendered')
  const card = await choices()
  await card.getByLabel('Rendered finish').selectOption('brushed')
  await shot('tray-rendered')
  if (!software) report.groundShadow = await page.evaluate(async () => {
    const v = window.__cncViewport, r = v.renderedDisplay, gl = v.renderer.getContext()
    const read = () => {
      v.drawFrame()
      const bytes = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4)
      gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
      return bytes
    }
    const before = read()
    r.receiver.visible = false; r.reset()
    while (r.refinement.count !== 32) await new Promise(requestAnimationFrame)
    const after = read()
    let pixels = 0, maxChannelDifference = 0
    for (let i = 0; i < before.length; i += 4) {
      let changed = false
      for (let c = 0; c < 3; c++) {
        const d = Math.abs(before[i+c] - after[i+c]); changed ||= d > 0
        maxChannelDifference = Math.max(maxChannelDifference, d)
      }
      if (changed) pixels++
    }
    r.receiver.visible = true; r.reset()
    return { pixels, maxChannelDifference }
  })
  if (!software && !report.groundShadow.pixels) throw new Error('No part shadow reaches the ground receiver')
  // Real camera zoom, no image crop or post-processing. Show the cutting marks
  // at a useful inspection scale with the same stock and origin overlays.
  await page.evaluate(() => {
    const v = window.__cncViewport
    v.camera.zoom *= 4; v.camera.updateProjectionMatrix(); v.requestRender()
    v.setRenderedSurface('*', { finish: 'machined', size: 2 })
  })
  await shot('tray-machined-closeup')
  await page.evaluate(() => window.__cncViewport.setRenderedSurface('*', { finish: 'coarse' }))
  await shot('tray-coarse-closeup')
  await page.evaluate(() => {
    const v = window.__cncViewport
    v.camera.zoom /= 4; v.camera.updateProjectionMatrix(); v.requestRender()
    v.setRenderedSurface('*', { finish: 'brushed', size: 1 })
  })
  await settle()
  const programCount = await page.evaluate(() => window.__cncViewport.renderer.info.programs.length)
  const refinement = await page.evaluate(async () => {
    const v = window.__cncViewport, r = v.renderedDisplay
    r.reset(); const start = performance.now()
    while (!r.software && r.refinement?.count !== 32) await new Promise(requestAnimationFrame)
    return { samples: r.refinement?.count ?? 0, wallMs: performance.now() - start, software: r.software }
  })
  report.trayRefinement = refinement
  if (!software) report.refinementInput = await page.evaluate(async () => {
    const v = window.__cncViewport, r = v.renderedDisplay, renderer = v.renderer
    r.reset()
    const until = performance.now() + 5000
    while ((r.refinement?.count ?? 0) === 0 && performance.now() < until) await new Promise(requestAnimationFrame)
    if (!r.refinement || r.refinement.count === 32) throw new Error('Did not intercept an active refinement')
    const samplesBefore = r.refinement.count
    return new Promise((resolve, reject) => {
      const original = renderer.render, start = performance.now()
      const timeout = setTimeout(() => { renderer.render = original; reject(new Error('Input did not return to raster')) }, 5000)
      renderer.render = function(scene, camera) {
        const result = original.call(this, scene, camera)
        if (scene === v.scene && this.getRenderTarget() === null) {
          renderer.render = original; clearTimeout(timeout)
          const gl = renderer.getContext(), px = new Uint8Array(4)
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
          const samplesAtNextDraw = r.refinement.count
          if (samplesAtNextDraw !== 0) reject(new Error('Input drew an accumulated frame'))
          else resolve({ samplesBefore, samplesAtNextDraw, completedFrameMs: performance.now() - start })
        }
        return result
      }
      renderer.domElement.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 900, clientY: 400 }))
    })
  })
  if (report.refinementInput?.completedFrameMs > 50) throw new Error('Refinement queued more than 50 ms ahead of input')
  report.trayOrbit = await orbit(software ? 12 : 60)
  const finishChanges = await page.evaluate(async () => {
    const v = window.__cncViewport, gl = v.renderer.getContext(), px = new Uint8Array(4), times = []
    for (const finish of ['smooth', 'machined', 'brushed', 'fine', 'coarse', 'cast', 'anodized', 'painted']) {
      await new Promise(requestAnimationFrame)
      const t = performance.now(); v.setRenderedSurface('*', { finish }); v.drawFrame()
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
      times.push({ finish, ms: performance.now() - t })
    }
    return { times, programs: v.renderer.info.programs.length }
  })
  report.finishChanges = { ...finishChanges, programsBefore: programCount }
  if (finishChanges.programs !== programCount) throw new Error('Finish switch compiled another program')
  if (software && refinement.samples !== 0) throw new Error('Software renderer refined')
  if (software) {
    await page.evaluate(() => window.__cncViewport.setRenderedSurface('*', { finish: 'smooth' }))
    report.softwarePlainMetal = await orbit(12)
    await page.evaluate(() => window.__cncViewport.setRenderedSurface('*', { finish: 'brushed' }))
    report.softwareBrushedMetal = await orbit(12)
  }
  }
  if (partAppearance && report.modelReady) {
    // React's development StrictMode abandons its first mount. Keep that exact
    // diagnostic visible, but judge recovery by the ready production runtime.
    report.recoveredDevDiagnostics = errors.filter(e => e.includes('initialization failed (attempt 1 of 3)')
      && e.includes('The geometry client was closed.') && e.includes('doubleInvokeEffectsOnFiber'))
    for (const recovered of report.recoveredDevDiagnostics) errors.splice(errors.indexOf(recovered), 1)
  }
  report.errors = errors
  writeFileSync(path.join(out, 'results.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report, null, 2))
  if (errors.length) throw new Error('Browser errors: ' + errors.join('\n'))
} finally { await browser.close() }
