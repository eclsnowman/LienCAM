// P2-35: every CAM sketch overlay on a part at x 70, rotationDeg 90, in the real app at 1680x979, DPR 1.
//   node tools/capture/p2-35.mjs before|after   (run `before` on the base commit, `after` on this branch)
// Each state seeds a Toolpath sketch, moves the real pointer onto the posed point, then measures where
// the overlay element sits against an INDEPENDENT posed projection: sketch (x, y) -> world (70 - y, x)
// through the viewport's own worldToScreen (the same by-hand pose P2-33 used). `raw` is the unposed
// projection the overlays used before the fix.
import assert from 'node:assert/strict'
import path from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'

const phase = process.argv[2] ?? 'after'
const outDir = path.resolve('docs/planning/evidence/P2-35')
const LAYER_COLOR = '#4fc3f7'

/** The states. `seed` runs in the page (store + tool chain); `cursor` is the sketch point the real
 *  pointer moves to; `measure` (in the page) returns { anchor, offset, actual } per shown element. */
const STATES = [
  { name: 'live-dims', title: 'Live dimension labels (rotated rectangle)', selector: '.sketch-live-dim', cursor: [45, 30],
    entities: [], tool: { tool: 'rect-corner', chain: { kind: 'rect', mode: 'corner', anchor: { x: 10, y: 30 }, rotated: true } } },
  { name: 'rect-size', title: 'Rectangle size box (W/H)', selector: '.sketch-draw-value', cursor: [40, 45],
    entities: [], tool: { tool: 'rect-corner', chain: { kind: 'rect', mode: 'corner', anchor: { x: 10, y: 20 }, rotated: false } } },
  { name: 'draw-value', title: 'Staged draw-value box (fillet corner)', selector: '.sketch-draw-value', cursor: [20, 20],
    entities: [
      { id: 'p235-a', kind: 'line', start: { x: 10, y: 50 }, end: { x: 40, y: 50 } },
      { id: 'p235-b', kind: 'line', start: { x: 40, y: 50 }, end: { x: 40, y: 20 } },
    ],
    tool: { tool: 'fillet', filletRadius: 2, chain: { kind: 'fillet', pendingLineId: null, pendingClick: null,
      corners: [{ aId: 'p235-a', bId: 'p235-b', hintA: { x: 39, y: 50 }, hintB: { x: 40, y: 49 }, at: { x: 40, y: 50 } }] } } },
  { name: 'text-input', title: 'Text editor box (invisible input)', selector: '.sketch-text-editor', cursor: [5, 5],
    entities: [{ id: 'p235-tx', kind: 'text', at: { x: 15, y: 40 }, text: 'P2-35', height: 6, rotation: 0, fontStyle: 'single-line' }],
    textEdit: 'p235-tx', tool: { tool: 'select', chain: null } },
  { name: 'anchor-pill', title: 'On-path text anchor pill', selector: '.sketch-text-anchor-pill', cursor: [5, 5],
    entities: [
      { id: 'p235-ln', kind: 'line', start: { x: 10, y: 25 }, end: { x: 60, y: 25 } },
      { id: 'p235-ptx', kind: 'text', at: { x: 10, y: 25 }, text: 'PATH', height: 6, rotation: 0, fontStyle: 'single-line',
        pathId: 'p235-ln', pathOffsetMm: 0, pathFlip: false, pathAlign: 'center' },
    ],
    select: ['p235-ptx'], tool: { tool: 'select', chain: null } },
  { name: 'transform-box', title: 'Move transform box', selector: '.sketch-transform-box', cursor: [35, 40],
    entities: [{ id: 'p235-mv', kind: 'line', start: { x: 15, y: 30 }, end: { x: 25, y: 40 } }],
    tool: { tool: 'move', chain: { kind: 'transform', op: 'move', ids: ['p235-mv'], confirmed: true,
      base: { x: 25, y: 40 }, ref: { x: 35, y: 45 }, target: null, dx: 10, dy: 5, angleDeg: 0, factor: 1, keepOriginal: false } } },
  { name: 'pattern-box', title: 'Linear pattern box', selector: '.sketch-pattern-box', cursor: [5, 5],
    entities: [{ id: 'p235-pt', kind: 'line', start: { x: 5, y: 45 }, end: { x: 10, y: 50 } }],
    tool: { tool: 'pattern-linear', linearPatternCount: 3,
      chain: { kind: 'linpat', ids: ['p235-pt'], confirmed: true, anchor: { x: 10, y: 50 }, vector: { x: 12, y: 0 } } } },
]

