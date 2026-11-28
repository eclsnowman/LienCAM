import { runEvidencePath } from '../lib/evidence-paths.mjs'
// Owner 2026-11-08: B2/B3/C5/C6 and matching nest instance numbering, through real New UI clicks.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const phase = process.env.CAPTURE_PHASE ?? 'after'
const sourceRoot = resolve(process.env.CAPTURE_SOURCE_ROOT ?? '.')
const out = runEvidencePath(resolve('.test-scratch/src/tests/evidence/sweep-nest-design'))
mkdirSync(runEvidencePath(out), { recursive: true })
const sourcePaths = ['src/ui2/shell/workspaces.ts', 'src/ui2/setup/NestCard.tsx', 'src/ui2/setup/NestHost.tsx', 'src/ui2/setup/bedNodes.ts', 'src/components/modals/useNestForm.ts', 'src/ui2/model/ModelSwitcher.tsx', 'src/ui2/setup/setup.css']
const sourceHashes = Object.fromEntries(sourcePaths.map(p => [p, createHash('sha256').update(readFileSync(resolve(sourceRoot, p))).digest('hex')]))
const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
page.setDefaultTimeout(60_000)
const errors = []
page.on('pageerror', e => errors.push(e.message))
const facts = { phase, sourceHashes, errors, screenshots: {} }
const shot = async name => {
  await page.mouse.move(1200, 850)
  await page.waitForTimeout(350)
  const bytes = await page.screenshot({ path: runEvidencePath(resolve(out, `${phase}-${name}.jpg`)), type: 'jpeg', quality: 85 })
  facts.screenshots[name] = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
}
const edit = async (field, value) => { await field.fill(String(value)); await field.press('Tab') }
const currentNest = () => page.evaluate(() => window.__camStore.getState().project.nests.at(-1))
const treeRows = nest => page.getByTestId(`browser-node-nest:${nest.id}`).locator('[data-testid^="browser-row-nest-part:"], [data-testid^="browser-row-nest-copy:"], [data-testid^="browser-row-part-link:"]')
const expand = async nest => {
  const row = page.getByTestId(`browser-row-nest:${nest.id}`)
  if (await row.getAttribute('aria-expanded') !== 'true') await row.locator('.kit-browserrow-chevron').click()
}
const calculate = async () => {
  await page.getByTestId('nest-calculate').click()
  await page.getByTestId('nest-result').waitFor({ timeout: 180_000 })
}
try {
  await page.goto(process.env.CAPTURE_URL ?? 'http://127.0.0.1:5196', { waitUntil: 'domcontentloaded' })
  await page.getByTestId('ui2-tab-design').click()
  await page.getByTestId('design-home-new-part').click()
  await page.getByTestId('solids-workbench-plane-pick-hint').waitFor()
  await page.waitForTimeout(2500)
  await page.mouse.click(1055, 580)
  await page.getByTestId('sketch-family-circle-face').waitFor()
  assert.match(await page.locator('body').innerText(), /Sketch on XY/)
  await page.getByTestId('sketch-family-circle-face').click()
  await page.mouse.click(930, 580)
  await page.mouse.click(1010, 580)
  await page.keyboard.press('Escape')
  await page.getByTestId('model-sketch-finish').click()
  await page.getByTestId('ui2-tab-toolpath').click()
  await page.getByTestId('ui2-tab-design').click()
  await page.waitForTimeout(2000)
  facts.design = await page.evaluate(async () => {
    const s = window.__camStore.getState()
    const { sketchViewNow } = await import('/src/ui2/sketch/session.ts')
    const view = sketchViewNow()
    return { workspace: s.workspace, activeSketchEntities: view?.sketch?.entities.length ?? 0,
      savedLoops: s.project.geometry.reduce((n, g) => n + (g.loops?.length ?? 0), 0) }
  })
  await shot('design-return')
  if (phase === 'after') assert.ok(facts.design.activeSketchEntities > 0)
  if (await page.getByTestId('model-sketch-finish').isVisible()) await page.getByTestId('model-sketch-finish').click()
  await page.getByTestId('ui2-tab-setup').click()
  const [file] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Import part', exact: true }).first().click()])
  await file.setFiles(resolve('Sample Parts/Contour-Test-A-InsideCorner-Notch.dxf'))
  await page.locator('[data-testid^="browser-row-part:"]').filter({ hasText: 'Contour-Test-A' }).waitFor()
  await page.getByRole('button', { name: 'Nest parts', exact: true }).click()
  await page.getByTestId('nest-card').waitFor()
  if (await page.getByTestId('nest-part-pick-done').isVisible()) await page.getByTestId('nest-part-pick-done').click()
  const parts = page.getByTestId('nest-card').getByRole('button', { name: 'Parts', exact: true })
  const panelChooser = page.waitForEvent('filechooser', { timeout: 15_000 }).catch(() => null)
  await page.getByTestId('nest-add-part').click()
  const panel = await panelChooser
  facts.panelAddPartOpens = panel !== null
  if (panel) await panel.setFiles([])
  await parts.click()
  facts.collapsedInputConnected = await page.evaluate(async () => {
    const { nestBus } = await import('/src/ui2/setup/nestBus.ts')
    return nestBus.get()?.fileInputRef.current?.isConnected ?? false
  })
  const ribbonChooser = page.waitForEvent('filechooser', { timeout: 15_000 }).catch(() => null)
  await page.getByTestId('ui2-ribbon-nest.addPart').click()
  const ribbon = await ribbonChooser
  facts.collapsedRibbonAddPartOpens = ribbon !== null
  if (ribbon) await ribbon.setFiles([])
  await shot('add-part-collapsed')
  if (phase === 'after') assert.ok(facts.panelAddPartOpens && facts.collapsedRibbonAddPartOpens)
  await parts.click()
  const dxf = page.locator('[data-testid^="nest-part-row-"]').filter({ hasText: 'Contour-Test-A' })
  await dxf.locator('label').first().click()
  await edit(dxf.getByRole('textbox').first(), 3)
  await calculate()
  await page.getByTestId('nest-accept').click()
  const original = await currentNest()
  facts.original = { id: original.id, name: original.name, placed: original.placements.length }
  await page.getByTestId(`browser-row-nest:${original.id}`).dblclick()
  await page.getByTestId('nest-card').waitFor()
  if (await page.getByTestId('nest-part-pick-done').isVisible()) await page.getByTestId('nest-part-pick-done').click()
  facts.sourceLabels = await page.getByTestId('nest-parts-list').locator('.kit-toggle-text').allTextContents()
  await shot('edit-sources')
  const selected = page.locator(`[data-testid="nest-part-row-${original.sources[0].geometryId}"]`)
  await edit(selected.getByRole('textbox').first(), 4)
  await calculate()
  await page.getByTestId('nest-accept').click()
  const edited = await currentNest()
  facts.edited = { id: edited.id, name: edited.name, placed: edited.placements.length }
  await expand(edited)
  await page.getByTestId(`browser-row-nest:${edited.id}`).click()
  await shot('edit-identity')
  if (phase === 'after') { assert.equal(edited.name, original.name); assert.equal(edited.id, original.id); assert.equal(edited.placements.length, 4) }
  await page.getByTestId('nest-context-edit').click()
  if (await page.getByTestId('nest-part-pick-done').isVisible()) await page.getByTestId('nest-part-pick-done').click()
  await edit(page.getByTestId(`nest-part-qty-${edited.sources[0].geometryId}`).getByRole('textbox'), 6)
  await calculate()
  await page.getByTestId('nest-accept').click()
  const six = await currentNest()
  await expand(six)
  facts.normalRows = await treeRows(six).allTextContents()
  facts.normalMetaFits = await treeRows(six).locator('.kit-browserrow-meta').evaluateAll(es => es.every(e => e.clientWidth >= e.scrollWidth))
  await shot('six-normal')
  await page.getByTestId(`browser-row-nest:${six.id}`).dblclick()
  await page.getByTestId('nest-card').waitFor()
  if (await page.getByTestId('nest-part-pick-done').isVisible()) await page.getByTestId('nest-part-pick-done').click()
  facts.editRows = await treeRows(six).allTextContents()
  facts.editMetaFits = await treeRows(six).locator('.kit-browserrow-meta').evaluateAll(es => es.every(e => e.clientWidth >= e.scrollWidth))
  if (phase === 'after') assert.ok(facts.normalMetaFits && facts.editMetaFits)
  assert.equal(facts.normalRows.length, 6)
  assert.deepEqual(facts.editRows, facts.normalRows)
  assert.match(facts.normalRows[0], /Seed/)
  for (let i = 1; i < 6; i++) assert.match(facts.normalRows[i], new RegExp(`Copy ${i + 1}`))
  await shot('six-edit')
  assert.deepEqual(errors, [])
} catch (error) {
  facts.failure = error.stack
  await page.screenshot({ path: runEvidencePath('/tmp/sweep-nest-capture-failure.jpg') }).catch(() => {})
  throw error
} finally {
  writeFileSync(runEvidencePath(resolve(out, `${phase}-facts.json`)), `${JSON.stringify(facts, null, 2)}\n`)
  await browser.close()
}
console.log(JSON.stringify(facts))
