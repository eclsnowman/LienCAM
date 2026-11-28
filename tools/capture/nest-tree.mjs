import { runEvidencePath } from '../lib/evidence-paths.mjs'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'

// Owner 2026-11-08: nest ancestry and returning to Edit nest must be obvious.
const before = process.argv.includes('--before')
const phase = before ? 'before' : 'after'
const fixRound = process.argv.includes('--fix-round')
const outDir = runEvidencePath(resolve('.test-scratch/src/tests/evidence/nest-tree'))
// A small, real STL is imported through the application's file picker. Calculate uses NestHost
// and its worker; no synthetic placements or hand-made project state stand in for the app.
const corners = [[0,0,0],[40,0,0],[40,25,0],[0,25,0],[0,0,8],[40,0,8],[40,25,8],[0,25,8]]
const faces = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]]
const stl = `solid plate\n${faces.map(f => `facet normal 0 0 0\nouter loop\n${f.map(i => `vertex ${corners[i].join(' ')}`).join('\n')}\nendloop\nendfacet`).join('\n')}\nendsolid plate\n`
writeFileSync(runEvidencePath('/tmp/nest-tree-part.stl'), stl)
const result = await runCaptureHarness({ port: 5198, outDir, viewport: { width: 1920, height: 1080 }, resultName: fixRound ? 'fix-round-result.json' : `${phase}-result.json` }, async ({ page, capture }) => {
  page.setDefaultTimeout(60_000)
  await page.evaluate(() => {
    const s = window.__camStore.getState()
    s.newProject(); s.setMachineChoiceRequired(false)

  })
  await page.getByTestId('ui2-tab-setup').click()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('parts-import').click()])
  await chooser.setFiles('/tmp/nest-tree-part.stl')
  await page.waitForFunction(() => window.__camStore.getState().project.geometry.some(g => g.loaded && !g.workholding))
  await page.evaluate(async () => {
    const s = window.__camStore.getState()
    const g = s.project.geometry.find(g => !g.workholding)
    s.updateGeometryName(g.id, 'Part 1')
    s.openModal('new-nest')
  })
  await page.getByTestId('nest-card').waitFor()
  await page.evaluate(async () => {
    const { nestBus } = await import('/src/ui2/setup/nestBus.ts')
    const f = nestBus.get()
    const g = window.__camStore.getState().project.geometry.find(g => !g.workholding)
    f.setRow(g.id, { included: true, quantity: 6 })
    f.setSolver('fixSheet-exact'); f.setSheet({ width: 160, height: 100 }); f.setThickness(8)
  })
  await page.getByTestId('nest-calculate').click()
  await page.waitForFunction(() => window.__camStore.getState().project.nests?.some(n => n.status === 'ready' && n.placements.length === 6), null, { timeout: 180_000 })
  await page.getByTestId('nest-accept').click()
  const facts = await page.evaluate(() => {
    const p = window.__camStore.getState().project
    const n = p.nests[0]
    return { nestId: n.id, setupId: p.activeSetupId, placed: n.placements.length, requested: n.sources.reduce((sum, s) => sum + s.quantity, 0), solidLinks: p.setups.find(s => s.id === p.activeSetupId).partLinks.filter(l => l.nestPlacement?.nestId === n.id).length, stockId: n.boundStockId }
  })
  assert.equal(facts.placed, 6)
  if (fixRound) { assert.equal(facts.requested, 6); assert.equal(facts.solidLinks, 6) }
  const nest = page.getByTestId(`browser-row-nest:${facts.nestId}`)
  await nest.waitFor()
  const toggle = () => nest.locator('.kit-browserrow-chevron').click()
  if (await nest.locator('.kit-browserrow-chevron').getAttribute('data-expanded') === 'true') await toggle()
  await nest.click()
  await page.evaluate(() => window.__cncViewport?.fitAll?.())
  await page.mouse.move(1000, 850)
  await page.waitForTimeout(1200)
  if (!fixRound) await capture(`${phase}-collapsed.png`, { provenance: async p => (await p.getByTestId(`browser-row-nest:${facts.nestId}`).count()) === 1 })
  await toggle()
  await page.mouse.move(1000, 850)
  if (fixRound) {
    const group = page.getByTestId(`browser-node-nest:${facts.nestId}`)
    facts.instanceRows = await group.locator('[data-testid^="browser-row-part-link:"], [data-testid^="browser-row-nest-part:"], [data-testid^="browser-row-nest-copy:"]').allTextContents()
    assert.equal(facts.instanceRows.length, facts.placed)
    assert.match(facts.instanceRows[0], /Seed/)
    assert.match(facts.instanceRows[1], /Copy 2/)
    assert.match(await nest.textContent(), /Nest 1 - 6 x Part 1/)
    const edit = page.getByTestId('nest-context-edit')
    facts.button = await edit.evaluate(el => { const s = getComputedStyle(el); return { form: el.dataset.form, emphasis: el.dataset.emphasis, background: s.backgroundColor, border: s.borderTopColor, borderWidth: s.borderTopWidth } })
    assert.equal(facts.button.form, 'text'); assert.equal(facts.button.emphasis, 'secondary')
    assert.notEqual(facts.button.background, 'rgba(0, 0, 0, 0)')
    assert.notEqual(facts.button.border, 'rgba(0, 0, 0, 0)')
  }
  await capture(`${phase}-expanded.png`, { provenance: async p => (await p.locator('[data-testid^="browser-row-nest-part:"]').count()) > 0 })
  const copy = page.locator(`[data-testid^="browser-row-part-link:${facts.setupId}:"]`).last()
  await copy.click()
  if (!before) {
    assert.equal(await page.getByTestId('nest-context-edit').count(), 1)
    assert.equal(await page.getByTestId('browser-section-nests').count(), 0)
  }
  await page.mouse.move(1000, 850)
  await capture(`${phase}-copy.png`, { provenance: async p => (await p.evaluate(() => window.__camStore.getState().viewer.selectedGeometryId)) !== null })
  if (before) {
    await nest.hover()
    await page.getByTestId(`browser-menu-nest:${facts.nestId}`).click()
    await page.getByTestId('browser-menu-item-edit').click()
  } else await page.getByTestId('nest-context-edit').click()
  await page.getByTestId('nest-card').waitFor()
  assert.equal(await page.evaluate(() => window.__camStore.getState().nestEditTarget), facts.nestId)
  await page.mouse.move(1000, 850)
  if (!fixRound) await capture(`${phase}-edit.png`, { provenance: async p => await p.getByTestId('nest-card').isVisible() })
  return facts
})
console.log(JSON.stringify({ resultPath: result.resultPath, screenshots: Object.keys(result.shots) }))