async function seedState(page, state) {
  await page.evaluate(async ({ state, color }) => {
    const store = window.__camStore
    const { sketcherToolStore } = await import('/src/lib/sketch/sketcher/toolStore.ts')
    const { armTool } = await import('/src/lib/sketch/sketcher/toolController.ts')
    armTool('select')
    if (store.getState().sketchTextEditId) store.getState().cancelSketchTextEdit()
    const s = store.getState(), sk = s.activeSketch, layerId = sk.currentLayerId
    const entities = state.entities.map(e => ({ construction: false, layerId, ...e }))
    store.setState({ activeSketch: { ...sk, entities, constraints: [], dimensions: [],
      layers: sk.layers.length ? sk.layers : [{ id: layerId, name: 'Layer 1', color, lineLook: 'solid', visible: true, locked: false }] },
      sketchSelectedIds: state.select ?? [] })
    if (state.tool.tool !== 'select') armTool(state.tool.tool)
    sketcherToolStore.setState({ ...state.tool, snapGrid: false, snapInference: false, snapEntity: false })
    if (state.textEdit) store.getState().beginSketchTextEdit(state.textEdit)
  }, { state, color: LAYER_COLOR })
}

/** In-page: the element's placed point and the anchor it should sit on, posed and raw. */
async function measureState(page, name, selector) {
  return page.evaluate(async ({ name, selector }) => {
    const vp = window.__cncViewport, root = vp.container.getBoundingClientRect()
    const posed = (p, z = 0) => vp.worldToScreen(70 - p.y, p.x, z)
    const raw = (p, z = 0) => vp.worldToScreen(p.x, p.y, z)
    const { sketcherToolStore } = await import('/src/lib/sketch/sketcher/toolStore.ts')
    const ts = sketcherToolStore.getState(), sk = window.__camStore.getState().activeSketch
    const cursor = vp.getLastSketchCursor()
    const els = [...document.querySelectorAll(selector)].filter(el => el.style.display !== 'none' && el.getBoundingClientRect().width > 0
      || selector === '.sketch-text-editor')
    const translate = el => { const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(el.style.transform); return m && { x: +m[1], y: +m[2] } }
    const rect = el => { const r = el.getBoundingClientRect(); return { x: r.x - root.x, y: r.y - root.y, w: r.width, h: r.height } }
    const out = []
    if (name === 'live-dims') {
      const { liveDrawLabels } = await import('/src/lib/sketch/tools/liveDims.ts')
      const labels = liveDrawLabels(ts.chain, cursor, 'mm')
      for (const el of els) {
        const l = labels.find(x => x.key === el.dataset.slot); if (!l) continue
        const at = { x: l.at.x, y: l.at.y }
        const step = (proj) => { const s = proj(at, 0.4), t = proj({ x: at.x + l.out.x, y: at.y + l.out.y }, 0.4)
          const m = Math.hypot(t.x - s.x, t.y - s.y); return { x: s.x + (t.x - s.x) / m * 18, y: s.y + (t.y - s.y) / m * 18 } }
        const r = rect(el)
        out.push({ slot: l.key, text: el.textContent, anchorSketch: at, expectPosed: step(posed), expectRaw: step(raw),
          actual: { x: r.x + r.w / 2, y: r.y + r.h / 2 }, box: r })
      }
      return out
    }
    let at = null, dx = 0, dy = 0
    const el = els[0]
    if (!el) return out
    if (name === 'rect-size') { at = cursor; dx = 14; dy = 14 }
    if (name === 'draw-value') { at = ts.chain.corners[0].at; dx = 16; dy = 16 }
    if (name === 'transform-box') { const { transformBoxAnchor } = await import('/src/lib/sketch/sketcher/overlays/transformBox.ts'); at = transformBoxAnchor(ts.chain); dx = 16; dy = 16 }
    if (name === 'pattern-box') { const { patternBoxAnchor } = await import('/src/lib/sketch/sketcher/overlays/patternBox.ts'); at = patternBoxAnchor(ts.chain, ts.linearPatternCount); dx = 16; dy = 16 }
    if (name === 'text-input') {
      const e = sk.entities.find(x => x.id === 'p235-tx'); at = e.at
      const fs = parseFloat(el.querySelector('input,textarea')?.style.fontSize || '0'); dy = -fs - 4
    }
    if (name === 'anchor-pill') {
      const tp = await import('/src/lib/sketch/textOnPath.ts')
      const e = sk.entities.find(x => x.id === 'p235-ptx'), p = sk.entities.find(x => x.id === e.pathId)
      const lut = tp.pathLUT(p), adv = tp.textEntityAdvanceMm(e)
      at = lut.pointAt(tp.effectiveStartOffsetMm(e, lut, adv) + adv / 2)
      dx = -el.offsetWidth / 2; dy = 18
    }
    const shift = q => ({ x: q.x + dx, y: q.y + dy })
    const style = getComputedStyle(el)
    out.push({ anchorSketch: { x: at.x, y: at.y }, expectPosed: shift(posed(at)), expectRaw: shift(raw(at)), actual: translate(el),
      box: rect(el), opacity: style.opacity, visibility: style.visibility })
    return out
  }, { name, selector })
}

