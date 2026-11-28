// P7-20 production proof: Generate a stock-boundary Face and simulate it on the real app for
//   auto  - an Auto stock with Left 5 / Right 0 / Front 0 / Back 5 margins
//   fixed - a part aligned front-left in an oversized 100 x 80 Fixed stock (Align part buttons)
// and record the stock box, the work origin and the generated path's XY extent per case.
// CHROMIUM_PATH=/opt/pw-browsers/chromium node tools/capture/p7-20-generate.mjs
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = path.resolve(process.env.OUT || 'docs/design/cards/p7-20/generate')
fs.mkdirSync(out, { recursive: true })
const dxf = ['0','SECTION','2','ENTITIES','0','LWPOLYLINE','8','Outline','90','4','70','1','10','0','20','0','10','60','20','0','10','60','20','40','10','0','20','40','0','CIRCLE','8','Holes','10','30','20','20','40','6','0','ENDSEC','0','EOF'].join('\n') + '\n'
const facts = {}

await withViteCaptureServer({ port: Number(process.env.PORT || 5207), repoRoot: process.cwd(), timeoutMs: 300000, watch: false }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) })
  try {
    for (const kase of ['auto', 'fixed']) {
      const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
      await page.addInitScript(() => localStorage.setItem('liencam.ui2.theme', 'dark'))
      await page.goto(`${baseUrl}?newui=1`, { waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => !!window.__camStore, null, { timeout: 120000 })
      await dismissMachineModal(page); await closeHomeWindow(page)
      await page.evaluate(async dxfText => {
        window.__camStore.getState().newProject()
        const { importGeometryFile } = await import('/src/lib/import/importGeometryFile.ts')
        window.p720 = importGeometryFile(new File([dxfText], 'Plate.dxf'), window.__camStore.getState())
      }, dxf)
      await Promise.race([
        page.waitForFunction(() => window.__camStore.getState().importStockChoice !== null, null, { timeout: 15000 })
          .then(() => page.evaluate(() => window.__camStore.getState().resolveImportStockChoice({ kind: 'auto' }))),
        page.evaluate(() => window.p720),
      ]).catch(() => {})
      await page.evaluate(() => window.p720)
      await dismissMachineModal(page); await closeHomeWindow(page)
      await page.evaluate(async (kase) => {
        const st = window.__camStore
        const slices = await import('/src/store/slices/setup.ts')
        const stock = await import('/src/ui2/setup/setupStock.ts')
        const plate = st.getState().project.geometry[0]
        const stockId = slices.addAutoStockRow(n => `Auto Stock ${n}`)
        slices.setPartStock(plate.id, stockId)
        const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
        const setup = {
          id: 'sa', name: 'Setup A', stock: {}, operations: [], notes: '',
          wcs: { id: 'w', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
            stockId, originBinding: { kind: 'stock_corner', stockId, cornerRow: 2, cornerCol: 0, cornerFace: 'top' } },
          partLinks: [{ id: 'l', partId: plate.id, partKind: 'geometry', pose, turn: 'none' }],
        }
        st.setState(s => ({ project: { ...s.project, setups: [setup], activeSetupId: 'sa' } }))
        // the plate's own box is 1 mm thick in Z here; give both cases 3 mm of stock above it
        stock.setSetupStockOffsets('sa', { top: 3 })
        if (kase === 'auto') {
          for (const [side, mm] of [['left', 5], ['right', 0], ['front', 0], ['back', 5]]) stock.setSetupStockSide('sa', side, mm)
        } else {
          stock.setSetupStockKind('sa', 'fixed', { auto: n => `Auto Stock ${n}`, fixed: n => `Stock ${n}` })
          const f = stock.setupStockFacts(st.getState().project, st.getState().project.setups[0]).fixed
          st.getState().updateFixedStock(f.id, { width: 100, height: 80 })
          stock.alignPartInSetupStock('sa', 'front')
          stock.alignPartInSetupStock('sa', 'left')
        }
        // a 6 mm Face over the whole stock, 1 mm below its top
        const tool = { id: 'p720-tool', name: '6 mm end mill', type: 'flat_end_mill', diameter: 6, fluteLength: 20, shankDiameter: 6, overallLength: 50, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '', toolNumber: 1,
          feedsAndSpeeds: { default: { rpm: 12000, feedRate: 800, plungeRate: 200, depthOfCut: 1, stepover: 3, coolant: 'none' } } }
        st.setState(s => ({ toolLibrary: [...s.toolLibrary.filter(t => t.id !== tool.id), tool] }))
        const { buildFaceSmartHeightIntent } = await import('/src/lib/cam/smartHeights/face.ts')
        const sid = st.getState().project.setups[0].wcs.stockId
        const safetyIntent = {
          clearance: { reference: 'wcs_plane', offset: 15, provenance: 'user' },
          retract: { reference: 'wcs_plane', offset: 5, provenance: 'user' },
          feed: { reference: 'wcs_plane', offset: 2, provenance: 'user' },
        }
        const op = {
          id: 'face-1', name: 'Face 1', type: 'face', enabled: true, status: 'pending', toolId: tool.id, geometrySelections: [],
          heights: { clearanceHeight: -999, clearanceHeightMode: 'absolute', retractHeight: -999, feedHeight: -999, topHeight: -999, topHeightMode: 'absolute', bottomHeight: -999, bottomHeightMode: 'absolute' },
          smartHeight: { kind: 'smart_v2', intent: buildFaceSmartHeightIntent({ setupId: 'sa', safetyIntent, mode: 'explicit_depth', stockId: sid, explicitTargetWcsMm: -1 }) },
          passes: { stepdown: 1, stepover: 3, stockToLeave: 0, floorStockToLeave: 0, finishPasses: 0, springPasses: 0 },
          linking: { entryType: 'plunge', rampAngle: 0, rampLength: 0, leadInRadius: 0, leadOutRadius: 0 },
          params: { boundarySource: 'stock', geometryId: '__stock__', loopIds: [], stockOffset: 0, boundaryContainment: 'outside', avoidanceLoopIds: [],
            pattern: 'zigzag', passAngle: 0, direction: 'both_ways', fromOtherSide: false, passExtension: 0, chipThinning: false, bothSidesPerLevel: false,
            floorStockToLeave: 0, finishPass: false, entryType: 'plunge', leadInRadius: 0, leadOutRadius: 0, keepToolDown: false, maxStayDownDistance: 0,
            extendBeforeRetract: false, transition: 'direct', tolerance: 0.05 },
        }
        st.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(x => ({ ...x, operations: [op] })) } }))
        await st.getState().computeOperationToolpath('sa', 'face-1')
      }, kase)
      await page.waitForFunction(() => !['computing', 'pending'].includes(window.__camStore.getState().project.setups[0].operations[0].status), null, { timeout: 300000 })
      const f = await page.evaluate(() => {
        const p = window.__camStore.getState().project
        const setup = p.setups[0], op = setup.operations[0]
        const stock = p.stocks.find(s => s.id === setup.wcs.stockId)
        const cut = (op.toolpathMoves ?? []).filter(m => m.type !== 'rapid')
        const ext = k => cut.length ? [Math.min(...cut.map(m => m[k])), Math.max(...cut.map(m => m[k]))] : null
        const geo = p.geometry[0].boundingBox
        return { status: op.status, error: op.error ?? null, moves: (op.toolpathMoves ?? []).length, stock: stock.mode === 'explicit' ? { min: stock.position, max: { x: stock.position.x + stock.bounds.size.x, y: stock.position.y + stock.bounds.size.y, z: stock.position.z + stock.bounds.size.z } } : { min: stock.bounds.min, max: stock.bounds.max },
          origin: setup.wcs.origin, cutX: ext('x'), cutY: ext('y'), cutZ: ext('z'), part: { min: geo.min, max: geo.max },
          sides: p.sceneStock.autoStocks?.find(a => a.id === stock.id)?.autoOffsetSides ?? null, fixed: p.sceneStock.fixedStocks.find(x => x.id === stock.id) ?? null }
      })
      facts[kase] = f
      console.log(kase, JSON.stringify(f))
      assert.equal(f.status, 'ready', `${kase}: Face did not generate (${f.error})`)
      // the stock-boundary Face covers the stock box it was given (cut XY reaches every side of the
      // box within one tool radius), and the zero sits on the box's front-left top corner
      for (const [k, lo, hi] of [['x', f.cutX[0], f.cutX[1]], ['y', f.cutY[0], f.cutY[1]]]) {
        assert(lo <= f.stock.min[k] + 3.01 && hi >= f.stock.max[k] - 3.01, `${kase}: Face ${k} ${lo}..${hi} does not cover stock ${f.stock.min[k]}..${f.stock.max[k]}`)
      }
      assert.deepEqual([f.origin.x, f.origin.y], [f.stock.min.x, f.stock.min.y], `${kase}: origin not on the stock's front-left corner`)
      // simulate to the end on the real app
      await page.getByTestId('ui2-tab-toolpath').click()
      await closeHomeWindow(page)
      await page.evaluate(() => { const s = window.__camStore.getState(); s.setActiveSetup('sa'); s.setActiveOperation(null) })
      await page.getByTestId('sim-mode-simulate').click()
      await page.waitForFunction(`import('/src/components/simulation/simController.ts').then(m => !m.getSimSnapshot().idle && m.getSimSnapshot().totalMs > 0)`, null, { timeout: 300000 })
      const end = page.getByTestId('sim-strip-end')
      if (await end.count()) await end.click()
      await page.keyboard.press('Escape')
      await page.mouse.click(791, 880)
      await page.waitForTimeout(2500)
      await page.screenshot({ path: path.join(out, `${kase}-simulated-1680x979.png`) })
      await page.close()
    }
  } finally { await browser.close() }
})
fs.writeFileSync(path.join(out, 'facts.json'), JSON.stringify(facts, null, 2) + '\n')
console.log('done', out)
