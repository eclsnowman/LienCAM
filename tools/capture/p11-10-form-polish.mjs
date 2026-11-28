// P11-10: pictures of the three field changes in the real app (dark theme, DPR 1).
//   1. Setup > Stock: the Height Z label dragged 40 px right (mid-drag), then released.
//   2. Setup > Stock: right-click on the Name field with its text selected.
//   3. Post: Full Suite Setup 1 with two tools numbered 19 (the WO-2637 case), the tool-number row,
//      resting and with the pointer on the first warned field.
// Usage: node tools/capture/p11-10-form-polish.mjs [tag] [WxH ...]   (default tag "after", 1680x979)
// Output: .test-scratch/p11-10/<tag>-<shot>-<W>x<H>.png
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const args = process.argv.slice(2)
const tag = args.find(a => !/^\d+x\d+$/.test(a)) ?? 'after'
const sizes = args.filter(a => /^\d+x\d+$/.test(a)).map(a => a.split('x').map(Number))
if (sizes.length === 0) sizes.push([1680, 979])
const out = path.resolve('.test-scratch/p11-10')
fs.mkdirSync(out, { recursive: true })
const executablePath = process.env.PW_CHROMIUM || undefined
const suite = fs.readFileSync(path.resolve('Example Projects/Full Suite.camproject'), 'utf8')

async function open(browser, baseUrl, width, height) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
  await page.addInitScript(() => localStorage.setItem('liencam.ui2.theme', 'dark'))
  await page.goto(`${baseUrl}?newui=1`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => !!window.__camStore, null, { timeout: 120000 })
  await dismissMachineModal(page); await closeHomeWindow(page)
  await page.waitForTimeout(1200)
  return page
}

const row = (page, label) => page.locator('.kit-proprow', { has: page.locator('.kit-proprow-label', { hasText: new RegExp(`^${label}$`) }) }).first()

await withViteCaptureServer({ port: 5212, repoRoot: process.cwd(), timeoutMs: 300000, watch: false }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, executablePath, args: CHROMIUM_CAPTURE_ARGS })
  try {
    for (const [w, h] of sizes) {
      const name = shot => path.join(out, `${tag}-${shot}-${w}x${h}.png`)
      // 1 and 2: the Stock card
      let page = await open(browser, baseUrl, w, h)
      await page.getByRole('button', { name: 'Stock', exact: true }).first().click()
      await page.waitForTimeout(1200)
      const label = row(page, 'Height Z').locator('.kit-proprow-label')
      const box = await label.boundingBox()
      const x = box.x + 20, y = box.y + box.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      for (let i = 1; i <= 10; i++) await page.mouse.move(x + i * 4, y)
      await page.waitForTimeout(300)
      await page.screenshot({ path: name('drag-mid') })
      await page.mouse.up()
      await page.waitForTimeout(1200)
      await page.screenshot({ path: name('drag-released') })
      console.log('Height Z after drag:', await row(page, 'Height Z').locator('input').inputValue())
      const nameField = row(page, 'Name').locator('input')
      await nameField.click()
      await nameField.selectText()
      const nb = await nameField.boundingBox()
      await page.mouse.click(nb.x + 30, nb.y + nb.height / 2, { button: 'right' })
      await page.waitForTimeout(500)
      await page.screenshot({ path: name('text-menu') })
      await page.close()

      // 3: the Post card's tool numbers with two tools on T19
      page = await open(browser, baseUrl, w, h)
      await page.evaluate(async text => {
        const { stampGenerationCurrent, move } = await import('/src/tests/post/helpers.ts')
        const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts')
        const project = JSON.parse(text)
        project.machine = createLienCncMachine()
        project.toolLibrary = project.toolLibrary.map(t => t.id === 't-flat' ? { ...t, toolNumber: 19 } : t)
        const setup = project.setups[0]
        setup.operations = setup.operations.filter(op => ['Adaptive Clearing 1', 'Pocket 2', 'Bore 3'].includes(op.name))
        setup.operations.forEach((op, i) => {
          if (op.name === 'Pocket 2') op.toolId = 't-flat'
          op.status = 'ready'
          stampGenerationCurrent(project, setup, op, project.toolLibrary.find(t => t.id === op.toolId))
          const { clearance, bottom } = op.resolvedHeights.machine
          op.toolpathMoves = [
            move({ type: 'rapid', x: 10 * i, y: 0, z: clearance, role: 'rapid' }),
            move({ type: 'feed', x: 10 * i, y: 0, z: bottom, feed: 300, role: 'plunge' }),
            move({ type: 'feed', x: 10 * i + 5, y: 5, z: bottom, feed: 1200, role: 'cut' }),
            move({ type: 'rapid', x: 10 * i + 5, y: 5, z: clearance, role: 'rapid' }),
          ]
        })
        const s = window.__camStore.getState()
        s.setMachineChoiceRequired?.(false)
        window.__camStore.setState({ project: { ...project, setups: [setup], activeSetupId: setup.id }, toolLibrary: project.toolLibrary })
        const { enterWorkspace } = await import('/src/ui2/shell/workspaces.ts')
        enterWorkspace('toolpath')
        ;(await import('/src/ui2/post/commands.ts')).togglePost()
      }, suite)
      await page.getByTestId('post-card').waitFor({ timeout: 60000 })
      await page.waitForTimeout(1500)
      for (let pass = 0; pass < 3; pass++) {
        for (const b of await page.locator('[data-testid="post-card"] .kit-section-header[aria-expanded="false"]').all()) await b.click().catch(() => {})
      }
      const numbers = page.getByTestId('post-tool-numbers')
      await numbers.scrollIntoViewIfNeeded()
      await page.waitForTimeout(800)
      await page.screenshot({ path: name('warning') })
      // the warning's words show on hover (and while the field is selected)
      await page.locator('[data-kit="NumberField"][data-warning]').first().hover()
      await page.waitForTimeout(400)
      await page.screenshot({ path: name('warning-hover') })
      if (process.env.P11_DEBUG) console.log(await page.evaluate(() => { const f = document.querySelector('[data-kit=NumberField][data-warning]'); const cs = getComputedStyle(f); const chain = []; for (let e = f; e && chain.length < 6; e = e.parentElement) chain.push(e.className + ' ' + getComputedStyle(e).display + ' h=' + e.getBoundingClientRect().height + ' pb=' + getComputedStyle(e).paddingBottom); return { h: cs.height, ui2: !!f.closest('[data-ui2]'), hctl: getComputedStyle(f).getPropertyValue('--h-ctl'), rules: [...document.styleSheets].flatMap(s => { try { return [...s.cssRules] } catch { return [] } }).filter(r => r.selectorText && f.matches(r.selectorText.replace(/::?[a-z-]+(\([^)]*\))?/g, (m) => m.startsWith(':not') || m.startsWith(':has') || m.startsWith(':where') || m.startsWith(':is') ? m : '')) && /height|display/.test(r.cssText)).map(r => r.cssText.slice(0, 160)) } }))
      await page.close()
    }
  } finally { await browser.close() }
})
