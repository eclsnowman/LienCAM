// LATER-6 (the owner's 11-22 tryout: "more ways to define a plane"): every way to make a plane from the
// one Plane button, and the two new ones made on Plate-NEMA17, through the real ribbon and real
// viewport clicks. CAPTURE_SIZE=979 (default) | 1050 | 4k.
import path from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'

const size = process.env.CAPTURE_SIZE || '979'
const viewport = size === '4k' ? { width: 3840, height: 2160 } : { width: 1680, height: Number(size) }
const tag = size === '4k' ? '3840x2160' : `1680x${size}`
const only = process.env.CAPTURE_ONLY || ''

await runCaptureHarness({
  port: Number(process.env.CAPTURE_PORT || 5231), outDir: `.test-scratch/later6/${tag}`,
  viewport, timeoutMs: 300000,
}, async ({ page, capture }) => {
  page.setDefaultTimeout(120000)
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
    const s = window.__camStore.getState()
    const id = s.addModelItem()
    s.renameModelItem(id, 'Plate-NEMA17')
    await s.openModelItem(id)
  })
  await page.waitForFunction(() => !!window.__solidsWorkbenchHooks?.client)
  await page.getByTestId('workbench-import-step-input').setInputFiles(path.resolve('src/tests/fixtures/WO-2935/attempt3/Plate-NEMA17.stl'))
  await page.waitForFunction(() => window.__solidsWorkbenchHooks.getExportBodies().some(b => b.visible))
  await page.getByTestId('ui2-vtool-model-iso').click()
  await page.getByTestId('ui2-vtool-model-fit').click()
  await page.waitForTimeout(1500)
  const facts = {}
  // the plate's corners and edges, from the body's own tessellation, onto the canvas
  const geometry = () => page.evaluate(() => {
    const h = window.__solidsWorkbenchHooks
    const id = h.getExportBodies().find(b => b.visible).id
    const c = h.getBodyPresentationIdentity(id).cache
    const pos = c.geometry.getAttribute('position')
    c.geometry.computeBoundingBox()
    const box = c.geometry.boundingBox
    let best = null, bestScore = -Infinity
    for (let i = 0; i < pos.count; i++) {
      const s = pos.getX(i) + pos.getY(i) * 0.999 + pos.getZ(i) * 3
      if (s > bestScore) { bestScore = s; best = { x: pos.getX(i), y: pos.getY(i), z: pos.getZ(i) } }
    }
    const canvas = document.querySelector('[data-testid="solids-workbench-canvas"]').getBoundingClientRect()
    const toPage = p => { const q = h.projectToCanvas(p); return q === null ? null : { x: canvas.left + q.x, y: canvas.top + q.y } }
    const front = { x: (box.min.x + box.max.x) / 2, y: box.min.y, z: box.max.z }
    return { id, box: { min: box.min, max: box.max }, corner: best, cornerAt: toPage(best), frontEdgeAt: toPage(front), front, canvas: { left: canvas.left, top: canvas.top, width: canvas.width, height: canvas.height } }
  })
  const g = await geometry()
  facts.geometry = g
  console.log(JSON.stringify(g))
  // provenance: the real plate body is on show in this page
  const live = () => page.evaluate(() => window.__solidsWorkbenchHooks.getExportBodies().some(b => b.visible))
  const shot = async name => { await page.waitForTimeout(800); await capture(`${name}-${tag}.png`, { provenance: live }) }
  // 1. The Plane button opens every way to make a plane
  const stack = page.getByTestId('ui2-stack-model-construct-plane')
  await stack.click()
  await page.getByTestId('ui2-stack-model-construct-plane-menu').waitFor()
  facts.menu = await page.getByTestId('ui2-stack-model-construct-plane-menu').innerText()
  await shot('1-plane-button-open')
  if (only === 'menu') return facts
  // 2. Through a point, parallel to a plane: click the plate's top corner (World XY to start)
  await page.getByTestId('ui2-ribbon-planePointParallel').click()
  await page.waitForTimeout(500)
  await page.mouse.move(g.cornerAt.x, g.cornerAt.y)
  await page.waitForTimeout(500)
  await shot('2-point-parallel-hover')
  await page.mouse.click(g.cornerAt.x, g.cornerAt.y)
  await page.waitForTimeout(800)
  await page.mouse.move(5, 500)
  facts.pointParallelPick = await page.evaluate(() => document.querySelector('[data-testid="picked-plane-picked"]')?.textContent ?? document.body.innerText.match(/through the point[^\n]*/)?.[0] ?? null)
  await shot('3-point-parallel-picked')
  await page.getByRole('button', { name: 'Finish', exact: true }).last().click()
  await page.waitForTimeout(1500)
  facts.afterPointParallel = await page.evaluate(() => {
    const dag = window.__solidsWorkbenchHooks.dag
    return dag.nodeIds().map(id => dag.getNode(id)).filter(n => n.kind === 'datum' && n.payload.planeKind === 'offset-plane').map(n => ({ id: n.id, kind: n.payload.definition.kind, frame: n.payload.lastGoodFrame, status: window.__solidsWorkbenchHooks.scheduler.statusOf(n.id) }))
  })
  await shot('4-point-parallel-made')
  // 3. Normal to an edge at a point: click the plate's top front edge, then the corner
  await stack.click()
  await page.getByTestId('ui2-ribbon-planeEdgeNormal').click()
  await page.waitForTimeout(500)
  await page.mouse.move(g.frontEdgeAt.x, g.frontEdgeAt.y)
  await page.waitForTimeout(500)
  await page.mouse.click(g.frontEdgeAt.x, g.frontEdgeAt.y)
  await page.waitForTimeout(800)
  await page.mouse.move(5, 500)
  facts.edgeNormalPick = await page.evaluate(() => document.querySelector('[data-testid="picked-plane-picked"]')?.textContent ?? null)
  await shot('5-edge-normal-picked')
  await page.getByRole('button', { name: 'Finish', exact: true }).last().click()
  await page.waitForTimeout(1500)
  facts.afterEdgeNormal = await page.evaluate(() => {
    const dag = window.__solidsWorkbenchHooks.dag
    return dag.nodeIds().map(id => dag.getNode(id)).filter(n => n.kind === 'datum' && n.payload.planeKind === 'offset-plane').map(n => ({ id: n.id, kind: n.payload.definition.kind, frame: n.payload.lastGoodFrame, status: window.__solidsWorkbenchHooks.scheduler.statusOf(n.id) }))
  })
  await shot('6-both-made')
  return facts
})
