// P11-11 operation tips: real-app captures of the Toolpath ribbon's hover tip on a 2D and a 3D type,
// for the owner's card. Run once on main and once on the branch, 1680x979, DPR 1:
//   node tools/capture/op-tips.mjs <outDir>
// The Chromium binary comes from PW_CHROMIUM (e.g. /opt/pw-browsers/chromium) when needed.
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { CHROMIUM_CAPTURE_ARGS, dismissMachineModal } from './lib/harness.mjs'
import { enterTab, openKit, waitForShell } from './lib/newui.mjs'
import { withViteCaptureServer } from './lib/provenance.mjs'

const out = path.resolve(process.argv[2] ?? '.test-scratch/op-tips')
mkdirSync(out, { recursive: true })
await withViteCaptureServer({ port: 5241, timeoutMs: 180_000 }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
  try {
    const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 120_000 })
    await page.waitForFunction(() => Boolean(window.__camStore), null, { timeout: 180_000 })
    await waitForShell(page)
    await dismissMachineModal(page)
    await page.evaluate(async () => { const { useUiPrefs } = await import('/src/store/uiPrefs.ts'); useUiPrefs.getState().setUiColorMode('dark') })
    await openKit(page, path.resolve('Example Projects/Full Suite.camproject'))
    await enterTab(page, 'toolpath')
    for (const type of ['adaptive_clearing_2d', 'parallel_3d']) {
      await page.mouse.move(1, 1)
      await page.waitForTimeout(600)
      await page.getByTestId(`ui2-ribbon-new-${type}`).hover()
      await page.waitForTimeout(1800)
      const tip = await page.evaluate(() => [...document.querySelectorAll('[role="tooltip"], .kit-tooltip, .app-tooltip')].filter(e => e.getClientRects().length > 0).map(e => e.textContent).join(' | '))
      await page.screenshot({ path: path.join(out, `${type}-1680x979.png`), animations: 'disabled' })
      console.log(`${type}: ${tip || '(no tip element found)'}`)
    }
  } finally {
    await browser.close()
  }
})
