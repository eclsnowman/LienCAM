// Shared live New UI fixture for the sketch appearance studies.
import assert from 'node:assert/strict'

export async function prepareSketchClarityScene(page) {
  page.setDefaultTimeout(60000)
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
    useUiPrefs.setState({ workbenchHiddenGenesisIds: ['origin', 'datum:XY', 'datum:XZ', 'datum:YZ', 'axis:X', 'axis:Y', 'axis:Z', 'floor:XY'] })
    window.__camStore.getState().addModelItem()
  })
  await page.waitForFunction(() => !!window.__solidsWorkbenchHooks?.client)
  // The shipped sample has no native model archive. Reconstruct the Part 1 visible in the
  // supplied pictures through the live document, native extrude and native chamfer executors.
  await page.evaluate(async () => {
    const h = window.__solidsWorkbenchHooks
    const plane = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }
    const pts = [[-15,-40], [50,-40], [50,-10], [30,-10], [30,40], [-15,40]]
    const loop = pts.slice(0,-1).map((a,i) => ({ kind: 'line', a, b: pts[i+1], srcId: `outline-${i}` }))
    loop.push({ kind: 'arc', c: [-15,0], r: 40, a0: Math.PI/2, a1: Math.PI*1.5, ccw: true, srcId: 'rounded-end' })
    h.dag.insertNode({ id: 'contrast-base', kind: 'sketch', consumes: ['datum:XY'], refs: [], payload: { name: 'Sketch on XY', plane: 'xy', width: 105, height: 80, offset: 0, regions: [{ sketchId: 'contrast-base', plane, loops: [loop] }] } })
    h.dag.insertNode({ id: 'contrast-extrude', kind: 'feature', consumes: ['contrast-base'], refs: [], payload: { opType: 'extrude', sketchId: 'contrast-base', distance: 28, direction: 'up', endCondition: 'blind', boolMode: 'newBody', name: 'Extrude F1' } })
    await h.fullResync(['contrast-base', 'contrast-extrude'])
    const edges = h.getBodyEdgeIds('contrast-extrude').filter(e => e.includes('capStart') || e.includes('capEnd'))
    h.dag.insertNode({ id: 'contrast-chamfer', kind: 'feature', consumes: ['contrast-extrude'], refs: [], payload: { opType: 'chamfer', ownerId: 'contrast-extrude', edges, distance: 1.7, name: 'Chamfer F2' } })
    await h.fullResync(['contrast-chamfer'])
    const { modelPort } = await import('/src/ui2/model/modelPort.ts')
    modelPort().actions.toggleHidden('contrast-base')
    if (h.scheduler.statusOf('contrast-chamfer') !== 'ok') throw Error('Native chamfer did not build')
  })
  await page.getByTestId('ui2-vtool-model-iso').click()
  await page.getByTestId('ui2-vtool-model-fit').click()
  await page.waitForTimeout(500)
  const clientPoint = async world => page.evaluate(world => {
    const at = window.__solidsWorkbenchHooks.projectToCanvas(world)
    const r = document.querySelector('[data-testid="solids-workbench-canvas"]').getBoundingClientRect()
    return { x: r.x + at.x, y: r.y + at.y }
  }, world)
  const side = await clientPoint({ x: 50, y: -25, z: 14 })
  await page.getByTestId('ui2-ribbon-newSketch').click()
  await page.mouse.click(side.x, side.y)
  await page.waitForFunction(() => window.__sketchSessionStore?.getState().active)
  const frame = await page.evaluate(() => window.__sketchSessionStore.getState().frame)
  assert.ok(frame.normal.x > 0.99, 'Sketch must be on the +X side face')
  // Centre, radius and diagonal reproduce the reference's circle-on-face arrangement.
  await page.evaluate(async () => {
    const { workbenchSketchDocumentPort: port } = await import('/src/components/model3d/workbench/workbenchSketchDocumentPort.ts')
    const s = window.__sketchSessionStore.getState()
    window.__contrastEntities = [
      { id: 'contrast-circle', kind: 'circle', center: { x: 0, y: 0 }, radius: 8.162, construction: false, layerId: s.sketch.currentLayerId },
      { id: 'contrast-line', kind: 'line', start: { x: -12, y: -11 }, end: { x: 12, y: 11 }, construction: false, layerId: s.sketch.currentLayerId },
    ]
    port.beginStep(); port.append({ entities: window.__contrastEntities, constraints: [] }, [], { clearSelection: true })
  })
  // Same ISO camera as the previous study; only the look and body colour vary.
  await page.evaluate(async () => {
    const { modelPort } = await import('/src/ui2/model/modelPort.ts')
    const a = modelPort().actions
    a.setCameraView('iso'); a.fitView()
    const c = a.cameraState()
    const distance = Math.hypot(...['x','y','z'].map(k => c.position[k]-c.target[k]))
    const direction = {x:1,y:-.55,z:.62}, d = Math.hypot(1,.55,.62)
    for (const k of ['x','y','z']) c.position[k] = c.target[k]+direction[k]*distance/d/1.35
    if (c.projection === 'orthographic') c.zoom *= 1.35
    a.setCameraState(c)
  })
  await page.waitForTimeout(600)
  return clientPoint
}

export async function setSketchClarityPhase(page, phase, clientPoint) {
  await page.evaluate(async phase => {
    const { armTool } = await import('/src/lib/sketch/sketcher/toolController.ts')
    const { sketcherToolStore } = await import('/src/lib/sketch/sketcher/toolStore.ts')
    const { workbenchSketchDocumentPort: port } = await import('/src/components/model3d/workbench/workbenchSketchDocumentPort.ts')
    armTool('circle-center')
    const s = window.__sketchSessionStore.getState().sketch
    port.beginStep(); port.replace({ entities: [...s.entities.filter(e => !e.id.startsWith('contrast-')), ...window.__contrastEntities.filter(e => phase === 'finished' || e.kind !== 'circle')], constraints: s.constraints, dimensions: [] }, { clearSelection: true })
    sketcherToolStore.setState({ snapGrid: false, snapEntity: false, snapInference: false })
  }, phase)
  await page.waitForTimeout(300)
  if (phase === 'step2') {
    const center = await clientPoint({x:50,y:-25,z:14})
    await page.mouse.click(center.x,center.y)
    const rim = await clientPoint({x:50,y:-25+5.1,z:14+6.371})
    await page.mouse.move(rim.x,rim.y)
    await page.waitForFunction(() => document.body.innerText.includes('Step 2 of 2'))
  } else await page.mouse.move(1480,780)
  await page.waitForTimeout(300)
}
