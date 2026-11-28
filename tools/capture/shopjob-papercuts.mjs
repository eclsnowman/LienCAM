// Shop-job QA 11-27 papercuts 6-8, real app. Usage: node tools/capture/shopjob-papercuts.mjs <tag> [WxH]
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const tag = process.argv[2] ?? 'after'
const [W, H] = (process.argv[3] ?? '1680x979').split('x').map(Number)
const out = path.resolve('.test-scratch/shopjob-papercuts')
fs.mkdirSync(out, { recursive: true })

const run = async baseUrl => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PW_CHROMIUM || '/opt/pw-browsers/chromium', args: CHROMIUM_CAPTURE_ARGS })
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })
  page.on('pageerror', e => console.log('pageerror', String(e).slice(0, 200)))
  await page.addInitScript(() => { window.__benchModule = p => import(p); localStorage.setItem('liencam.ui2.theme', 'dark') })
  await page.goto(`${baseUrl}?newui=1`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
  await dismissMachineModal(page); await closeHomeWindow(page)
  const setup = async partUrl => page.evaluate(async ({ partUrl }) => {
    const store = window.__camStore
    store.getState().newProject()
    store.getState().setMachineChoiceRequired(false)
    const tools = [{ id: 't-flat', name: '6 mm flat end mill', type: 'flat_end_mill', diameter: 6, fluteLength: 30, shankDiameter: 6, overallLength: 70, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '', toolNumber: 1,
      feedsAndSpeeds: { default: { rpm: 12000, feedRate: 800, plungeRate: 200, depthOfCut: 2, stepover: 2.4 } } }]
    store.setState({ toolLibrary: tools })
    const machine = (await window.__benchModule('/src/lib/machine/liencncSeed.ts')).createLienCncMachine()
    store.getState().setProjectMachine(machine)
    const { importGeometryFile } = await window.__benchModule('/src/lib/import/importGeometryFile.ts')
    const iv = setInterval(() => { const st = window.__camStore.getState(); if (st.importStockChoice) st.resolveImportStockChoice({ kind: 'auto' }) }, 50)
    const r = await fetch(partUrl); if (!r.ok) throw new Error('fetch ' + r.status)
    try { await importGeometryFile(new File([await r.arrayBuffer()], 'part.step'), store.getState()) } finally { clearInterval(iv) }
    const geo = store.getState().project.geometry.find(g => g.loaded && !g.workholding)
    const { newSetupAroundParts } = await window.__benchModule('/src/ui2/setup/setupWorkflow.ts')
    const setupId = newSetupAroundParts([{ partId: geo.id, partKind: 'geometry' }])
    store.getState().setActiveSetup(setupId)
    return { setupId, geoId: geo.id, type: geo.type, loops: (geo.loops ?? []).length, layers: (geo.layers2d ?? []).length }
  }, { partUrl })
  const shot = n => page.screenshot({ path: path.join(out, `${tag}-${n}-${W}x${H}.png`) })

  // ---- 6 + 7: plate, Contour, whole part
  console.log('plate', await setup(encodeURI('/Sample Parts/Step Test With Holes.step')))
  await page.getByTestId('ui2-tab-toolpath').click(); await page.waitForTimeout(1500)
  await page.evaluate(async () => {
    const c = await window.__benchModule('/src/ui2/operation-card/createTarget.ts'); c.requestOperationCreate('contour_2d')
  })
  await page.waitForTimeout(1200)
  await page.locator('.opcard').getByText('GEOMETRY', { exact: true }).first().click().catch(async () => { await page.getByText(/^Geometry$/i).first().click() })
  await page.waitForTimeout(600)
  console.log((await page.evaluate(() => [...document.querySelectorAll('.opcard [data-testid]')].map(e => e.dataset.testid))).join(','))
  await page.getByTestId('operation-card-section-take').click(); await page.waitForTimeout(2500)
  const geoText = () => page.getByTestId('operation-card-geometry-name').textContent().catch(() => '(none)')
  console.log('after section:', await geoText())
  // the machinist's path: the part chosen from the geometry list selects every loop (no loop pick stored)
  await page.evaluate(async ({ geoId }) => {
    const c = await window.__benchModule('/src/ui2/operation-card/createTarget.ts')
    c.cancelOperationCreate(); c.requestOperationCreate('contour_2d'); c.editLiveDraft('params.geometryId', geoId)
  }, { geoId: (await page.evaluate(() => window.__camStore.getState().project.geometry.find(g => g.loaded && !g.workholding).id)) })
  await page.waitForTimeout(1500)
  console.log('whole part chosen:', await geoText())
  await shot('1b-whole-part')
  const loopsSec = page.getByTestId('operation-card-loops')
  console.log('loop list present:', await loopsSec.count())
  if (await loopsSec.count()) {
    await loopsSec.getByText(/loops/i).first().click().catch(() => console.log('loops head click failed'))
    await page.waitForTimeout(400)
  }
  await shot('2-loops-all')
  const firstLoop = page.locator('[data-kit="Toggle"][data-testid^="operation-card-loop-"]').nth(0)
  console.log('loop toggles:', await page.locator('[data-kit="Toggle"][data-testid^="operation-card-loop-"]').count())
  if (await firstLoop.count()) {
    await page.locator('[data-kit="Toggle"][data-testid^="operation-card-loop-"]').nth(4).hover({ force: true }); await page.waitForTimeout(300); await shot('3-loop-hover')
    await firstLoop.locator('input').click({ force: true }); await page.waitForTimeout(800)
  }
  console.log('after untick:', await geoText(), '| loop list present:', await page.getByTestId('operation-card-loops').count(), '| heights:', await page.getByTestId('opschema-group-heights').textContent())
  await shot('4-after-untick')

  // ---- 7: Pick on part, then a click on empty space
  await page.getByTestId('operation-card-face-pick-start').click().catch(() => console.log('no pick start (floor?)'))
  await page.waitForTimeout(500)
  await page.mouse.click(1000, 260); await page.waitForTimeout(700)
  console.log('card still open after missed click:', await page.getByTestId('operation-card').count())
  await shot('5-after-missed-click')

  // ---- 8: Target end Automatic -> WCS Z on the bracket
  console.log('bracket', await setup(encodeURI('/Sample Parts/fix_block_pocket.step')))
  await page.waitForTimeout(800)
  await page.getByTestId('ui2-tab-toolpath').click(); await page.waitForTimeout(1200)
  await page.evaluate(async () => {
    const c = await window.__benchModule('/src/ui2/operation-card/createTarget.ts'); c.requestOperationCreate('contour_2d')
  })
  await page.waitForTimeout(1000)
  await shot('6a-bracket-card')
  await page.locator('.opcard').getByText('GEOMETRY', { exact: true }).first().click({ timeout: 5000 }).catch(() => console.log('geometry head: not clicked'))
  await page.waitForTimeout(500)
  await page.getByTestId('operation-card-section-take').click(); await page.waitForTimeout(2500)
  await page.getByText(/top 0 · bottom/).first().click().catch(() => console.log('heights click failed'))
  await page.waitForTimeout(600)
  console.log((await page.evaluate(() => [...document.querySelectorAll('[data-testid^="opschema-heightPlan"]')].map(e => e.dataset.testid))).join(','))
  const endSel = page.locator('[data-testid="opschema-heightPlan.mode"] select, [data-testid="opschema-heightPlan.mode"]').first()
  console.log('end control:', await page.getByTestId('opschema-heightPlan.mode').count())
  console.log('heights text:', (await page.getByTestId('opschema-group-heights').textContent()).slice(0, 200))
  await shot('6-target-auto')
  await page.getByTestId('opschema-heightPlan.mode').locator('select').selectOption('explicit_depth').catch(async e => {
    console.log('select failed, trying segmented', String(e).slice(0, 80))
    await page.getByTestId('opschema-heightPlan.mode').getByText(/WCS/).click()
  })
  await page.waitForTimeout(1000)
  console.log('target value after:', await page.evaluate(() => [...document.querySelectorAll('[data-testid="opschema-heightPlan.explicitTargetWcsMm"] input, [data-testid="opschema-heightPlan.explicitTargetWcsMm-row"] input')].map(i => i.value).join('|')))
  await shot('7-target-wcs')
  await page.close(); await browser.close()
}
await withViteCaptureServer({ port: 5231, repoRoot: process.cwd(), timeoutMs: 300000, watch: false }, ({ baseUrl }) => run(baseUrl))
