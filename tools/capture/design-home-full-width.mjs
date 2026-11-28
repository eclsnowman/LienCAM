import { runEvidencePath } from '../lib/evidence-paths.mjs'
// Owner 11-07 1:14 PM ("Is this on purpose?"): the Design home must fill the workspace - no empty panel columns
// either side. Prints the home's box vs the work area at 1920x1080 and 1024x600 and saves both pictures.
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { withViteCaptureServer, dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = runEvidencePath(path.resolve(process.env.CAPTURE_OUT || '.test-scratch/src/tests/evidence/design-home-full-width'))
fs.mkdirSync(runEvidencePath(out), { recursive: true })
const tag = process.env.CAPTURE_TAG || 'after'
await withViteCaptureServer({ port: 5188, repoRoot: process.cwd(), timeoutMs: 300000 }, async ({ baseUrl }) => {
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
    await page.getByTestId('ui2-tab-design').click()
    await page.getByTestId('design-home').waitFor()
    for (const [w, h] of [[1920, 1080], [1024, 600]]) {
      await page.setViewportSize({ width: w, height: h })
      await page.waitForTimeout(800)
      const m = await page.evaluate(() => {
        const r = el => { const b = el.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom) } }
        return { home: r(document.querySelector('[data-testid="design-home"]')), main: r(document.querySelector('.ui2-main')) }
      })
      console.log(tag, w, JSON.stringify(m))
      await page.screenshot({ path: runEvidencePath(path.join(out, `${tag}-${w}x${h}.png`)) })
      if (tag === 'after') {
        assert.ok(m.home.l - m.main.l <= 16, `home starts ${m.home.l - m.main.l}px in from the work area`)
        assert.ok(m.main.r - m.home.r <= 16, `home ends ${m.main.r - m.home.r}px short of the work area`)
      }
    }
    console.log('DESIGN HOME CAPTURED')
  } finally { await browser.close() }
})
