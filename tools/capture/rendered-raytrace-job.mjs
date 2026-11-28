// P2-19 / #1906: measure the production New UI; no rendering behavior is replaced.
// node tools/capture/rendered-raytrace-job.mjs [output-directory]
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { withViteCaptureServer, dismissMachineModal, captureProvenancedScreenshot, persistCaptureProvenance } from './lib/harness.mjs'

const out = path.resolve(process.argv[2] || 'docs/planning/evidence/p2-19-raytrace-job')
mkdirSync(out, { recursive: true })
const facts = {
  source: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  host: execFileSync('uname', ['-sm'], { encoding: 'utf8' }).trim(),
  viewport: { width: 1680, height: 979, deviceScaleFactor: 1 },
  args: ['--enable-gpu', '--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'],
  console: [], errors: [], views: {},
}
const shots = {}
await withViteCaptureServer({ port: 5219, warm: false, watch: false, timeoutMs: 300000 }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: facts.args, executablePath: process.env.PW_CHROMIUM || undefined })
  facts.browser = browser.version()
  const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
  page.setDefaultTimeout(120000)
  let phase = 'open'
  page.on('console', m => {
    if (m.text().startsWith('Rendered:')) {
      facts.console.push({ phase, line: m.text() }); console.log(phase, m.text())
    }
    if (m.type() === 'error') facts.errors.push({ phase, kind: 'console', text: m.text() })
  })
  page.on('pageerror', e => facts.errors.push({ phase, kind: 'page', text: e.stack }))
  try {
    await page.goto(new URL('?newui=1', baseUrl).href, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.__camStore)
    // Install observation before opening the sample; use the same module Vite serves to the app.
    await page.evaluate(async () => {
      const { RenderedDisplay } = await import('/src/lib/viewport/renderedDisplay.ts')
      const displays = []
      const probe = window.__rayJob = { displays, run: null, frame: 0, lastFrame: performance.now() }
      const cameraKey = d => [...d.camera.position.toArray(), ...d.camera.quaternion.toArray()].join(',')
      probe.current = () => displays.find(d => !d.disposed && d.active && d.renderer.domElement === (probe.view === 'design'
        ? document.querySelector('[data-testid="solids-workbench-canvas"]')
        : window.__cncViewport?.renderer.domElement))
      const draw = RenderedDisplay.prototype.render
      RenderedDisplay.prototype.render = function (...args) {
        if (!displays.includes(this)) displays.push(this)
        const result = draw.apply(this, args)
        const r = probe.run
        if (r && this === probe.current()) {
          const now = performance.now()
          r.draws++
          if (this.trace?.showing && r.firstPictureMs === null) r.firstPictureMs = now - r.start
          if (r.pending) {
            const p = r.pending
            p.drawsUntilChanged++
            if (cameraKey(this) !== p.cameraBefore) {
              r.inputs.push({ latencyMs: now - p.at, framesUntilChanged: probe.frame - p.frame, drawsUntilChanged: p.drawsUntilChanged })
              r.pending = null
            }
          }
        }
        return result
      }
      const tick = now => {
        probe.frame++
        const r = probe.run
        if (r) r.longestFrameGapMs = Math.max(r.longestFrameGapMs, now - probe.lastFrame)
        probe.lastFrame = now
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
      window.addEventListener('pointermove', e => {
        const r = probe.run, d = probe.current()
        if (r?.orbit && d && e.buttons === 4 && e.shiftKey && !r.pending) {
          r.pending = { at: performance.now(), frame: probe.frame, cameraBefore: cameraKey(d), drawsUntilChanged: 0 }
        }
      }, true)
      probe.start = () => {
        const now = performance.now()
        probe.lastFrame = now
        probe.run = { start: now, firstPictureMs: null, longestFrameGapMs: 0, draws: 0, orbit: false, inputs: [], pending: null }
      }
    })
    await dismissMachineModal(page)
    console.log('Opening Full Suite sample')
    await page.getByTestId('ui2-start-examples').getByRole('button', { name: /Full Suite/ }).click()
    await page.waitForFunction(() => window.__camStore.getState().project?.name === 'Full Suite')
    await page.waitForSelector('[data-testid="project-open-indicator"]', { state: 'detached', timeout: 300000 })
    await dismissMachineModal(page)
    facts.project = await page.evaluate(() => {
      const s = window.__camStore.getState()
      return { name: s.project.name, modelItems: s.project.modelItems.map(x => ({ id: x.id, name: x.name })), setups: s.project.setups.map(x => ({ id: x.id, name: x.name })), navPreset: s.appSettings.navPreset }
    })
    const setting = async on => {
      await page.evaluate(async () => (await import('/src/ui2/settings/openSettings.ts')).openSettings('performance'))
      const toggle = page.getByTestId('settings2-ray-trace')
      await toggle.waitFor()
      if ((await toggle.locator('input').isChecked()) !== on) await toggle.click()
      await page.getByTestId('settings2-window').getByRole('button', { name: 'Done', exact: true }).click()
      await page.mouse.move(5, 500)
      const actual = await page.evaluate(async () => (await import('/src/lib/viewport/renderedPreferences.ts')).getRayTraceEnabled())
      if (actual !== on) throw new Error('Settings switch did not apply')
    }
    for (const view of ['design', 'setup']) {
      phase = `${view}-off`
      await setting(false)
      console.log('Opening', view)
      await page.evaluate(view => { window.__rayJob.view = view }, view)
      await page.getByTestId(`ui2-tab-${view}`).click()
      if (view === 'design') {
        await page.evaluate(async () => {
          const s = window.__camStore.getState()
          await s.openModelItem(s.project.modelItems[0].id)
        })
        await page.getByTestId('solids-workbench-canvas').waitFor()
        await page.waitForFunction(() => !!window.__solidsWorkbenchHooks?.client && window.__solidsWorkbenchHooks.getExportBodies().some(b => b.visible))
        await page.getByTestId('ui2-vtool-model-iso').click()
        await page.getByTestId('ui2-vtool-model-fit').click()
      } else {
        await page.evaluate(() => {
          const s = window.__camStore.getState()
          s.setActiveSetup(s.project.setups[0].id)
          s.setActiveOperation(null)
          s.setSelectedGeometry(null)
        })
        await page.evaluate(() => { window.__cncViewport.setCameraView('iso'); window.__cncViewport.fitAll() })
      }
      const card = page.getByTestId(view === 'design' ? 'ui2-model-showcard' : 'ui2-showcard').first()
      if (await card.getAttribute('data-open') !== 'true') await card.locator('.kit-showcard-header').click()
      await card.getByRole('radio', { name: 'Rendered', exact: true }).click()
      await page.waitForFunction(() => !!window.__rayJob.current())
      await page.mouse.move(5, 500)
      await page.waitForTimeout(3000)
      if (!facts.gpu) facts.gpu = await page.evaluate(() => {
        const d = window.__rayJob.current(), gl = d.renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info')
        return { renderer: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL), software: d.software, dpr: devicePixelRatio }
      })
      const shoot = async name => {
        shots[name] = await captureProvenancedScreenshot({ page, outputPath: path.join(out, `${name}.png`), provenance: async () => page.evaluate(() => !!window.__rayJob.current()?.active), screenshotOptions: { scale: 'css' } })
      }
      await shoot(`${view}-off`)
      phase = `${view}-on`
      // Choose Rendered after enabling, matching the JOB's Settings -> Show order.
      await card.getByRole('radio', { name: 'Shaded', exact: true }).click()
      await setting(true)
      await page.evaluate(() => window.__rayJob.start())
      await card.getByRole('radio', { name: 'Rendered', exact: true }).click()
      await page.mouse.move(5, 500)
      await page.waitForTimeout(30000)
      facts.views[view] = await page.evaluate(() => {
        const p = window.__rayJob, d = p.current(), r = p.run
        return { stillElapsedMs: performance.now() - r.start, firstPictureMs: r.firstPictureMs, longestStillFrameGapMs: r.longestFrameGapMs, draws: r.draws, trace: d.rayTraceState ?? null, showing: d.trace?.showing ?? false,
          selectedSetupId: window.__camStore.getState().project.activeSetupId }
      })
      await shoot(`${view}-on-30s`)
      phase = `${view}-orbit`
      const canvas = view === 'design' ? page.getByTestId('solids-workbench-canvas') : page.locator('canvas').filter({ visible: true }).first()
      const box = await canvas.boundingBox()
      const x = box.x + box.width * 0.45, y = box.y + box.height * 0.55
      // If 30 seconds finished the trace, a short real orbit starts another one.
      // The shipped preset maps Shift+middle to orbit; this avoids opening a part menu.
      await page.keyboard.down('Shift')
      await page.mouse.move(x - 20, y - 10)
      await page.mouse.down({ button: 'middle' })
      await page.mouse.move(x, y, { steps: 3 })
      await page.mouse.up({ button: 'middle' })
      await page.keyboard.up('Shift')
      let tracing = false
      try {
        await page.waitForFunction(() => {
          const t = window.__rayJob.current()?.rayTraceState
          return t?.state === 'off' || (t?.state === 'tracing' && t.samples > 0 && t.samples < 256)
        }, null, { timeout: 30000 })
        tracing = await page.evaluate(() => window.__rayJob.current()?.rayTraceState?.state === 'tracing')
      } catch { /* report unavailable rather than claiming a trace-time input */ }
      facts.views[view].orbitDuringTracing = tracing
      await page.evaluate(() => { const p = window.__rayJob; p.run.orbit = true; p.run.longestFrameGapMs = 0; p.lastFrame = performance.now() })
      await page.keyboard.down('Shift')
      await page.mouse.move(x, y)
      await page.mouse.down({ button: 'middle' })
      await page.mouse.move(x + 100, y + 45, { steps: 12 })
      await page.mouse.up({ button: 'middle' })
      await page.keyboard.up('Shift')
      await page.waitForTimeout(500)
      facts.views[view].orbit = await page.evaluate(() => {
        const p = window.__rayJob, r = p.run
        return { inputs: r.inputs, unanswered: !!r.pending, longestFrameGapMs: r.longestFrameGapMs, trace: p.current().rayTraceState ?? null }
      })
      await page.evaluate(() => { window.__rayJob.run = null })
      console.log(view, JSON.stringify(facts.views[view]))
    }
    persistCaptureProvenance({ provenancePath: path.join(out, 'provenance.json'), shots })
  } catch (e) {
    facts.failure = e.stack
    console.error(e)
    process.exitCode = 1
  } finally {
    writeFileSync(path.join(out, 'facts.json'), JSON.stringify(facts, null, 2) + '\n')
    await browser.close()
  }
})
