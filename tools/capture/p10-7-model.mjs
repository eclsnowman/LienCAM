// P10-7: the part editor's sketch card listing the curves that can still move, real app, 1680x979, DPR 1.
//   node tools/capture/p10-7-model.mjs
import path from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'

const outDir = path.resolve('docs/planning/evidence/P10-7')
await runCaptureHarness({ port: 5218, outDir, viewport: { width: 1680, height: 979 },
  projectFile: path.resolve('examples/01-fixture-plate/fixture-plate.camproject'),
  resultName: 'p10-7-model.json', timeoutMs: 300000,
}, async ({ page, capture }) => {
  const { enterTab } = await import('./lib/newui.mjs')
  await enterTab(page, 'design')
  const cards = page.locator('[data-testid^="design-home-part-"]')
  await cards.first().waitFor({ timeout: 60_000 })
  await cards.first().dblclick()
  await page.getByTestId('model-sketch-card').waitFor({ timeout: 90_000 })
  await page.evaluate(async () => {
    const { sketchSessionStore } = await import('/src/components/model3d/workbench/sketchSessionStore.ts')
    const { createBlankSketch } = await import('/src/lib/sketch/blankSketch.ts')
    const base = createBlankSketch('L1', () => 'x', 'Outline')
    const layerId = base.currentLayerId
    const e = (id, o) => ({ id, construction: false, layerId, ...o })
    const entities = [
      e('r1', { kind: 'line', start: { x: 10, y: 10 }, end: { x: 50, y: 10 } }),
      e('r2', { kind: 'line', start: { x: 50, y: 10 }, end: { x: 50, y: 40 } }),
      e('r3', { kind: 'line', start: { x: 50, y: 40 }, end: { x: 10, y: 40 } }),
      e('r4', { kind: 'line', start: { x: 10, y: 40 }, end: { x: 10, y: 10 } }),
      e('f1', { kind: 'line', start: { x: 20, y: 55 }, end: { x: 45, y: 60 } }),
      e('f2', { kind: 'circle', center: { x: 30, y: 25 }, radius: 6 }),
    ]
    const sketch = { ...base, entities, solveStatus: { dof: 5, conflicting: [], redundant: [], fullyDefinedEntities: ['r1', 'r2', 'r3', 'r4'] } }
    sketchSessionStore.setState({ active: true, sketch, selectedIds: [], solverAvailability: 'ready' })
  })
  await page.waitForTimeout(800)
  // not up until pressed
  if (await page.getByTestId('sketch-free-curves').count() !== 0) throw new Error('free-curves list is up before the press')
  await page.getByTestId('sketch-free-toggle').click()
  await page.getByTestId('sketch-free-curves').waitFor({ timeout: 10000 })
  await page.getByTestId('sketch-free-curve-f1').click()
  await page.mouse.move(5, 5)
  await page.waitForTimeout(500)
  await capture('free-curves-model-card.png', { provenance: async () => await page.getByTestId('sketch-free-curves').count() > 0 })
  return { rows: await page.locator('[data-testid^="sketch-free-curve-"]').allTextContents() }
})
