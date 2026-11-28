// Warning hover text stays inside its card: the chamfer tip offset warning at 1680x979, 1680x1050, 4K.
// Usage: node tools/capture/warning-tip-fit.mjs [tag] ; output .test-scratch/tipfit/<tag>-<W>x<H>.png + fit facts
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const tag = process.argv[2] ?? 'after'
const out = path.resolve('.test-scratch/tipfit'); fs.mkdirSync(out, { recursive: true })
const suite = fs.readFileSync(path.resolve('Example Projects/Full Suite.camproject'), 'utf8')
const sizes = [[1680, 979, 1], [1680, 1050, 1], [3840, 2160, 1.5]]
await withViteCaptureServer({ port: 5213, repoRoot: process.cwd(), timeoutMs: 300000, watch: false }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PW_CHROMIUM || undefined, args: CHROMIUM_CAPTURE_ARGS })
  try {
    for (const [w, h, scale] of sizes) {
      const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 })
      await page.addInitScript(s => { localStorage.setItem('liencam.ui2.theme', 'dark'); if (s !== 1) localStorage.setItem('liencam.ui2.scale', String(s)) }, scale)
      await page.goto(`${baseUrl}?newui=1`, { waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => !!window.__camStore, null, { timeout: 120000 })
      await dismissMachineModal(page); await closeHomeWindow(page)
      await page.evaluate(async text => {
        const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts')
        const project = JSON.parse(text); project.machine = createLienCncMachine()
        const setup = project.setups[0]
        const op = setup.operations.find(o => o.id === 'wo2935-plate-chamfer')
        op.chamferTipOffset = { usedMm: 0.2, auto: op.params.tipOffsetAuto === true, limitedBy: ['floor'], clearMm: 0.3 }
        if (!op.params.tipOffsetAuto) op.chamferTipOffset.usedMm = op.params.tipOffset
        window.__camStore.setState({ project: { ...project, activeSetupId: setup.id }, toolLibrary: project.toolLibrary })
        const { enterWorkspace } = await import('/src/ui2/shell/workspaces.ts'); enterWorkspace('toolpath')
        ;(await import('/src/ui2/toolpath/actions.ts')).selectOperation(setup.id, op.id)
      }, suite)
      await page.waitForTimeout(2000)
      for (const name of ['PASSES', 'GEOMETRY', 'HEIGHTS', 'LINKING']) {
        if (await page.locator('[data-kit="NumberField"][data-warning]').count()) break
        await page.locator('.kit-section-header', { hasText: name }).first().click().catch(() => {})
        await page.waitForTimeout(400)
      }
      const field = page.locator('[data-kit="NumberField"][data-warning]').first()
      await field.waitFor({ timeout: 8000 }).catch(async e => {
        await page.screenshot({ path: path.join(out, 'debug.png') })
        console.log(await page.evaluate(() => ({ sel: window.__camStore.getState().selectedOperationId, tip: document.querySelectorAll('[data-testid*=tip]').length, card: !!document.querySelector('[data-testid=operation-card]') })))
        throw e
      })
      await field.scrollIntoViewIfNeeded(); await field.hover(); await page.waitForTimeout(500)
      const facts = await page.evaluate(() => {
        const f = document.querySelector('[data-kit="NumberField"][data-warning]'); const tip = f.querySelector('.kit-warning-tip')
        const t = tip.getBoundingClientRect(); const c = f.closest('.kit-card, .kit-window, .kit-dialog, [data-ui2-card]')?.getBoundingClientRect()
        return { tip: [t.left, t.top, t.right, t.bottom].map(Math.round), card: c && [c.left, c.top, c.right, c.bottom].map(Math.round), vw: innerWidth, vh: innerHeight }
      })
      console.log(w, h, JSON.stringify(facts))
      await page.screenshot({ path: path.join(out, `${tag}-${w}x${h}.png`) })
      await page.close()
    }
  } finally { await browser.close() }
})
