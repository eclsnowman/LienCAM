// P2-?? Control Run gap: the program list ends one panel gap above the Run section (Owner 11-23,
// his picture at the machine). Same script on main and the branch, for before/after pictures,
// and a drag on the open console's top edge to show it sizes.
// Usage: node tools/capture/control-run-gap.mjs <outDir> [baseUrl]   SIZES=1680x979,1680x1050
// The dev server must already run (npx vite --port 5199 --strictPort).
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = path.resolve(process.argv[2] || 'tools/capture/out/control-run-gap')
const baseUrl = process.argv[3] || 'http://127.0.0.1:5199/'
const sizes = (process.env.SIZES || '1680x979,1680x1050').split(',').map(s => s.split('x').map(Number))
fs.mkdirSync(out, { recursive: true })

const facts = {}
const browser = await chromium.launch({ args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
for (const [w, h] of sizes) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 })
  await page.goto(baseUrl)
  await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
  await dismissMachineModal(page)
  const home = page.getByTestId('ui2-start-window')
  try { await home.waitFor({ state: 'visible', timeout: 10000 }); await home.locator('[data-kit-close]').click() } catch { /* no home window */ }
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
    useUiPrefs.setState({ machineConsoleCollapsed: false })
  })
  await page.getByTestId('ui2-tab-control').click()
  await page.mouse.move(1, 1)
  await page.waitForTimeout(1500)
  const geo = () => page.evaluate(() => {
    const r = sel => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right) } }
    return {
      list: r('.ui2-control-centre .control-program-listing-area'),
      run: r('.ui2-control-run-section'),
      console: r('.ui2-control-centre .control-console-panel'),
      progress: r('.ui2-control-centre .control-transport'),
      handle: r('.ui2-console-height-handle'),
    }
  })
  const g = await geo()
  const size = `${w}x${h}`
  await page.screenshot({ path: path.join(out, `control-${size}.png`) })
  const f = { ...g, listToRun: g.list && g.run ? g.run.top - g.list.bottom : null }
  // the console's top edge: drag it up 120 px
  if (g.handle) {
    const x = (g.handle.left + g.handle.right) / 2, y = (g.handle.top + g.handle.bottom) / 2
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y - 60, { steps: 4 }); await page.mouse.move(x, y - 120, { steps: 4 }); await page.mouse.up()
    await page.mouse.move(1, 1)
    await page.waitForTimeout(600)
    const g2 = await geo()
    f.afterDrag = { consoleHeight: g2.console.bottom - g2.console.top, consoleHeightBefore: g.console.bottom - g.console.top, listToRun: g2.run.top - g2.list.bottom }
    await page.screenshot({ path: path.join(out, `control-console-dragged-${size}.png`) })
  }
  facts[size] = f
  console.log(size, JSON.stringify(f))
  await page.close()
}
fs.writeFileSync(path.join(out, 'facts.json'), JSON.stringify(facts, null, 2))
await browser.close()
