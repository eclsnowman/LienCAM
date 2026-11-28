// Beta QA 11-26: Drawing sheet after a double-click on the part card (selection flood) and with the pick
// prompt up (sheet shift). Usage: node tools/capture/drawing-sheet-selection.mjs <tag> [outDir]
import path from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'
import { runEvidencePath } from '../lib/evidence-paths.mjs'

const tag = process.argv[2] ?? 'after'
const outDir = runEvidencePath(path.resolve(process.argv[3] ?? '.test-scratch/drawing-sheet-selection'))
await runCaptureHarness({ port: 5198, outDir, viewport: { width: 1680, height: 979 }, timeoutMs: 300000 }, async ({ page, capture }) => {
  page.setDefaultTimeout(60000)
  await page.evaluate(async () => {
    window.__camStore.getState().addModelItem()
  })
  await page.waitForFunction(() => !!window.__solidsWorkbenchHooks?.client)
  await page.evaluate(async () => {
    const h = window.__solidsWorkbenchHooks
    const plane = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }
    const pts = [[-40, -25], [40, -25], [40, 25], [-40, 25], [-40, -25]]
    const loop = pts.slice(0, -1).map((a, i) => ({ kind: 'line', a, b: pts[i + 1], srcId: `o-${i}` }))
    h.dag.insertNode({ id: 'qa-sk', kind: 'sketch', consumes: ['datum:XY'], refs: [], payload: { name: 'Sketch on XY', plane: 'xy', width: 80, height: 50, offset: 0, regions: [{ sketchId: 'qa-sk', plane, loops: [loop] }] } })
    h.dag.insertNode({ id: 'qa-ex', kind: 'feature', consumes: ['qa-sk'], refs: [], payload: { opType: 'extrude', sketchId: 'qa-sk', distance: 20, direction: 'up', endCondition: 'blind', boolMode: 'newBody', name: 'Part 1' } })
    await h.fullResync(['qa-sk', 'qa-ex'])
  })
  await page.waitForTimeout(1500)
  await page.getByTestId('ui2-tab-design').click()
  await page.waitForTimeout(800)
  await page.locator('[data-testid="ui2-model-browser"] .kit-card-head, [data-testid="ui2-model-browser"]').first().getByText('Part 1').first().dblclick()
  await page.waitForTimeout(300)
  console.log('SEL after dblclick', await page.evaluate(() => String(window.getSelection()).length))
  await page.getByTestId('ui2-ribbon-model.drawing').click().catch(async () => { await page.getByText('Drawing', { exact: true }).first().click() })
  await page.waitForTimeout(800)
  await page.getByTestId('drawing-sheet').waitFor()
  await page.waitForTimeout(1500)
  const sheetTop = () => page.getByTestId('drawing-sheet').evaluate(e => Math.round(e.getBoundingClientRect().top))
  const before = await sheetTop()
  await page.screenshot({ path: path.join(outDir, `${tag}-sheet-open.png`) })
  await page.locator('[data-ui2] .ribbon, body').first().getByText('Linear', { exact: true }).first().click()
  await page.waitForTimeout(500)
  const after = await sheetTop()
  await page.screenshot({ path: path.join(outDir, `${tag}-pick-prompt.png`) })
  const sel = await page.evaluate(() => String(window.getSelection()).length)
  console.log(JSON.stringify({ tag, sheetTopBefore: before, sheetTopWithPrompt: after, shift: after - before, selectedChars: sel }))
})
