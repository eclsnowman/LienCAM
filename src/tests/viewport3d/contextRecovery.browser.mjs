import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { withViteCaptureServer, captureProvenancedScreenshot } from '../../../tools/capture/lib/provenance.mjs'
import { CHROMIUM_CAPTURE_ARGS, closeHomeWindow, dismissMachineModal } from '../../../tools/capture/lib/harness.mjs'
import { createServer } from 'node:net'
const unusedCapturePort = () => new Promise(resolve => {
  const probe = createServer()
  probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)) })
})

const out = path.resolve(process.env.P11_4_OUT ?? '.test-scratch/p11-4/browser')
mkdirSync(out, { recursive: true })
const results = []
await withViteCaptureServer({ port: await unusedCapturePort(), timeoutMs: 180000, warm: false }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS,
    ...((process.env.PW_CHROMIUM || existsSync('/usr/bin/google-chrome')) ? { executablePath: process.env.PW_CHROMIUM || '/usr/bin/google-chrome' } : {}) })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  try {
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
    // Count actual WebGL draws, including offscreen thumbnails, without changing app rendering.
    await page.addInitScript(() => {
      window.contextProbe = []
      const original = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (...args) {
        const gl = original.apply(this, args)
        if (gl && args[0].startsWith('webgl') && !window.contextProbe.some(p => p.gl === gl)) {
          const probe = { canvas: this, gl, draws: 0 }
          window.contextProbe.push(probe)
          for (const method of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
            const draw = gl[method].bind(gl)
            gl[method] = (...params) => { ++probe.draws; return draw(...params) }
          }
        }
        return gl
      }
    })
    await page.goto(baseUrl)
    await page.getByTestId('ui2-new-project').waitFor({ timeout: 120000 })
    await closeHomeWindow(page)
    await page.getByTestId('ui2-tab-design').click()
    const chooser = page.waitForEvent('filechooser')
    await page.getByTestId('design-home-import').click()
    await (await chooser).setFiles(path.resolve('examples/01-fixture-plate/fixture-plate.stl'))
    await dismissMachineModal(page)
    await page.waitForFunction(() => window.__camStore.getState().project.geometry.length > 0)
    await page.waitForTimeout(1500)


    const state = () => page.evaluate(() => ({
      project: JSON.stringify(window.__camStore.getState().project),
      selection: JSON.stringify(window.__camStore.getState().viewer),
      modal: window.__camStore.getState().activeModal,
      modelSelection: [...document.querySelectorAll('[data-testid^="model-body-"]')].map(e => [e.getAttribute('data-testid'), e.className, e.getAttribute('aria-selected')]),
    }))
    async function recover(label, locator, suspend, resume) {
      const canvas = await locator.elementHandle()
      assert.ok(canvas, `${label}: canvas missing`)
      await canvas.evaluate((c, label) => { c.dataset.recoveryProbe = label }, label)
      const identity = await canvas.evaluateHandle(c => c)
      const before = await canvas.isVisible() ? await canvas.screenshot() : null
      await suspend?.()
      const beforeState = await state()
      const count = await canvas.evaluate(async canvas => {
        const probe = window.contextProbe.find(p => p.canvas === canvas)
        const ext = probe.gl.getExtension('WEBGL_lose_context')
        if (!ext) throw Error('WEBGL_lose_context unavailable')
        await new Promise(resolve => { canvas.addEventListener('webglcontextlost', resolve, { once: true }); ext.loseContext() })
        await new Promise(resolve => setTimeout(resolve, 100))
        const draws = probe.draws
        if (!probe.gl.isContextLost()) throw Error('context was not lost')
        await new Promise(resolve => { canvas.addEventListener('webglcontextrestored', resolve, { once: true }); ext.restoreContext() })
        return draws
      })
      assert.deepEqual(await state(), beforeState, `${label}: session changed during loss`)
      await resume?.()
      try {
        await page.waitForFunction(({ label, count }) => window.contextProbe.find(p => p.canvas.dataset.recoveryProbe === label)?.draws > count,
          { label, count }, { timeout: 15000 })
      } catch { throw Error(`${label}: no GPU draws after context restoration`) }
      await page.waitForTimeout(500)
      let meanDifference = null
      if (before !== null) {
        const after = await canvas.screenshot()
        const a = await sharp(before).removeAlpha().raw().toBuffer()
        const b = await sharp(after).removeAlpha().raw().toBuffer()
        assert.equal(b.length, a.length)
        meanDifference = a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length
        if (meanDifference >= 3) {
          writeFileSync(path.join(out, `${label}-before.png`), before)
          writeFileSync(path.join(out, `${label}-after.png`), after)
        }
        assert.ok(meanDifference < 3, `${label}: restored picture differs by ${meanDifference.toFixed(3)}/255`)
      }
      if (!resume) assert.deepEqual(await state(), beforeState, `${label}: session changed`)
      assert.ok(await page.locator(`[data-recovery-probe="${label}"]`).evaluate((c, original) => c === original, identity), `${label}: canvas was replaced`)
      await identity.dispose()
      const draws = await canvas.evaluate(c => window.contextProbe.find(p => p.canvas === c).draws)
      assert.ok(draws > count, `${label}: no GPU draws after restoration`)
      results.push({ label, drawsAfterRestore: draws - count, meanPixelDifference: meanDifference })
      console.log('RECOVERED', results.at(-1))
    }
    async function views(prefix) {
      const canvases = page.locator('canvas')
      const count = await canvases.count()
      assert.ok(count >= 1, `${prefix}: main view must be mounted`)
      let checked = 0
      for (let i = 0; i < count; i++) {
        const canvas = canvases.nth(i)
        // Retained, suspended workspaces repaint on re-entry, not in the background.
        if (!await canvas.isVisible() && !await canvas.evaluate(c => c.classList.contains('view-cube-canvas'))) continue
        await recover(`${prefix}-${i}`, canvas)
        ++checked
      }
      assert.ok(checked > 0, `${prefix}: no active WebGL views checked`)
    }
    await page.getByTestId('ui2-tab-toolpath').click()
    await page.waitForTimeout(1500)
    await page.evaluate(() => window.__cncViewport.setCameraView('iso'))
    await page.waitForTimeout(1000)
    await views('cam')
    await page.evaluate(async () => { (await import('/src/lib/viewport/renderedPreferences.ts')).setRenderedEnabled(true) })
    await page.waitForTimeout(1000)
    await views('cam-rendered')
    await page.getByTestId('ui2-tab-design').click()
    await page.waitForFunction(() => window.contextProbe.some(p => !p.canvas.isConnected && p.canvas.width === 300 && p.draws > 0 && !p.gl.isContextLost()))
    // The imported STL is opened by its shipping Design card.
    const card = page.locator('[data-testid^="design-home-part-"]').first()
    await card.dblclick()
    await page.waitForTimeout(2000)
    await page.locator('[data-testid="part-workspace-host"][data-active="true"] canvas').first().waitFor({ state: 'visible' })
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="model-body-"]:not([data-testid*="-visible-"]):not([data-testid*="-more-"])').length > 0)
    await page.waitForTimeout(500)
    const shot = async name => {
      if (process.env.P11_4_CAPTURE) return captureProvenancedScreenshot({ page, target: page, outputPath: path.join(out, name), repoRoot: process.cwd(),
        provenance: async () => await page.getByTestId('ui2-shell').count() === 1 })
    }
    const shots = {}
    shots.before = await shot('before-loss.png')
    await views('design-rendered')
    shots.after = await shot('after-restoration.png')
    if (process.env.P11_4_CAPTURE) writeFileSync(path.join(out, 'provenance.json'), JSON.stringify(shots, null, 2) + '\n')

    // Visibility restoration also wakes the on-demand scene without an input gesture.
    const designCanvas = page.locator('canvas:visible').first()
    const frames = await designCanvas.evaluate(c => window.contextProbe.find(p => p.canvas === c).draws)
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await page.waitForFunction(count => window.contextProbe.some(p => p.canvas.dataset.recoveryProbe?.startsWith('design-rendered') && p.draws > count), frames)

    // CAM remains mounted and suspended behind Design; its same canvas wakes on re-entry.
    await recover('cam-suspended', page.locator('[data-recovery-probe="cam-rendered-0"]'), undefined,
      async () => { await page.getByTestId('ui2-tab-toolpath').click(); await page.waitForTimeout(500) })
    await page.getByTestId('ui2-tab-control').click()
    // Control is lazy-loaded: wait for its chunk and canvas to mount, not a fixed sleep.
    await page.getByTestId('control-workspace-loading').waitFor({ state: 'detached', timeout: 60000 })
    await page.locator('[data-testid="control-workspace-host"][data-active="true"] canvas').first().waitFor({ state: 'visible', timeout: 60000 })
    await page.waitForTimeout(500)
    await views('control')
    await page.evaluate(async () => {
      const { useMachineControl } = await import('/src/store/machineControlStore.ts')
      const { buildSurfaceMeshPoints } = await import('/src/lib/machine/zSurfaceMesh.ts')
      const bounds = { minX: 0, minY: 0, maxX: 20, maxY: 20 }
      useMachineControl.setState({ surfaceMesh: { bounds, cutBounds: bounds, pointsX: 3, pointsY: 3, fadeMm: 0, referenceMachineZ: 0,
        samples: buildSurfaceMeshPoints(bounds, 3, 3).map((p, i) => ({ ...p, machineZ: i * 0.01 })), sourceFingerprint: 'display-only', sourceName: 'display-only', workOffset: 'G54', probedAt: 1, active: false } })
      window.__camStore.getState().openModal('mesh-viewer')
    })
    const meshCanvas = page.getByTestId('mesh-viewer-modal').locator('canvas')
    await meshCanvas.waitFor()
    await page.waitForTimeout(700)
    await recover('mesh-viewer', meshCanvas)
    await page.keyboard.press('Escape')

    // A thumbnail requested while the offscreen context is lost waits for recovery.
    const thumbnail = await page.evaluate(async () => {
      const { partThumbnail } = await import('/src/ui2/model/partThumbnail.ts')
      const p = window.contextProbe.find(p => !p.canvas.isConnected && p.canvas.width === 300 && p.draws > 0 && !p.gl.isContextLost())
      const before = p.canvas.toDataURL()
      const ext = p.gl.getExtension('WEBGL_lose_context')
      await new Promise(resolve => { p.canvas.addEventListener('webglcontextlost', resolve, { once: true }); ext.loseContext() })
      const picture = partThumbnail('context-recovery', window.__camStore.getState().project.geometry)
      let finished = false
      void picture.then(() => { finished = true })
      await new Promise(resolve => setTimeout(resolve, 100))
      const waited = !finished
      await new Promise(resolve => { p.canvas.addEventListener('webglcontextrestored', resolve, { once: true }); ext.restoreContext() })
      const after = await picture
      return { before, after, waited }
    })
    assert.ok(thumbnail.waited, 'thumbnail cached a picture while its context was lost')
    assert.equal(thumbnail.after, thumbnail.before, 'thumbnail picture changed')
    results.push({ label: 'thumbnail', waitedForRestoration: true, identicalPicture: true })
    assert.deepEqual(errors, [])
  } catch (error) {
    await page.screenshot({ path: path.join(out, 'failure.png') }).catch(() => {})
    console.log('FAILURE STATE', await page.evaluate(() => ({ workspace: window.__camStore.getState().workspace,
      canvases: [...document.querySelectorAll('canvas')].map(c => ({ label: c.dataset.recoveryProbe, class: c.className, width: c.getBoundingClientRect().width })) })))
    throw error
  } finally {
    writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2) + '\n')
    await browser.close()
  }
})
