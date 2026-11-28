import assert from 'node:assert/strict'
import path from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'
import { prepareSketchClarityScene } from './lib/sketch-clarity-scene.mjs'

const phase = process.argv[2] ?? 'after'
const outDir = path.resolve('docs/planning/evidence/P2-29')
async function captureCamPose({ page, capture }) {
  await page.evaluate(async () => {
    const { enterWorkspace } = await import('/src/ui2/shell/workspaces.ts')
    enterWorkspace('toolpath')
    const store = window.__camStore, state = store.getState()
    const owner = state.project.geometry[0], layerId = owner.layers2d[0].id
    const sketch = { id: 'p2-29-cam', currentLayerId: layerId, solveStatus: null,
      layers: [{ id: layerId, name: 'Layer 1', color: '#4fc3f7', lineLook: 'solid', visible: true, locked: false }],
      constraints: [], dimensions: [], entities: [
        { id: 'p2-29-circle', kind: 'circle', center: { x: 15.63, y: 30 }, radius: 2.125, construction: false, layerId },
        { id: 'p2-29-line', kind: 'line', start: { x: 10, y: 10 }, end: { x: 10, y: 60 }, construction: false, layerId },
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
  assert.equal(placed.dimensions[0].point.entityId, 'p2-29-circle')
  assert.equal(placed.dimensions[0].line, 'p2-29-line')
  // Review requested disclosure of the independent committed-label pose defect.
  assert.ok(placed.errorFromRaw < 0.1)
  assert.ok(placed.errorFromPosed > 100)
  await capture('cam-committed-unposed.png', { provenance: async () => await page.locator('[data-ui2]').count() > 0 })
  return { phase: 'cam', ownerPose: { x: 70, y: 0, rotationDeg: 90 }, preview, placed }
}

const result = await runCaptureHarness({ port: 5209, outDir, viewport: { width: 1680, height: 979 },
  projectFile: path.resolve('examples/01-fixture-plate/fixture-plate.camproject'),
  resultName: `${phase}.json`, timeoutMs: 300000,
}, async ({ page, capture }) => {
  if (phase === 'cam') return captureCamPose({ page, capture })
  await prepareSketchClarityScene(page)
  await page.evaluate(async () => {
    const { workbenchSketchDocumentPort: port } = await import('/src/components/model3d/workbench/workbenchSketchDocumentPort.ts')
    const { armTool } = await import('/src/lib/sketch/sketcher/toolController.ts')
    const { sketcherToolStore } = await import('/src/lib/sketch/sketcher/toolStore.ts')
    const layerId = window.__sketchSessionStore.getState().sketch.currentLayerId
    port.beginStep()
    port.replace({ entities: [
      { id: 'p2-29-circle', kind: 'circle', center: { x: 0, y: 0 }, radius: 5, construction: false, layerId },
      { id: 'p2-29-line', kind: 'line', start: { x: -15, y: -15 }, end: { x: -15, y: 15 }, construction: false, layerId },
    ], constraints: [], dimensions: [] }, { clearSelection: true })
    armTool('smart-dimension')
    sketcherToolStore.setState({ snapGrid: false, snapInference: false, snapEntity: true })
  })
  const point = async (x, y) => page.evaluate(({ x, y }) => {
    const f = window.__sketchSessionStore.getState().frame
    const yDir = { x: f.normal.y * f.xDir.z - f.normal.z * f.xDir.y,
      y: f.normal.z * f.xDir.x - f.normal.x * f.xDir.z,
      z: f.normal.x * f.xDir.y - f.normal.y * f.xDir.x }
    const w = Object.fromEntries(['x', 'y', 'z'].map(k => [k, f.origin[k] + x * f.xDir[k] + y * yDir[k]]))
    const p = window.__solidsWorkbenchHooks.projectToCanvas(w)
    const r = document.querySelector('[data-testid="solids-workbench-canvas"]').getBoundingClientRect()
    return { x: p.x + r.x, y: p.y + r.y }
  }, { x, y })
  for (const [x, y] of [[0, 0], [-15, 2]]) {
    const p = await point(x, y)
    await page.mouse.click(p.x, p.y)
  }
  const cursor = await point(28, 20)
  await page.mouse.move(cursor.x, cursor.y)
  await page.waitForTimeout(400)
  const measure = () => {
    const preview = document.querySelector('.sketch-dim-preview')
    const label = preview ?? document.querySelector('[data-dim-id]')
    const r = label?.getBoundingClientRect()
    const value = (preview?.querySelector('.sketch-dim-preview-value') ?? label)?.getBoundingClientRect()
    const line = document.querySelector('.sketch-dim-preview-connector line')
    const visible = line && line.style.display !== 'none'
    return { text: label?.textContent, onAnchor: preview?.dataset.onAnchor === '1',
      valueCenter: value && { x: value.x + value.width / 2, y: value.y + value.height / 2 },
      center: r && { x: r.x + r.width / 2, y: r.y + r.height / 2 },
      connectorLength: visible ? Math.hypot(Number(line.getAttribute('x2')) - Number(line.getAttribute('x1')),
        Number(line.getAttribute('y2')) - Number(line.getAttribute('y1'))) : 0,
      dimensions: window.__sketchSessionStore.getState().sketch.dimensions }
  }
  const preview = await page.evaluate(measure)
  assert.match(preview.text, /15.00/)
  assert.equal(preview.dimensions.length, 0)
  await capture(`${phase}-placing.png`, { provenance: async () => await page.locator('[data-ui2]').count() > 0 })
  await page.keyboard.type('15')
  await page.locator('.sketch-dim-editor input').waitFor()
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
  const placed = await page.evaluate(measure)
  assert.equal(placed.dimensions.length, 1)
  assert.equal(placed.dimensions[0].kind, 'distancePL')
  assert.equal(placed.dimensions[0].point.entityId, 'p2-29-circle')
  assert.equal(placed.dimensions[0].line, 'p2-29-line')
  await capture(`${phase}-placed.png`, { provenance: async () => await page.locator('[data-ui2]').count() > 0 })
  const labelShift = Math.hypot(preview.center.x - placed.center.x, preview.center.y - placed.center.y)
  if (phase === 'after') {
    assert.equal(preview.connectorLength, 0)
    const valueShift = Math.hypot(preview.valueCenter.x - placed.valueCenter.x, preview.valueCenter.y - placed.valueCenter.y)
    assert.ok(valueShift < 1, `Value shifted ${valueShift} px after Enter`)
    assert.ok(labelShift < 1, `Label shifted ${labelShift} px after Enter`)
  }
  return { phase, preview, placed, labelShift }
})
console.log(JSON.stringify(result.value))
