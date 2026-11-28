// PV1 motion proof & LienCNC V2 captures for P7-10:
// Regenerate 3D adaptive roughing on LienCNC V2 across Box (before), Round bar,
// Tube and Stepped model blanks, score each with the production quality scorer
// on its real blank volume, and capture same-view Top and iso pairs at 1680x979
// DPR 1 with all move types, final machined stock (skipEnd exact) and target visible.
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { ExtrudeGeometry, Shape, Path } from 'three'
import { runCaptureHarness } from './lib/harness.mjs'

const scratch = path.resolve('.test-scratch/p7-10/pv1')
const evidenceDir = path.resolve('docs/planning/evidence/P7-10')
mkdirSync(scratch, { recursive: true })
mkdirSync(evidenceDir, { recursive: true })

const template = JSON.parse(readFileSync('examples/06-knob-handwheel/knob-handwheel.camproject', 'utf8'))
function geometry(id, name, mesh) {
  const positions = Array.from(mesh.attributes.position.array), normals = Array.from(mesh.attributes.normal.array)
  const indices = mesh.index ? Array.from(mesh.index.array) : Array.from({ length: positions.length / 3 }, (_, i) => i)
  mesh.computeBoundingBox()
  const b = mesh.boundingBox, min = { x: b.min.x, y: b.min.y, z: b.min.z }, max = { x: b.max.x, y: b.max.y, z: b.max.z }
  return {
    id, name, filename: name, type: 'model', format: 'model', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    stockId: id === 'p7-part' ? 'p7-stock' : undefined, stockIdLocked: true, hidden: id !== 'p7-part',
    boundingBox: { min, max, size: { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z }, center: { x: (max.x + min.x) / 2, y: (max.y + min.y) / 2, z: (max.z + min.z) / 2 } },
    modelBody: { ref: { bodyId: id, lineageId: id, stableIds: [], version: 1 }, display: { positions, normals, indices, edgePositions: [], edgeOffsets: [0], bbox: { min: b.min.toArray(), max: b.max.toArray() } } },
  }
}

const ring = new Shape()
ring.absarc(0, 0, 7, 0, Math.PI * 2, false)
const hole = new Path(); hole.absarc(0, 0, 5.5, 0, Math.PI * 2, true); ring.holes.push(hole)
const part = geometry('p7-part', 'Ring target', new ExtrudeGeometry(ring, { depth: 4, bevelEnabled: false, curveSegments: 24 }))

const step = new Shape()
step.moveTo(-10, 0); step.lineTo(10, 0); step.lineTo(10, 10); step.lineTo(0, 10); step.lineTo(0, 5); step.lineTo(-10, 5); step.closePath()
const stepMesh = new ExtrudeGeometry(step, { depth: 20, bevelEnabled: false })
stepMesh.rotateX(Math.PI / 2); stepMesh.translate(0, 10, 0)
const blank = geometry('p7-source', 'Stepped blank', stepMesh)

const project = structuredClone(template)
for (const key of ['document', 'binaries', 'thumbnail', 'modelItems', 'toolLibraries']) delete project[key]
project.id = 'p7-10-pv1'; project.name = 'P7-10 LienCNC V2 motion proof'
project.geometry = [part, blank]; project.workholding = { definitions: [], instances: [] }
project.modelItemPlacements = [{ modelItemId: 'legacy', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }]
project.sceneStock = { ...template.sceneStock, mode: 'fixed', autoStocks: [], fixedStocks: [{ id: 'p7-stock', name: 'Blank', width: 20, height: 20, depth: 10, position: { x: -10, y: -10, z: 0 } }] }
project.stocks = [{ id: 'p7-stock', name: 'Blank', mode: 'explicit', position: { x: -10, y: -10, z: 0 }, bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 10 }, size: { x: 20, y: 20, z: 10 }, center: { x: 10, y: 10, z: 5 } } }]

