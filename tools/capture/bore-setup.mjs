import { runEvidencePath } from '../lib/evidence-paths.mjs'
// O67 setup proof: real New UI, importer, operation creation, worker and Post session.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'
const tag = process.env.CAPTURE_TAG || 'after'
const out = runEvidencePath(path.resolve('.test-scratch/src/tests/evidence/bore-setup'))
fs.mkdirSync(runEvidencePath(out), { recursive: true })
const dxf = ['0','SECTION','2','ENTITIES','0','LWPOLYLINE','8','Outline','90','4','70','1','10','0','20','0','10','40','20','0','10','40','20','40','10','0','20','40','0','CIRCLE','8','Holes','10','20','20','20','40','6.25','0','ENDSEC','0','EOF'].join('\n') + '\n'
await withViteCaptureServer({ port: 5198, repoRoot: process.cwd(), timeoutMs: 300000, watch: false }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 })
    await page.addInitScript(() => localStorage.setItem('liencam.ui2.theme', 'dark'))
    await page.goto(`${baseUrl}?newui=1`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.__camStore, null, { timeout: 120000 })
    await dismissMachineModal(page); await closeHomeWindow(page)
    await page.evaluate(async dxfText => {
      const s = window.__camStore.getState()
      const makeTool = overrides => ({ id: 't1', name: 'Tool', type: 'flat_end_mill', diameter: 3, fluteLength: 25, shankDiameter: 3, overallLength: 60, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '', toolNumber: 1, feedsAndSpeeds: { default: { rpm: 12000, feedRate: 600, plungeRate: 150, depthOfCut: 1, stepover: 1, coolant: 'flood' } }, ...overrides })
      const makeMachine = () => ({ id: 'machine', name: 'Capture machine', controller: 'uccnc', type: 'gantry_router', travel: { x: 600, y: 400, z: 100 }, rapidRate: 5000, maxSpindleRpm: 24000, minSpindleRpm: 0, spindleDirection: 'cw', toolChanger: 'manual', coolant: true, notes: '' })
      const makeStock = () => ({ type: 'rectangular', width: 40, height: 40, depth: 5, offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum' })
      const makeWcs = overrides => ({ id: 'wcs', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 }, ...overrides })
      s.newProject()
      const tool = makeTool({ diameter: 3, shankDiameter: 3, name: '3 mm flat' })
      const stock = { id: 'stock', name: 'Stock', mode: 'explicit', position: { x: -20, y: -20, z: -5 },
        bounds: { min: { x: -20, y: -20, z: -5 }, max: { x: 20, y: 20, z: 0 }, size: { x: 40, y: 40, z: 5 }, center: { x: 0, y: 0, z: -2.5 } } }
      const setup = { id: 'setup', name: 'Bore setup', notes: '', stock: makeStock(), wcs: makeWcs({ stockId: 'stock' }), operations: [] }
      window.__camStore.setState({ toolLibrary: [tool], project: { ...window.__camStore.getState().project, name: 'O67 Bore setup', machine: makeMachine(), stocks: [stock], setups: [setup], activeSetupId: 'setup' } })
      const { importGeometryFile } = await import('/src/lib/import/importGeometryFile.ts')
      window.boreImportDone = importGeometryFile(new File([dxfText], 'Bore plate.dxf'), window.__camStore.getState())
    }, dxf)
    await page.waitForFunction(() => window.__camStore.getState().importStockChoice !== null)
    await page.evaluate(async () => {
      window.__camStore.getState().resolveImportStockChoice({ kind: 'stock', stockId: 'stock' })
      await window.boreImportDone
      const { enterWorkspace } = await import('/src/ui2/shell/workspaces.ts')
      enterWorkspace('toolpath')
      const card = await import('/src/ui2/operation-card/createTarget.ts')
      card.requestOperationCreate('bore')
      card.editLiveDraft('params.geometryId', window.__camStore.getState().project.geometry[0].id)
    })
    await closeHomeWindow(page)
    await page.evaluate(() => window.__cncViewport?.fitAll?.())
    const target = page.getByRole('textbox', { name: 'Target diameter', exact: true })
    await target.fill('12.5'); await target.press('Enter')
    await page.waitForTimeout(500)
    await page.screenshot({ path: runEvidencePath(path.join(out, `${tag}-selection.png`)) })
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await page.waitForFunction(() => window.__camStore.getState().project.setups[0].operations.some(o => ['ready','error'].includes(o.status)), null, { timeout: 120000 })
    await page.waitForTimeout(500)
    await page.screenshot({ path: runEvidencePath(path.join(out, `${tag}-op-card.png`)) })
    // Add a genuinely failed Bore in scope alongside the first: a target larger than its hole.
    await page.evaluate(async () => {
      const card = await import('/src/ui2/operation-card/createTarget.ts')
      card.requestOperationCreate('bore')
      card.editLiveDraft('params.geometryId', window.__camStore.getState().project.geometry[0].id)
      card.editLiveDraft('params.targetDiameter', 20)
      card.createFromDraft(card.useOperationCreateTarget.getState())
    })
    await page.waitForFunction(() => window.__camStore.getState().project.setups[0].operations.at(-1).status === 'error', null, { timeout: 120000 })
    await page.evaluate(async () => (await import('/src/ui2/post/commands.ts')).togglePost())
    await page.getByTestId('post-view-toggle').click()
    await page.getByTestId('post-gcode-view').waitFor()
    await page.waitForTimeout(1000)
    await page.getByTestId('post-gcode-view').scrollIntoViewIfNeeded()
    await page.screenshot({ path: runEvidencePath(path.join(out, `${tag}-preview.png`)) })
    const evidence = await page.evaluate(() => ({ operations: window.__camStore.getState().project.setups[0].operations.map(o => ({ name: o.name, status: o.status, params: o.params, errorMessage: o.errorMessage, moveCount: o.toolpathMoves?.length })), preview: document.querySelector('[data-testid="post-gcode-preview"]')?.textContent?.slice(0, 250), diagnostics: document.querySelector('[data-testid="post-diagnostics"]')?.textContent }))
    evidence.sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
    evidence.sourceDiffSha256 = createHash('sha256').update(execFileSync('git', ['diff', '--', 'src'])).digest('hex')
    if (tag === 'after') {
      assert.equal(evidence.operations[0].status, 'ready')
      assert.equal(evidence.operations[0].params.targetDiameter, 12.5)
      assert.match(evidence.diagnostics, /Bore 2.*left out/)
      const download = page.waitForEvent('download')
      await page.getByTestId('post-export').click()
      const file = await download
      const text = fs.readFileSync(await file.path(), 'utf8')
      assert.match(text, /Bore 1/)
      assert.doesNotMatch(text, /\(.*Bore 2/)
      evidence.export = { filename: file.suggestedFilename(), lines: text.split('\n').length, sha256: createHash('sha256').update(text).digest('hex') }
    }
    fs.writeFileSync(runEvidencePath(path.join(out, `${tag}-state.json`)), JSON.stringify(evidence, null, 2) + '\n')
  } finally { await browser.close() }
})
