// The owner 11-27: pictures that show the Chamfer's side, close up. A small 2D drawing (a 60 x 40 plate
// outline, a 12 mm hole, and an open line above the plate) gets two Chamfers made on the card's
// store path: one on the hole, one on the line. Each is generated, viewed from the top, framed on its
// toolpath, then flipped and generated again. The card stays open on the Geometry group so the Side
// (or Part side) choice is in the picture beside the ring it makes.
// Usage: node tools/capture/chamfer-side-flip-2d.mjs [WxH]
// Output: .test-scratch/chamfer-side-flip-2d/<scene>-<W>x<H>.png
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { enterTab } from './lib/newui.mjs'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const [W, H] = (process.argv.slice(2).find(a => /^\d+x\d+$/.test(a)) ?? '1680x979').split('x').map(Number)
const out = path.resolve('.test-scratch/chamfer-side-flip-2d')
fs.mkdirSync(out, { recursive: true })
const executablePath = process.env.PW_CHROMIUM || undefined

const circle = (cx, cy, r, n = 72) => Array.from({ length: n }, (_, k) => ({ x: cx + r * Math.cos(2 * Math.PI * k / n), y: cy + r * Math.sin(2 * Math.PI * k / n) }))
const GEOMETRY = {
  id: 'side-demo', name: 'Side demo', filename: 'side-demo.dxf', type: 'curves_2d', format: 'dxf',
  boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 60, y: 50, z: 0 }, size: { x: 60, y: 50, z: 0 }, center: { x: 30, y: 25, z: 0 } },
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
  loops: [
    { id: 'side-demo~plate', name: 'Plate', layerId: 'l1', closed: true, type: 'contour', area: 2400, points: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }] },
    { id: 'side-demo~hole', name: 'Hole', layerId: 'l1', closed: true, type: 'hole', area: Math.PI * 36, points: circle(20, 20, 6).reverse() },
    { id: 'side-demo~line', name: 'Line', layerId: 'l1', closed: false, type: 'open', area: 0, points: [{ x: 10, y: 50 }, { x: 50, y: 50 }] },
  ],
  layers2d: [{ id: 'l1', name: 'Layer 1', color: '#00e5ff', visible: true }],
}

// The D-Shape sample's one setup and stock, holding this drawing and a 6 mm 90 deg V-bit instead
const sample = JSON.parse(fs.readFileSync(path.resolve('Sample Parts/D-Shape Contour.camproject'), 'utf8'))
const project = sample.project ?? sample
project.geometry = [GEOMETRY]
project.setups[0].operations = []
project.setups[0].stock = { ...project.setups[0].stock, offsetZTop: 0 }
project.stocks = project.stocks.map(st => ({ ...st, bounds: { min: { x: -5, y: -5, z: -10 }, max: { x: 65, y: 55, z: 0 }, size: { x: 70, y: 60, z: 10 }, center: { x: 30, y: 25, z: -5 } } }))
project.toolLibrary = [...project.toolLibrary, {
  id: 't-vbit', name: '6 mm 90 deg V-bit', type: 'v_bit', diameter: 6, shankDiameter: 6, fluteLength: 3, overallLength: 38,
  numberOfFlutes: 1, cornerRadius: 0, angleFromAxisDeg: 45, material: 'carbide', coating: 'none', notes: '', cutHand: 'right',
  feedsAndSpeeds: { default: { rpm: 18000, feedRate: 1000, plungeRate: 300, depthOfCut: 1, stepover: 1 } },
}]
const PROJECT_TEXT = JSON.stringify(sample)

const make = (page, name, loopId) => page.evaluate(async ({ name, loopId }) => {
  const t = await import('/src/store/slices/toolpaths.ts')
  const s = window.__camStore.getState()
  const setupId = s.project.setups[0].id
  let draft = t.newOperationDraft(setupId, 'chamfer')
  for (const [k, v] of [['toolId', 't-vbit'], ['params.geometryId', 'side-demo'], ['name', name]]) draft = t.editDraftValue(draft, k, v)
  draft = t.withDraftLoops(draft, [loopId])
  const made = t.createFromDraft(setupId, draft)
  if (!made.ok) throw new Error(`${name}: ${made.reason ?? JSON.stringify(made)}`)
  return made.id
}, { name, loopId })

