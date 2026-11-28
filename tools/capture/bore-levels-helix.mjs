import { runEvidencePath } from '../lib/evidence-paths.mjs'
// Owner 2026-11-11: O67 desk proof via New UI import, Bore, worker and Post.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chromium } from 'playwright'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'
const tag = process.env.CAPTURE_TAG || 'after'
const out = runEvidencePath(path.resolve('.test-scratch/src/tests/evidence/bore-levels-helix'))
fs.mkdirSync(runEvidencePath(out), { recursive: true })
const dxf = '0\nSECTION\n2\nENTITIES\n0\nCIRCLE\n8\nCut\n10\n0\n20\n0\n40\n6.25\n0\nENDSEC\n0\nEOF\n'
const source = { commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  diffSha256: createHash('sha256').update(execFileSync('git', ['diff', '--', 'src', ':(exclude)src/tests'])).digest('hex') }
await withViteCaptureServer({ port: 5198, repoRoot: process.cwd(), timeoutMs: 300000, watch: false }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
  try {
    for (const diameter of [3, 6]) {
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 })
      await page.goto(`${baseUrl}?newui=1`, { waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => !!window.__camStore, null, { timeout: 120000 })
      await dismissMachineModal(page); await closeHomeWindow(page)
      await page.evaluate(async ({ dxf, diameter }) => {
        const store = window.__camStore
        store.getState().newProject()
        const tool = { id: `flat${diameter}`, name: `${diameter} mm flat`, type: 'flat_end_mill', diameter, fluteLength: 20,
          shankDiameter: diameter, overallLength: 50, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '', toolNumber: 1,
          feedsAndSpeeds: { default: { rpm: 12000, feedRate: 900, plungeRate: 250, rampFeedrate: 350,
            finishFeedrate: 700, depthOfCut: 2, stepover: 2 } } }
        store.setState({ toolLibrary: [tool] })
        store.getState().setProjectMachine({ ...store.getState().project.machine, id: 'desk', name: 'Desk simulator', controller: 'uccnc', coolant: true,
          rapidRate: 3000, spindleDirection: 'cw', toolChanger: 'manual' })
        store.getState().setMachineChoiceRequired(false)
        const { importGeometryFile } = await import('/src/lib/import/importGeometryFile.ts')
        window.boreImportDone = importGeometryFile(new File([dxf], 'circle-12.5.dxf'), store.getState())
      }, { dxf, diameter })
      await page.waitForFunction(() => window.__camStore.getState().project.geometry.length > 0 || window.__camStore.getState().importStockChoice !== null)
      await page.evaluate(async () => {
        const store = window.__camStore
        const choice = store.getState().importStockChoice
        if (choice) store.getState().resolveImportStockChoice({ kind: 'stock', stockId: choice.stocks[0].id })
        await window.boreImportDone
        const geometry = store.getState().project.geometry[0]
        const { newSetupAroundParts } = await import('/src/ui2/setup/setupWorkflow.ts')
        newSetupAroundParts([{ partId: geometry.id, partKind: 'geometry' }])
        const { enterWorkspace } = await import('/src/ui2/shell/workspaces.ts')
        enterWorkspace('toolpath')
        store.getState().setSelectedGeometry(geometry.id)
        const card = await import('/src/ui2/operation-card/createTarget.ts')
        card.requestOperationCreate('bore')
        card.editLiveDraft('toolId', store.getState().toolLibrary[0].id)
        card.editLiveDraft('params.geometryId', geometry.id)
        card.editLiveDraft('params.targetDiameter', 12.5)
        card.editLiveDraft('params.loopIds', geometry.loops.map(l => l.id))
        card.editLiveDraft('passes.stepdown', 2)
        card.editLiveDraft('passes.stockToLeave', .1)
        card.editLiveDraft('passes.finishPasses', 1)
      })
      await closeHomeWindow(page)
      await page.getByRole('button', { name: 'Create', exact: true }).click()
      await page.waitForFunction(() => ['ready', 'error'].includes(window.__camStore.getState().project.setups[0].operations[0]?.status), null, { timeout: 120000 })
      const result = await page.evaluate(async () => {
        const state = window.__camStore.getState(), setup = state.project.setups[0], op = setup.operations[0]
        if (op.status !== 'ready') throw new Error(op.errorMessage)
        const tool = state.toolLibrary[0], moves = op.toolpathMoves, originZ = setup.wcs.origin.z
        const { ZDexelField } = await import('/src/cam3d/stock/index.ts')
        const { scoreToolpath } = await import('/src/lib/analysis/toolpathQuality.ts')
        const stock = ZDexelField.fromBox({ minX: -10, minY: -10, minZ: -5, maxX: 10, maxY: 10, maxZ: 0 }, .1)
        const model = stock.clone()
        for (let j = 0; j < model.ny; j++) for (let i = 0; i < model.nx; i++) {
          if (Math.hypot(model.centerX(i), model.centerY(j)) < 6.25) model.top[j * model.nx + i] = -5
        }
        const score = scoreToolpath({ moves: moves.map(m => ({ ...m, z: m.z - originZ })), stock, model, tool,
          radialLimitMm: tool.diameter, requestedStepoverMm: 2, requestedScallopMm: null, radialLeaveMm: 0, axialLeaveMm: 0,
          motion: { axisAccelerations: { x: 500, y: 500, z: 500 } }, rapidRate: 3000, fastTraverseRate: 900, finishRate: 700,
          context: { fixture: 'circle-12.5.dxf', tool: tool.id, depth: 5 }, engagementLimitApplies: false })
        const first = moves.findIndex(m => m.role === 'helix'), last = moves.findLastIndex(m => m.role === 'finish')
        const descents = moves.flatMap((m, i) => i && m.type !== 'rapid' && m.z < moves[i - 1].z - 1e-6
          ? [{ type: m.type, role: m.role, fromZ: moves[i - 1].z - originZ, toZ: m.z - originZ, feed: m.feed }] : [])
        return { score, params: { heights: op.heights, passes: op.passes, linking: op.linking }, descents,
          internalRapids: moves.slice(first, last + 1).filter(m => m.type === 'rapid').length,
          finishDepths: [...new Set(moves.filter(m => m.role === 'finish').map(m => m.z - originZ))] }
      })
      await page.evaluate(async () => (await import('/src/ui2/post/commands.ts')).togglePost())
      await page.getByTestId('post-card').waitFor()
      const download = page.waitForEvent('download')
      await page.getByTestId('post-export').click()
      const file = await download
      const program = fs.readFileSync(await file.path(), 'utf8')
      fs.writeFileSync(runEvidencePath(path.join(out, `${tag}-${diameter}mm.nc`)), program)
      fs.writeFileSync(runEvidencePath(path.join(out, `${tag}-${diameter}mm-quality.json`)), JSON.stringify(result.score, null, 2) + '\n')
      delete result.score
      fs.writeFileSync(runEvidencePath(path.join(out, `${tag}-${diameter}mm-proof.json`)), JSON.stringify({ source, ...result }, null, 2) + '\n')
      if (tag === 'after') {
        assert.equal(result.internalRapids, 0)
        assert.deepEqual(result.finishDepths, [-5])
        assert.ok(result.descents.every(m => ['arc_cw', 'arc_ccw'].includes(m.type) && m.role === 'helix'))
        assert.doesNotMatch(program.slice(program.indexOf('G3'), program.lastIndexOf('G3') + 2), /\bG0\b/)
        if (!await page.getByTestId('post-gcode-view').isVisible()) await page.getByTestId('post-view-toggle').click()
        await page.getByTestId('post-gcode-view').waitFor()
        await page.screenshot({ path: runEvidencePath(path.join(out, `${tag}-${diameter}mm.png`)) })
      }
      console.log(`${tag} ${diameter} mm: ${result.descents.length} descending moves, ${result.internalRapids} internal rapids`)
      await page.close()
    }
  } finally { await browser.close() }
})
