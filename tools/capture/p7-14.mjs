// P7-14: production New UI toolpaths on one unchanged model, in two setup frames.
// Fixture is emitted by setupMachiningFrame.p7-14.test.ts with P7_14_CAPTURE_FIXTURE=1.
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'
const fixture = JSON.parse(readFileSync('.test-scratch/p7-14/fixture.json', 'utf8'))
const outDir = path.resolve('.test-scratch/p7-14/captures')
await runCaptureHarness({ port: 5294, outDir, viewport: { width: 1680, height: 979 }, timeoutMs: 300000 }, async ({ page, capture }) => {
  await page.evaluate(async input => {
    const { setModelBodyHoleRecognizer } = await import('/src/lib/cam/modelBodyHoleRecognition.ts')
    setModelBodyHoleRecognizer(async () => input.verdicts)
    const { enterWorkspace } = await import('/src/ui2/shell/workspaces.ts')
    window.__camStore.setState(s => ({ project: input.project, toolLibrary: input.tools,
      machineChoiceRequired: false, activeModal: null, viewer: { ...s.viewer, showStock: false, showGrid: false, showAxes: false, showHeightPlanes: false } }))
    enterWorkspace('toolpath')
  }, fixture)
  const results = []
  for (const setupId of ['side', 'tilt']) {
    for (const phase of ['before', 'after']) {
      const result = await page.evaluate(async ({ setupId, phase, input }) => {
        const store = window.__camStore
        const setup = structuredClone(input.project.setups.find(s => s.id === setupId))
        if (phase === 'before') Object.assign(setup.wcs, { xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } })
        const op = setup.operations[0]
        store.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(v => v.id === setupId ? setup : v),
          activeSetupId: setupId, activeOperationId: op.id }, activeModal: null }))
        await store.getState().computeOperationToolpath(setupId, op.id)
        const live = store.getState().project.setups.find(s => s.id === setupId).operations[0]
        if (phase === 'after' && live.status !== 'ready') throw new Error(live.errorMessage || live.status)
        if (phase === 'before' && live.status === 'ready') throw new Error('Expected the measured world-Z refusal')
        const vp = window.__cncViewport
        vp.setCameraView('iso')
        vp.fitProgramPointsPreservingView([{ x: 75, y: 35, z: 10 }, { x: 145, y: 85, z: 60 }])
        return { setupId, phase, status: live.status, error: live.errorMessage, moves: live.toolpathMoves?.length ?? 0,
          origin: setup.wcs.origin, setupZ: setup.wcs.zAxis, resolvedHeights: live.resolvedHeights,
          sourcePlacement: store.getState().project.modelItemPlacements }
      }, { setupId, phase, input: fixture })
      await page.waitForTimeout(1200)
      if (phase === 'after') {
        await page.waitForFunction(id => window.__camStore.getState().project.setups.find(s => s.id === id)?.operations[0].status === 'ready', setupId, { timeout: 30000 })
        await page.getByTestId('operation-card-state').filter({ hasText: 'Ready' }).waitFor({ state: 'visible', timeout: 30000 })
      }
      result.visible = await page.evaluate(id => ({ state: window.__camStore.getState().project.setups.find(s => s.id === id).operations[0].status,
        pill: document.querySelector('[data-testid="operation-card-state"]')?.textContent }), setupId)
      const identity = await page.evaluate(() => ({ source: window.__camStore.getState().project.modelItemPlacements,
        modelBody: window.__camStore.getState().project.geometry[0].modelBody.ref }))
      await capture(`${setupId}-${phase}.png`, { provenance: async () =>
        await page.getByTestId('ui2-tab-toolpath').count() > 0 && JSON.stringify(identity.source) === JSON.stringify(fixture.project.modelItemPlacements) })
      results.push(result)
    }
  }
  // Show the actual editable machining direction beside the resulting face path.
  await page.evaluate(async () => {
    const { enterWorkspace } = await import('/src/ui2/shell/workspaces.ts')
    enterWorkspace('setup')
    window.__camStore.getState().openEditSetup('tilt')
  })
  await page.getByTestId('setup-machining-x').waitFor({ state: 'visible' })
  const field = page.getByTestId('setup-machining-x').locator('input')
  await field.fill('-30')
  await field.press('Tab')
  await field.fill('-45')
  await field.press('Tab')
  await capture('setup-orientation.png', { provenance: async () => await page.getByTestId('setup-form-card').isVisible() })
  await page.getByRole('button', { name: 'OK', exact: true }).click()
  await page.getByTestId('setup-form-card').waitFor({ state: 'detached' })
  const saved = await page.evaluate(() => window.__camStore.getState().project.setups.find(s => s.id === 'tilt').wcs)
  if (Math.abs(saved.zAxis.y - Math.SQRT1_2) > 1e-6 || Math.abs(saved.zAxis.z - Math.SQRT1_2) > 1e-6) throw Error('The New UI did not save the machining axes')
  results.push({ editedAndSaved: true, wcs: saved })
  writeFileSync(path.join(outDir, 'measurements.json'), JSON.stringify(results, null, 2) + '\n')
  return results
})