const generate = (page, id) => page.evaluate(async id => {
  const store = window.__camStore
  const setup = store.getState().project.setups.find(s => s.operations.some(o => o.id === id))
  await store.getState().computeOperationToolpath(setup.id, id)
  for (let t = 0; t < 1200; t++) {
    const op = store.getState().project.setups.flatMap(s => s.operations).find(o => o.id === id)
    if (op.status === 'ready' || op.status === 'error') {
      const cuts = (op.toolpathMoves ?? []).filter(m => m.type === 'feed' && m.role === 'cut')
      const r = cuts.map(m => Math.hypot(m.x - 20, m.y - 20))
      return { status: op.status, error: op.errorMessage, cuts: cuts.length,
        holeR: r.length ? [Math.min(...r).toFixed(2), Math.max(...r).toFixed(2)] : null,
        lineY: cuts.length ? [...new Set(cuts.map(m => m.y.toFixed(2)))] : null }
    }
    await new Promise(r => setTimeout(r, 250))
  }
  throw new Error('timed out')
}, id)

async function shoot(page, id, file, box) {
  await page.evaluate(id => window.__camStore.getState().setActiveOperation(id), id)
  await page.waitForTimeout(800)
  const card = page.getByTestId('operation-card')
  await card.waitFor({ timeout: 20000 })
  const header = card.getByTestId('opschema-group-geometry').locator('.kit-section-header').first()
  if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click()
  await page.waitForTimeout(500)
  // top view, framed on the stretch the picture is about (program coordinates)
  await page.evaluate(box => {
    const v = window.__cncViewport
    v.setCameraView('top')
    v.fitProgramPointsPreservingView([{ x: box[0], y: box[1], z: 0 }, { x: box[2], y: box[3], z: 0 }])
  }, box)
  await page.mouse.move(W - 40, H - 120)
  await page.waitForTimeout(1500)
  await page.screenshot({ path: path.join(out, `${file}-${W}x${H}.png`) })
}

async function flip(page, testId, value) {
  await page.getByTestId(testId).locator('select').selectOption(value)
  await page.waitForTimeout(600)
}

const HOLE_BOX = [10, 10, 30, 30]
const LINE_BOX = [5, 38, 55, 58]

const run = async baseUrl => {
  const browser = await chromium.launch({ headless: true, executablePath, args: CHROMIUM_CAPTURE_ARGS })
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })
  try {
    await page.addInitScript(() => localStorage.setItem('liencam.ui2.theme', 'dark'))
    await page.goto(`${baseUrl}?newui=1`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
    await dismissMachineModal(page); await closeHomeWindow(page)
    await page.waitForTimeout(1200)
    await page.evaluate(async text => { await window.__camStore.getState().loadProjectFromFile(text) }, PROJECT_TEXT)
    await page.waitForTimeout(1000)
    await enterTab(page, 'toolpath')
    await page.waitForTimeout(800)
    const hole = await make(page, 'Hole chamfer', 'side-demo~hole')
    const line = await make(page, 'Line chamfer', 'side-demo~line')
    console.log('hole auto', JSON.stringify(await generate(page, hole)))
    await shoot(page, hole, '1-hole-auto-inside', HOLE_BOX)
    await flip(page, 'operation-card-chamfer-side', 'outer')
    console.log('hole outside', JSON.stringify(await generate(page, hole)))
    await shoot(page, hole, '2-hole-flipped-outside', HOLE_BOX)
    console.log('line auto', JSON.stringify(await generate(page, line)))
    await shoot(page, line, '3-line-auto', LINE_BOX)
    const auto = await page.getByTestId('operation-card-chamfer-open-side').locator('option').first().innerText()
    console.log('line auto label', auto)
    await flip(page, 'operation-card-chamfer-open-side', /Right/.test(auto) ? 'left' : 'right')
    console.log('line flipped', JSON.stringify(await generate(page, line)))
    await shoot(page, line, '4-line-flipped', LINE_BOX)
  } finally { await browser.close() }
}
await withViteCaptureServer({ port: 5221, repoRoot: process.cwd(), timeoutMs: 300000, watch: false }, ({ baseUrl }) => run(baseUrl))
