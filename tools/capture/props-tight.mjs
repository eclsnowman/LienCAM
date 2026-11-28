import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'

const phase = process.argv[2] ?? 'after'
assert.ok(['before', 'after'].includes(phase))
await runCaptureHarness({ port: 5197, outDir: resolve('.test-scratch/src/tests/evidence/props-tight'),
  viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1, resultName: `${phase}.json`,
}, async ({ page, capture }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.getByTestId('ui2-tab-toolpath').click()
  await page.getByTestId('ui2-tab-setup').click()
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
  await page.evaluate(async () => {
    const { objectPick } = await import('/src/ui2/setup/objectPick.ts')
    objectPick.pickBed(null)
    window.__camStore.getState().setActiveOperation(null)
    window.__camStore.getState().setSelectedFolder('summary-folder', 'geometry')
  })
  const panel = page.getByTestId('ui2-card-properties')
  await panel.getByTestId('summary-folder-name').waitFor()
  await page.mouse.move(840, 800)
  await page.waitForTimeout(700)
  const facts = await panel.evaluate(panel => {
    const rect = el => {
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height, bottom: r.bottom }
    }
    const section = panel.querySelector('.kit-section')
    const rows = [...section.querySelectorAll('.kit-proprow')]
    const last = rect(rows.at(-1))
    const header = rect(panel.querySelector('.kit-card-header'))
    const input = panel.querySelector('input')
    const counts = rows.slice(1).map(row => ({ text: row.textContent, ...rect(row) }))
    return {
      viewport: [innerWidth, innerHeight, devicePixelRatio],
      dark: document.querySelector('[data-ui2-theme]')?.getAttribute('data-ui2-theme') === 'dark',
      panel: rect(panel), header, sectionHeader: rect(section.querySelector('.kit-section-header')),
      name: rect(rows[0]), nameField: rect(input.closest('.kit-field')), input: rect(input), valueColumn: rect(input.closest('.kit-proprow-value')),
      counts, topBlockHeight: last.bottom - header.y,
      compactRowToken: getComputedStyle(section).getPropertyValue('--h-small').trim(),
    }
  })
  assert.deepEqual(facts.viewport, [1680, 979, 1]); assert.equal(facts.dark, true)
  assert.deepEqual(facts.counts.map(c => c.text), ['Parts7', 'Bodies2', 'Loops8', 'Layers6'])
  if (phase === 'after') {
    assert.ok(facts.topBlockHeight <= 160, `Top block is ${facts.topBlockHeight}px`)
    assert.equal(facts.counts[0].y, facts.counts[1].y)
    assert.equal(facts.counts[2].y, facts.counts[3].y)
    assert.ok(facts.counts.every(c => c.height <= 24))
    assert.ok(Math.abs(facts.nameField.width - facts.valueColumn.width) <= 2)
  }
  const provenance = async live => live.evaluate(() => innerWidth === 1680 && innerHeight === 979
    && devicePixelRatio === 1 && document.querySelector('[data-testid="summary-folder-name"] input')?.value === '2D')
  await capture(`${phase}.png`, { provenance })
  await panel.evaluate(panel => {
    const r = panel.getBoundingClientRect()
    const outline = document.body.appendChild(document.createElement('div'))
    outline.style.cssText = `position:fixed;pointer-events:none;z-index:100000;outline:2px solid #ffcf66;left:${r.x}px;top:${r.y}px;width:${r.width}px;height:${r.height}px`
  })
  await capture(`${phase}-outlined.png`, { provenance })
  return facts
})
