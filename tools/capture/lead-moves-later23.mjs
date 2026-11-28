// LATER-23: dump today's Pocket and Contour moves from the running New UI and draw numbered-move pictures.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS, captureProvenancedScreenshot, persistCaptureProvenance } from './lib/harness.mjs'
const out = path.resolve(process.env.LEAD_OUT || '.test-scratch/lead')
fs.mkdirSync(out, { recursive: true })
const operationTypes = { pocket: 'pocket_2d', contour: 'contour_2d', chamfer: 'chamfer' }
const provenancePath = path.join(out, 'provenance.json')
const priorShots = fs.existsSync(provenancePath) ? JSON.parse(fs.readFileSync(provenancePath, 'utf8')).shots : {}
const shots = Object.fromEntries(Object.entries(priorShots).filter(([, record]) => record.screenshotSha256).map(([name, record]) => {
  const { screenshotBytes: bytes, screenshotSha256: hash, ...sourceProvenance } = record
  return [name, { bytes, hash, sourceProvenance }]
}))
const rect = (w, h) => { const p = [[0,0],[w,0],[w,h],[0,h],[0,0]]
  return '0\nSECTION\n2\nENTITIES\n' + p.slice(0, 4).map((a, i) => { const b = p[i + 1]
    return `0\nLINE\n8\nCut\n10\n${a[0]}\n20\n${a[1]}\n11\n${b[0]}\n21\n${b[1]}\n` }).join('') + '0\nENDSEC\n0\nEOF\n' }
