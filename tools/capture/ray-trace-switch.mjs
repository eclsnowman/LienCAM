// P2-19: Settings > Performance with the Experimental ray-traced Rendered switch (real app, 1680x979).
// Usage: node tools/capture/ray-trace-switch.mjs <outDir> [baseUrl]   (vite already on the base URL)
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = path.resolve(process.argv[2] || 'tools/capture/out/ray-trace-switch')
const baseUrl = process.argv[3] || 'http://127.0.0.1:5199/'
fs.mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
const facts = {}
try {
  const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
  await page.goto(baseUrl)
  await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
  await dismissMachineModal(page)
  const home = page.getByTestId('ui2-start-window')
  try { await home.waitFor({ state: 'visible', timeout: 10000 }); await home.locator('[data-kit-close]').click() } catch {}
  await page.getByTestId('ui2-open-settings').click()
  const window = page.getByTestId('settings2-window')
  await window.waitFor()
  await window.getByText('Performance', { exact: true }).first().click()
  await page.getByTestId('settings2-page-performance').waitFor()
  const toggle = page.getByTestId('settings2-ray-trace')
  facts.switchShown = await toggle.count() > 0
  if (facts.switchShown) facts.switchOn = await toggle.evaluate(el => el.getAttribute('aria-checked') ?? el.getAttribute('aria-pressed') ?? (el.querySelector('input')?.checked ? 'true' : 'false'))
  await page.mouse.move(1, 1)
  await page.waitForTimeout(600)
  await page.screenshot({ path: path.join(out, 'settings-performance-1680x979.png'), animations: 'disabled' })
} finally {
  await browser.close()
}
fs.writeFileSync(path.join(out, 'facts.json'), JSON.stringify(facts, null, 2) + '\n')
console.log(JSON.stringify(facts))
