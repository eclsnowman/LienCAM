// LATER-13 mock-up (design only, no product change): what the deviation colours would look like on the
// simulated stock while it plays. At each operation's end in Simulate it runs the EXISTING check
// (finalStockPlan + sampleFinalStock + loadDeviationTarget + compareDeviation + createDeviationOverlay)
// over the operations played so far, and lays that overlay on the live scene. Same classes, same colours.
// Usage: node tools/capture/later13-live-deviation-mockup.mjs [project] [outDir]
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const project = process.argv[2] || 'examples/06-knob-handwheel/knob-handwheel.camproject'
const out = path.resolve(process.argv[3] || '.test-scratch/later13')
fs.mkdirSync(out, { recursive: true })

await withViteCaptureServer({ port: 5213, repoRoot: process.cwd(), timeoutMs: 300000 }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
  try {
    const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
    page.on('pageerror', e => console.error('pageerror', e.message))
    await page.addInitScript(() => localStorage.setItem('liencam.ui2.theme', 'dark'))
    await page.goto(new URL('?newui=1', baseUrl).href, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
    await dismissMachineModal(page)
    await closeHomeWindow(page)
    await page.evaluate(async text => { await window.__camStore.getState().loadProjectFromFile(text) }, fs.readFileSync(project, 'utf8'))
    await page.getByTestId('ui2-view').waitFor({ timeout: 120000 })
    await page.getByTestId('ui2-tab-toolpath').click()
    await page.evaluate(() => {
      const s = window.__camStore.getState()
      const setup = s.project.setups.find(x => x.operations.length > 0)
      s.setActiveSetup(setup.id)
      s.setActiveOperation(null)
      if (setup.operations.some(o => o.status === 'pending')) void s.computeAllToolpaths()
    })
    await page.waitForFunction(() => window.__camStore.getState().project.setups.every(s => s.operations.every(o => !['computing', 'pending'].includes(o.status))), null, { timeout: 900000 })
    await page.getByTestId('sim-mode-simulate').click()
    await page.waitForFunction(`import('/src/components/simulation/simController.ts').then(m => !m.getSimSnapshot().idle && m.getSimSnapshot().totalMs > 0 && m.getSimSnapshot().ops.length > 0)`, null, { timeout: 300000 })
    const ops = await page.evaluate(`import('/src/components/simulation/simController.ts').then(m => m.getSimSnapshot().ops.map(o => ({ id: o.id, name: o.name, startMs: o.startMs, endMs: o.endMs })))`)
    console.log('ops', JSON.stringify(ops))
    // A clear view: no toolpath lines, no tool, the part filling the view, no open pop-over.
    await page.evaluate(() => { const s = window.__camStore.getState(); for (const f of ['showToolpath', 'showToolBody', 'showToolFlutes']) if (s.viewer[f]) s.toggleViewerFlag(f) })
    await page.keyboard.press('Escape')
    const frameView = async view => page.evaluate(v => { const vp = window.__cncViewport; vp.setCameraView(v); vp.fitToolpath(); vp.requestRender?.() }, view)
    const facts = []
    for (let k = 0; k < ops.length; k++) {
      // Stop the playhead just past this operation's end, and wait for the stock to carve there.
      const at = Math.min(ops[k].endMs, ops[ops.length - 1].endMs - 1)
      await page.evaluate(`import('/src/components/simulation/simController.ts').then(m => m.simActions().seek(${at}))`)
      await page.waitForTimeout(2000)
      await page.waitForFunction(`import('/src/components/simulation/simController.ts').then(m => m.getSimSnapshot().carvePct === null) && !/Simulating \\d/.test(document.body.innerText)`, null, { timeout: 600000 })
      await frameView('iso')
      await page.waitForTimeout(1500)
      await page.screenshot({ path: path.join(out, `play-${k + 1}-plain.png`) })
      const fact = await page.evaluate(async ({ upTo }) => {
        const [store, inputs, wo, plan, sampler, target, cmp, overlay] = await Promise.all([
          import('/src/store/index.ts'), import('/src/store/operationStockInputs.ts'), import('/src/lib/post/workOffsets.ts'),
          import('/src/lib/simulation/finalStockPlan.ts'), import('/src/lib/simulation/finalStockSampler.ts'),
          import('/src/lib/simulation/deviationTarget.ts'), import('/src/lib/simulation/deviationComparison.ts'),
          import('/src/lib/viewport/deviationOverlay.ts')])
        const s = window.__camStore.getState(), project = s.project
        const setup = project.setups.find(x => x.id === project.activeSetupId)
        const stockId = s.viewer.selectedStockId ?? wo.wcsBoundStockId(setup.wcs)
        const bounds = store.smartHeightStockBounds(project, stockId)
        const played = { ...setup, operations: setup.operations.filter(o => upTo.includes(o.id)) }
        const p = plan.finalStockPlan(project, played, s.toolLibrary, { stockId,
          stockIdOf: op => inputs.operationMaterialStockIdOf(project, op, () => store.setupProvenStockId(setup, project)) })
        const frame = inputs.operationStockWorldFrame(project.id)
        const signal = new AbortController().signal
        const t = await target.loadDeviationTarget(project, stockId, frame, signal, geo => store.setupDisplayPartTurn(project, setup, geo))
        const surface = await sampler.sampleFinalStock(p.operations, { frame, cellMm: 0.5, signal,
          bounds: { minX: bounds.min.x, minY: bounds.min.y, minZ: bounds.min.z, maxX: bounds.max.x, maxY: bounds.max.y, maxZ: bounds.max.z } })
        const r = await cmp.compareDeviation(surface, t, { toleranceMm: 0.1, maxCellMm: surface.cellMm, signal, maxMs: 300000 })
        t.dispose()
        const vp = window.__cncViewport
        window.__later13Cleanup?.()
        window.__later13Cleanup = overlay.attachDeviationOverlay(vp.scene, r, 1, 2)
        vp.requestRender?.()
        return { stockBounds: bounds, ops: upTo.length, sampled: p.operations.length, unmodelled: p.unmodelled.map(u => u.name), waiting: p.waiting.map(w => w.name),
          counts: r.counts, areas: Object.fromEntries(Object.entries(r.areas).map(([k, v]) => [k, Math.round(v)])),
          volumes: { residual: Math.round(r.volumes.residual), gouge: Math.round(r.volumes.gouge) },
          leastLeftMm: cmp.minRemainingMm(r), cellMm: r.cellMm, elapsedMs: Math.round(r.elapsedMs) }
      }, { upTo: ops.slice(0, k + 1).map(o => o.id) })
      await page.waitForTimeout(1000)
      await page.screenshot({ path: path.join(out, `play-${k + 1}-coloured.png`) })
      await frameView('top')
      await page.waitForTimeout(1000)
      await page.screenshot({ path: path.join(out, `play-${k + 1}-coloured-top.png`) })
      facts.push({ after: ops[k].name, ...fact })
      console.log(JSON.stringify(facts.at(-1)))
    }
    fs.writeFileSync(path.join(out, 'facts.json'), JSON.stringify({ project, viewport: '1680x979', ops, facts }, null, 2) + '\n')
  } finally { await browser.close() }
})
