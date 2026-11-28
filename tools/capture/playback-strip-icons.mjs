import { runEvidencePath } from '../lib/evidence-paths.mjs'
// Owner 11-07 1:18 PM: the bottom play bar uses flat transport glyphs, not the angled ribbon slabs.
// Opens the fixture plate example, enters Simulate and saves a crop of the strip (paused and playing).
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { withViteCaptureServer, dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = runEvidencePath(path.resolve(process.env.CAPTURE_OUT || '.test-scratch/src/tests/evidence/playback-strip-icons'))
fs.mkdirSync(runEvidencePath(out), { recursive: true })
const tag = process.env.CAPTURE_TAG || 'after'
const PROJECT = path.resolve('examples/01-fixture-plate/fixture-plate.camproject')
const sim = 'import(\'/src/components/simulation/simController.ts\')'
await withViteCaptureServer({ port: 5189, repoRoot: process.cwd(), timeoutMs: 300000 }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 })
    await page.addInitScript(() => { try { localStorage.setItem('liencam.ui2.theme', 'dark') } catch { /* private */ } })
    await page.goto(new URL('?newui=1', baseUrl).href, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.__camStore, null, { timeout: 120000 })
    await dismissMachineModal(page)
    await page.evaluate(async text => { await window.__camStore.getState().loadProjectFromFile(text) }, fs.readFileSync(PROJECT, 'utf8'))
    await page.getByTestId('ui2-view').waitFor({ timeout: 120000 })
    await page.getByTestId('ui2-tab-toolpath').click()
    await page.evaluate(() => {
      const s = window.__camStore.getState()
      const setup = s.project.setups.find(x => x.operations.length > 0) ?? s.project.setups[0]
      s.setActiveSetup(setup.id); s.setActiveOperation(null)
      if (setup.operations.some(o => o.status === 'pending')) void s.computeAllToolpaths()
    })
    await page.waitForFunction(() => window.__camStore.getState().project.setups.every(s => s.operations.every(o => o.status !== 'computing' && o.status !== 'pending')), null, { timeout: 900000 })
    await page.getByTestId('sim-mode-simulate').click()
    await page.waitForFunction(`${sim}.then(m => !m.getSimSnapshot().idle && m.getSimSnapshot().totalMs > 0)`, null, { timeout: 300000 })
    await page.waitForTimeout(1000)
    const strip = page.getByTestId('sim-strip')
    const crop = async name => {
      const b = await strip.boundingBox()
      await page.screenshot({ path: runEvidencePath(path.join(out, `${tag}-${name}.png`)), clip: { x: b.x, y: b.y - 4, width: Math.min(420, b.width), height: b.height + 8 } })
    }
    await crop('paused')
    await page.getByTestId('sim-strip-play').click()
    await page.waitForTimeout(600)
    await crop('playing')
    await page.getByTestId('sim-strip-play').click()
    const icons = await page.evaluate(() => ['sim-strip-start', 'sim-strip-play', 'sim-strip-end'].map(id => document.querySelector(`[data-testid="${id}"] .kit-icon`)?.getAttribute('data-icon')))
    console.log(tag, 'icons', JSON.stringify(icons))
    console.log('STRIP CAPTURED')
  } finally { await browser.close() }
})
