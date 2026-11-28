import { runEvidencePath } from '../lib/evidence-paths.mjs'
import assert from 'node:assert/strict'
import path from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'

// Owner 2026-11-09: one Origin eye for all seven items, on the New UI Design tree.
// Run with --before <main-checkout> for the baseline; otherwise capture this checkout.
const before = process.argv[2] === '--before'
const repoRoot = path.resolve(before ? process.argv[3] : process.cwd())
const outDir = runEvidencePath(path.resolve('.test-scratch/src/tests/evidence/origin-eye'))
const ids = ['origin', 'datum:XY', 'datum:XZ', 'datum:YZ', 'axis:X', 'axis:Y', 'axis:Z']
const result = await runCaptureHarness({
  port: before ? 5194 : 5195, repoRoot, outDir, resultName: before ? 'before.json' : 'after.json',
  viewport: { width: 1600, height: 1000 }, timeoutMs: 300000,
}, async ({ page, capture }) => {
  page.setDefaultTimeout(60000)
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
    useUiPrefs.setState({ workbenchHiddenGenesisIds: [] })
    const s = window.__camStore.getState()
    const id = s.addModelItem()
    s.renameModelItem(id, 'Origin visibility sample')
    await s.openModelItem(id)
  })
  await page.waitForFunction(() => !!window.__solidsWorkbenchHooks?.client)
  // Seed a small part through the live document/runtime, then exercise the actual browser eyes.
  await page.evaluate(async () => {
    const hooks = window.__solidsWorkbenchHooks
    const plane = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }
    const points = [[6, 6], [30, 6], [30, 22], [6, 22]]
    const region = { sketchId: 'sample-sketch', plane, loops: [points.map((a, i) => ({ kind: 'line', a, b: points[(i + 1) % 4], srcId: `sample-edge-${i}` }))] }
    hooks.dag.insertNode({ id: 'sample-sketch', kind: 'sketch', consumes: [], refs: [], payload: { name: 'Block sketch', plane: 'xy', width: 24, height: 16, offset: 0, regions: [region] } })
    hooks.dag.insertNode({ id: 'sample-block', kind: 'feature', consumes: ['sample-sketch'], refs: [], payload: { opType: 'extrude', sketchId: 'sample-sketch', distance: 12, direction: 'up', endCondition: 'blind', boolMode: 'newBody', name: 'Block' } })
    await hooks.fullResync(['sample-sketch', 'sample-block'])
    const { modelPort } = await import('/src/ui2/model/modelPort.ts')
    modelPort().actions.toggleHidden?.('sample-sketch')
  })
  await page.waitForFunction(() => window.__solidsWorkbenchHooks.getBodyPresentationVisible('sample-block') === true)
  await page.getByTestId('ui2-vtool-model-iso').click()
  await page.getByTestId('ui2-vtool-model-fit').click()
  await page.getByTestId('model-group-origin').click()
  const facts = () => page.evaluate(async ids => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    const hooks = window.__solidsWorkbenchHooks
    let root = hooks.getBodyPresentationIdentity('sample-block').sceneObjects[0]
    while (root?.parent) root = root.parent
    const drawn = []
    root?.traverse(n => {
      const id = n.userData.genesisNodeId ?? n.userData.axisLineId
      if (!ids.includes(id) || !n.visible) return
      let p = n.parent
      while (p && p.visible) p = p.parent
      if (!p) drawn.push(id)
    })
    return { hidden: useUiPrefs.getState().workbenchHiddenGenesisIds, drawn: [...new Set(drawn)].sort(),
      body: hooks.getBodyPresentationVisible('sample-block'),
      newUi: !!document.querySelector('[data-ui2][data-workspace="model"]'),
      children: document.querySelector('[data-testid="model-origin"]').children.length,
      groupEye: !!document.querySelector('[data-testid="model-origin-group-eye"]') }
  }, ids)
  await page.mouse.move(800, 120)
  await page.waitForTimeout(1000)
  const shown = await facts()
  assert.equal(shown.children, 7)
  assert.equal(shown.body, true)
  assert.equal(shown.newUi, true)
  assert.deepEqual(shown.drawn, [...ids].sort())
  if (before) {
    assert.equal(shown.groupEye, false)
    await capture('before.png', { provenance: async () => (await facts()).groupEye === false })
    return { shown }
  }
  assert.equal(shown.groupEye, true)
  const eye = page.getByTestId('model-origin-group-eye')
  await eye.hover()
  await page.getByRole('tooltip', { name: 'Hide', exact: true }).waitFor()
  await capture('after-shown.png', { provenance: async () => (await facts()).drawn.length === 7 && await eye.getAttribute('aria-label') === 'Hide Origin' })
  await eye.click()
  await page.mouse.move(800, 120)
  await page.waitForTimeout(1000)
  const hidden = await facts()
  assert.deepEqual(new Set(hidden.hidden), new Set(ids))
  assert.deepEqual(hidden.drawn, [])
  assert.equal(hidden.body, true)
  await capture('after-hidden.png', { provenance: async () => (await facts()).drawn.length === 0 && await eye.getAttribute('aria-label') === 'Show Origin' })
  return { shown, hidden }
})
console.log(JSON.stringify({ resultPath: result.resultPath, facts: result.value }))
