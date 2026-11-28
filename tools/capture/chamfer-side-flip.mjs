// The owner 11-27: the Chamfer card shows which side it chamfers (Auto, read from the part) and lets the
// operator flip it. Real app, Full Suite: its "bolts mouth bevel" Chamfer (four bolt holes) with the
// card's Geometry group open: (a) as generated, Auto (Inside); (b) flipped to Outside and generated
// again. Prints where the tip runs relative to each hole, so the flip is checked, not just drawn.
// Usage: node tools/capture/chamfer-side-flip.mjs [tag] [WxH]
// Output: .test-scratch/chamfer-side-flip/<tag>-<scene>-<W>x<H>.png
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { enterTab } from './lib/newui.mjs'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const args = process.argv.slice(2)
const tag = args.find(a => !/^\d+x\d+$/.test(a)) ?? 'after'
const [W, H] = (args.find(a => /^\d+x\d+$/.test(a)) ?? '1680x979').split('x').map(Number)
const out = path.resolve('.test-scratch/chamfer-side-flip')
fs.mkdirSync(out, { recursive: true })
const executablePath = process.env.PW_CHROMIUM || undefined
const suite = fs.readFileSync(path.resolve('Example Projects/Full Suite.camproject'), 'utf8')
const CHAMFER = 'Plate - modeled 0.25mm bolts mouth bevel'

const generate = page => page.evaluate(async name => {
  const store = window.__camStore
  const setupOf = () => store.getState().project.setups.find(s => s.operations.some(o => o.name === name))
  const setup = setupOf()
  const upTo = setup.operations.findIndex(o => o.name === name)
  for (const op of setup.operations.slice(0, upTo + 1)) {
    if (!op.enabled) continue
    if (op.name !== name && op.status === 'ready') continue
    await store.getState().computeOperationToolpath(setup.id, op.id)
    for (let t = 0; t < 1200; t++) {
      const now = setupOf().operations.find(o => o.id === op.id)
      if (now.status === 'ready' || now.status === 'error') break
      await new Promise(r => setTimeout(r, 250))
    }
  }
  const chamfer = setupOf().operations.find(o => o.name === name)
  store.getState().setActiveOperation(chamfer.id)
  const cuts = (chamfer.toolpathMoves ?? []).filter(m => m.type === 'feed' && m.role === 'cut')
  return { status: chamfer.status, error: chamfer.errorMessage, side: chamfer.params.side ?? 'auto', cuts: cuts.length,
    x: cuts.slice(0, 3).map(m => [m.x.toFixed(2), m.y.toFixed(2), m.z.toFixed(2)]) }
}, CHAMFER)

const run = async baseUrl => {
  const browser = await chromium.launch({ headless: true, executablePath, args: CHROMIUM_CAPTURE_ARGS })
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })
  try {
    await page.addInitScript(() => localStorage.setItem('liencam.ui2.theme', 'dark'))
    await page.goto(`${baseUrl}?newui=1`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
    await dismissMachineModal(page); await closeHomeWindow(page)
    await page.waitForTimeout(1200)
    await page.evaluate(async text => { await window.__camStore.getState().loadProjectFromFile(text) }, suite)
    await page.waitForTimeout(1500)
    console.log('auto:', JSON.stringify(await generate(page)))
    await enterTab(page, 'toolpath')
    await page.waitForTimeout(800)
    await page.evaluate(name => {
      const s = window.__camStore.getState()
      s.setActiveOperation(s.project.setups.flatMap(x => x.operations).find(o => o.name === name).id)
    }, CHAMFER)
    const card = page.getByTestId('operation-card')
    await card.waitFor({ timeout: 20000 })
    const header = card.getByTestId('opschema-group-geometry').locator('.kit-section-header').first()
    if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click()
    await page.waitForTimeout(800)
    // the view frames the Chamfer's toolpath, so the bevel's ring around each hole shows
    const framePath = () => page.getByTestId('ui2-viewtoolbar').getByRole('button').nth(2).click()
    await framePath()
    await page.mouse.move(W / 2, H - 10)
    await page.waitForTimeout(1500)
    await page.screenshot({ path: path.join(out, `${tag}-auto-${W}x${H}.png`) })
    const side = card.getByTestId('operation-card-chamfer-side')
    if (!(await side.count())) { console.log('no side row on this build'); return }
    console.log('row:', (await side.locator('option').allInnerTexts()).join(' | '))
    await side.locator('select').selectOption('outer')
    await page.waitForTimeout(800)
    console.log('flipped:', JSON.stringify(await generate(page)))
    await page.waitForTimeout(1200)
    await framePath()
    await page.mouse.move(W / 2, H - 10)
    await page.waitForTimeout(1500)
    await page.screenshot({ path: path.join(out, `${tag}-outside-${W}x${H}.png`) })
  } finally { await browser.close() }
}
await withViteCaptureServer({ port: 5219, repoRoot: process.cwd(), timeoutMs: 300000, watch: false }, ({ baseUrl }) => run(baseUrl))
