// P5-2 (variable-radius fillet): Plate-NEMA17 in Design, its four top side edges picked with real
// viewport clicks, Fillet set to Variable 0.5 -> 3 mm, the live preview, Finish, then Save, a fresh
// page, Open the saved file and read the part back. CAPTURE_SIZE=979 (default) | 1050 | 4k.
//   PW_CHROMIUM=... node tools/capture/fillet-variable-p5-2.mjs
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeHomeWindow, dismissMachineModal, runCaptureHarness } from './lib/harness.mjs'

const size = process.env.CAPTURE_SIZE || '979'
const viewport = size === '4k' ? { width: 3840, height: 2160 } : { width: 1680, height: Number(size) }
const tag = size === '4k' ? '3840x2160' : `1680x${size}`
const outDir = `.test-scratch/p5-2/${tag}`
const START = 0.5
const END = 3.5

await runCaptureHarness({ port: Number(process.env.CAPTURE_PORT || 5241), outDir, viewport, timeoutMs: 600000 }, async ({ page, capture, }) => {
  page.setDefaultTimeout(120000)
  const facts = { tag }
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
    const s = window.__camStore.getState()
    const id = s.addModelItem()
    s.renameModelItem(id, 'Plate-NEMA17')
    await s.openModelItem(id)
  })
  await page.waitForFunction(() => !!window.__solidsWorkbenchHooks?.client)
  await page.getByTestId('workbench-import-step-input').setInputFiles(path.resolve('src/tests/fixtures/WO-2935/attempt3/Plate-NEMA17.stl'))
  await page.waitForFunction(() => window.__solidsWorkbenchHooks.getExportBodies().some(b => b.visible))
  const view = async () => {
    await page.getByTestId('ui2-vtool-model-iso').click()
    await page.getByTestId('ui2-vtool-model-fit').click()
    await page.waitForTimeout(1500)
  }
  await view()
  // the plate's four top side edges, at their middles, from the body's own box, onto the canvas
  const edges = () => page.evaluate(() => {
    const h = window.__solidsWorkbenchHooks
    const id = h.getExportBodies().find(b => b.visible).id
    const c = h.getBodyPresentationIdentity(id).cache
    c.geometry.computeBoundingBox()
    const b = c.geometry.boundingBox
    const mx = (b.min.x + b.max.x) / 2, my = (b.min.y + b.max.y) / 2, z = b.max.z
    const canvas = document.querySelector('[data-testid="solids-workbench-canvas"]').getBoundingClientRect()
    const at = p => { const q = h.projectToCanvas(p); return q === null ? null : { x: canvas.left + q.x, y: canvas.top + q.y } }
    // 0.15 mm in from each edge, on the top face, so the click lands on the plate
    return { box: { min: b.min, max: b.max }, picks: [
      at({ x: mx, y: b.min.y + 0.15, z }), at({ x: b.max.x - 0.15, y: my, z }),
      at({ x: mx, y: b.max.y - 0.15, z }), at({ x: b.min.x + 0.15, y: my, z }),
    ] }
  })
  const volume = () => page.evaluate(() => {
    const h = window.__solidsWorkbenchHooks
    const id = h.getExportBodies().find(b => b.visible).id
    const g = h.getBodyPresentationIdentity(id).cache.geometry
    const p = g.getAttribute('position'), idx = g.getIndex()
    let v = 0
    const n = idx ? idx.count : p.count
    for (let i = 0; i < n; i += 3) {
      const [a, bb, cc] = [0, 1, 2].map(k => (idx ? idx.getX(i + k) : i + k))
      const ax = p.getX(a), ay = p.getY(a), az = p.getZ(a), bx = p.getX(bb), by = p.getY(bb), bz = p.getZ(bb), cx = p.getX(cc), cy = p.getY(cc), cz = p.getZ(cc)
      v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)
    }
    return Math.abs(v / 6)
  })
  const live = () => page.evaluate(() => window.__solidsWorkbenchHooks.getExportBodies().some(b => b.visible))
  const shot = async name => { await page.waitForTimeout(800); await capture(`${name}-${tag}.png`, { provenance: live }) }
  const g = await edges()
  facts.box = g.box
  facts.volumeBefore = await volume()
  const card = page.getByTestId('model-feature-card')

  const modify = page.getByTestId('ui2-group-model-modify')
  const fillet = modify.getByRole('button', { name: 'Fillet', exact: true }).first()
  if (await fillet.isVisible().catch(() => false)) await fillet.click()
  else { await modify.getByRole('button').last().click(); await page.getByRole('menuitem', { name: 'Fillet', exact: true }).click() }
  await page.waitForTimeout(1200)
  for (const p of g.picks) {
    await page.mouse.move(p.x, p.y)
    await page.waitForTimeout(400)
    await page.mouse.click(p.x, p.y)
    await page.waitForTimeout(1200)
  }
  await page.mouse.move(5, Math.round(viewport.height / 2))
  facts.cardWithEdges = (await card.innerText()).replace(/\s+/g, ' ')
  await shot('1-fillet-card-constant')

  await card.getByTestId('model-field-radiusMode').getByRole('radio', { name: 'Variable', exact: true }).click()
  await page.waitForTimeout(800)
  const field = async (id, value) => {
    const input = card.getByTestId(`model-field-${id}`).locator('input').first()
    await input.fill(String(value))
    await input.press('Tab')
    await page.waitForTimeout(600)
  }
  await field('radius', START)
  await field('radiusEnd', END)
  await page.waitForFunction(() => document.querySelector('[data-testid="fillet-workspace-palette"]')?.getAttribute('data-preview-status') === 'ready', null, { timeout: 120000 })
  await page.waitForTimeout(1500)
  facts.cardVariable = (await card.innerText()).replace(/\s+/g, ' ')
  await shot('2-variable-preview')

  const finish = card.getByRole('button', { name: 'Finish', exact: true })
  await finish.click()
  await card.waitFor({ state: 'detached', timeout: 120000 }).catch(() => {})
  await page.waitForTimeout(3000)
  facts.volumeAfter = await volume()
  const filletPayload = () => page.evaluate(() => {
    const dag = window.__solidsWorkbenchHooks.dag
    return dag.nodeIds().map(id => dag.getNode(id)).filter(n => n?.payload?.opType === 'fillet')
      .map(n => ({ id: n.id, radius: n.payload.radius, radiusEnd: n.payload.radiusEnd, flip: n.payload.flip, edges: n.payload.edges.length }))
  })
  facts.fillet = await filletPayload()
  await shot('3-variable-done')
  // close up on the front corner, where the front edge's Start (0.5 mm) meets the left edge's End (3.5 mm)
  const corner = await page.evaluate(({ box }) => {
    const h = window.__solidsWorkbenchHooks
    const canvas = document.querySelector('[data-testid="solids-workbench-canvas"]').getBoundingClientRect()
    const q = h.projectToCanvas({ x: box.min.x + 3, y: box.min.y + 3, z: box.max.z })
    return { x: canvas.left + q.x, y: canvas.top + q.y }
  }, { box: g.box })
  await page.mouse.move(corner.x, corner.y)
  for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -240); await page.waitForTimeout(250) }
  await page.mouse.move(5, Math.round(viewport.height / 2))
  await page.waitForTimeout(1000)
  await shot('4-variable-done-closeup')
  await view()

  // Save, a fresh page, Open the saved file
  const download = page.waitForEvent('download')
  await page.evaluate(() => window.__camStore.getState().packageProjectToFile())
  const file = path.resolve(outDir, 'p5-2-variable-fillet.camproject')
  await (await download).saveAs(file)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => Boolean(window.__camStore))
  await page.waitForSelector('canvas', { state: 'attached' })
  await page.waitForTimeout(4000)
  await dismissMachineModal(page)
  await closeHomeWindow(page)
  // a clean project first, so what comes back is the saved file's, not the page's own autosave
  await page.evaluate(() => window.__camStore.getState().newProject())
  await page.waitForTimeout(1500)
  facts.afterNew = await page.evaluate(() => window.__camStore.getState().project.geometry.length)
  // what File > Open does with the file's text
  const { readFileSync } = await import('node:fs')
  await page.evaluate(text => window.__camStore.getState().loadProjectFromFile(text), readFileSync(file, 'utf8'))
  await page.waitForTimeout(3000)
  await dismissMachineModal(page)
  await page.evaluate(async () => {
    const s = window.__camStore.getState()
    const item = (s.project.modelItems ?? s.project.beds?.flatMap(b => b.modelItems ?? []) ?? [])[0]
    if (item) await s.openModelItem(item.id)
  })
  await page.waitForFunction(() => window.__solidsWorkbenchHooks?.getExportBodies?.().some(b => b.visible), null, { timeout: 120000 })
  await page.waitForTimeout(3000)
  await view()
  facts.volumeReopened = await volume()
  facts.filletReopened = await filletPayload()
  await shot('5-reopened')
  facts.volumeMatch = Math.abs(facts.volumeReopened - facts.volumeAfter) < 1e-3 * facts.volumeAfter
  writeFileSync(path.resolve(outDir, `facts-${tag}.json`), `${JSON.stringify(facts, null, 1)}\n`)
  console.log(JSON.stringify(facts, null, 1))
  return facts
})
