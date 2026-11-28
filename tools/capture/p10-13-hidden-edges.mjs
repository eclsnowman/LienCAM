// P10-13 (pick hidden edges): a plain block in Design, iso view. The pointer sits over the far bottom
// edge, which the block's own faces hide. Filter off: the face in front lights (as before). Filter on:
// the far edge lights, and a click selects it (the Properties card names an Edge).
//   CAPTURE_SIZE=979 (default) node tools/capture/p10-13-hidden-edges.mjs
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'

const size = process.env.CAPTURE_SIZE || '979'
const viewport = { width: 1680, height: Number(size) }
const tag = `1680x${size}`
const outDir = `.test-scratch/p10-13/${tag}`

await runCaptureHarness({ port: Number(process.env.CAPTURE_PORT || 5243), outDir, viewport, timeoutMs: 600000 }, async ({ page, capture }) => {
  page.setDefaultTimeout(120000)
  const facts = { tag }
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
    const s = window.__camStore.getState()
    const id = s.addModelItem()
    s.renameModelItem(id, 'Block')
    await s.openModelItem(id)
  })
  await page.waitForFunction(() => !!window.__solidsWorkbenchHooks?.client)
  await page.getByTestId('workbench-import-step-input').setInputFiles(path.resolve('test_fixtures/brep/fix_plain_box.step'))
  await page.waitForFunction(() => window.__solidsWorkbenchHooks.getExportBodies().some(b => b.visible))
  await page.getByTestId('ui2-vtool-model-iso').click()
  await page.getByTestId('ui2-vtool-model-fit').click()
  await page.waitForTimeout(1500)
  // the far bottom edges' middles, onto the canvas; the one the camera cannot see is the target
  const target = await page.evaluate(() => {
    const h = window.__solidsWorkbenchHooks
    const id = h.getExportBodies().find(b => b.visible).id
    const c = h.getBodyPresentationIdentity(id).cache
    c.geometry.computeBoundingBox()
    const b = c.geometry.boundingBox
    const mx = (b.min.x + b.max.x) / 2, my = (b.min.y + b.max.y) / 2
    const canvas = document.querySelector('[data-testid="solids-workbench-canvas"]').getBoundingClientRect()
    const at = p => { const q = h.projectToCanvas(p); return q === null ? null : { x: canvas.left + q.x, y: canvas.top + q.y } }
    return { box: { min: b.min, max: b.max }, candidates: [
      { name: 'back-bottom', at: at({ x: mx, y: b.max.y, z: b.min.z }) },
      { name: 'left-bottom', at: at({ x: b.min.x, y: my, z: b.min.z }) },
      { name: 'right-bottom', at: at({ x: b.max.x, y: my, z: b.min.z }) },
      { name: 'front-bottom', at: at({ x: mx, y: b.min.y, z: b.min.z }) },
    ] }
  })
  facts.box = target.box
  const live = () => page.evaluate(() => window.__solidsWorkbenchHooks.getExportBodies().some(b => b.visible))
  const shot = async name => { await page.waitForTimeout(900); await capture(`${name}-${tag}.png`, { provenance: live }) }
  const card = page.getByTestId('model-selection-card')
  const kindOf = async () => (await card.count()) > 0 ? await card.getAttribute('data-kind') : null
  // find the hidden one: with the filter off, a click there does NOT take an edge
  let pick = null
  for (const c of target.candidates) {
    if (c.at === null) continue
    await page.mouse.move(5, 300)
    await page.keyboard.press('Escape')
    await page.mouse.move(c.at.x, c.at.y)
    await page.waitForTimeout(500)
    await page.mouse.click(c.at.x, c.at.y)
    await page.waitForTimeout(700)
    const k = await kindOf()
    facts[`off-${c.name}`] = k
    if (k !== 'edge') { pick = c; break }
  }
  if (pick === null) throw new Error('no hidden bottom edge from the iso view')
  facts.target = pick
  await page.keyboard.press('Escape')
  await page.mouse.move(5, 300)
  await page.waitForTimeout(400)
  // 1: filter off, pointer over the hidden edge: the face in front lights
  await page.mouse.move(pick.at.x, pick.at.y)
  await shot('1-off-hover')
  await page.mouse.click(pick.at.x, pick.at.y)
  await page.waitForTimeout(700)
  facts.offClick = await kindOf()
  await page.keyboard.press('Escape')
  // 2: filter on, the same pointer: the hidden edge lights
  await page.mouse.move(5, 300)
  await page.getByTestId('ui2-vtool-model-hidden-edges').click()
  await page.waitForTimeout(400)
  facts.filterPressed = await page.getByTestId('ui2-vtool-model-hidden-edges').getAttribute('aria-pressed')
  await page.mouse.move(pick.at.x, pick.at.y)
  await shot('2-on-hover')
  // 3: click: the edge is selected
  await page.mouse.click(pick.at.x, pick.at.y)
  await page.waitForTimeout(800)
  facts.onClick = await kindOf()
  await page.mouse.move(5, 300)
  await shot('3-on-picked')
  // 4: the toolbar button, close up (its hover text)
  await page.getByTestId('ui2-vtool-model-hidden-edges').hover()
  await shot('4-button')
  writeFileSync(path.join(outDir, 'facts.json'), JSON.stringify(facts, null, 2))
  console.log(JSON.stringify(facts, null, 2))
})
