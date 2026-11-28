// Warning-sentence sweep (owner 11-25 ruling on #2318): pictures of the warnings it changes, in the
// real app (dark theme, DPR 1, the LienCNC V2 machine, no dev test controls).
//   1. Post: Full Suite Setup 1 with two tools numbered 19 (the WO-2637 case): the tool-number
//      section resting, then with the pointer on the warned field.
//   2. Toolpath: a new Drill on a flat plate with 5.05 mm holes and a 6 mm drill: the holes list
//      resting, then with the pointer on the sign.
//   3. Setup > Stock: Height Z typed as "abc": the field resting, then with the pointer on it.
// Usage: node tools/capture/warning-sweep.mjs [tag] [WxH ...]   (default tag "after", 1680x979)
// Output: .test-scratch/warning-sweep/<tag>-<shot>-<W>x<H>.png
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const args = process.argv.slice(2)
const tag = args.find(a => !/^\d+x\d+$/.test(a)) ?? 'after'
const sizes = args.filter(a => /^\d+x\d+$/.test(a)).map(a => a.split('x').map(Number))
if (sizes.length === 0) sizes.push([1680, 979])
const out = path.resolve('.test-scratch/warning-sweep')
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

async function hoverFirst(page, selectors) {
  for (const sel of selectors) {
    const el = page.locator(sel).first()
    if (await el.count()) { await el.hover(); await page.mouse.move(...Object.values(await el.boundingBox().then(b => ({ x: b.x + b.width / 2 + 1, y: b.y + b.height / 2 })))); await page.waitForTimeout(2000); return true }
  }
  return false
}

await withViteCaptureServer({ port: 5213, repoRoot: process.cwd(), timeoutMs: 300000, watch: false }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, executablePath, args: CHROMIUM_CAPTURE_ARGS })
  try {
    for (const [w, h] of sizes) {
      const name = shot => path.join(out, `${tag}-${shot}-${w}x${h}.png`)
      // 1: the Post card's tool numbers with two tools on T19
      let page = await open(browser, baseUrl, w, h)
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
        window.__camStore.getState().setMachineChoiceRequired?.(false)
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
      await page.getByTestId('post-tool-numbers').scrollIntoViewIfNeeded()
      await page.waitForTimeout(800)
      await page.screenshot({ path: name('post') })
      await hoverFirst(page, ['[data-kit="NumberField"][data-warning]'])
      await page.screenshot({ path: name('post-hover') })
      await page.close()

      // 2: a Drill on a flat plate, 6 mm drill in 5.05 mm holes
      page = await open(browser, baseUrl, w, h)
      await page.evaluate(async () => {
        const ring = (cx, cy, r, n = 32) => Array.from({ length: n }, (_, i) => ({ x: cx + r * Math.cos(2 * Math.PI * i / n), y: cy + r * Math.sin(2 * Math.PI * i / n) }))
        const loop = (id, points) => ({ id, closed: true, type: 'contour', layerId: '0', area: 0, points })
        const loops = [loop('outline', [{ x: 5, y: 5 }, { x: 95, y: 5 }, { x: 95, y: 75 }, { x: 5, y: 75 }]),
          loop('h1', ring(15, 15, 2.525)), loop('h2', ring(85, 15, 2.525)), loop('h3', ring(85, 65, 2.525)), loop('h4', ring(15, 65, 2.525)),
          loop('bore-inner', ring(50, 40, 5))]
        const box = { min: { x: 0, y: 0, z: -5 }, max: { x: 100, y: 80, z: 0 }, size: { x: 100, y: 80, z: 5 }, center: { x: 50, y: 40, z: -2.5 } }
        const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit', bounds: box, position: { x: 0, y: 0, z: -5 } }
        const plate = { id: 'plate', name: 'Plate', filename: 'Plate.dxf', loaded: true, type: 'curves_2d', format: 'dxf', stockId: stock.id,
          boundingBox: { min: { x: 5, y: 5, z: 0 }, max: { x: 95, y: 75, z: 0 }, size: { x: 90, y: 70, z: 0 }, center: { x: 50, y: 40, z: 0 } },
          position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loops }
        const shank = { fluteLength: 30, shankDiameter: 6, overallLength: 60, numberOfFlutes: 2,
          feedsAndSpeeds: { default: { rpm: 3000, feedRate: 150, plungeRate: 150, depthOfCut: 5, stepover: 0 } } }
        const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts')
        const drill6 = { ...shank, id: 'drill6', name: '6 mm drill', type: 'drill', diameter: 6, angleFromAxisDeg: 59, toolNumber: 6 }
        const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
          stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
          wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 0 },
            xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } } }
        const store = window.__camStore
        store.getState().setMachineChoiceRequired?.(false)
        store.setState({ toolLibrary: [drill6], project: { ...store.getState().project, machine: createLienCncMachine(), setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry: [plate] } })
        const { enterWorkspace } = await import('/src/ui2/shell/workspaces.ts')
        enterWorkspace('toolpath')
        const card = { ...(await import('/src/ui2/operation-card/index.ts')), ...(await import('/src/ui2/operation-card/createTarget.ts')) }
        card.requestOperationCreate('drill')
        card.editLiveDraft('params.geometryId', 'plate')
        card.editLiveDraft('toolId', 'drill6')
      })
      await page.waitForTimeout(2000)
      await page.locator('.kit-section-header', { hasText: /^\s*geometry/i }).first().click()
      await page.getByTestId('operation-card-holes').waitFor({ timeout: 20000 })
      await page.getByTestId('operation-card-holes').scrollIntoViewIfNeeded()
      await page.waitForTimeout(1200)
      await page.screenshot({ path: name('drill') })
      await hoverFirst(page, ['[data-testid^="operation-card-drill-too-big-"]', '[data-testid="operation-card-drill-too-big"]'])
      await page.screenshot({ path: name('drill-hover') })
      await page.close()

      // 3: a number that cannot be read (Setup > Stock, Height Z = "abc"), resting and with the pointer on it
      page = await open(browser, baseUrl, w, h)
      await page.getByRole('button', { name: 'Stock', exact: true }).first().click()
      await page.waitForTimeout(1200)
      const heightRow = page.locator('.kit-proprow', { has: page.locator('.kit-proprow-label', { hasText: /^Height Z$/ }) }).first()
      const heightInput = heightRow.locator('input')
      await heightInput.click(); await heightInput.fill('abc'); await heightInput.press('Enter')
      await heightInput.evaluate(el => el.blur())
      await page.mouse.move(w / 2, h / 2)
      await page.waitForTimeout(800)
      await page.screenshot({ path: name('field-error') })
      await heightInput.hover()
      await page.waitForTimeout(800)
      await page.screenshot({ path: name('field-error-hover') })
      await page.close()
    }
  } finally { await browser.close() }
})
