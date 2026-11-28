// P4-91: regenerate the documented fixture through the real New UI/store/worker route.
// CAPTURE_ROOT selects a helper-created before checkout; CAPTURE_TAG names its evidence.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'
import { enterTab, closeShowCard, waitFor } from './lib/newui.mjs'

const root = process.env.CAPTURE_ROOT || process.cwd()
const tag = process.env.CAPTURE_TAG || 'integrated-after'
const outDir = `.test-scratch/p4-91/${tag}`
const result = await runCaptureHarness({
  port: 5291, repoRoot: root, outDir, viewport: { width: 1680, height: 979 },
  projectFile: path.join(root, 'examples/01-fixture-plate/fixture-plate.camproject'),
}, async ({ page, capture }) => {
  await page.evaluate(async () => {
    const store = window.__camStore
    const s = store.getState()
    const setup = s.project.setups[0]
    for (const op of [...setup.operations]) {
      if (!['Drill 2', 'Contour 4'].includes(op.name)) store.getState().removeOperation(setup.id, op.id)
    }
    const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts')
    store.getState().setProjectMachine(createLienCncMachine())
    store.getState().setMachineChoiceRequired(false)
    const stockId = setup.wcs.stockId
    store.getState().updateFixedStock(stockId, { width: 430, height: 210, depth: 8, position: { x: -62.5, y: -45, z: -8 } })
    const { partLinksOf } = await import('/src/lib/project/beds.ts')
    const { updatePartLink } = await import('/src/store/slices/setup.ts')
    for (const link of partLinksOf(store.getState().project, store.getState().project.setups[0])) {
      updatePartLink(setup.id, link.id, { pattern: { rows: 2, columns: 3, pitchXMm: 145, pitchYMm: 110 } })
    }
    store.getState().setActiveSetup(setup.id)
    store.getState().setActiveOperation(null)
  })
  await enterTab(page, 'toolpath')
  await page.getByTestId('ui2-opstrip-generate-all').click()
  await page.waitForFunction(() => window.__camStore.getState().project.setups[0].operations.every(o => ['ready', 'error'].includes(o.status)), null, { timeout: 300000 })
  const measurement = await page.evaluate(async () => {
    const s = window.__camStore.getState(), setup = s.project.setups[0]
    const project = { ...s.project, toolLibrary: s.toolLibrary }
    const { buildPostInput } = await import('/src/lib/post/buildPostInput.ts')
    const input = buildPostInput(project, setup)
    const { postProgram } = await import('/src/lib/post/index.ts')
    const { UCCNC_CONFIG } = await import('/src/lib/post/dialects/uccnc.ts')
    const posted = postProgram(input, UCCNC_CONFIG)
    return { machine: project.machine.name,
      links: setup.partLinks,
      operations: setup.operations.map(o => ({ id: o.id, name: o.name, status: o.status, error: o.errorMessage, seedMoves: o.toolpathMoves?.length })),
      sections: input.setup.operations.map(sec => ({ id: sec.op.id, moves: sec.moves.length,
        cuts: sec.moves.filter(m => ['cut','plunge'].includes(m.role)).length,
        minX: Math.min(...sec.moves.map(m => m.x)), maxX: Math.max(...sec.moves.map(m => m.x)),
        minY: Math.min(...sec.moves.map(m => m.y)), maxY: Math.max(...sec.moves.map(m => m.y)),
      })), diagnostics: posted.diagnostics,
    }
  })
  assert.ok(measurement.operations.every(o => o.status === 'ready'), JSON.stringify(measurement))
  assert.equal(measurement.diagnostics.filter(d => d.level === 'error').length, 0)
  measurement.displayedEstimate = await page.getByTestId('ui2-timeline-total').textContent()
  fs.writeFileSync(path.resolve(outDir, 'measurement.json'), JSON.stringify(measurement, null, 2) + '\n')
  // Open the real Post card as well as reading its production adapter.
  await page.evaluate(async () => (await import('/src/ui2/post/commands.ts')).togglePost())
  await page.getByTestId('post-card').waitFor()
  await page.evaluate(() => window.__camStore.getState().closeModal())
  const provenance = p => p.evaluate(() => {
    const s = window.__camStore.getState(), setup = s.project.setups[0]
    return s.project.machine.name === 'LienCNC V2' && setup.operations.length === 2
      && setup.operations.every(o => o.status === 'ready')
      && setup.partLinks.every(l => l.pattern.rows === 2 && l.pattern.columns === 3)
  })
  for (const view of ['top', 'iso']) {
    await page.evaluate(async view => {
      const { OBJECT_COMMANDS } = await import('/src/ui2/context-menu/objectCommands.ts')
      OBJECT_COMMANDS.find(c => c.id === `view.${view}`).run()
      OBJECT_COMMANDS.find(c => c.id === 'view.fitAll').run()
    }, view)
    await page.waitForTimeout(700)
    await capture(`${tag}-${view}.png`, { provenance })
  }
  if (!tag.endsWith('before')) {
    await page.evaluate(() => window.__camStore.getState().setStockSimEnabled(true))
    await enterTab(page, 'simulation')
    await page.evaluate(() => {
      window.__camStore.getState().setStockSimDisplayMode('stock')
      window.__camStore.getState().setSimHideToolpath(true)
    })
    await closeShowCard(page)
    await page.waitForFunction(async () => {
      const sim = (await import('/src/components/simulation/simController.ts')).getSimSnapshot()
      return sim.armed && !sim.idle && sim.totalMs > 0
    })
    await page.evaluate(async () => (await import('/src/components/simulation/simController.ts')).simActions().skipEnd())
    let nextLog = 0
    const exactEnd = async p => p.evaluate(async () => {
      const sim = (await import('/src/components/simulation/simController.ts')).getSimSnapshot()
      const panel = document.querySelector('[data-sim-panel="simulation"]')
      return sim.totalMs > 0 && Math.abs(sim.positionMs - sim.totalMs) <= 1
        && sim.frameError === null && panel?.getAttribute('data-stock-sync') === 'exact'
        && Math.abs(Number(panel.getAttribute('data-stock-ms')) - sim.totalMs) <= 1
    })
    await waitFor(page, async () => {
      if (await exactEnd(page)) return true
      if (Date.now() > nextLog) {
        const state = await page.evaluate(async () => {
          const sim = (await import('/src/components/simulation/simController.ts')).getSimSnapshot()
          const panel = document.querySelector('[data-sim-panel="simulation"]')
          return { sim, sync: panel?.getAttribute('data-stock-sync'), stockMs: panel?.getAttribute('data-stock-ms'),
            enabled: window.__camStore.getState().viewer.stockSimEnabled }
        })
        fs.writeFileSync(path.resolve(outDir, 'simulation-progress.json'), JSON.stringify(state, null, 2) + '\n')
        console.log('stock progress', JSON.stringify(state))
        nextLog = Date.now() + 10000
      }
      return false
    }, { timeout: 120000, label: 'completed exact stock' })
    measurement.simulation = await page.evaluate(async () => (await import('/src/components/simulation/simController.ts')).getSimSnapshot())
    assert.equal(measurement.simulation.frameError, null)
    assert.ok(Math.abs(measurement.simulation.positionMs - measurement.simulation.totalMs) <= 1)
    await capture(`${tag}-simulation.png`, { provenance: async p => await provenance(p) && await exactEnd(p) })
    measurement.load = await page.evaluate(async () => {
      const store = window.__camStore, s = store.getState(), setup = s.project.setups[0]
      const session = await import('/src/lib/machine/machineSession.ts')
      store.getState().setControlSessionMachine(s.project.machine)
      await session.connectMachine('simulator', 115200)
      try {
        for (const axis of ['X', 'Y', 'Z']) {
          if (!session.setWorkOffsetValue('G54', axis, 0)) throw new Error(`Cannot set simulator ${axis} zero`)
        }
        for (const op of setup.operations) if (op.type !== 'drill') store.getState().updateOperation(setup.id, op.id, { enabled: false })
        const loaded = await session.loadSetupToolpathProgram(setup.id)
        const path = session.stagedGeometryProgramPath()
        return { loaded, moves: path.moves.length, belowTop: path.moves.filter(m => m.type !== 'rapid' && m.z < 0).length,
          maxX: Math.max(...path.moves.map(m => m.x)), maxY: Math.max(...path.moves.map(m => m.y)),
          controller: session.getMachineController().constructor.name }
      } finally {
        await session.disconnectMachine()
        for (const op of setup.operations) if (op.type !== 'drill') store.getState().updateOperation(setup.id, op.id, { enabled: true })
      }
    })
    assert.equal(measurement.load.loaded.ok, true, JSON.stringify(measurement.load))
    assert.equal(measurement.load.belowTop, 84, JSON.stringify(measurement.load))
  }
  return measurement
})
console.log(JSON.stringify({ resultPath: result.resultPath, value: result.value }))
