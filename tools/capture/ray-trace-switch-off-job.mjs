// P2-30: how long the app is held when the Experimental ray-traced Rendered
// look is switched off (and on/off/on), on this computer's real graphics card.
// Drives the real New UI: Full Suite sample, Design view, Rendered, then the
// real Settings > Performance switch. Nothing in the app is replaced; the page
// only records times.
//
// node tools/capture/ray-trace-switch-off-job.mjs [outDir] [--root <checkout>] [--headed]
//   --root   run another checkout's app (e.g. a main worktree for "before"); default this one
//   --headed a visible browser window (closest to the real app on Windows)
// Writes <outDir>/facts.json, rendered-off.png, rendered-on-traced.png.
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { withViteCaptureServer, dismissMachineModal } from './lib/harness.mjs'

const argv = process.argv.slice(2)
const flag = name => { const i = argv.indexOf(name); if (i < 0) return undefined; const v = argv[i + 1]; argv.splice(i, 2); return v }
const root = path.resolve(flag('--root') ?? process.cwd())
const headed = argv.includes('--headed'); if (headed) argv.splice(argv.indexOf('--headed'), 1)
const out = path.resolve(argv[0] || 'tools/capture/out/ray-trace-switch-off')
mkdirSync(out, { recursive: true })

const gpuArgs = process.platform === 'win32'
  ? ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist']
  : ['--enable-gpu', '--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist']
const facts = {
  root,
  source: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  host: `${os.platform()} ${os.arch()} ${os.hostname()}`,
  headed, args: gpuArgs, viewport: { width: 1680, height: 979, deviceScaleFactor: 1 },
  console: [], errors: [], switches: [],
}

