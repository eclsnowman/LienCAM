// Application proof: choose blank shapes in New UI, generate through the store,
// and capture the stock the actual Setup and Simulate workspaces render.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { ExtrudeGeometry, Shape, Path } from 'three'
import { runCaptureHarness } from './lib/harness.mjs'

const outDir = path.resolve('docs/planning/evidence/P7-10')
mkdirSync(outDir, { recursive: true })
const scratch = path.resolve('.test-scratch/p7-10')
mkdirSync(scratch, { recursive: true })
const template = JSON.parse(readFileSync('examples/06-knob-handwheel/knob-handwheel.camproject', 'utf8'))
function geometry(id, name, mesh) {
  const positions = Array.from(mesh.attributes.position.array), normals = Array.from(mesh.attributes.normal.array)
  const indices = mesh.index ? Array.from(mesh.index.array) : Array.from({ length: positions.length / 3 }, (_, i) => i)
  mesh.computeBoundingBox()
  const b = mesh.boundingBox, min = { x: b.min.x, y: b.min.y, z: b.min.z }, max = { x: b.max.x, y: b.max.y, z: b.max.z }
  return { id, name, filename: name, type: 'model', format: 'model', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    stockId: id === 'p7-part' ? 'p7-stock' : undefined, stockIdLocked: true, hidden: id !== 'p7-part',
    boundingBox: { min, max, size: { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z }, center: { x: (max.x + min.x) / 2, y: (max.y + min.y) / 2, z: (max.z + min.z) / 2 } },
    modelBody: { ref: { bodyId: id, lineageId: id, stableIds: [], version: 1 }, display: { positions, normals, indices, edgePositions: [], edgeOffsets: [0], bbox: { min: b.min.toArray(), max: b.max.toArray() } } } }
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
project.id = 'p7-10-capture'; project.name = 'Round, tube and model stock'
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
writeFileSync(path.join(scratch, 'shape-proof.camproject'), JSON.stringify(project))

await runCaptureHarness({ port: 5198, outDir, viewport: { width: 1680, height: 979 }, timeoutMs: 300_000 }, async ({ page, capture }) => {
  await page.evaluate(async input => {
    await window.__camStore.getState().loadProjectFromFile(JSON.stringify(input))
    window.__camStore.setState({ machineChoiceRequired: false, activeModal: null })
    window.__camStore.getState().setShadingMode('shaded-edges')
    window.__camStore.getState().patchGeometry('p7-part', { hidden: true })
    const { enterWorkspace } = await import('/src/ui2/shell/workspaces.ts')
    enterWorkspace('setup')
    const { openSetupStock } = await import('/src/ui2/setup/openSetupStock.ts'); openSetupStock('p7-setup')
  }, project)
  await page.getByTestId('setup-stock-shape').waitFor({ timeout: 30_000 })
  const fit = async () => page.evaluate(() => {
    const vp = window.__cncViewport
    vp.setCameraView('iso'); vp.setAxesVisible(false); vp.setGridVisible(false)
    vp.fitProgramPointsPreservingView([{ x: -16, y: -16, z: 0 }, { x: 16, y: 16, z: 12 }])
  })
  const shot = name => capture(name, { provenance: live => live.evaluate(() => {
    const s = window.__camStore.getState()
    return s.project.id === 'p7-10-capture' && !!window.__cncViewport && !!document.querySelector('[data-testid=ui2-tab-setup]')
  }) })
  await fit(); await page.waitForTimeout(500)
  await shot('box-control.png')
  const liveVolume = () => page.evaluate(async () => {
    const { useExportCenter } = await import('/src/lib/exportCenter/index.ts')
    const { getSimSnapshot } = await import('/src/components/simulation/simController.ts')
    const clock = getSimSnapshot(), sync = document.querySelector('[data-stock-sync]')?.dataset.stockSync
    const sim = useExportCenter.getState().simulationStock
    if (!sim) throw Error('Application has not published simulation stock')
    if ('heights' in sim) return { engine: 'heightmap', positionMs: clock.positionMs, sync, volumeMm3: [...sim.heights].reduce((sum, z) => sum + (z - sim.stockBot) * sim.cellSize ** 2, 0) }
    return { engine: 'voxel', positionMs: clock.positionMs, sync, volumeMm3: [...sim.field.data].filter(v => v > 0).length * sim.field.dims.voxelSize ** 3 }
  })
  const waitExact = (engine, end = false) => page.waitForFunction(async ({ engine, end }) => {
    const { useExportCenter } = await import('/src/lib/exportCenter/index.ts')
    const { getSimSnapshot } = await import('/src/components/simulation/simController.ts')
    const sim = useExportCenter.getState().simulationStock, clock = getSimSnapshot()
    const panel = document.querySelector('[data-stock-sync]')
    return sim && (engine === 'voxel' ? 'field' in sim : 'heights' in sim)
      && panel?.dataset.stockSync === 'exact' && Number(panel.dataset.stockMs) === Math.round(clock.positionMs)
      && clock.positionMs === (end ? clock.totalMs : 0)
  }, { engine, end }, { timeout: 120_000 })
  const rewind = () => page.evaluate(async () => (await import('/src/components/simulation/simController.ts')).simActions().rewind())
  const skipEnd = () => page.evaluate(async () => (await import('/src/components/simulation/simController.ts')).simActions().skipEnd())
  const results = []
  for (const kind of ['cylinder', 'tube', 'mesh']) {
    await page.evaluate(async () => {
      window.__camStore.getState().setStockSimEnabled(false)
      window.__camStore.getState().setShadingMode('shaded-edges')
      window.__camStore.getState().patchGeometry('p7-part', { hidden: true })
      const { enterWorkspace } = await import('/src/ui2/shell/workspaces.ts'); enterWorkspace('setup')
      const { openSetupStock } = await import('/src/ui2/setup/openSetupStock.ts'); openSetupStock('p7-setup')
    })
    await page.getByTestId('setup-stock-shape').locator('select').selectOption(kind)
    if (kind === 'cylinder') {
      const height = page.getByTestId('setup-stock-size-z').getByRole('textbox')
      await height.fill('10.1'); await height.press('Tab')
      await page.waitForFunction(() => window.__camStore.getState().project.sceneStock.fixedStocks.find(s => s.id === 'p7-stock').depth === 10.1)
    }
    if (kind === 'mesh') {
      await page.getByTestId('setup-stock-model').locator('select').selectOption('p7-source')
      await page.waitForFunction(() => window.__camStore.getState().project.sceneStock.fixedStocks.find(s => s.id === 'p7-stock')?.shape?.kind === 'mesh')
    }
    // A paused simulation from the preceding blank can replace the Setup stock.
    // Fence on the visible production mesh, not just the selected store value.
    await page.waitForTimeout(500)
    writeFileSync(path.join(scratch, `setup-draw-${kind}.json`), JSON.stringify(await page.evaluate(() => {
      const vp = window.__cncViewport
      return { stockVisible: vp.stockGroup.visible, stockSimVisible: vp.stockSimGroup?.visible, voxelVisible: vp.voxelSimGroup?.visible,
        parts: [...vp.partGroups].map(([id, g]) => ({ id, visible: g.visible })),
        stock: [...vp.fixedStockBoxes].map(([id, g]) => ({ id, visible: g.visible, children: g.children.map(o => ({ type: o.type, visible: o.visible, edge: o.userData.isDisplayEdge, geometry: o.geometry?.type })) })) }
    }), null, 2))
    await page.waitForFunction(kind => {
      const vp = window.__cncViewport
      const mesh = vp.fixedStockBoxes.get('p7-stock')?.children.find(child => child.isMesh && !child.userData.isDisplayEdge)
      const edge = vp.fixedStockBoxes.get('p7-stock')?.children.find(child => child.userData.isDisplayEdge)
      const shape = window.__camStore.getState().project.sceneStock.fixedStocks.find(s => s.id === 'p7-stock')?.shape
      if (!vp.stockGroup.visible || !mesh || !edge?.visible || vp.stockSimGroup?.visible || vp.voxelSimGroup?.visible || vp.bodyMeshForGroup(vp.partGroups.get('p7-part'))?.visible) return false
      return kind === 'mesh'
        ? shape?.kind === 'mesh' && mesh.geometry.type === 'BufferGeometry' && mesh.geometry.attributes.position.count === shape.positions.length / 3
        : mesh.geometry.type === (kind === 'tube' ? 'ExtrudeGeometry' : 'CylinderGeometry')
    }, kind, { timeout: 30_000 })
    const setupRenderProof = await page.evaluate(() => {
      const vp = window.__cncViewport
      const mesh = vp.fixedStockBoxes.get('p7-stock').children.find(child => child.isMesh && !child.userData.isDisplayEdge)
      return { stockVisible: vp.stockGroup.visible, geometryType: mesh.geometry.type, vertices: mesh.geometry.attributes.position.count,
        edgeVisible: vp.fixedStockBoxes.get('p7-stock').children.find(child => child.userData.isDisplayEdge).visible,
        targetVisible: vp.bodyMeshForGroup(vp.partGroups.get('p7-part'))?.visible ?? false }
    })
    await fit(); await page.waitForTimeout(400)
    await shot(`${kind}-setup.png`)
    await page.evaluate(() => window.__camStore.getState().patchGeometry('p7-part', { hidden: false }))
    const proof = await page.evaluate(async () => {
      const s = window.__camStore.getState()
      await s.computeOperationToolpath('p7-setup', 'p7-rough')
      const op = window.__camStore.getState().project.setups.find(s => s.id === 'p7-setup').operations[0]
      const { sampleArcMovesForLinearConsumers } = await import('/src/lib/cam/toolpathArcSampling.ts')
      const points = sampleArcMovesForLinearConsumers(op.toolpathMoves ?? [])
      const cuts = points.filter(m => m.role === 'cut' || m.role === 'wall_follow' || m.role === 'finish')
      const maxCutRadius = Math.max(...cuts.map(p => Math.hypot(p.x, p.y)))
      const minCutRadius = Math.min(...cuts.map(p => Math.hypot(p.x, p.y)))
      return { status: op.status, error: op.errorMessage, moves: op.toolpathMoves?.length, maxCutRadius, minCutRadius, sampledCutPoints: cuts.length, diagnostics: op.diagnostics, path: op.toolpathMoves }
    })
    writeFileSync(path.join(scratch, `${kind}-path.json`), JSON.stringify(proof))
    assert.equal(proof.status, 'ready', JSON.stringify(proof))
    if (kind !== 'mesh') assert.ok(proof.maxCutRadius <= 11.5, `Feed outside blank: ${proof.maxCutRadius}`)
    await page.evaluate(async () => {
      const s = window.__camStore.getState()
      s.setStockSimEnabled(true); s.setStockSimResolution(0.25); s.setSimHideToolpath(true); s.setShadingMode('shaded-no-edges')
      window.__camStore.setState(st => ({ appSettings: { ...st.appSettings, simulationEngine: 'heightmap' } }))
      const { enterWorkspace } = await import('/src/ui2/shell/workspaces.ts'); enterWorkspace('simulate')
    })
    await page.waitForFunction(() => !!window.__cncViewport.stockSimSurfaceMesh)
    await rewind(); await waitExact('heightmap')
    await fit(); await page.keyboard.press('Escape'); await page.mouse.move(720, 145); await page.waitForTimeout(800)
    const renderProof = await page.evaluate(() => {
      const vp = window.__cncViewport, layout = vp.stockSimLayout
      const meshes = []
      vp.stockSimGroup.traverse(o => {
        if (!o.isMesh || !o.geometry.index || !o.geometry.attributes.position) return
        const p = o.geometry.attributes.position.array, ids = o.geometry.index.array
        let outsideBottom = 0
        for (let t = 0; t < ids.length; t += 3) {
          const a = ids[t] * 3, b = ids[t + 1] * 3, c = ids[t + 2] * 3
          if (p[a + 2] !== 0 || p[b + 2] !== 0 || p[c + 2] !== 0) continue
          const area = Math.abs((p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[b + 1] - p[a + 1]) * (p[c] - p[a]))
          if (area > 1e-12 && Math.hypot((p[a] + p[b] + p[c]) / 3, (p[a + 1] + p[b + 1] + p[c + 1]) / 3) > 10.5) outsideBottom++
        }
        meshes.push({ vertices: p.length / 3, triangles: ids.length / 3, outsideBottom })
      })
      return { bottomZ: layout.bottomZ, volumeBottomZ: vp.stockDetailVolume?.min.z, volumeKind: vp.stockDetailVolume?.shape.kind, topCorner: Array.from(layout.topIndices.slice(0, 6)), bottomQuads: layout.wallQuadCount - layout.walls.length - layout.sides.length, meshes }
    })
    assert.equal(renderProof.bottomZ, renderProof.volumeBottomZ)
    await shot(`${kind}-simulation.png`)
    const before = await liveVolume()
    await skipEnd(); await waitExact('heightmap', true)
    const after = await liveVolume()
    assert.equal(after.sync, 'exact')
    await page.evaluate(() => window.__camStore.getState().setSimulationEngine('voxel'))
    await page.waitForFunction(() => !!window.__cncViewport.voxelSimTexture)
    await rewind(); await waitExact('voxel')
    const voxel = await liveVolume()
    assert.equal(voxel.sync, 'exact')
    const analyticVolume = kind === 'mesh' ? 3000 : Math.PI * (kind === 'tube' ? 75 : 100) * 10.1
    assert.ok(Math.abs(voxel.volumeMm3 - analyticVolume) / analyticVolume < 0.02, JSON.stringify(voxel))
    const { path: moves, ...smallProof } = proof
    results.push({ kind, before, after, removedMm3: before.volumeMm3 - after.volumeMm3, voxel, setupRenderProof, renderProof, ...smallProof })
  }
  return results
})
