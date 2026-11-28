// Pick on part, Pocket: click the bracket's pocket floor and report which face the card took.
//   node tools/capture/pocket-floor-pick.mjs [outDir]
import path from 'node:path'
import fs from 'node:fs'
import { chromium } from 'playwright'
import { withViteCaptureServer, dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = process.argv[2] || '.test-scratch/pocket-floor-pick'
fs.mkdirSync(out, { recursive: true })
await withViteCaptureServer({ port: Number(process.env.CAPTURE_PORT || 5291), repoRoot: process.cwd(), timeoutMs: 300000 }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: CHROMIUM_CAPTURE_ARGS })
  const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
  page.on('pageerror', e => console.error('PAGE', e.message))
  await page.addInitScript(() => { window.__m = p => import(p) })
  await page.goto(`${baseUrl}?newui=1`, { waitUntil: 'domcontentloaded', timeout: 180000 })
  await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
  await dismissMachineModal(page)
  const home = page.getByTestId('ui2-start-window')
  if (await home.isVisible().catch(() => false)) await home.getByRole('button', { name: 'Close', exact: true }).click()
  const bytes = fs.readFileSync(path.resolve('test_fixtures/brep/fix_block_pocket.step')).toString('base64')
  const info = await page.evaluate(async ({ bytes }) => {
    const store = window.__camStore
    store.getState().newProject()
    store.getState().setMachineChoiceRequired(false)
    const machine = (await window.__m('/src/lib/machine/liencncSeed.ts')).createLienCncMachine()
    store.getState().setProjectMachine(machine)
    const { importGeometryFile } = await window.__m('/src/lib/import/importGeometryFile.ts')
    const iv = setInterval(() => { const st = window.__camStore.getState(); if (st.importStockChoice) st.resolveImportStockChoice({ kind: 'auto' }) }, 50)
    const raw = Uint8Array.from(atob(bytes), c => c.charCodeAt(0))
    try { await importGeometryFile(new File([raw], 'fix_block_pocket.step'), store.getState()) } finally { clearInterval(iv) }
    const geo = store.getState().project.geometry.find(g => g.loaded && g.type === 'brep')
    const { newSetupAroundParts } = await window.__m('/src/ui2/setup/setupWorkflow.ts')
    const setupId = newSetupAroundParts([{ partId: geo.id, partKind: 'geometry' }])
    store.getState().setActiveSetup(setupId)
    return { geoId: geo.id }
  }, { bytes })
  await page.getByTestId('ui2-tab-toolpath').click()
  await page.waitForTimeout(1500)
  const results = []
  const views = (process.env.VIEWS || 'top,iso,front').split(',')
  for (const view of views) {
    await page.evaluate(`(async()=>{const c=await import('/src/ui2/operation-card/index.ts');c.cancelOperationCreate();c.requestOperationCreate('pocket_2d')})()`)
    const g = page.locator('[data-testid="operation-card"] [data-testid="opschema-group-geometry"] > .kit-section-header')
    if (await g.count() && await g.getAttribute('aria-expanded') === 'false') await g.click()
    await page.waitForTimeout(500); if (await page.getByTestId('operation-card-face-pick-start').count()) await page.getByTestId('operation-card-face-pick-start').click()
    await page.evaluate(v => window.__cncViewport.setCameraView(v), view)
    await page.waitForTimeout(800)
    for (const [name, p] of [['floor-corner', { x: 22, y: 22, z: 12 }], ['floor-mid', { x: 25, y: 30, z: 12 }], ['floor-near-wall', { x: 17, y: 30, z: 12 }]]) {
      const scr = await page.evaluate(({ id, p }) => window.__camDebug.partPointToScreen(id, p.x, p.y, p.z), { id: info.geoId, p })
      if (!scr) { results.push({ view, name, scr: null }); continue }
      await page.screenshot({ path: `${out}/${view}-${name}-before.png` })
      await page.mouse.move(scr.x, scr.y); await page.waitForTimeout(300)
      await page.mouse.click(scr.x, scr.y)
      await page.waitForTimeout(1500)
      const picked = await page.evaluate(() => {
        const s = window.__camStore.getState(); const geo = s.project.geometry.find(g => g.type === 'brep')
        const la = geo.layers2d?.[geo.layers2d.length - 1]
        return { layer: la?.name, z: la?.projectionPlane?.origin.z }
      })
      const note = await page.getByTestId('operation-card-face-pick-note').count() ? 'note' : ''
      results.push({ view, name, scr, picked, note })
      await page.screenshot({ path: `${out}/${view}-${name}-after.png` })
      // re-arm
      await page.evaluate(`(async()=>{const c=await import('/src/ui2/operation-card/index.ts');c.cancelOperationCreate();c.requestOperationCreate('pocket_2d')})()`)
      if (await g.count() && await g.getAttribute('aria-expanded') === 'false') await g.click()
      await page.waitForTimeout(500); if (await page.getByTestId('operation-card-face-pick-start').count()) await page.getByTestId('operation-card-face-pick-start').click()
      await page.waitForTimeout(300)
    }
  }
  if (process.env.MAP) {
    await page.evaluate(`(async()=>{const c=await import('/src/ui2/operation-card/index.ts');c.cancelOperationCreate();c.requestOperationCreate('pocket_2d')})()`)
    await page.waitForTimeout(500)
    await page.evaluate(v => window.__cncViewport.setCameraView(v), process.env.MAP)
    await page.waitForTimeout(800)
    const rows = await page.evaluate(async ({ id }) => {
      const vp = window.__cncViewport
      const cv = vp.renderer.domElement
      const r = cv.getBoundingClientRect()
      const out = []
      for (let y = 330; y <= 620; y += 10) {
        let line = ''
        for (let x = 520; x <= 1100; x += 6) {
          let hit = null
          vp.setBrepPickHoverCallback(sel => { hit = sel })
          vp.brepHoverKey = 'x'
          cv.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, bubbles: true }))
          line += hit ? (hit.index === 2 ? 'T' : hit.index === 14 ? 'F' : String(hit.index % 10)) : '.'
        }
        out.push(line)
      }
      return out
    }, { id: info.geoId })
    console.log(rows.join('\n'))
  }
  console.log(JSON.stringify(results, null, 1))
  await browser.close()
})
