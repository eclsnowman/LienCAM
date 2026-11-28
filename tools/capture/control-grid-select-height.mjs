import { runEvidencePath } from '../lib/evidence-paths.mjs'
// Owner 11-07: the Control preview grid dropdown is the same height as its neighbour layer chips.
// Measures every chip and the select in the layer row, asserts equal heights, saves a crop.
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { withViteCaptureServer, dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = runEvidencePath(path.resolve(process.env.CONTROL_CAPTURE_OUT || '.test-scratch/src/tests/evidence/control-grid-select-height'))
fs.mkdirSync(runEvidencePath(out), { recursive: true })
await withViteCaptureServer({ port: 5185, repoRoot: process.cwd(), timeoutMs: 300000 }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
    await page.goto(new URL('?newui=1', baseUrl).href, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.__camStore)
    await dismissMachineModal(page)
    await page.evaluate(async () => {
      const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
      useUiPrefs.getState().setUiColorMode('dark')
    })
    await page.getByTestId('ui2-tab-control').click()
    await page.getByTestId('control-kind-select').selectOption('simulator')
    await page.getByTestId('control-connect').click()
    await page.getByTestId('control-disconnect').waitFor()
    await page.getByTestId('control-file-input').setInputFiles(path.resolve('examples/gcode/02-toe-clamps-uccnc.nc'))
    const row = page.getByTestId('control-layer-row')
    await row.waitFor()
    if (!(await row.locator('select').count())) await row.locator('label[data-row="grid"]').click()
    await row.locator('select').waitFor()
    await page.waitForTimeout(800)
    const m = await row.evaluate(el => ({
      chips: [...el.querySelectorAll('label')].map(c => ({ text: c.textContent, h: c.getBoundingClientRect().height, top: c.getBoundingClientRect().top })),
      select: { h: el.querySelector('select').getBoundingClientRect().height, top: el.querySelector('select').getBoundingClientRect().top },
    }))
    const box = await row.boundingBox()
    await page.screenshot({ path: runEvidencePath(path.join(out, 'layer-row-1920x1080.png')), clip: { x: box.x - 8, y: box.y - 8, width: box.width + 16, height: box.height + 16 } })
    fs.writeFileSync(runEvidencePath(path.join(out, 'measure.json')), JSON.stringify(m, null, 2) + '\n')
    console.log(JSON.stringify(m))
    for (const c of m.chips) {
      assert.ok(Math.abs(c.h - m.select.h) <= 1, `chip ${c.text} ${c.h}px vs select ${m.select.h}px`)
      assert.ok(Math.abs(c.top - m.select.top) <= 1, `chip ${c.text} top ${c.top} vs select top ${m.select.top}`)
    }
    console.log('GRID SELECT HEIGHT OK')
  } finally { await browser.close() }
})