await withViteCaptureServer({ port: Number(process.env.LEAD_PORT || 5197), repoRoot: process.cwd(), timeoutMs: 300000, watch: false }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
  try {
    // These setup modules are lazy-loaded after the shell's shared warm-up.
    // Settle their optimizer reload before creating the measured project.
    const warmPage = await browser.newPage()
    await warmPage.goto(`${baseUrl}?newui=1&dev=1`)
    for (let attempt = 0; attempt < 2; attempt++) {
      await warmPage.waitForFunction(() => !!window.__camStore, null, { timeout: 120000 })
      try {
        await warmPage.evaluate(() => Promise.all([
          import('/src/lib/machine/liencncSeed.ts'), import('/src/lib/import/importGeometryFile.ts'),
          import('/src/ui2/setup/setupWorkflow.ts'), import('/src/ui2/setup/setupStock.ts'),
          import('/src/ui2/shell/workspaces.ts'), import('/src/ui2/operation-card/createTarget.ts'),
          import('/src/lib/opschema/schemas/index.ts'),
        ]))
        await warmPage.waitForLoadState('networkidle')
        break
      } catch (error) {
        if (attempt || !String(error).includes('Execution context was destroyed')) throw error
      }
    }
    await warmPage.close()
    for (const kind of (process.env.LEAD_KINDS || 'pocket,contour,contour-ramp').split(',')) {
      let attempt = 0
      while (true) {
      assert.ok(['pocket', 'contour', 'contour-ramp', 'chamfer'].includes(kind))
      const opType = operationTypes[kind] || operationTypes.contour
      const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
      let measurementStarted = false
      try {
      const pageErrors = []
      if (process.env.LEAD_QUALIFY) await page.addInitScript(() => {
        const post = Worker.prototype.postMessage
        Worker.prototype.postMessage = function (message, ...args) {
          if (message?.type?.startsWith('COMPUTE_')) window.__leadRequest = structuredClone(message)
          return post.call(this, message, ...args)
        }
      })
      page.on('pageerror', e => { pageErrors.push(e.message); console.log('pageerror', e.message) })
      await page.goto(`${baseUrl}?newui=1`, { waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => !!window.__camStore, null, { timeout: 120000 })
      await dismissMachineModal(page); await closeHomeWindow(page)
      const dxf = rect(40, 30)
      fs.writeFileSync(path.join(out, `${kind}.dxf`), dxf)
      await page.evaluate(async ({ dxf, kind }) => {
        const store = window.__camStore
        store.getState().newProject()
        const tool = { id: 'flat6', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, fluteLength: 20, shankDiameter: 6, overallLength: 50,
          holderId: 'p56-holder', lengthBelowHolder: 24,
          numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '', toolNumber: 1,
          feedsAndSpeeds: { default: { rpm: 12000, feedRate: 900, plungeRate: 250, rampFeedrate: 350, finishFeedrate: 700, depthOfCut: 2, stepover: 2.4 } } }
        if (kind === 'chamfer') Object.assign(tool, { name: '6 mm chamfer', type: 'chamfer_mill', angleFromAxisDeg: 45 })
        store.setState({ toolLibrary: [tool], holders: [{ id: 'p56-holder', name: 'Defined 30 mm holder',
          segments: [{ height: 20, lowerDiameter: 30, upperDiameter: 30 }] }] })
        const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts')
        store.getState().setProjectMachine(createLienCncMachine())
        store.getState().setMachineChoiceRequired(false)
        const { importGeometryFile } = await import('/src/lib/import/importGeometryFile.ts')
        window.importDone = importGeometryFile(new File([dxf], 'rect.dxf'), store.getState())
      }, { dxf, kind })
      await page.waitForFunction(() => window.__camStore.getState().project.geometry.length > 0 || window.__camStore.getState().importStockChoice !== null)
      await page.evaluate(async ({ kind, opType }) => {
        const store = window.__camStore
        const choice = store.getState().importStockChoice
        if (choice) store.getState().resolveImportStockChoice({ kind: 'stock', stockId: choice.stocks[0].id })
        await window.importDone
        const g = store.getState().project.geometry[0]
        const { newSetupAroundParts } = await import('/src/ui2/setup/setupWorkflow.ts')
        newSetupAroundParts([{ partId: g.id, partKind: 'geometry' }])
        // Show the existing profile arc with stock ending at the part edge. The separate
        // contour-ramp case keeps the 5 mm stock margin and explains why no side arc fits.
        if (kind === 'contour') {
          const { setSetupStockOffsets } = await import('/src/ui2/setup/setupStock.ts')
          setSetupStockOffsets(store.getState().project.activeSetupId, { xy: 0 })
        }
        const { enterWorkspace } = await import('/src/ui2/shell/workspaces.ts')
        enterWorkspace('toolpath')
        store.getState().setSelectedGeometry(g.id)
        const card = await import('/src/ui2/operation-card/createTarget.ts')
        const { schemaFor } = await import('/src/lib/opschema/schemas/index.ts')
        if (!schemaFor(opType)) throw new Error(`Unregistered operation type: ${opType}`)
        card.requestOperationCreate(opType)
        card.editLiveDraft('toolId', store.getState().toolLibrary[0].id)
        card.editLiveDraft('params.geometryId', g.id)
        card.editLiveDraft('params.loopIds', g.loops.map(l => l.id))
        card.editLiveDraft('passes.stepdown', 3)
        // The New UI calls the non-ramp choice "Plunge". With Clear space enabled the
        // production planner must produce a descending side arc, never a plunge fallback.
        if (kind === 'contour') card.editLiveDraft('linking.entryType', 'plunge')
      }, { kind, opType })
      await closeHomeWindow(page)
      const draft = await page.evaluate(async () => { const s = window.__camStore.getState(); const g = s.project.geometry[0]
        const card = await import('/src/ui2/operation-card/createTarget.ts')
        return { target: card.useOperationCreateTarget.getState(), geometryId: g.id,
          loopIds: g.loops.map(l => l.id), selected: s.viewer.selectedGeometryId, machine: s.project.machine } })
      assert.equal(draft.target.opType, opType)
      assert.equal(draft.target.draft.type, opType)
      assert.equal(draft.target.draft.toolId, 'flat6')
      assert.equal(draft.target.draft.params.geometryId, draft.geometryId)
      assert.deepEqual(draft.target.draft.params.loopIds, draft.loopIds)
      assert.ok(draft.loopIds.length > 0)
      assert.equal(draft.selected, draft.geometryId)
      assert.equal(draft.machine.id, 'liencnc-v2')
      fs.writeFileSync(path.join(out, `${kind}-draft.json`), JSON.stringify(draft))
      async function capture(name) {
        shots[name] = await captureProvenancedScreenshot({ page, outputPath: path.join(out, `${name}.png`),
          provenance: async live => live.evaluate(() => innerWidth === 1680 && innerHeight === 979 && devicePixelRatio === 1
            && window.__camStore.getState().project.machine.id === 'liencnc-v2'
            && !!document.querySelector('[data-testid="ui2-view"]')) })
        persistCaptureProvenance({ provenancePath: path.join(out, 'provenance.json'), shots })
      }
      measurementStarted = true
      await capture(`${kind}-precreate`)
      await page.getByRole('button', { name: 'Create', exact: true }).click({ timeout: 8000 })
      await page.waitForFunction(() => ['ready', 'error'].includes(window.__camStore.getState().project.setups[0].operations[0]?.status), null, { timeout: 120000 })
      if (process.env.LEAD_QUALIFY) fs.writeFileSync(path.join(out, `${kind}-request.json`), JSON.stringify(await page.evaluate(() => window.__leadRequest)))
      const res = await page.evaluate(() => { const s = window.__camStore.getState(), op = s.project.setups[0].operations[0]
        if (op.status !== 'ready' || !op.toolpathMoves?.length) throw new Error(`${op.status}: ${op.errorMessage || 'No moves'}`)
        return { status: op.status, err: op.errorMessage, params: op.params, linking: op.linking, moves: op.toolpathMoves,
          operation: op, project: s.project, tool: s.toolLibrary[0], holder: s.holders.find(h => h.id === s.toolLibrary[0].holderId),
          z0: s.project.setups[0].wcs.origin.z } })
      if (kind === 'contour') {
        assert.ok(res.moves.some(m => m.role === 'lead_in'), 'Contour capture needs the existing profile arc')
        assert.ok(res.moves.some(m => m.role === 'lead_out'))
        assert.ok(!res.moves.some((m, i) => i && m.role === 'plunge' && m.z < res.project.stocks[0].bounds.max.z), 'No plunge into stock')
      }
      fs.writeFileSync(path.join(out, `${kind}-moves.json`), JSON.stringify(res))
      await page.evaluate(kind => { const s = window.__camStore.getState(); s.setViewerMode('toolpath');
        window.__cncViewport.setCameraView(kind === 'contour' ? 'iso' : 'top'); window.__cncViewport.fitAll() }, kind)
      await page.waitForTimeout(1000)
      await capture(`${kind}-app`)
      const projection = await page.evaluate(async moves => {
        const vp = window.__cncViewport, camera = vp.getCamera()
        const canvas = vp.renderer.domElement.getBoundingClientRect()
        vp.toolpathGroup.updateWorldMatrix(true, false)
        const project = m => {
          const v = camera.position.clone().set(m.x, m.y, m.z).applyMatrix4(vp.toolpathGroup.matrixWorld).project(camera)
          return { x: canvas.x + (v.x + 1) * canvas.width / 2, y: canvas.y + (1 - v.y) * canvas.height / 2 }
        }
        return { moves: moves.map(project), basis: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }].map(project),
          camera: vp.saveCameraState(), canvas: { x: canvas.x, y: canvas.y, width: canvas.width, height: canvas.height } }
      }, res.moves)
      fs.writeFileSync(path.join(out, `${kind}-projection.json`), JSON.stringify(projection))
      assert.deepEqual(pageErrors, [])
      console.log(kind, res.status, res.err, res.moves?.length)
      await page.close()
      break
      } catch (error) {
        await page.close()
        if (!measurementStarted && attempt++ === 0 && String(error).includes('Execution context was destroyed')) {
          console.log(`[capture] ${kind}: retrying setup once after optimizer navigation; no measurement was started`)
          continue
        }
        throw error
      }
      }
    }
  } finally { await browser.close() }
})
