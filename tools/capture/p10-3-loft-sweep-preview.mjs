// P10-3: Loft, Sweep and a two-body Boolean show their real result before Apply. Two rectangle
// sketches, the Loft (and Sweep) dialog opened, one picture each at 1680x979.
//   CAPTURE_TAG=before|after node tools/capture/p10-3-loft-sweep-preview.mjs
import { runCaptureHarness } from './lib/harness.mjs'

const tag = process.env.CAPTURE_TAG || 'after'
const outDir = process.env.CAPTURE_OUT || `.test-scratch/p10-3/${tag}`
await runCaptureHarness({ port: Number(process.env.CAPTURE_PORT || 5243), outDir, viewport: { width: 1680, height: 979 }, timeoutMs: 600000 }, async ({ page }) => {
  const capture = (name) => page.screenshot({ path: `${outDir}/${name}.png` })
  page.setDefaultTimeout(120000)
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
    const s = window.__camStore.getState()
    const id = s.addModelItem()
    await s.openModelItem(id)
  })
  await page.waitForFunction(() => !!window.__solidsWorkbenchHooks?.client)
  await page.evaluate(async () => {
    const { createFeatureCommand } = await import('/src/components/model3d/dialogs/createFeatureCommand.ts')
    const { rectangleProfile } = await import('/src/components/model3d/workbench/profileGeometry.ts')
    const h = window.__solidsWorkbenchHooks
    for (const [id, width, height] of [['SK1', 40, 24], ['SK2', 18, 18]]) {
      const profile = rectangleProfile({ sketchId: id, plane: 'xy', width, height, offset: 0 })
      h.history.execute(createFeatureCommand(h.dag, { id, kind: 'sketch', consumes: [], payload: { name: `Sketch ${id}`, plane: 'xy', width, height, offset: 0, profile, regions: [profile] } }))
    }
    await h.fullResync(['SK1', 'SK2'])
  })
  await page.getByTestId('ui2-vtool-model-iso').click().catch(() => undefined)
  await page.waitForTimeout(3000)
  for (const kind of ['loft', 'sweep']) {
    await page.getByRole('button', { name: kind === 'loft' ? 'Loft' : 'Sweep', exact: true }).click()
    await page.waitForTimeout(6000)
    await page.getByTestId('ui2-vtool-model-fit').click().catch(() => undefined)
    await page.waitForTimeout(1500)
    await capture(`${tag}-${kind}-1680x979`)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)
  }
})
