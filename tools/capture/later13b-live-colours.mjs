// LATER-13 row B pictures: the heightmap stock coloured as it is cut. Loads a project, generates,
// opens Simulate on the heightmap engine, switches Deviation on, and stops the playhead at the end
// of each operation: once with Deviation off (before: plain stock, what main shows) and once on
// (after: the live colours). 1680x979, DPR 1.
// Usage: node tools/capture/later13b-live-colours.mjs [project] [outDir]
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const project = process.argv[2] || 'examples/06-knob-handwheel/knob-handwheel.camproject'
const out = path.resolve(process.argv[3] || '.test-scratch/later13b')
fs.mkdirSync(out, { recursive: true })
const SIM = `import('/src/components/simulation/simController.ts')`
const LIVE = `import('/src/lib/simulation/liveDeviation.ts')`
const DEV = `import('/src/components/simulation/deviationController.ts')`

await withViteCaptureServer({ port: 5214, repoRoot: process.cwd(), timeoutMs: 300000 }, async ({ baseUrl }) => {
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
    await page.evaluate(() => window.__camStore.getState().setSimulationEngine('heightmap'))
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
    await page.waitForFunction(`${SIM}.then(m => !m.getSimSnapshot().idle && m.getSimSnapshot().totalMs > 0 && m.getSimSnapshot().ops.length > 0)`, null, { timeout: 300000 })
    await page.waitForFunction(`${LIVE}.then(m => m.getLiveDeviation().grid !== null)`, null, { timeout: 300000 })
    const ops = await page.evaluate(`${SIM}.then(m => m.getSimSnapshot().ops.map(o => ({ id: o.id, name: o.name, startMs: o.startMs, endMs: o.endMs })))`)
    console.log('ops', JSON.stringify(ops))
    await page.evaluate(() => { const s = window.__camStore.getState(); for (const f of ['showToolpath', 'showToolBody', 'showToolFlutes']) if (s.viewer[f]) s.toggleViewerFlag(f) })
    await page.keyboard.press('Escape')
    const frameView = async view => page.evaluate(v => { const vp = window.__cncViewport; vp.setCameraView(v); vp.fitToolpath(); vp.requestRender?.() }, view)
    const settle = async () => {
      await page.waitForTimeout(1500)
      await page.waitForFunction(`${SIM}.then(m => m.getSimSnapshot().carvePct === null) && !/Simulating \\d/.test(document.body.innerText)`, null, { timeout: 600000 })
      await page.waitForTimeout(1000)
    }
    const setDeviation = async on => {
      await page.evaluate(`${DEV}.then(m => m.deviationActions().setEnabled(${on}))`)
      if (on) {
        const t0 = Date.now()
        await page.waitForFunction(`${LIVE}.then(m => m.getLiveDeviation().live !== null)`, null, { timeout: 900000 })
        // The check restarts as Simulate settles: wait until the stock on screen carries the colours
        // and the end check has finished, three times in a row a second apart.
        let steady = 0
        while (steady < 3) {
          const ok = await page.evaluate(`${DEV}.then(d => !!window.__cncViewport.stockSimGeometry?.getAttribute('color') && d.getDeviationSnapshot().status === '' && d.getDeviationSnapshot().progress === null)`)
          steady = ok ? steady + 1 : 0
          await page.waitForTimeout(1000)
        }
        console.log('part map ready after', Date.now() - t0, 'ms (includes loading the part)')
      } else await page.waitForFunction(`${LIVE}.then(m => m.getLiveDeviation().live === null)`, null, { timeout: 60000 })
    }
    const facts = []
    for (let k = 0; k < ops.length - 1; k++) {
      const at = ops[k].endMs
      await page.evaluate(`${SIM}.then(m => m.simActions().seek(${at}))`)
      await settle()
      await frameView('iso')
      for (const on of [false, true]) {
        await setDeviation(on)
        await page.waitForTimeout(1500)
        await page.screenshot({ path: path.join(out, `${on ? 'after' : 'before'}-${k + 1}-1680x979.png`) })
      }
      const fact = await page.evaluate(`Promise.all([${LIVE}, ${DEV}]).then(([l, d]) => ({ minRemainingMm: l.getLiveDeviation().minRemainingMm, card: d.getDeviationSnapshot().minRemainingMm, firstGouge: l.getLiveDeviation().firstGouge, map: { nx: l.getLiveDeviation().live?.map.grid.nx, ny: l.getLiveDeviation().live?.map.grid.ny, cellMm: l.getLiveDeviation().live?.map.grid.cellMm, buildMs: Math.round(l.getLiveDeviation().live?.map.elapsedMs ?? 0) } }))`)
      facts.push({ after: ops[k].name, atMs: at, ...fact })
      console.log(JSON.stringify(facts.at(-1)))
      await setDeviation(false)
    }
    fs.writeFileSync(path.join(out, 'facts.json'), JSON.stringify({ project, engine: 'heightmap', viewport: '1680x979', ops, facts }, null, 2) + '\n')
  } finally { await browser.close() }
})