const setup = structuredClone(template.setups[0]), op = structuredClone(setup.operations[0])
setup.id = 'p7-setup'; setup.name = 'Shape proof'; setup.operations = [op]
setup.fixtureStack = []; setup.holdingMethod = 'manual'; delete setup.supportPlane
setup.wcs = { ...setup.wcs, stockId: 'p7-stock', origin: { x: 0, y: 0, z: 10 } }; delete setup.wcs.originBinding
op.id = 'p7-rough'; op.name = 'Rough real blank'; op.status = 'pending'; op.geometrySelections = ['p7-part']
for (const key of ['toolpathMoves', 'diagnostics', 'smartHeightEvidence', 'generationFingerprint', 'resolvedHeightSnapshot', 'estimatedCutTimeMs']) delete op[key]
op.params = { ...op.params, maxStepdown: 2, cellSize: 0.25, stepover: 0.25, tolerance: 0.1, helixDiameter: 1, useStockBoundary: true }
op.smartHeight.intent.machining.scope.value.geometryIds = ['p7-part']
op.smartHeight.intent.machining.end.value.plane.offsetMm = -6
for (const field of Object.values(op.smartHeight.intent.safety)) if (field.owner?.setupId) field.owner.setupId = setup.id
const tool = project.toolLibrary.find(t => t.id === op.toolId)
tool.name = '2 mm flat end mill'; tool.diameter = 2; tool.shankDiameter = 2; tool.holderId = undefined
project.toolLibrary = [tool]; project.holders = []
project.setups = [setup]; project.activeSetupId = setup.id; project.activeOperationId = op.id
writeFileSync(path.join(scratch, 'pv1-project.camproject'), JSON.stringify(project))

const CASES = [
  { kind: 'box', prefix: 'pv1-before-box' },
  { kind: 'cylinder', prefix: 'pv1-after-round' },
  { kind: 'tube', prefix: 'pv1-after-tube' },
  { kind: 'mesh', prefix: 'pv1-after-model' },
]

