// P7-20 SCREENS: the Setup card's Stock section, Auto (side margins) and Fixed (Align part), on the
// real app. Runs on main (before) and on the branch (after): CAPTURE_TAG=before|after, OUT=<dir>.
// node tools/capture/stock-sides-align.mjs
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const tag = process.env.CAPTURE_TAG || 'after'
const out = path.resolve(process.env.OUT || 'docs/design/cards/p7-20')
fs.mkdirSync(out, { recursive: true })
const VIEWS = [[1680, 979], [1680, 1050], [3840, 2160]]
// a 60 x 40 plate with one hole
const dxf = ['0','SECTION','2','ENTITIES','0','LWPOLYLINE','8','Outline','90','4','70','1','10','0','20','0','10','60','20','0','10','60','20','40','10','0','20','40','0','CIRCLE','8','Holes','10','30','20','20','40','6','0','ENDSEC','0','EOF'].join('\n') + '\n'

await withViteCaptureServer({ port: Number(process.env.PORT || 5199), repoRoot: process.cwd(), timeoutMs: 300000, watch: false }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) })
  try {
    for (const [width, height] of VIEWS) {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
      await page.addInitScript(() => localStorage.setItem('liencam.ui2.theme', 'dark'))
      await page.goto(`${baseUrl}?newui=1`, { waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => !!window.__camStore, null, { timeout: 120000 })
      await dismissMachineModal(page); await closeHomeWindow(page)
      await page.evaluate(async dxfText => {
        window.__camStore.getState().newProject()
        const { importGeometryFile } = await import('/src/lib/import/importGeometryFile.ts')
        window.p720 = importGeometryFile(new File([dxfText], 'Plate.dxf'), window.__camStore.getState())
      }, dxf)
      await Promise.race([
        page.waitForFunction(() => window.__camStore.getState().importStockChoice !== null, null, { timeout: 15000 })
          .then(() => page.evaluate(() => window.__camStore.getState().resolveImportStockChoice({ kind: 'auto' }))),
        page.evaluate(() => window.p720),
      ]).catch(() => {})
      await page.evaluate(() => window.p720)
      // Setup A cuts an auto stock round the plate, zero on the stock's front-left top corner
      await page.evaluate(async () => {
        const st = window.__camStore
        const { addAutoStockRow, setPartStock } = await import('/src/store/slices/setup.ts')
        const plate = st.getState().project.geometry[0]
        const stockId = addAutoStockRow(n => `Auto Stock ${n}`)
        setPartStock(plate.id, stockId)
        const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
        const setup = {
          id: 'sa', name: 'Setup A', stock: {}, operations: [], notes: '',
          wcs: { id: 'w', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
            stockId, originBinding: { kind: 'stock_corner', stockId, cornerRow: 2, cornerCol: 0, cornerFace: 'top' } },
          partLinks: [{ id: 'l', partId: plate.id, partKind: 'geometry', pose, turn: 'none' }],
        }
        st.setState(s => ({ project: { ...s.project, setups: [setup], activeSetupId: 'sa' } }))
      })
      await dismissMachineModal(page); await closeHomeWindow(page)
      await page.getByTestId('ui2-tab-setup').click()
      if (process.env.DEBUG) {
        await page.screenshot({ path: path.join(out, 'debug.png') })
        console.log(await page.evaluate(() => { const p = window.__camStore.getState().project; return JSON.stringify({ setups: p.setups.map(s => s.name), geo: p.geometry.map(g => g.name), choice: window.__camStore.getState().importStockChoice }) }))
      }
      await page.locator('[data-testid^="browser-row-setup:"]').first().click()
      const card = page.getByTestId('setup-card')
      await card.waitFor({ timeout: 20000 })
      const name = `${width}x${height}`
      const type = async (testId, value) => {
        const input = card.getByTestId(testId).locator('input').first()
        await input.fill(String(value)); await input.press('Tab')
      }
      // Auto: 5 / 0 / 0 / 5 on the branch (main has the one Sides margin)
      if (await card.getByTestId('setup-stock-offset-left').count()) {
        await type('setup-stock-offset-left', 5); await type('setup-stock-offset-right', 0)
        await type('setup-stock-offset-front', 0); await type('setup-stock-offset-back', 5)
      }
      await page.evaluate(() => window.__cncViewport?.setView?.('top'))
      await page.evaluate(() => window.__cncViewport?.fitAll?.())
      await page.waitForTimeout(800)
      await page.screenshot({ path: path.join(out, `${tag}-auto-${name}.png`) })
      // Fixed: a 100 x 80 blank; on the branch the part goes to the front-left corner
      await card.getByTestId('setup-stock-kind-fixed').click()
      await page.waitForTimeout(300)
      await type('setup-stock-size-x', 100); await type('setup-stock-size-y', 80)
      if (await card.getByTestId('setup-stock-align').count()) {
        await card.getByTestId('setup-stock-align-front').click()
        await card.getByTestId('setup-stock-align-left').click()
      }
      await page.evaluate(() => window.__cncViewport?.fitAll?.())
      await page.waitForTimeout(800)
      await page.screenshot({ path: path.join(out, `${tag}-fixed-${name}.png`) })
      if (width === 1680 && height === 979) {
        await card.getByTestId('setup-card-stock').screenshot({ path: path.join(out, `${tag}-fixed-card-crop.png`) })
        const facts = await page.evaluate(() => {
          const p = window.__camStore.getState().project
          return { fixed: p.sceneStock.fixedStocks, wcs: p.setups.map(s => s.wcs.origin), geo: p.geometry.map(g => g.boundingBox) }
        })
        fs.writeFileSync(path.join(out, `${tag}-facts.json`), JSON.stringify(facts, null, 2))
      }
      await page.close()
    }
  } finally { await browser.close() }
})
console.log('done', out)
