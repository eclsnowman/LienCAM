import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { controlCensusGaps } from './ui-quality/catalog.mjs'
import { measurePage } from './ui-quality/measure.mjs'
import { controlsIn, describedControl, presenceChecks, sharedDiscovery, presenceGaps } from './ui-quality/controls.mjs'

test('discovered controls require actionable presence without activation and sharing requires the same state and a proven context', async () => {
  const conditional = { file: 'src/ui2/window.tsx', line: 12, testId: 'conditional-control' }
  assert.deepEqual(controlCensusGaps({ controls: [conditional] }, []), [conditional])
  assert.deepEqual(controlCensusGaps({ controls: [conditional] }, ['conditional-control']), [])
  assert.deepEqual(controlCensusGaps({ controls: [conditional] }, [], [{ ...conditional, reason: 'prerequisite route independently reviewed', review: 'inventory-review' }]), [])
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PW_CHROMIUM || undefined })
  try {
    const page = await browser.newPage()
    await page.setContent('<main data-testid="ui2-shell"><button data-testid="help" onclick="window.activations++">Help</button><input data-testid="name" value="part"></main>')
    await page.evaluate(() => { window.activations = 0 })
    const facts = await page.evaluate(measurePage)
    const entry = { id: 'page', controls: controlsIn(facts).map(describedControl) }
    assert.equal(entry.controls.length, 2, 'fields also belong to the presence inventory')
    const checks = await presenceChecks(page, entry, facts)
    assert(checks.every(c => c.status === 'matched'))
    assert.equal(await page.evaluate(() => window.activations), 0)
    const control = entry.controls[0], proof = { entry: 'other', control: control.id, state: control.state, source: 'original', status: 'captured' }
    assert.equal(sharedDiscovery({}, [proof], entry.id, control, 'different'), undefined)
    const inventory = { sharedControls: [{ control: control.id, entries: ['other', 'page'], review: 'independent-equivalence-review' }] }
    assert.equal(sharedDiscovery(inventory, [proof], entry.id, control, 'different'), proof)
    assert.equal(sharedDiscovery(inventory, [proof], entry.id, { ...control, state: 'changed' }, 'different'), undefined)
    await page.getByTestId('help').evaluate(el => { el.style.display = 'none' })
    const missing = await presenceChecks(page, entry, await page.evaluate(measurePage))
    assert.equal(missing.find(c => c.control === control.id).status, 'missing')
    assert(presenceGaps({ cell: 'small', controlChecks: missing }, entry, []).length)
    // An overflow claim is only complete with an actual matching menu-state capture.
    control.overflow = { entry: 'menu', opener: '[data-testid="overflow"]' }
    const overflow = { entry: entry.id, cell: 'small', controlChecks: [{ control: control.id, status: 'overflow', overflow: control.overflow }, checks[1]] }
    assert(presenceGaps(overflow, entry, []).length)
    assert.deepEqual(presenceGaps(overflow, entry, [{ entry: 'menu', cell: 'small', controlChecks: [checks[0]] }]), [])
  } finally { await browser.close() }
})