async function captureAll({ page, capture }) {
  await page.evaluate(async () => {
    const { enterWorkspace } = await import('/src/ui2/shell/workspaces.ts')
    enterWorkspace('toolpath')
    const store = window.__camStore, state = store.getState()
    const owner = state.project.geometry[0], layerId = owner.layers2d[0].id
    const sketch = { id: 'p2-35-cam', currentLayerId: layerId, solveStatus: null, constraints: [], dimensions: [], entities: [],
      layers: [{ id: layerId, name: 'Layer 1', color: '#4fc3f7', lineLook: 'solid', visible: true, locked: false }] }
    store.setState({ project: { ...state.project, geometry: [{ ...owner,
      position: { x: 70, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 90 }, sketches: [sketch] }] } })
    if (!store.getState().openSketchForLayer(layerId, owner.id)) throw Error('CAM sketch did not open')
  })
  await page.waitForFunction(() => window.__cncViewport && window.__camStore.getState().viewer.mode === 'sketch')
  await page.evaluate(() => {
    const vp = window.__cncViewport
    vp.setCameraView('top')
    vp.fitProgramPointsPreservingView([{ x: 0, y: 0, z: 0 }, { x: 85, y: 65, z: 0 }])
  })
  await page.waitForTimeout(600)
  const toPage = (x, y) => page.evaluate(({ x, y }) => {
    const vp = window.__cncViewport, p = vp.worldToScreen(70 - y, x), r = vp.container.getBoundingClientRect()
    return { x: r.x + p.x, y: r.y + p.y }
  }, { x, y })
  const results = []
  for (const state of STATES) {
    await seedState(page, state)
    const c = await toPage(...state.cursor)
    await page.mouse.move(c.x - 3, c.y - 3)
    await page.mouse.move(c.x, c.y)
    await page.waitForTimeout(500)
    const shown = await measureState(page, state.name, state.selector)
    assert.ok(shown.length > 0, `${state.name}: overlay not shown`)
    const rows = shown.map(m => ({ ...m,
      offPosedPx: Math.hypot(m.actual.x - m.expectPosed.x, m.actual.y - m.expectPosed.y),
      offRawPx: Math.hypot(m.actual.x - m.expectRaw.x, m.actual.y - m.expectRaw.y) }))
    for (const r of rows) {
      if (phase === 'after') assert.ok(r.offPosedPx < 0.1, `${state.name}: ${r.offPosedPx.toFixed(2)} px off the posed point`)
      else assert.ok(r.offPosedPx > 50, `${state.name} before: expected the unposed spot, got ${r.offPosedPx.toFixed(2)} px`)
    }
    await capture(`${phase}-${state.name}.png`, { provenance: async () => await page.locator('[data-ui2]').count() > 0 })
    results.push({ state: state.name, title: state.title, cursorSketch: await page.evaluate(() => window.__cncViewport.getLastSketchCursor()), elements: rows })
  }
  await page.evaluate(async () => { (await import('/src/lib/sketch/sketcher/toolController.ts')).armTool('select') })
  return { phase, ownerPose: { x: 70, y: 0, rotationDeg: 90 }, results }
}

await runCaptureHarness({ port: 5212, outDir, viewport: { width: 1680, height: 979 },
  projectFile: path.resolve('examples/01-fixture-plate/fixture-plate.camproject'),
  resultName: `${phase}.json`, timeoutMs: 300000,
}, async ({ page, capture }) => captureAll({ page, capture }))
