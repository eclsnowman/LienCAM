// Chamfer pass summary must not widen the New Operation editor. Real app, Full Suite chamfer, edit-operation modal.
// Usage: node tools/capture/chamfer-summary-width.mjs [tag] [WxH ...]
// Output: .test-scratch/chamfer-summary-width/<tag>-<W>x<H>.png and the modal width printed per size.
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const args = process.argv.slice(2)
const tag = args.find(a => !/^\d+x\d+$/.test(a)) ?? 'after'
const sizes = args.filter(a => /^\d+x\d+$/.test(a))
if (!sizes.length) sizes.push('1680x979', '1680x1050', '3840x2160')
const out = path.resolve('.test-scratch/chamfer-summary-width')
fs.mkdirSync(out, { recursive: true })
const executablePath = process.env.PW_CHROMIUM || undefined
const suite = fs.readFileSync(path.resolve('Example Projects/Full Suite.camproject'), 'utf8')

const run = async baseUrl => {
  const browser = await chromium.launch({ headless: true, executablePath, args: CHROMIUM_CAPTURE_ARGS })
  try {
    for (const size of sizes) {
      const [W, H] = size.split('x').map(Number)
      const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })
      await page.addInitScript(() => localStorage.setItem('liencam.ui2.theme', 'dark'))
      await page.goto(`${baseUrl}?newui=1`, { waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
      await dismissMachineModal(page); await closeHomeWindow(page)
      await page.waitForTimeout(1200)
      await page.evaluate(async text => { await window.__camStore.getState().loadProjectFromFile(text) }, suite)
      await page.waitForTimeout(1500)
      await page.evaluate(async () => {
        const { openFullEditor } = await import('/src/ui2/operation-card/route.ts')
        const s = window.__camStore.getState()
        for (const setup of s.project.setups) for (const op of setup.operations) {
          if (op.type === 'chamfer') { openFullEditor(() => s.openEditOperation(setup.id, op.id)); return }
        }
        throw new Error('no chamfer')
      })
      await page.waitForSelector('.op-modal', { timeout: 20000 })
      // Passes tab holds the summary
      const tab = page.locator('.op-modal-tab', { hasText: /pass/i }).first()
      if (await tab.count()) await tab.click()
      await page.waitForTimeout(800)
      const info = await page.evaluate(() => {
        const m = document.querySelector('.op-modal').getBoundingClientRect()
        const sums = [...document.querySelectorAll('.op-modal .op-pass-summary')].map(e => ({ w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height), t: e.textContent.slice(0, 60) }))
        return { modalW: Math.round(m.width), sums }
      })
      console.log(size, JSON.stringify(info))
      await page.screenshot({ path: path.join(out, `${tag}-${size}.png`) })
      await page.close()
    }
  } finally { await browser.close() }
}
await withViteCaptureServer({ port: 5218, repoRoot: process.cwd(), timeoutMs: 300000, watch: false }, ({ baseUrl }) => run(baseUrl))
