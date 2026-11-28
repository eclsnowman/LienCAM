import { runEvidencePath } from '../lib/evidence-paths.mjs'
// V4-HDRI-PREP: the Rendered look under each Light and at three Exposures, Setup tab, 1680x979 DPR 1.
// Usage: node tools/capture/rendered-light.mjs [outDir]
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS, captureProvenancedScreenshot, persistCaptureProvenance } from './lib/harness.mjs'

const out = runEvidencePath(path.resolve(process.argv[2] || '.test-scratch/src/tests/evidence/rendered-light'))
fs.mkdirSync(runEvidencePath(out), { recursive: true })
const project = process.env.RENDERED_LIGHT_PROJECT || 'examples/06-knob-handwheel/knob-handwheel.camproject'
const timings = {}
await withViteCaptureServer({ port: 5199, repoRoot: process.cwd(), timeoutMs: 600000 }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.CAPTURE_CHROMIUM ? { executablePath: process.env.CAPTURE_CHROMIUM } : {}) })
  try {
    const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
    page.setDefaultTimeout(120000)
    await page.addInitScript(() => localStorage.setItem('liencam.ui2.theme', 'dark'))
    await page.goto(new URL('?newui=1', baseUrl).href, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
    await dismissMachineModal(page)
    await closeHomeWindow(page)
    await page.evaluate(async text => { await window.__camStore.getState().loadProjectFromFile(text) }, fs.readFileSync(project, 'utf8'))
    await page.getByTestId('ui2-view').waitFor({ timeout: 180000 })
    await page.waitForTimeout(4000)
    const show = page.getByTestId('ui2-showcard').first()
    if (await show.getAttribute('data-open') !== 'true') await show.locator('.kit-showcard-header').click()
    await page.getByRole('radio', { name: 'Rendered' }).click()
    await page.getByTestId('show-rendered-light').waitFor()
    await page.waitForTimeout(3000)
    const shown = () => page.evaluate(() => window.__cncViewport?.renderedDisplay?.environmentShown)
    const shots = {}
    const shoot = async name => {
      await page.mouse.move(5, 500)
      await page.waitForTimeout(1500)
      shots[name] = await captureProvenancedScreenshot({ page, outputPath: path.join(out, `${name}.png`), provenance: async () => page.getByTestId('show-rendered-light').isVisible(), screenshotOptions: { scale: 'css' } })
    }
    await shoot('light-default')
    for (const id of ['studio', 'shop', 'sunset', 'outdoor']) {
      const t0 = Date.now()
      await page.getByTestId('show-light-input').selectOption(id)
      await page.waitForFunction(want => window.__cncViewport?.renderedDisplay?.environmentShown === want, id, { timeout: 120000 })
      timings[`first-${id}-ms`] = Date.now() - t0
      await shoot(`light-${id}`)
    }
    // switching back to a light baked before: applied from the cache in the same call
    for (const id of ['default', 'sunset', 'studio']) {
      const t0 = Date.now()
      await page.getByTestId('show-light-input').selectOption(id)
      await page.waitForFunction(want => window.__cncViewport?.renderedDisplay?.environmentShown === want, id)
      timings[`again-${id}-ms`] = Date.now() - t0
    }
    await page.getByTestId('show-light-input').selectOption('default')
    for (const stops of ['-1', '1']) {
      await page.getByLabel('Exposure').fill(stops)
      await page.waitForFunction(s => Math.abs(window.__cncViewport?.renderedDisplay?.exposureScale - 2 ** Number(s)) < 1e-9, stops)
      await shoot(`exposure-${stops === '1' ? 'plus1' : 'minus1'}`)
    }
    timings.envBakes = await page.evaluate(() => [...(window.__cncViewport?.renderedDisplay?.baked?.keys() ?? [])])
    persistCaptureProvenance({ provenancePath: path.join(out, 'provenance.json'), shots })
  } finally {
    await browser.close()
  }
})
fs.writeFileSync(runEvidencePath(path.join(out, 'timings.json')), JSON.stringify(timings, null, 1) + '\n')
console.log(JSON.stringify(timings, null, 1))
