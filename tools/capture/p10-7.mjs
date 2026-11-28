// P10-7: the Sketch strip's definition card listing the curves that can still move, in the real app at
// 1680x979, DPR 1.   node tools/capture/p10-7.mjs
import path from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'

const outDir = path.resolve('docs/planning/evidence/P10-7')
await runCaptureHarness({ port: 5217, outDir, viewport: { width: 1680, height: 979 },
  projectFile: path.resolve('examples/01-fixture-plate/fixture-plate.camproject'),
  resultName: 'p10-7.json', timeoutMs: 300000,
}, async ({ page, capture }) => {
  await page.evaluate(async () => {
    const { enterWorkspace } = await import('/src/ui2/shell/workspaces.ts')
    enterWorkspace('toolpath')
    const store = window.__camStore, state = store.getState()
    const owner = state.project.geometry[0], layerId = owner.layers2d[0].id
    const e = (id, o) => ({ id, construction: false, layerId, ...o })
    const entities = [
      e('r1', { kind: 'line', start: { x: 10, y: 10 }, end: { x: 50, y: 10 } }),
      e('r2', { kind: 'line', start: { x: 50, y: 10 }, end: { x: 50, y: 40 } }),
      e('r3', { kind: 'line', start: { x: 50, y: 40 }, end: { x: 10, y: 40 } }),
      e('r4', { kind: 'line', start: { x: 10, y: 40 }, end: { x: 10, y: 10 } }),
      e('f1', { kind: 'line', start: { x: 20, y: 55 }, end: { x: 45, y: 60 } }),
      e('f2', { kind: 'circle', center: { x: 30, y: 25 }, radius: 6 }),
    ]
    const sketch = { id: 'p10-7', currentLayerId: layerId, solveStatus: null, constraints: [], dimensions: [], entities,
      layers: [{ id: layerId, name: 'Layer 1', color: '#4fc3f7', lineLook: 'solid', visible: true, locked: false }] }
    store.setState({ project: { ...state.project, geometry: [{ ...owner, sketches: [sketch] }] } })
    if (!store.getState().openSketchForLayer(layerId, owner.id)) throw Error('CAM sketch did not open')
    store.setState({ sketchSolveStatus: { dof: 5, conflicting: [], redundant: [], fullyDefinedEntities: ['r1', 'r2', 'r3', 'r4'] } })
  })
  await page.waitForFunction(() => window.__cncViewport && window.__camStore.getState().viewer.mode === 'sketch')
  await page.evaluate(() => { window.__cncViewport.setCameraView('top'); window.__cncViewport.fitProgramPointsPreservingView([{ x: 0, y: 0, z: 0 }, { x: 70, y: 70, z: 0 }]) })
  await page.waitForTimeout(800)
  await page.getByTestId('sketch-definition').click()
  await page.getByTestId('sketch-free-curves').waitFor()
  await page.locator('[data-testid^="sketch-free-curve-"]').first().click()
  await page.mouse.move(5, 5)
  await page.waitForTimeout(500)
  await capture('free-curves-card.png', { provenance: async () => await page.getByTestId('sketch-free-curves').count() > 0 })
  return { rows: await page.locator('[data-testid^="sketch-free-curve-"]').allTextContents() }
})
