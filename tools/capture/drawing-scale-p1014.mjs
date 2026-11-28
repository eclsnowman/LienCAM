// P10-14 (typed drawing scale): the real New UI Drawing mode on a 300 x 200 x 12 mm plate. Letter fits it at
// 1:5 (Auto); the machinist types 1:3 in Sheet > Scale and every view and the title block follow. DPR 1.
// CAPTURE_SIZE=979 (default) | 1050.
import { runCaptureHarness } from './lib/harness.mjs'

const size = process.env.CAPTURE_SIZE || '979'
const viewport = { width: 1680, height: Number(size) }
const tag = `1680x${size}`

await runCaptureHarness({
  port: Number(process.env.CAPTURE_PORT || 5243), outDir: `.test-scratch/p10-14/${tag}`,
  viewport, timeoutMs: 300000,
}, async ({ page, capture }) => {
  page.setDefaultTimeout(120000)
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
    const s = window.__camStore.getState()
    const id = s.addModelItem()
    s.renameModelItem(id, 'Base plate')
    await s.openModelItem(id)
  })
  await page.waitForFunction(() => !!window.__solidsWorkbenchHooks?.client)
  await page.evaluate(async () => {
    const h = window.__solidsWorkbenchHooks
    const { createFeatureCommand } = await import('/src/components/model3d/dialogs/createFeatureCommand.ts')
    const { mintRectangleSketch } = await import('/src/tests/model3d/mintRectangleSketch.ts')
    const sk = await mintRectangleSketch({ width: '300', height: '200', offset: '0' })
    h.history.execute(createFeatureCommand(h.dag, { id: 'F1', kind: 'feature', consumes: [sk],
      payload: { opType: 'extrude', sketchId: sk, distance: 12, direction: 'up', boolMode: 'newBody', name: 'Plate' } }))
    await h.fullResync(['F1'])
  })
  await page.waitForFunction(() => window.__solidsWorkbenchHooks.getBodyHandle('F1') !== undefined, null, { timeout: 120000 })
  await page.getByRole('button', { name: 'Drawing', exact: true }).click()
  await page.getByTestId('drawing-editor').waitFor()
  await page.waitForFunction(() => document.querySelector('[data-testid="drawing-status"]')?.getAttribute('data-state') === 'current', null, { timeout: 120000 })
  await page.waitForTimeout(1000)
  const field = page.getByTestId('drawing-scale')
  await field.scrollIntoViewIfNeeded()
  const facts = {}
  const read = async () => page.evaluate(() => ({
    placeholder: document.querySelector('[data-testid="drawing-scale"]')?.getAttribute('placeholder'),
    value: document.querySelector('[data-testid="drawing-scale"]')?.value,
    titleScale: document.querySelector('[data-testid="drawing-title-scale"]')?.getAttribute('data-text'),
    overflow: !!document.querySelector('[data-testid="drawing-scale-overflow"]'),
  }))
  const shot = async name => { await page.mouse.move(5, 500); await page.waitForTimeout(700); await capture(`${name}-${tag}.png`, { provenance: () => page.evaluate(() => !!document.querySelector('[data-testid="drawing-sheet"]')) }) }
  facts.before = await read()
  await shot('1-before-auto')
  await field.fill('1:3')
  await field.press('Enter')
  await page.waitForTimeout(1500)
  facts.after = await read()
  await shot('2-after-typed-1-3')
  await field.fill('1:1')
  await field.press('Enter')
  await page.waitForTimeout(1500)
  facts.tooBig = await read()
  await page.getByTestId('drawing-scale-overflow').hover()
  await page.waitForTimeout(800)
  await capture(`3-too-big-hover-${tag}.png`, { provenance: () => page.evaluate(() => !!document.querySelector('[data-testid="drawing-scale-overflow"]')) })
  return facts
})
