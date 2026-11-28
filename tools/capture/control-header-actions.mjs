import { runEvidencePath } from '../lib/evidence-paths.mjs'
// Owner 11-07: the Control card headers: actions (gear, toggles, icons) cluster on the right by the chevron.
// Prints each header's action x positions at 1920x1080 and 1024x600 and saves the Machine header crop.
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { withViteCaptureServer, dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = runEvidencePath(path.resolve(process.env.CONTROL_CAPTURE_OUT || '.test-scratch/src/tests/evidence/control-header-actions'))
fs.mkdirSync(runEvidencePath(out), { recursive: true })
await withViteCaptureServer({ port: 5187, repoRoot: process.cwd(), timeoutMs: 300000 }, async ({ baseUrl }) => {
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
      const m = await page.evaluate(() => [...document.querySelectorAll('.ui2-control .panel-header')].filter(h => h.offsetParent).map(h => {
        const kids = [...h.children].filter(k => k.getBoundingClientRect().width > 0)
        const title = h.querySelector(':scope > .panel-title'); const hb = h.getBoundingClientRect()
        const acts = kids.filter(k => k !== title).map(k => Math.round(k.getBoundingClientRect().x))
        const tb = title ? title.getBoundingClientRect() : null
        // gap between the title's text end and the first action, and between consecutive actions
        return { title: title?.textContent?.trim().slice(0, 20), right: Math.round(hb.right), acts, actGaps: acts.slice(1).map((x, i) => x - acts[i]) }
      }))
      console.log(w, JSON.stringify(m))
      const card = page.locator('.ui2-control .panel-header').first(); const box = await card.boundingBox()
      await page.screenshot({ path: runEvidencePath(path.join(out, `machine-header-${w}x${h}.png`)), clip: { x: box.x - 4, y: box.y - 4, width: box.width + 8, height: box.height + 8 } })
    }
    console.log('HEADER CAPTURED')
  } finally { await browser.close() }
})