await withViteCaptureServer({ port: 5231, repoRoot: root, warm: false, watch: false, timeoutMs: 300000 }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: !headed, args: gpuArgs, executablePath: process.env.PW_CHROMIUM || undefined })
  facts.browser = browser.version()
  const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
  page.setDefaultTimeout(120000)
  let phase = 'open'
  page.on('console', m => {
    if (m.text().startsWith('Rendered:')) { facts.console.push({ phase, at: Date.now(), line: m.text() }); console.log(phase, m.text()) }
    if (m.type() === 'error') facts.errors.push({ phase, text: m.text() })
  })
  page.on('pageerror', e => facts.errors.push({ phase, text: String(e.stack || e) }))
  try {
    await page.goto(new URL('?newui=1', baseUrl).href, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.__camStore)
    await page.evaluate(async () => {
      const { RenderedDisplay } = await import('/src/lib/viewport/renderedDisplay.ts')
      const probe = window.__switchJob = { displays: [], frames: [], last: performance.now() }
      const render = RenderedDisplay.prototype.render
      RenderedDisplay.prototype.render = function (...args) {
        if (!probe.displays.includes(this)) probe.displays.push(this)
        return render.apply(this, args)
      }
      probe.current = () => probe.displays.find(d => !d.disposed && d.active && d.renderer.domElement === document.querySelector('[data-testid="solids-workbench-canvas"]'))
      const tick = now => { probe.frames.push(now - probe.last); if (probe.frames.length > 20000) probe.frames.shift(); probe.last = now; requestAnimationFrame(tick) }
      requestAnimationFrame(tick)
      // A switch click: when the click arrived, when the handler returned, when the next frame painted.
      document.addEventListener('pointerdown', e => {
        if (!e.target.closest?.('[data-testid="settings2-ray-trace"]')) return
        const s = { downAt: performance.now(), frameGaps: [] }
        probe.switchRun = s
        probe.frames.length = 0
      }, true)
      document.addEventListener('click', e => {
        const s = probe.switchRun
        if (!s || !e.target.closest?.('[data-testid="settings2-ray-trace"]')) return
        s.clickAt = performance.now()
        queueMicrotask(() => { s.handlerDoneAt = performance.now() })
        requestAnimationFrame(() => requestAnimationFrame(t => { s.secondFrameAt = t }))
      }, false)
    })
    await dismissMachineModal(page)
    await page.getByTestId('ui2-start-examples').getByRole('button', { name: /Full Suite/ }).click()
    await page.waitForFunction(() => window.__camStore.getState().project?.name === 'Full Suite')
    await page.waitForSelector('[data-testid="project-open-indicator"]', { state: 'detached', timeout: 300000 })
    await dismissMachineModal(page)
    await page.getByTestId('ui2-tab-design').click()
    await page.evaluate(async () => { const s = window.__camStore.getState(); await s.openModelItem(s.project.modelItems[0].id) })
    await page.getByTestId('solids-workbench-canvas').waitFor()
    await page.waitForFunction(() => !!window.__solidsWorkbenchHooks?.client && window.__solidsWorkbenchHooks.getExportBodies().some(b => b.visible))
    await page.getByTestId('ui2-vtool-model-iso').click()
    await page.getByTestId('ui2-vtool-model-fit').click()

    const openSettings = async () => {
      await page.evaluate(async () => (await import('/src/ui2/settings/openSettings.ts')).openSettings('performance'))
      await page.getByTestId('settings2-ray-trace').waitFor()
    }
    const closeSettings = async () => {
      await page.getByTestId('settings2-window').getByRole('button', { name: 'Done', exact: true }).click()
      await page.mouse.move(5, 500)
    }
    const isOn = () => page.evaluate(async () => (await import('/src/lib/viewport/renderedPreferences.ts')).getRayTraceEnabled())
    const trace = () => page.evaluate(() => window.__switchJob.current()?.rayTraceState ?? null)
    /** Click the real switch and time it, in the page and from outside. */
    const flip = async (to, label) => {
      phase = label
      await openSettings()
      const toggle = page.getByTestId('settings2-ray-trace')
      if ((await toggle.locator('input').isChecked()) === to) throw new Error(`switch already ${to}`)
      const traceBefore = await trace()
      const wallStart = Date.now()
      await toggle.click()
      // Outside view: until the page answers a trivial question again.
      await page.evaluate(() => 1)
      const wallAnswerMs = Date.now() - wallStart
      await page.waitForTimeout(3000)
      const s = await page.evaluate(() => {
        const p = window.__switchJob, r = p.switchRun ?? {}
        return {
          clickToHandlerMs: r.handlerDoneAt - r.downAt,
          clickToSecondPaintMs: r.secondFrameAt - r.downAt,
          longestFrameGapNext3sMs: Math.max(0, ...p.frames),
        }
      })
      const row = { label, to, traceBefore, wallAnswerMs, ...s, switchNow: await isOn(), traceAfter: await trace() }
      facts.switches.push(row)
      console.log(JSON.stringify(row))
      await closeSettings()
      return row
    }
    const card = page.getByTestId('ui2-model-showcard').first()
    if (await card.getAttribute('data-open') !== 'true') await card.locator('.kit-showcard-header').click()
    await card.getByRole('radio', { name: 'Rendered', exact: true }).click()
    await page.waitForFunction(() => !!window.__switchJob.current())
    await page.mouse.move(5, 500)
    await page.waitForTimeout(4000)
    facts.gpu = await page.evaluate(() => {
      const d = window.__switchJob.current(), gl = d.renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info')
      return { renderer: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL), software: d.software, parallelCompile: !!gl.getExtension('KHR_parallel_shader_compile'), webgpu: 'gpu' in navigator }
    })
    console.log('GPU', JSON.stringify(facts.gpu))
    await page.screenshot({ path: path.join(out, 'rendered-off.png') })
    if (await isOn()) throw new Error('ray tracing was already on at start')

    /** Switch on, wait while it traces (or until it says why not). */
    const runOn = async (label, waitMs) => {
      await flip(true, label)
      const t0 = Date.now()
      await page.waitForFunction(() => {
        const t = window.__switchJob.current()?.rayTraceState
        return t && (t.state === 'off' || t.state === 'done')
      }, null, { timeout: waitMs, polling: 500 }).catch(() => {})
      const t = await trace()
      // The longest the app was frozen while it loaded, compiled and traced (P2-30: 33.6 s first tile).
      const longestFrozenMs = await page.evaluate(() => Math.max(0, ...window.__switchJob.frames))
      facts[`${label}Trace`] = { ...t, waitedMs: Date.now() - t0, longestFrozenMs }
      return t
    }
    // 1) on, wait up to 3 minutes for the finished picture, screenshot it.
    await runOn('on-1', 180000)
    await page.screenshot({ path: path.join(out, 'rendered-on-traced.png') })
    // 2) orbit a little so it is tracing again, then switch OFF mid-trace (the reported hang).
    const box = await page.getByTestId('solids-workbench-canvas').boundingBox()
    const x = box.x + box.width * 0.45, y = box.y + box.height * 0.55
    await page.keyboard.down('Shift'); await page.mouse.move(x, y); await page.mouse.down({ button: 'middle' })
    await page.mouse.move(x + 30, y + 10, { steps: 4 }); await page.mouse.up({ button: 'middle' }); await page.keyboard.up('Shift')
    await page.mouse.move(5, 500)
    await page.waitForTimeout(4000)
    await flip(false, 'off-mid-trace')
    // 3) on again for 6 s, off, on again: no hang on on/off/on.
    await flip(true, 'on-2')
    await page.waitForTimeout(6000)
    await flip(false, 'off-2')
    await runOn('on-3', 60000)
    await flip(false, 'off-3')
    facts.worstOffMs = Math.max(...facts.switches.filter(s => !s.to).map(s => Math.max(s.clickToSecondPaintMs || 0, s.wallAnswerMs || 0)))
    facts.worstAnyMs = Math.max(...facts.switches.map(s => Math.max(s.clickToSecondPaintMs || 0, s.wallAnswerMs || 0)))
    facts.worstFrozenWhileOnMs = Math.max(facts['on-1Trace']?.longestFrozenMs ?? 0, facts['on-3Trace']?.longestFrozenMs ?? 0)
    console.log('RESULT worst switch-off', facts.worstOffMs.toFixed(0), 'ms; worst any switch', facts.worstAnyMs.toFixed(0), 'ms; longest freeze while on', facts.worstFrozenWhileOnMs.toFixed(0), 'ms')
  } catch (e) {
    facts.failure = String(e.stack || e)
    console.error(e)
    process.exitCode = 1
  } finally {
    writeFileSync(path.join(out, 'facts.json'), JSON.stringify(facts, null, 2) + '\n')
    await browser.close()
  }
})
