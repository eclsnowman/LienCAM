// P2-33: a committed sketch dimension label in a Toolpath sketch on a part at x 70, rotationDeg 90.
//   node tools/capture/p2-33.mjs before|after   (run `before` on the base commit, `after` on this branch)
import assert from 'node:assert/strict'
import path from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'

const phase = process.argv[2] ?? 'after'
const outDir = path.resolve('docs/planning/evidence/P2-33')
async function captureCamPose({ page, capture }) {
  await page.evaluate(async () => {
    const { enterWorkspace } = await import('/src/ui2/shell/workspaces.ts')
    enterWorkspace('toolpath')
    const store = window.__camStore, state = store.getState()
    const owner = state.project.geometry[0], layerId = owner.layers2d[0].id
    const sketch = { id: 'p2-33-cam', currentLayerId: layerId, solveStatus: null,
      layers: [{ id: layerId, name: 'Layer 1', color: '#4fc3f7', lineLook: 'solid', visible: true, locked: false }],
      constraints: [], dimensions: [], entities: [
        { id: 'p2-33-circle', kind: 'circle', center: { x: 15.63, y: 30 }, radius: 2.125, construction: false, layerId },
        { id: 'p2-33-line', kind: 'line', start: { x: 10, y: 10 }, end: { x: 10, y: 60 }, construction: false, layerId },
      ] }
    store.setState({ project: { ...state.project, geometry: [{ ...owner,
      position: { x: 70, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 90 }, sketches: [sketch],
    }] } })
    if (!store.getState().openSketchForLayer(layerId, owner.id)) throw Error('CAM sketch did not open')
    const { armTool } = await import('/src/lib/sketch/sketcher/toolController.ts')
    const { sketcherToolStore } = await import('/src/lib/sketch/sketcher/toolStore.ts')
    armTool('smart-dimension')
    sketcherToolStore.setState({ snapGrid: false, snapInference: false, snapEntity: true })
  })
  await page.waitForFunction(() => window.__cncViewport && window.__camStore.getState().viewer.mode === 'sketch')
  await page.evaluate(() => {
    const vp = window.__cncViewport
    vp.setCameraView('top')
    vp.fitProgramPointsPreservingView([{ x: 0, y: 0, z: 0 }, { x: 85, y: 65, z: 0 }])
  })
  await page.waitForTimeout(600)
  const point = (x, y) => page.evaluate(({ x, y }) => {
    const vp = window.__cncViewport, p = vp.worldToScreen(70 - y, x)
    const r = vp.container.getBoundingClientRect()
    return { x: r.x + p.x, y: r.y + p.y }
  }, { x, y })
  for (const [x, y] of [[15.63, 30], [10, 45]]) {
    const p = await point(x, y)
    await page.mouse.click(p.x, p.y)
  }
  const cursor = await point(18, 40)
  await page.mouse.move(cursor.x, cursor.y)
  await page.waitForTimeout(400)
  const measure = () => {
    const vp = window.__cncViewport, state = window.__camStore.getState()
    const preview = document.querySelector('.sketch-dim-preview')
    const label = preview ?? document.querySelector('[data-dim-id]')
    const r = label?.getBoundingClientRect(), root = vp.container.getBoundingClientRect()
    const anchor = preview ? vp.getLastSketchCursor() : state.activeSketch.dimensions[0].labelAnchor
    const posed = vp.worldToScreen(70 - anchor.y, anchor.x)
    const raw = vp.worldToScreen(anchor.x, anchor.y, 0.4)
    const center = r && { x: r.x + r.width / 2 - root.x, y: r.y + r.height / 2 - root.y }
    const link = document.querySelector('.sketch-dim-preview-connector line')
    return { text: label?.textContent, anchor, posed, raw, center,
      errorFromPosed: center && Math.hypot(center.x - posed.x, center.y - posed.y),
      errorFromRaw: center && Math.hypot(center.x - raw.x, center.y - raw.y),
      cursorConnectorVisible: !!link && link.style.display !== 'none', dimensions: state.activeSketch.dimensions }
  }
  const preview = await page.evaluate(measure)
  assert.match(preview.text, /5.63/)
  assert.equal(preview.dimensions.length, 0)
  assert.ok(preview.errorFromPosed < 0.1, `CAM preview is ${preview.errorFromPosed} px from posed anchor`)
  assert.equal(preview.cursorConnectorVisible, false)
  await page.keyboard.type('5.63')
  await page.locator('.sketch-dim-editor input').waitFor()
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
  const placed = await page.evaluate(measure)
  assert.equal(placed.dimensions.length, 1)
  assert.equal(placed.dimensions[0].point.entityId, 'p2-33-circle')
  assert.equal(placed.dimensions[0].line, 'p2-33-line')
  // P2-33: after the fix the committed label sits on the posed anchor; before, on the raw unposed point.
  if (phase === 'after') assert.ok(placed.errorFromPosed < 1, `committed label is ${placed.errorFromPosed} px from the posed anchor`)
  else assert.ok(placed.errorFromPosed > 100, `before: expected the unposed label, got ${placed.errorFromPosed} px`)
  await capture(`${phase}-cam-committed.png`, { provenance: async () => await page.locator('[data-ui2]').count() > 0 })
  return { phase: 'cam', ownerPose: { x: 70, y: 0, rotationDeg: 90 }, preview, placed }
}

await runCaptureHarness({ port: 5211, outDir, viewport: { width: 1680, height: 979 },
  projectFile: path.resolve('examples/01-fixture-plate/fixture-plate.camproject'),
  resultName: `${phase}.json`, timeoutMs: 300000,
}, async ({ page, capture }) => captureCamPose({ page, capture }))
