import { runEvidencePath } from '../lib/evidence-paths.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'

const phase = process.argv[2] ?? 'after'
assert.ok(['before', 'after'].includes(phase))
const outDir = runEvidencePath(resolve('.test-scratch/src/tests/evidence/props-folder'))
await runCaptureHarness({ port: 5197, outDir, viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1, repoRoot: phase === 'before' ? (process.env.PROPS_BASELINE_ROOT ?? process.cwd()) : process.cwd(), resultName: `${phase}.json` }, async ({ page, capture }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.getByTestId('ui2-tab-toolpath').click()
  await page.getByTestId('ui2-tab-setup').click()
  await page.waitForTimeout(5000)
  await page.evaluate(async json => {
    const s = window.__camStore.getState()
    await s.loadProjectFromFile(json)
    const live = window.__camStore.getState()
    const p = live.project
    const base = p.geometry.find(g => !g.workholding)
    if (!base) throw new Error('No fixture part')
    const flat = p.geometry.find(g => g.type === 'curves_2d') ?? base
    const sketch = { ...flat, id: 'summary-sketch', name: 'Sketch profiles', format: 'sketch', folderId: 'summary-folder', stockId: undefined, partItemId: undefined, modelItemId: undefined }
    const holding = { ...base, id: 'summary-holding', name: 'Fixture body', workholding: true, folderId: undefined, stockId: undefined }
    window.__camStore.setState({ machineChoiceRequired: false, activeModal: null,
      project: { ...p, name: 'Properties selection review', activeOperationId: null,
        geometryFolders: [{ id: 'summary-folder', name: '2D' }],
        geometry: [...p.geometry.map(g => g.workholding ? g : { ...g, folderId: 'summary-folder' }), sketch, holding],
        setups: p.setups.map((setup, i) => i ? setup : { ...setup, operationFolders: [{ id: 'summary-ops', name: 'Finishing' }], operations: setup.operations.map(op => ({ ...op, folderId: 'summary-ops' })) }),
      } })
  }, readFileSync('examples/03-soft-jaws/soft-jaws.camproject', 'utf8'))
  await page.waitForTimeout(2500)
  await page.getByTestId('ui2-tab-setup').click()
  const facts = []
  for (const item of ['folder', 'sketch', 'holding', 'operations']) {
    if (item === 'operations') await page.getByTestId('ui2-tab-toolpath').click()
    await page.evaluate(async item => {
      const { objectPick } = await import('/src/ui2/setup/objectPick.ts')
      objectPick.pickBed(null)
      const s = window.__camStore.getState()
      s.setActiveOperation(null)
      if (item === 'folder') s.setSelectedFolder('summary-folder', 'geometry')
      else if (item === 'operations') s.setSelectedFolder('summary-ops', 'operation', s.project.setups[0].id)
      else s.setSelectedGeometry(`summary-${item}`)
    }, item)
    await page.mouse.move(840, 800)
    await page.waitForTimeout(700)
    const fact = await page.evaluate(({ phase, item }) => {
      const f = { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, phase, item,
        dark: document.querySelector('[data-ui2-theme]')?.getAttribute('data-ui2-theme') === 'dark',
        panelRect: (() => { const r = document.querySelector('[data-testid="ui2-card-properties"]')?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null })(),
        panel: document.querySelector('[data-testid="ui2-card-properties"]')?.textContent }
      const badge = document.getElementById('capture-facts') ?? document.body.appendChild(Object.assign(document.createElement('div'), { id: 'capture-facts' }))
      badge.textContent = `${f.width}/${f.height}/${f.dpr} | dark | ${phase} | ${item}`
      badge.style.cssText = 'position:fixed;bottom:8px;left:420px;z-index:100000;background:#20242b;color:#eee;padding:4px 10px;font:12px monospace;border:1px solid #777'
      return f
    }, { phase, item })
    assert.equal(fact.width, 1680); assert.equal(fact.height, 979); assert.equal(fact.dpr, 1); assert.equal(fact.dark, true)
    if (phase === 'before') assert.equal(fact.panel?.trim(), 'Properties')
    else assert.ok(fact.panel?.includes(item === 'operations' ? 'Finishing' : item === 'folder' ? '2D' : item === 'sketch' ? 'Sketch profiles' : 'Fixture body'))
    await capture(`${item}-${phase}.png`, { provenance: async live => live.evaluate(() => innerWidth === 1680 && innerHeight === 979 && devicePixelRatio === 1) })
    facts.push(fact)
  }
  return facts
})
