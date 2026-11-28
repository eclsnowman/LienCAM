// LATER-46 pictures at 1680x979, DPR 1: one plate in the Design view, Rendered look, with the Appearance
// tool open, in walnut, MDF, acrylic and brass; plus the Material menu open (top, and scrolled to the end).
// Usage: node tools/capture/materials-later46.mjs   (needs Vite on :5299; CAPTURE_OUT=<dir>; CHROME=<path> for another browser)
import { chromium } from 'playwright'
import path from 'node:path'
const out = path.resolve(process.env.CAPTURE_OUT || 'docs/planning/evidence/later-46')
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
page.on('pageerror', e => console.log('PAGEERR', e.message))
page.setDefaultTimeout(120000)
await page.goto('http://127.0.0.1:5299', { timeout: 240000 })
await page.waitForFunction(() => window.__camStore && window.__cncViewport)
const home = page.getByTestId('ui2-start-window')
if (await home.isVisible()) await home.getByRole('button', { name: 'Close', exact: true }).click()
await page.evaluate(async () => {
  const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
  useUiPrefs.getState().setUiColorMode('dark')
  const s = window.__camStore.getState()
  const id = s.addModelItem()
  s.renameModelItem(id, 'Plate')
  await s.openModelItem(id)
})
await page.waitForFunction(() => !!window.__solidsWorkbenchHooks?.client)
await page.evaluate(async () => {
  const h = window.__solidsWorkbenchHooks
  const plane = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }
  const pts = [[0, 0], [90, 0], [90, 60], [0, 60]]
  const region = { sketchId: 'SK1', plane, loops: [pts.map((a, i) => ({ kind: 'line', a, b: pts[(i + 1) % 4], srcId: `SK1-e${i}` }))] }
  h.dag.insertNode({ id: 'SK1', kind: 'sketch', consumes: [], refs: [], payload: { name: 'Plate sketch', plane: 'xy', width: 90, height: 60, offset: 0, regions: [region] } })
  h.dag.insertNode({ id: 'F1', kind: 'feature', consumes: ['SK1'], refs: [], payload: { opType: 'extrude', sketchId: 'SK1', distance: 10, direction: 'up', endCondition: 'blind', boolMode: 'newBody', name: 'Plate' } })
  await h.fullResync(['SK1', 'F1'])
  const { modelPort } = await import('/src/ui2/model/modelPort.ts')
  modelPort().actions.toggleHidden?.('SK1')
})
await page.waitForFunction(() => window.__solidsWorkbenchHooks.getBodyPresentationVisible('F1') === true)
await page.getByTestId('ui2-vtool-model-iso').click()
await page.getByTestId('ui2-vtool-model-fit').click()
const show = page.getByTestId('ui2-model-showcard').first()
if (await show.getAttribute('data-open') !== 'true') await show.locator('.kit-showcard-header').click()
await page.getByRole('radio', { name: 'Rendered' }).click()
await page.getByTestId('show-rendered-light').waitFor()
await show.locator('.kit-showcard-header').click()
await page.getByTestId('model-bodies').locator('[data-testid^="model-body-"]').first().click()
await page.getByTestId('ui2-group-model-inspect').locator('.kit-ribbongroup-caption').click()
await page.getByRole('menuitem', { name: /^Appearance/ }).click()
const material = page.getByRole('combobox', { name: 'Material', exact: true })
const choose = async name => { await material.click(); await page.getByRole('option', { name, exact: true }).click() }
await material.waitFor()
await material.click() // the app's own menu, open on a part with no material of its own: the top of the list
await page.mouse.move(900, 820)
await page.evaluate(async () => { const c = window.__cncViewport.renderer.domElement; c.style.display = 'none'; await new Promise(r => setTimeout(r, 400)); c.style.display = ''; window.__cncViewport.drawFrame() })
await page.waitForTimeout(3000)
await page.screenshot({ path: `${out}/material-menu-top-1680x979.png` })
await page.keyboard.press('Escape')
await page.waitForTimeout(1500)
await page.screenshot({ path: '/tmp/menu-closed.png' })
const shot = async name => { await page.mouse.move(5, 500); await page.waitForTimeout(5000); await page.screenshot({ path: `${out}/${name}-1680x979.png` }); console.log('shot', name) }
for (const [id, name] of [['walnut', 'Walnut'], ['mdf', 'MDF'], ['acrylic', 'Acrylic'], ['brass-c360', 'Brass (C360)']]) {
  await choose(name)
  await shot(`plate-${id}`)
}
await choose('Walnut')
await material.click()
await page.mouse.move(900, 820)
await page.locator('.kit-gselect-list').evaluate(el => { el.scrollTop = el.scrollHeight })
await page.evaluate(async () => { const c = window.__cncViewport.renderer.domElement; c.style.display = 'none'; await new Promise(r => setTimeout(r, 400)); c.style.display = ''; window.__cncViewport.drawFrame() })
await page.waitForTimeout(3000)
await page.screenshot({ path: `${out}/material-menu-bottom-1680x979.png` })
await browser.close()
