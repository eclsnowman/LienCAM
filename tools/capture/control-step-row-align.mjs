import { runEvidencePath } from '../lib/evidence-paths.mjs'
// Owner 11-07: the Control Run: Single Block / Back / Step line up with Cycle Start / Feed Hold / Stop.
// Measures both rows at 1920x1080 and 1024x600, asserts same columns and no cut labels, saves crops.
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { withViteCaptureServer, dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = runEvidencePath(path.resolve(process.env.CONTROL_CAPTURE_OUT || '.test-scratch/src/tests/evidence/control-step-row-align'))
fs.mkdirSync(runEvidencePath(out), { recursive: true })
await withViteCaptureServer({ port: 5186, repoRoot: process.cwd(), timeoutMs: 300000 }, async ({ baseUrl }) => {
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
    for (const [w, h] of [[1920, 1080], [1024, 600]]) {
      await page.setViewportSize({ width: w, height: h })
      await page.waitForTimeout(1200)
      const m = await page.evaluate(() => {
        const r = id => { const e = document.querySelector(`[data-testid="${id}"]`); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), w: Math.round(b.width), cut: e.scrollWidth > e.clientWidth + 1, text: e.textContent } }
        const top = [...document.querySelectorAll('.control-uix-transport .control-btn-start, .control-uix-transport .control-btn-hold, .control-uix-transport .control-btn-stop')].map(e => { const b = e.getBoundingClientRect(); return { x: Math.round(b.x), w: Math.round(b.width) } })
        return { top, bottom: ['control-singleblock-toggle', 'control-step-back', 'control-step-forward'].map(r) }
      })
      console.log(w, JSON.stringify(m))
      const row = page.locator('.control-uix-transport').first(); const box = await row.boundingBox()
      await page.screenshot({ path: runEvidencePath(path.join(out, `run-${w}x${h}.png`)), clip: { x: box.x - 8, y: box.y - 8, width: box.width + 16, height: box.height + 110 } })
      m.top.forEach((t, i) => {
        const b = m.bottom[i]
        assert.ok(Math.abs(t.x - b.x) <= 1 && Math.abs(t.w - b.w) <= 1, `${w}: column ${i} top ${JSON.stringify(t)} bottom ${JSON.stringify(b)}`)
        assert.ok(!b.cut, `${w}: ${b.text} is cut`)
      })
    }
    console.log('STEP ROW ALIGNED')
  } finally { await browser.close() }
})