const run = await runCaptureHarness({ port: 5199, outDir: scratch, viewport: { width: 1680, height: 979 }, timeoutMs: 300_000 }, async ({ page, capture }) => {
  await page.evaluate(async input => {
    await window.__camStore.getState().loadProjectFromFile(JSON.stringify(input))
    const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts')
    const machine = createLienCncMachine()
    const st = window.__camStore.getState()
    if (!st.machineLibrary.some(m => m.id === machine.id)) st.addMachineToLibrary(machine)
    st.setProjectMachine(machine)
    window.__camStore.setState({ machineChoiceRequired: false, activeModal: null })
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
  }, project)

  const machineName = await page.evaluate(() => window.__camStore.getState().project.machine?.name ?? '')
  assert.ok(/LienCNC/i.test(machineName), `Expected LienCNC V2 machine, got: ${machineName}`)

  const fitView = async view => page.evaluate(v => {
    const vp = window.__cncViewport
    vp.setCameraView(v)
    vp.setAxesVisible(false)
    vp.setGridVisible(false)
    vp.fitProgramPointsPreservingView([{ x: -16, y: -16, z: 0 }, { x: 16, y: 16, z: 12 }])
  }, view)

  const waitExact = (end = true) => page.waitForFunction(async isEnd => {
    const { useExportCenter } = await import('/src/lib/exportCenter/index.ts')
    const { getSimSnapshot } = await import('/src/components/simulation/simController.ts')
    const sim = useExportCenter.getState().simulationStock, clock = getSimSnapshot()
    const panel = document.querySelector('[data-stock-sync]')
    return sim && 'heights' in sim
      && panel?.dataset.stockSync === 'exact' && Number(panel.dataset.stockMs) === Math.round(clock.positionMs)
      && clock.positionMs === (isEnd ? clock.totalMs : 0)
  }, end, { timeout: 120_000 })

  const liveVolume = () => page.evaluate(async () => {
    const { useExportCenter } = await import('/src/lib/exportCenter/index.ts')
    const { getSimSnapshot } = await import('/src/components/simulation/simController.ts')
    const clock = getSimSnapshot(), sync = document.querySelector('[data-stock-sync]')?.dataset.stockSync
    const sim = useExportCenter.getState().simulationStock
    if (!sim || !('heights' in sim)) throw Error('Heightmap simulation stock missing')
    return {
      positionMs: clock.positionMs,
      totalMs: clock.totalMs,
      sync,
      volumeMm3: [...sim.heights].reduce((sum, z) => sum + (z - sim.stockBot) * sim.cellSize ** 2, 0),
    }
  })

  const results = []
  for (const { kind, prefix } of CASES) {
    await page.evaluate(async () => {
      window.__camStore.getState().setStockSimEnabled(false)
      const { enterWorkspace } = await import('/src/ui2/shell/workspaces.ts'); enterWorkspace('setup')
      const { openSetupStock } = await import('/src/ui2/setup/openSetupStock.ts'); openSetupStock('p7-setup')
    })
    await page.getByTestId('setup-stock-shape').waitFor({ timeout: 30_000 })
    await page.getByTestId('setup-stock-shape').locator('select').selectOption(kind)
    if (kind === 'mesh') {
      await page.getByTestId('setup-stock-model').locator('select').selectOption('p7-source')
      await page.waitForFunction(() => window.__camStore.getState().project.sceneStock.fixedStocks.find(s => s.id === 'p7-stock')?.shape?.kind === 'mesh')
    } else if (kind === 'box') {
      await page.waitForFunction(() => !window.__camStore.getState().project.sceneStock.fixedStocks.find(s => s.id === 'p7-stock')?.shape)
    } else {
      await page.waitForFunction(k => {
        const sh = window.__camStore.getState().project.sceneStock.fixedStocks.find(s => s.id === 'p7-stock')?.shape
        return sh?.kind === 'cylinder' && (k === 'tube' ? (sh.innerDiameter ?? 0) > 0 : !(sh.innerDiameter > 0))
      }, kind)
    }
    await page.evaluate(() => window.__camStore.getState().patchGeometry('p7-part', { hidden: false }))

    // Generate through the production store and score on the real blank volume.
    const scored = await page.evaluate(async () => {
      const s = window.__camStore.getState()
      const t0 = performance.now()
      await s.computeOperationToolpath('p7-setup', 'p7-rough')
      const generateTimeMs = performance.now() - t0
      const st = window.__camStore.getState()
      const setup = st.project.setups.find(item => item.id === 'p7-setup')
      const op = setup.operations[0]
      if (op.status !== 'ready' || !op.toolpathMoves?.length) {
        return { status: op.status, error: op.errorMessage ?? 'empty', generateTimeMs }
      }
      const tool = st.toolLibrary.find(item => item.id === op.toolId)
      const machine = st.project.machine
      const { stockBounds, stockVolume } = await import('/src/kernel/world/stock.ts')
      const { ZDexelField } = await import('/src/cam3d/stock/index.ts')
      const { BvhKernel } = await import('/src/cam3d/kernel/bvhKernel.ts')
      const { measurePartSafety } = await import('/src/lib/analysis/toolpathPartSafety.ts')
      const { scoreToolpath } = await import('/src/lib/analysis/toolpathQuality.ts')
      const { cutterForReplay } = await import('/src/lib/analysis/toolpathReplay.ts')
      const { resolveFeedrates } = await import('/src/lib/cam/feedrates.ts')
      const { resolveFloorHopMm } = await import('/src/lib/cam/moves/index.ts')
      const { machineCutTimeMotion } = await import('/src/lib/simulation/machineCutTimeMotion.ts')
      const { qualityHelixEntryRules, qualityRadialLimit, qualityStepoverMm, qualityFinalAllowances } = await import('/src/lib/analysis/toolpathQualityLimits.ts')
      const { sampleArcMovesForLinearConsumers } = await import('/src/lib/cam/toolpathArcSampling.ts')

      const sb = stockBounds(st.project, setup)
      if (!sb.ok) throw new Error('No stock bounds')
      const box = { minX: sb.bounds.min.x, minY: sb.bounds.min.y, minZ: sb.bounds.min.z, maxX: sb.bounds.max.x, maxY: sb.bounds.max.y, maxZ: sb.bounds.max.z }
      const vol = stockVolume(st.project, setup)
      const field = ZDexelField.fromStock(box, 0.25, vol)
      const positions = new Float32Array(window.__cncViewport.collectWorldPositions('p7-part') ?? [])
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
      for (let i = 0; i < positions.length; i++) { min[i % 3] = Math.min(min[i % 3], positions[i]); max[i % 3] = Math.max(max[i % 3], positions[i]) }
      const kernel = new BvhKernel()
      const mesh = kernel.uploadMesh({ positions, indices: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i), bounds: { min, max }, source: 'p7-10-pv1' })
      const point = kernel.makeCutter({ kind: 'flat', diameter: 0.00001 })
      try {
        const tops = await kernel.dropGrid(mesh, point, { x0: field.centerX(0), y0: field.centerY(0), nx: field.nx, ny: field.ny, dx: field.cell, dy: field.cell, zSeed: box.minZ })
        const model = ZDexelField.fromColumnTops(field, tops, box.minZ)
        const { radialLeaveMm, axialLeaveMm } = qualityFinalAllowances(op, 'adaptive_3d')
        const partSafety = await measurePartSafety(kernel, mesh, cutterForReplay(tool), op.toolpathMoves, 0.25, min[2] - 1000, radialLeaveMm, axialLeaveMm, box.maxZ)
        const feeds = resolveFeedrates(tool, op.feedrateOverride, machine.rapidRate)
        const motion = machineCutTimeMotion(machine)
        const stepover = qualityStepoverMm(op, tool, 'adaptive_3d')
        const radialLimitMm = qualityRadialLimit(op, tool, 'adaptive_3d')
        const floor = op.resolvedHeightPlan?.machining.cutterCenterEnd?.machineMm ?? op.resolvedHeights?.machine.bottom
        const removalTarget = model.clone(), removalMask = new Uint8Array(model.top.length)
        for (let c = 0; c < model.top.length; c++) if (model.top[c] > model.bottom[c]) {
          removalMask[c] = 1
          if (floor !== undefined) removalTarget.top[c] = Math.max(model.top[c], floor)
        }
        const rpm = op.feedrateOverride?.enabled ? op.feedrateOverride.rpm : tool.feedsAndSpeeds?.default?.rpm
        const chip = rpm && tool.numberOfFlutes > 0 ? { rpm, flutes: tool.numberOfFlutes, programmedFzMm: feeds.feedRate > 0 ? feeds.feedRate / (rpm * tool.numberOfFlutes) : undefined } : undefined
        const score = scoreToolpath({
          moves: op.toolpathMoves,
          family: 'adaptive_3d',
          workholding: [],
          generateTimeMs,
          feedHeightMm: op.resolvedHeightPlan?.safety.feed.machineMm ?? op.resolvedHeights?.machine.feed,
          removalTarget, removalMask, removalScopeVerified: false,
          normalCutWidthMm: stepover, normalCutFeedMmMin: feeds.feedRate, chip,
          stock: field, model, tool, partSafety,
          finishedPart: { positions, indices: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i) },
          engagementLimitApplies: true,
          helixEntryRules: qualityHelixEntryRules(op, tool, 'adaptive_3d'),
          radialLimitMm, requestedStepoverMm: stepover, requestedScallopMm: null,
          radialLeaveMm, axialLeaveMm, motion,
          rapidRate: machine.rapidRate, fastTraverseRate: feeds.fastTraverseRate, finishRate: feeds.finishRate,
          floorHopMm: resolveFloorHopMm(op.linking),
          retractZ: op.resolvedHeightPlan?.safety.retract.machineMm ?? op.resolvedHeights?.machine.retract,
          context: { fixture: 'p7-10-pv1', blankKind: vol?.shape.kind ?? 'box' },
        })
        const bytes = new TextEncoder().encode(JSON.stringify(op.toolpathMoves))
        const movesSha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('')
        const sampled = sampleArcMovesForLinearConsumers(op.toolpathMoves)
        const cuts = sampled.filter(m => m.role === 'cut' || m.role === 'wall_follow' || m.role === 'finish')
        const maxCutRadiusMm = Math.max(...cuts.map(p => Math.hypot(p.x, p.y)))
        const minCutRadiusMm = Math.min(...cuts.map(p => Math.hypot(p.x, p.y)))
        return {
          status: op.status,
          machine: machine.name,
          moves: op.toolpathMoves.length,
          movesSha256,
          generateTimeMs: Math.round(generateTimeMs),
          maxCutRadiusMm, minCutRadiusMm,
          metrics: score.metrics,
          rules: score.rules?.map(r => ({ id: r.id, status: r.status })),
        }
      } finally {
        kernel.releaseCutter(point)
        kernel.releaseMesh(mesh)
      }
    })
    assert.equal(scored.status, 'ready', JSON.stringify(scored))

    // Enter Simulate with ALL move types visible, final machined stock at skipEnd exact, and target visible.
    await page.evaluate(async () => {
      const s = window.__camStore.getState()
      s.setStockSimEnabled(true)
      s.setStockSimResolution(0.25)
      s.setSimHideToolpath(false)
      s.setShadingMode('shaded-edges')
      s.patchGeometry('p7-part', { hidden: false })
      window.__camStore.setState(st => ({ appSettings: { ...st.appSettings, simulationEngine: 'heightmap' } }))
      const { enterWorkspace } = await import('/src/ui2/shell/workspaces.ts'); enterWorkspace('simulate')
    })
    await page.waitForFunction(() => !!window.__cncViewport.stockSimSurfaceMesh, null, { timeout: 60_000 })
    await page.evaluate(async () => (await import('/src/components/simulation/simController.ts')).simActions().rewind())
    await waitExact(false)
    const beforeSim = await liveVolume()
    await page.evaluate(async () => (await import('/src/components/simulation/simController.ts')).simActions().skipEnd())
    await waitExact(true)
    const afterSim = await liveVolume()

    const provenance = live => live.evaluate(() => {
      const s = window.__camStore.getState()
      const vp = window.__cncViewport
      const pathVisible = (vp.simulationToolpathGroup?.visible === true && vp.simulationToolpathGroup.children.length > 0)
        || (vp.toolpathGroup?.visible === true && vp.toolpathGroup.children.length > 0)
      return s.project.id === 'p7-10-pv1' && /LienCNC/i.test(s.project.machine?.name ?? '')
        && !s.viewer.simHideToolpath
        && !!vp?.stockSimSurfaceMesh && pathVisible
        && !!vp.bodyMeshForGroup(vp.partGroups.get('p7-part'))?.visible
    })

    await fitView('top')
    await page.keyboard.press('Escape'); await page.mouse.move(720, 145); await page.waitForTimeout(600)
    await capture(`${prefix}-top.png`, { provenance })

    await fitView('iso')
    await page.keyboard.press('Escape'); await page.mouse.move(720, 145); await page.waitForTimeout(600)
    await capture(`${prefix}-iso.png`, { provenance })

    results.push({
      kind,
      prefix,
      beforeVolumeMm3: beforeSim.volumeMm3,
      afterVolumeMm3: afterSim.volumeMm3,
      removedVolumeMm3: beforeSim.volumeMm3 - afterSim.volumeMm3,
      ...scored,
    })
  }
  return results
})

for (const { prefix } of CASES) {
  for (const view of ['top', 'iso']) {
    const file = `${prefix}-${view}.png`
    copyFileSync(path.join(scratch, file), path.join(evidenceDir, file))
  }
}
console.log(JSON.stringify(run.value, null, 2))
