import assert from 'node:assert/strict'
import path from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'

const before = process.argv.includes('--before')
const phase = before ? 'before' : 'after'
const result = await runCaptureHarness({
  port: 5196, outDir: path.resolve('.test-scratch/src/tests/evidence/view-toggles'),
  resultName: `${phase}.json`, viewport: { width: 1600, height: 1000 }, timeoutMs: 300000,
}, async ({ page, capture }) => {
  page.setDefaultTimeout(60000)
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.setState({ workbenchHiddenGenesisIds: [] })
    const s = window.__camStore.getState()
    if (!s.viewer.showGrid) s.toggleViewerFlag('showGrid')
    const id = s.addModelItem()
    await s.openModelItem(id)
  })
  await page.waitForFunction(() => !!window.__solidsWorkbenchHooks?.client)
  await page.getByTestId('ui2-vtool-model-iso').click()
  await page.getByTestId('ui2-vtool-model-look').click()
  const card = page.getByTestId('ui2-model-showcard')
  const facts = () => page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    const { modelPort } = await import('/src/ui2/model/modelPort.ts')
    return { hidden: useUiPrefs.getState().workbenchHiddenGenesisIds,
      gridRoots: window.__solidsWorkbenchHooks.getDepthClipProbe()?.roots.filter(r => r.name === 'workbench-sketch-grid').length ?? 0,
      features: modelPort().snapshot().features.map(f => ({id:f.id, genesis:f.genesis})),
      card: document.querySelector('[data-testid="ui2-model-showcard"]').textContent }
  })
  await card.getByText('Origin planes', { exact: true }).click()
  await page.mouse.move(800, 120)
  await page.waitForTimeout(500)
  const planesOff = await facts()
  if (!before) assert.deepEqual(planesOff.hidden.sort(), ['datum:XY','datum:XZ','datum:YZ'])
  await capture(`${phase}-planes-off.png`, { provenance: async () => (await facts()).hidden.length > 0 })
  await card.getByText('Origin planes', { exact: true }).click()
  await page.getByTestId('ui2-ribbon-newSketch').click()
  // Pick inside the XY square through the production canvas.
  const p = await page.evaluate(() => {
    const at = window.__solidsWorkbenchHooks.projectToCanvas({ x: 25, y: 25, z: 0 })
    const r = document.querySelector('[data-testid="solids-workbench-canvas"]').getBoundingClientRect()
    return {x:r.x+at.x,y:r.y+at.y}
  })
  await page.mouse.click(p.x,p.y)
  await page.waitForFunction(() => window.__sketchSessionStore?.getState().active)
  await page.mouse.move(800, 120)
  await page.waitForTimeout(500)
  let gridOff
  assert.equal(await card.getByRole('checkbox', {name:'Grid',exact:true}).count(), before ? 0 : 1)
  if (!before) {
    assert.equal((await facts()).gridRoots, 1)
    await card.getByText('Grid', {exact:true}).click()
    await page.waitForFunction(() => !window.__solidsWorkbenchHooks.getDepthClipProbe().roots.some(r => r.name === 'workbench-sketch-grid'))
    gridOff = await facts()
    assert.equal(gridOff.gridRoots, 0)
    await card.getByText('Grid', {exact:true}).click()
    await page.waitForFunction(() => window.__solidsWorkbenchHooks.getDepthClipProbe().roots.some(r => r.name === 'workbench-sketch-grid'))
  }
  const sketch = await facts()
  await capture(`${phase}-sketch-show.png`, { provenance: async () => page.evaluate(() => window.__sketchSessionStore.getState().active) })
  return {planesOff, sketch, gridOff}
})
console.log(JSON.stringify({path:result.resultPath, facts:result.value}))
