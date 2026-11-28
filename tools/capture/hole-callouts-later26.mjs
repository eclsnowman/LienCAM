// LATER-26 (hole and thread callouts): the real New UI Drawing mode on a plate with a tapped hole, a row of four
// through holes and a counterbore, callouts placed with the Hole callout tool, then the tapped hole resized from
// M6 to M8 in the model so the callout follows. DPR 1. CAPTURE_SIZE=979 (default) | 1050.
import { runCaptureHarness } from './lib/harness.mjs'

const size = process.env.CAPTURE_SIZE || '979'
const viewport = { width: 1680, height: Number(size) }
const tag = `1680x${size}`

await runCaptureHarness({
  port: Number(process.env.CAPTURE_PORT || 5241), outDir: `.test-scratch/later26/${tag}`,
  viewport, timeoutMs: 300000,
}, async ({ page, capture }) => {
  page.setDefaultTimeout(120000)
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
    const s = window.__camStore.getState()
    const id = s.addModelItem()
    s.renameModelItem(id, 'Hole plate')
    await s.openModelItem(id)
  })
  await page.waitForFunction(() => !!window.__solidsWorkbenchHooks?.client)
  const facts = {}
  // the plate and its holes, through the same commands the Model screen runs
  await page.evaluate(async () => {
    const h = window.__solidsWorkbenchHooks
    const { createFeatureCommand } = await import('/src/components/model3d/dialogs/createFeatureCommand.ts')
    const { mintRectangleSketch } = await import('/src/tests/model3d/mintRectangleSketch.ts')
    const sk = await mintRectangleSketch({ width: '70', height: '50', offset: '0' })
    h.history.execute(createFeatureCommand(h.dag, { id: 'F1', kind: 'feature', consumes: [sk],
      payload: { opType: 'extrude', sketchId: sk, distance: 16, direction: 'up', boolMode: 'newBody', name: 'Plate' } }))
    await h.fullResync(['F1'])
    const top = `F1:XTR:${sk}:capEnd`
    const hole = async (id, owner, points, style, depth, extra = {}) => {
      h.history.execute(createFeatureCommand(h.dag, { id, kind: 'feature', consumes: [owner], payload: {
        opType: 'hole', ownerId: owner, faceId: top, points, style, depth,
        seed: points[0], normal: { x: 0, y: 0, z: 1 }, placement: points.length > 1 ? { kind: 'linear', count: points.length, spacing: 12 } : { kind: 'single' },
        name: `Hole ${id}`, ...extra } }))
      await h.fullResync([id])
    }
    await hole('F2', 'F1', [{ x: 12, y: 12, z: 16 }], { kind: 'simple', diameter: 5 }, { kind: 'blind', distance: 14 },
      { thread: { designation: 'M6x1.0', tapDepth: 10, drillPointDeg: 118 } })
    await hole('F3', 'F2', [0, 1, 2, 3].map(i => ({ x: 22 + i * 12, y: 38, z: 16 })), { kind: 'simple', diameter: 6 }, { kind: 'throughAll' })
    await hole('F4', 'F3', [{ x: 58, y: 12, z: 16 }], { kind: 'counterbore', diameter: 6, cbDiameter: 11, cbDepth: 6.5 }, { kind: 'throughAll' })
  })
  await page.waitForFunction(() => window.__solidsWorkbenchHooks.getBodyHandle('F4') !== undefined, null, { timeout: 120000 })
  await page.getByRole('button', { name: 'Drawing', exact: true }).click() // enters Drawing mode and makes the drawing of the body
  await page.getByTestId('drawing-editor').waitFor()
  await page.waitForFunction(() => document.querySelector('[data-testid="drawing-status"]')?.getAttribute('data-state') === 'current', null, { timeout: 120000 })
  await page.waitForTimeout(1000)
  // a sheet point for a model point in a view, as a page point
  const at = (viewId, p) => page.evaluate(async ([viewId, p]) => {
    const { modelToSheet } = await import('/src/lib/drawing/annotations.ts')
    const { getDrawingRecords } = await import('/src/doc/documentHolder.ts')
    const id = document.querySelector('[data-testid="drawing-editor"]').getAttribute('data-model-item')
    const doc = getDrawingRecords(id).documents[0]
    const view = doc.sheets[0].views.find(v => v.id === viewId)
    const [sx, sy] = modelToSheet(view, p)
    const svg = document.querySelector('[data-testid="drawing-sheet"]')
    const pt = svg.createSVGPoint(); pt.x = sx; pt.y = sy
    const q = pt.matrixTransform(svg.getScreenCTM())
    return { x: q.x, y: q.y }
  }, [viewId, p])
  const calloutButton = page.getByRole('button', { name: 'Hole callout' }).first()
  const place = async (x, y, z = 50) => {
    const hint = page.getByText('Pick a hole in a view', { exact: false })
    if (!(await hint.isVisible())) await calloutButton.click()
    await hint.waitFor()
    await page.waitForTimeout(1200)
    const p = await at('view-top', [x, y, z])
    await page.mouse.click(p.x, p.y)
    await page.waitForTimeout(600)
    console.log('placed', x, y, 'notice:', await page.getByTestId('drawing-notice').textContent({ timeout: 500 }).catch(() => null), 'dims:', await page.locator('g.drawing-dim').count(), 'p:', Math.round(p.x), Math.round(p.y))
  }
  await place(12 + 2.5, 12)           // tapped M6
  await place(22, 38 + 3)             // first of the row of four (top of its circle)
  await place(58 + 3, 12)             // counterbore (narrow wall)
  facts.dims = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="drawing-dim-drawing"], g.drawing-dim')].map(g => ({ id: g.getAttribute('data-testid'), state: g.getAttribute('data-state'), text: g.getAttribute('data-text') })))
  const shot = async name => { await page.mouse.move(5, 500); await page.waitForTimeout(700); await capture(`${name}-${tag}.png`, { provenance: () => page.evaluate(() => !!document.querySelector('[data-testid="drawing-sheet"]')) }) }
  await shot('1-callouts-placed')
  // select one: the panel says what it is
  await page.getByTestId('drawing-tool-cancel').click()
  await page.locator('g.drawing-dim text.drawing-dim-text').first().dispatchEvent('click')
  await shot('2-callout-selected')
  // the model changes: M6 -> M8
  await page.evaluate(async () => {
    const h = window.__solidsWorkbenchHooks
    const { EditFeaturePayloadCommand } = await import('/src/components/model3d/dialogs/EditFeaturePayloadCommand.ts')
    const node = h.dag.getNode('F2')
    h.history.execute(new EditFeaturePayloadCommand('F2', { ...node.payload, style: { kind: 'simple', diameter: 6.8 }, depth: { kind: 'blind', distance: 16 },
      thread: { designation: 'M8x1.25', tapDepth: 12, drillPointDeg: 118 } }, ['F1']))
    await h.fullResync(['F2'])
  })
  await page.waitForTimeout(3000)
  facts.afterEdit = await page.evaluate(() => [...document.querySelectorAll('g.drawing-dim')].map(g => ({ state: g.getAttribute('data-state'), text: g.getAttribute('data-text') })))
  await shot('3-after-hole-edit')
  return facts
})
