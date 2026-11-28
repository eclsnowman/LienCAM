// Plan step P3-11 (the owner 11-22 'UI Request'): with no parts, the 'No parts yet' line must not push BED 1 down.
// Saves Design home (no parts) at 1680x979 and 1680x1050 and prints where BED 1 starts under the toolbar.
import { chromium } from 'playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import path from 'node:path'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = path.resolve(process.env.CAPTURE_OUT || '.test-scratch/design-home-empty-line')
fs.mkdirSync(out, { recursive: true })
const tag = process.env.CAPTURE_TAG || 'after'
await withViteCaptureServer({ port: 5189, repoRoot: process.cwd(), timeoutMs: 300000 }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
  try {
    const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
    await page.goto(new URL('?newui=1', baseUrl).href, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.__camStore)
    await dismissMachineModal(page)
    await closeHomeWindow(page)
    await page.evaluate(async () => {
      const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
      useUiPrefs.getState().setUiColorMode('dark')
    })
    await page.getByTestId('ui2-tab-design').click()
    await page.getByTestId('design-home').waitFor()
    for (const [w, h] of [[1680, 979], [1680, 1050]]) {
      await page.setViewportSize({ width: w, height: h })
      await page.waitForTimeout(800)
      const m = await page.evaluate(() => {
        const top = el => el ? Math.round(el.getBoundingClientRect().top) : null
        const home = document.querySelector('[data-testid="design-home"]')
        const bed = home.querySelector('.ui2-dhome-bed')
        const empty = document.querySelector('[data-testid="design-home-empty"]')
        return { homeTop: top(home), firstBedTop: top(bed), emptyTop: top(empty), emptyInBed: !!(empty && bed && bed.contains(empty)) }
      })
      console.log(tag, `${w}x${h}`, JSON.stringify(m))
      await page.screenshot({ path: path.join(out, `${tag}-${w}x${h}.png`) })
      if (tag === 'after') {
        assert.ok(m.firstBedTop - m.homeTop <= 16, `BED 1 starts ${m.firstBedTop - m.homeTop}px under the toolbar`)
        assert.ok(m.emptyInBed, 'the No parts yet line is inside the first bed')
      }
    }
    console.log('DESIGN HOME EMPTY CAPTURED')
  } finally { await browser.close() }
})
