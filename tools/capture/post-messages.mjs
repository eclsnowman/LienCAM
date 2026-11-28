// The owner 11-14 13:04Z: the Post dialog shows post-processing messages only. Before/after proof at
// 1680x979, DPR 1: one setup whose operations raise toolpath messages (a failed Bore, a speed the
// machine cannot reach, a program larger than the machine), shown in the Post dialog, the
// Toolpath tab and the operation card. CAPTURE_TAG=before|after.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'
const tag = process.env.CAPTURE_TAG || 'after'
const out = path.resolve('docs/planning/evidence/post-messages')
fs.mkdirSync(out, { recursive: true })
const dxf = ['0','SECTION','2','ENTITIES','0','LWPOLYLINE','8','Outline','90','4','70','1','10','0','20','0','10','40','20','0','10','40','20','40','10','0','20','40','0','CIRCLE','8','Holes','10','20','20','20','40','6.25','0','ENDSEC','0','EOF'].join('\n') + '\n'
await withViteCaptureServer({ port: 5199, repoRoot: process.cwd(), timeoutMs: 300000, watch: false }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
  try {
    const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
    await page.addInitScript(() => localStorage.setItem('liencam.ui2.theme', 'dark'))
    await page.goto(`${baseUrl}?newui=1`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.__camStore, null, { timeout: 120000 })
    await dismissMachineModal(page); await closeHomeWindow(page)
    await page.evaluate(async dxfText => {
      const s = window.__camStore.getState()
      // 30000 rpm on a 24000 rpm spindle; a 40 mm part on a machine with 30 mm of X travel.
      const tool = { id: 't1', name: '3 mm flat', type: 'flat_end_mill', diameter: 3, fluteLength: 25, shankDiameter: 3, overallLength: 60, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '', toolNumber: 1, feedsAndSpeeds: { default: { rpm: 30000, feedRate: 600, plungeRate: 150, depthOfCut: 1, stepover: 1, coolant: 'flood' } } }
      const machine = { id: 'machine', name: 'Capture machine', controller: 'uccnc', type: 'gantry_router', travel: { x: 30, y: 400, z: 100 }, rapidRate: 5000, maxSpindleRpm: 24000, minSpindleRpm: 0, spindleDirection: 'cw', toolChanger: 'manual', coolant: true, notes: '' }
      const stockBox = { type: 'rectangular', width: 40, height: 40, depth: 5, offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum' }
      const wcs = { id: 'wcs', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 }, stockId: 'stock' }
      s.newProject()
      const stock = { id: 'stock', name: 'Stock', mode: 'explicit', position: { x: -20, y: -20, z: -5 },
        bounds: { min: { x: -20, y: -20, z: -5 }, max: { x: 20, y: 20, z: 0 }, size: { x: 40, y: 40, z: 5 }, center: { x: 0, y: 0, z: -2.5 } } }
      const setup = { id: 'setup', name: 'Plate setup', notes: '', stock: stockBox, wcs, operations: [] }
      window.__camStore.setState({ toolLibrary: [tool], project: { ...window.__camStore.getState().project, name: 'Post messages', machine, stocks: [stock], setups: [setup], activeSetupId: 'setup' } })
      window.__camStore.getState().setMachineChoiceRequired?.(false)
      const { importGeometryFile } = await import('/src/lib/import/importGeometryFile.ts')
      window.importDone = importGeometryFile(new File([dxfText], 'Plate.dxf'), window.__camStore.getState())
    }, dxf)
    await page.waitForFunction(() => window.__camStore.getState().importStockChoice !== null)
    await page.evaluate(async () => {
      window.__camStore.getState().resolveImportStockChoice({ kind: 'stock', stockId: 'stock' })
      await window.importDone
      const { enterWorkspace } = await import('/src/ui2/shell/workspaces.ts')
      enterWorkspace('toolpath')
      const card = await import('/src/ui2/operation-card/createTarget.ts')
      const geometry = window.__camStore.getState().project.geometry
      // Profile around the outline: its path is wider than the machine's 30 mm of X travel.
      window.__camStore.getState().setSelectedGeometry?.(geometry[0].id)
      card.requestOperationCreate('contour_2d')
      card.editLiveDraft('toolId', window.__camStore.getState().toolLibrary[0].id)
      card.editLiveDraft('params.geometryId', geometry[0].id)
      card.editLiveDraft('params.loopIds', geometry[0].loops.filter(l => l.points.length > 8 ? false : true).map(l => l.id))
    })
    await page.waitForTimeout(800)
    // The Contour's Create waits for its tool and outline picks to settle
    await page.evaluate(async () => { const card = await import('/src/ui2/operation-card/createTarget.ts'); card.createFromDraft(card.useOperationCreateTarget.getState()) })
    await page.waitForFunction(() => window.__camStore.getState().project.setups[0].operations.some(o => ['ready', 'error'].includes(o.status)), null, { timeout: 120000 })
      .catch(async error => { console.log(JSON.stringify(await page.evaluate(() => ({ ops: window.__camStore.getState().project.setups[0].operations.map(o => ({ type: o.type, status: o.status, err: o.errorMessage, params: o.params })), geometry: window.__camStore.getState().project.geometry.map(g => ({ id: g.id, name: g.name, type: g.type })) })), null, 1).slice(0, 4000)); throw error })
    // A failed Bore: a target larger than its hole.
    await page.evaluate(async () => {
      const card = await import('/src/ui2/operation-card/createTarget.ts')
      card.requestOperationCreate('bore')
      card.editLiveDraft('params.geometryId', window.__camStore.getState().project.geometry.at(-1).id)
      card.editLiveDraft('toolId', 't1')
      card.editLiveDraft('params.targetDiameter', 20)
      card.createFromDraft(card.useOperationCreateTarget.getState())
    })
    await page.waitForFunction(() => window.__camStore.getState().project.setups[0].operations.at(-1)?.status === 'error', null, { timeout: 120000 })
    await closeHomeWindow(page)
    // The Toolpath tab with the first operation's card open.
    await page.evaluate(() => {
      const s = window.__camStore.getState()
      s.setActiveOperation?.(s.project.setups[0].operations[0].id)
      window.__cncViewport?.fitAll?.()
    })
    await page.waitForTimeout(800)
    await page.screenshot({ path: path.join(out, `${tag}-toolpath-tab.png`) })
    await page.evaluate(async () => (await import('/src/ui2/post/commands.ts')).togglePost())
    await page.getByTestId('post-view-toggle').waitFor()
    await page.getByTestId('post-diagnostics').waitFor()
    await page.waitForTimeout(1200)
    await page.getByTestId('post-diagnostics').scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(out, `${tag}-post-dialog.png`) })
    const evidence = await page.evaluate(() => ({
      operations: window.__camStore.getState().project.setups[0].operations.map(o => ({ name: o.name, status: o.status, errorMessage: o.errorMessage, moveCount: o.toolpathMoves?.length })),
      postMessages: [...document.querySelectorAll('[data-testid="post-diagnostics"] li')].map(li => ({ code: li.getAttribute('data-code'), level: li.getAttribute('data-level'), text: li.textContent })),
    }))
    evidence.sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
    fs.writeFileSync(path.join(out, `${tag}-state.json`), JSON.stringify(evidence, null, 2) + '\n')
  } finally { await browser.close() }
})
