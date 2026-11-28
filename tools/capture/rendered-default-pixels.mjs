// V4-HDRI-PREP gate: the Rendered look with the Default light and Exposure 0 draws the same
// pixels as before the Light/Exposure change. Run this from two checkouts (main and the branch)
// and compare with --compare. It only clicks Look = Rendered, which exists on both.
// Usage: node tools/capture/rendered-default-pixels.mjs <out.png>
//        node tools/capture/rendered-default-pixels.mjs --compare a.png b.png
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

if (process.argv[2] === '--compare') {
  const browser = await chromium.launch({ headless: true, ...(process.env.CAPTURE_CHROMIUM ? { executablePath: process.env.CAPTURE_CHROMIUM } : {}) })
  const page = await browser.newPage()
  const [a, b] = process.argv.slice(3).map(f => fs.readFileSync(f).toString('base64'))
  const result = await page.evaluate(async ([a, b]) => {
    const load = src => new Promise(resolve => { const i = new Image(); i.onload = () => resolve(i); i.src = 'data:image/png;base64,' + src })
    const [ia, ib] = await Promise.all([load(a), load(b)])
    const px = img => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0); return x.getImageData(0, 0, img.width, img.height).data }
    if (ia.width !== ib.width || ia.height !== ib.height) return { sameSize: false }
    const da = px(ia), db = px(ib)
    let differing = 0, maxDelta = 0
    for (let i = 0; i < da.length; i += 4) {
      const d = Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2]))
      if (d > 0) differing++
      maxDelta = Math.max(maxDelta, d)
    }
    return { sameSize: true, width: ia.width, height: ia.height, differingPixels: differing, maxChannelDelta: maxDelta }
  }, [a, b])
  await browser.close()
  console.log(JSON.stringify(result))
  process.exit(result.sameSize && result.differingPixels === 0 ? 0 : 1)
}

const out = path.resolve(process.argv[2] || 'rendered-default.png')
const project = 'examples/06-knob-handwheel/knob-handwheel.camproject'
await withViteCaptureServer({ port: Number(process.env.CAPTURE_PORT || 5201), repoRoot: process.cwd(), timeoutMs: 600000 }, async ({ baseUrl }) => {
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
    await page.waitForTimeout(2000)
    // shut the card so only the drawn view is compared
    await show.locator('.kit-showcard-header').click()
    await page.mouse.move(5, 500)
    await page.waitForTimeout(4000)
    await page.locator('[data-testid="ui2-view"] canvas').first().screenshot({ path: out, scale: 'css' })
  } finally {
    await browser.close()
  }
})
console.log('wrote', out)
