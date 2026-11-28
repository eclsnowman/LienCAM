// P1-129 (owner 11-25): a Chamfer whose V tip cuts full depth into stock no earlier operation removed shows a
// warning sign on its card, the holes named on hover. Real app, Full Suite: its "bolts mouth bevel" Chamfer
// (a) where it ships, after the bores (no sign), and (b) moved to the top of the setup, before anything has cut
// the holes (sign, then hovered). Prints a hash of the Chamfer's moves in each scene, so the same run on main
// shows the cut is byte-identical.
// Usage: node tools/capture/p1-129-tip-uncut.mjs [tag] [WxH] [--url http://127.0.0.1:5173/]
// Output: .test-scratch/p1-129/<tag>-<scene>-<W>x<H>.png
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { chromium } from 'playwright'
import { enterTab } from './lib/newui.mjs'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const args = process.argv.slice(2)
const flag = name => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1] }
const givenUrl = flag('--url')
const tag = args.find(a => !/^\d+x\d+$/.test(a)) ?? 'after'
const [W, H] = (args.find(a => /^\d+x\d+$/.test(a)) ?? '1680x979').split('x').map(Number)
const out = path.resolve('.test-scratch/p1-129')
fs.mkdirSync(out, { recursive: true })
const executablePath = process.env.PW_CHROMIUM || undefined
const suite = fs.readFileSync(path.resolve('Example Projects/Full Suite.camproject'), 'utf8')
const CHAMFER = 'Plate - modeled 0.25mm bolts mouth bevel'

async function open(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })
  await page.addInitScript(() => localStorage.setItem('liencam.ui2.theme', 'dark'))
  await page.goto(`${baseUrl}?newui=1`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
  await dismissMachineModal(page); await closeHomeWindow(page)
  await page.waitForTimeout(1200)
  await page.evaluate(async text => { await window.__camStore.getState().loadProjectFromFile(text) }, suite)
  await page.waitForTimeout(1500)
  return page
}

/** Generate the setup's operations up to and including the Chamfer, in order; the Chamfer selected. */
async function generateThrough(page, moveFirst) {
  return page.evaluate(async ({ name, moveFirst }) => {
    const store = window.__camStore
    const setupOf = () => store.getState().project.setups.find(s => s.operations.some(o => o.name === name))
    if (moveFirst) {
      const from = setupOf().operations.findIndex(o => o.name === name)
      store.getState().reorderOperations(setupOf().id, from, 0)
    }
    const setup = setupOf()
    const upTo = setup.operations.findIndex(o => o.name === name)
    const settle = async id => {
      for (let t = 0; t < 1200; t++) {
        const op = setupOf().operations.find(o => o.id === id)
        if (op.status === 'ready' || op.status === 'error') return op
        await new Promise(r => setTimeout(r, 250))
      }
      throw new Error(`timed out generating ${id}`)
    }
    for (const op of setup.operations.slice(0, upTo + 1)) {
      if (!op.enabled) continue
      await store.getState().computeOperationToolpath(setup.id, op.id)
      await settle(op.id)
    }
    const chamfer = setupOf().operations.find(o => o.name === name)
    store.getState().setActiveOperation(chamfer.id)
    return { status: chamfer.status, error: chamfer.errorMessage, moves: chamfer.toolpathMoves, tip: chamfer.tipIntoStock }
  }, { name: CHAMFER, moveFirst })
}

async function scene(browser, baseUrl, name, moveFirst) {
  const page = await open(browser, baseUrl)
  try {
    const result = await generateThrough(page, moveFirst)
    await enterTab(page, 'toolpath')
    await page.waitForTimeout(800)
    await page.evaluate(name => {
      const s = window.__camStore.getState()
      const op = s.project.setups.flatMap(x => x.operations).find(o => o.name === name)
      s.setActiveOperation(op.id)
    }, CHAMFER)
    await page.waitForTimeout(800)
    const hash = crypto.createHash('sha256').update(JSON.stringify(result.moves ?? null)).digest('hex').slice(0, 12)
    console.log(`${name}: ${result.status}${result.error ? ` (${result.error})` : ''}; ${result.moves?.length ?? 0} moves sha256 ${hash}; reading ${JSON.stringify(result.tip ?? null)}`)
    await page.mouse.move(W / 2, H - 10)
    await page.waitForTimeout(1500)
    await page.screenshot({ path: path.join(out, `${tag}-${name}-${W}x${H}.png`) })
    const sign = page.getByTestId('operation-card-tip-uncut')
    if (await sign.count()) {
      const b = await sign.first().boundingBox()
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
      await page.waitForTimeout(1500)
      await page.screenshot({ path: path.join(out, `${tag}-${name}-hover-${W}x${H}.png`) })
      console.log(`${name}: sign words "${await sign.first().locator('.kit-sign-words').innerText()}"`)
    } else console.log(`${name}: no sign`)
  } finally { await page.close() }
}

const run = async baseUrl => {
  const browser = await chromium.launch({ headless: true, executablePath, args: CHROMIUM_CAPTURE_ARGS })
  try {
    await scene(browser, baseUrl, 'after-bores', false)
    await scene(browser, baseUrl, 'chamfer-first', true)
  } finally { await browser.close() }
}
if (givenUrl) await run(givenUrl)
else await withViteCaptureServer({ port: 5217, repoRoot: process.cwd(), timeoutMs: 300000, watch: false }, ({ baseUrl }) => run(baseUrl))
