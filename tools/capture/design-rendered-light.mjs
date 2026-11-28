// Owner 11-22: in Design, the Rendered look's Light and Exposure did nothing. Pictures at 1680x979, DPR 1,
// of one block in the New UI Design view: Rendered at the default light, then Light = Outdoor, then
// Exposure +1.5. facts.json records whether each change moved the picture (sha of each PNG).
// Usage: node tools/capture/design-rendered-light.mjs   (CAPTURE_OUT=<dir> to write elsewhere)
import { createHash } from 'node:crypto'
import path from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'

const outDir = path.resolve(process.env.CAPTURE_OUT || '.test-scratch/src/tests/evidence/design-rendered-light')
await runCaptureHarness({
  port: 5196, outDir, resultName: 'facts.json', viewport: { width: 1680, height: 979 }, timeoutMs: 300000,
}, async ({ page, capture }) => {
  page.setDefaultTimeout(60000)
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
    const s = window.__camStore.getState()
    const id = s.addModelItem()
    s.renameModelItem(id, 'Rendered light sample')
    await s.openModelItem(id)
  })
  await page.waitForFunction(() => !!window.__solidsWorkbenchHooks?.client)
  await page.evaluate(async () => {
    const h = window.__solidsWorkbenchHooks
    const plane = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }
    const pts = [[10, 0], [50, 0], [50, 20], [10, 20]]
    const region = { sketchId: 'SK1', plane, loops: [pts.map((a, i) => ({ kind: 'line', a, b: pts[(i + 1) % 4], srcId: `SK1-e${i}` }))] }
    h.dag.insertNode({ id: 'SK1', kind: 'sketch', consumes: [], refs: [], payload: { name: 'Block sketch', plane: 'xy', width: 40, height: 20, offset: 0, regions: [region] } })
    h.dag.insertNode({ id: 'F1', kind: 'feature', consumes: ['SK1'], refs: [], payload: { opType: 'extrude', sketchId: 'SK1', distance: 20, direction: 'up', endCondition: 'blind', boolMode: 'newBody', name: 'Block' } })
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
  const sha = {}
  const shoot = async name => {
    await page.mouse.move(5, 500)
    await page.waitForTimeout(4000) // a new light bakes once, then the view settles
    const file = `${name}-1680x979.png`
    await capture(file, { provenance: async () => page.getByTestId('show-rendered-light').isVisible() })
    // the block's top face only: the Show card's own controls change in every full-frame picture
    sha[name] = createHash('sha256').update(await page.screenshot({ clip: { x: 700, y: 380, width: 120, height: 60 } })).digest('hex').slice(0, 16)
  }
  await shoot('1-rendered-default')
  await page.getByTestId('show-light-input').selectOption('outdoor')
  await shoot('2-light-outdoor')
  const slider = page.getByRole('slider', { name: 'Exposure' })
  await slider.focus()
  for (let i = 0; i < 15; i++) await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => document.querySelector('[data-testid="show-exposure-value"]')?.textContent === '+1.5')
  await shoot('3-exposure-plus-1p5')
  return {
    sha,
    lightChangedPicture: sha['1-rendered-default'] !== sha['2-light-outdoor'],
    exposureChangedPicture: sha['2-light-outdoor'] !== sha['3-exposure-plus-1p5'],
  }
})
