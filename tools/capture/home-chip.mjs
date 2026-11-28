// HOME chip (owner question 2026-11-18: "home should not be lit until it was been homed correct?"):
// real-app Control captures on the simulator, connected but not homed, then after Home All.
// Usage: node tools/capture/home-chip.mjs <outDir> [baseUrl]   (vite already on the base URL)
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = path.resolve(process.argv[2] || 'tools/capture/out/home-chip')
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
  await page.getByTestId('ui2-tab-control').click()
  if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
  await page.getByTestId('control-kind-select').selectOption('simulator')
  await page.getByTestId('control-connect').click()
  await page.getByTestId('control-disconnect').waitFor()
  if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
  const shot = async (name) => {
    await page.mouse.move(1, 1)
    await page.waitForTimeout(800)
    await page.screenshot({ path: path.join(out, `${name}-1680x979.png`), animations: 'disabled' })
    const box = await page.locator('.control-machine-status-row').first().boundingBox()
    if (box) await page.screenshot({ path: path.join(out, `crop-${name}-1680x979.png`), clip: { x: box.x - 8, y: box.y - 8, width: box.width + 16, height: box.height + 16 } })
    facts[name] = await page.getByTestId('control-homed-led').evaluate(el => ({ cls: el.className, tooltip: el.getAttribute('data-tooltip'), color: getComputedStyle(el).color }))
  }
  await shot('sim-connected-not-homed')
  await page.getByTestId('control-home').click()
  await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 60000 })
  await shot('sim-homed')
  await page.getByTestId('control-disconnect').click()
  await page.getByTestId('control-connect').waitFor()
  await page.getByTestId('control-connect').click()
  await page.getByTestId('control-disconnect').waitFor()
  if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
  await shot('sim-reconnected-not-homed')
} finally {
  await browser.close()
}
fs.writeFileSync(path.join(out, 'facts.json'), JSON.stringify(facts, null, 2) + '\n')
console.log(JSON.stringify(facts, null, 2))
