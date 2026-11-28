// P2-15 (owner 11-22, #1860): the New UI Design history with a Hole whose face an earlier step (a
// Shell) removed. Pictures at 1680x979, DPR 1: the bar above the Hole (nothing shown), then the bar
// dragged down (the Hole row carries the needs-repair dot), then after Reattach re-picks the floor.
// The part is seeded through the live document; every row, dot and body is drawn by the real app.
import assert from 'node:assert/strict'
import path from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'

const outDir = path.resolve(process.env.CAPTURE_OUT || '.test-scratch/src/tests/evidence/P2-15')
const result = await runCaptureHarness({
  port: 5197, outDir, resultName: 'facts.json', viewport: { width: 1680, height: 979 }, timeoutMs: 300000,
}, async ({ page, capture }) => {
  page.setDefaultTimeout(60000)
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
    const s = window.__camStore.getState()
    const id = s.addModelItem()
    s.renameModelItem(id, 'Repair mark sample')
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
    const top = 'F1:XTR:SK1:capEnd'
    h.dag.insertNode({ id: 'F3', kind: 'feature', consumes: ['F1'], refs: [{ id: top, kind: 'face-set' }], payload: { opType: 'shell', ownerId: 'F1', removeFaces: [top], thickness: 2, name: 'Shell' } })
    h.dag.insertNode({ id: 'F2', kind: 'feature', consumes: ['F3'], refs: [], payload: { opType: 'hole', ownerId: 'F3', faceId: top, points: [{ x: 20, y: 5, z: 20 }], style: { kind: 'simple', diameter: 6 }, depth: { kind: 'blind', distance: 5 }, seed: { x: 20, y: 5, z: 20 }, normal: { x: 0, y: 0, z: 1 }, placement: { kind: 'single' }, name: 'Hole' } })
    h.dag.setRollbackMarker({ kind: 'after', nodeId: 'F3' })
    await h.fullResync(['SK1', 'F1', 'F3', 'F2'])
    const { modelPort } = await import('/src/ui2/model/modelPort.ts')
    modelPort().actions.toggleHidden?.('SK1')
  })
  await page.waitForFunction(() => window.__solidsWorkbenchHooks.getBodyPresentationVisible('F3') === true)
  await page.getByTestId('ui2-vtool-model-iso').click()
  await page.getByTestId('ui2-vtool-model-fit').click()
  await page.mouse.move(900, 600)
  const facts = () => page.evaluate(() => {
    const h = window.__solidsWorkbenchHooks
    const row = id => document.querySelector(`[data-testid="model-step-${id}"]`)
    return {
      hole: { status: h.scheduler.statusOf('F2'), dot: row('F2')?.getAttribute('data-status') ?? null, text: row('F2')?.textContent ?? null,
        chip: document.querySelector('[data-testid="model-history-chip-F2"]')?.closest('.ui2-model-history-chip')?.hasAttribute('data-needs-repair') ?? null },
      shell: { status: h.scheduler.statusOf('F3'), dot: row('F3')?.getAttribute('data-status') ?? null },
      alerts: document.querySelectorAll('[role="alert"]').length,
      console: window.__camStore.getState().consoleEvents.filter(e => e.severity === 'error' || e.severity === 'warning').map(e => e.message),
    }
  })
  await page.waitForTimeout(800)
  const rolled = await facts()
  assert.equal(rolled.hole.status, 'rolledBack')
  assert.equal(rolled.hole.dot, null)
  assert.deepEqual(rolled.console, [])
  await capture('1-bar-above-hole-1680x979.png', { provenance: async () => (await facts()).hole.status === 'rolledBack' })

  await page.evaluate(async () => {
    const h = window.__solidsWorkbenchHooks
    h.dag.setRollbackMarker({ kind: 'end' })
    await h.fullResync(['F2'])
  })
  await page.waitForFunction(() => document.querySelector('[data-testid="model-step-F2"]')?.getAttribute('data-status') === 'warn')
  await page.waitForTimeout(800)
  const marked = await facts()
  assert.equal(marked.hole.status, 'failed')
  assert.equal(marked.hole.dot, 'warn')
  assert.equal(marked.hole.chip, true)
  assert.equal(marked.shell.dot, null)
  assert.equal(marked.alerts, 0)
  await capture('2-dragged-down-needs-repair-1680x979.png', { provenance: async () => (await facts()).hole.dot === 'warn' })

  // Repair the way the Reattach pick does: the Hole re-seated on the shelled floor (z = 2).
  await page.evaluate(async () => {
    const h = window.__solidsWorkbenchHooks
    const node = h.dag.getNode('F2')
    const { EditFeaturePayloadCommand } = await import('/src/components/model3d/dialogs/EditFeaturePayloadCommand.ts')
    h.history.execute(new EditFeaturePayloadCommand('F2', { ...node.payload, faceId: 'F3:SHL:F1:XTR:SK1:capStart:inner', seed: { x: 20, y: 10, z: 2 }, points: [{ x: 20, y: 10, z: 2 }] }, ['F3']))
    await h.fullResync(['F2'])
  })
  await page.waitForFunction(() => window.__solidsWorkbenchHooks.scheduler.statusOf('F2') === 'ok')
  await page.waitForTimeout(800)
  const repaired = await facts()
  assert.equal(repaired.hole.dot, null)
  await capture('3-repaired-1680x979.png', { provenance: async () => (await facts()).hole.status === 'ok' })
  return { rolled, marked, repaired }
})
console.log(JSON.stringify({ resultPath: result.resultPath, facts: result.value }, null, 1))
