// LATER-40: a sphere (with a cylinder and a block beside it) in the Design view's Wireframe style, from several
// camera angles, orthographic and perspective. Pictures at 1680x979, DPR 1.
// Usage: node tools/capture/later40-silhouette.mjs [port] [--explore]   (CAPTURE_OUT=<dir> to write elsewhere)
import path from 'node:path'
import { writeFileSync } from 'node:fs'
import { runCaptureHarness } from './lib/harness.mjs'

const args = process.argv.slice(2)
const port = Number(args.find(a => /^\d+$/.test(a)) ?? 5197)
const EXPLORE = args.includes('--explore')
const outDir = path.resolve(process.env.CAPTURE_OUT || '.test-scratch/src/tests/evidence/later40-silhouette')

await runCaptureHarness({
  port, outDir, resultName: 'facts.json', viewport: { width: 1680, height: 979 }, timeoutMs: 600000,
}, async ({ page, capture }) => {
  page.setDefaultTimeout(90000)
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
    const s = window.__camStore.getState()
    const id = s.addModelItem()
    s.renameModelItem(id, 'Sphere in wireframe')
    await s.openModelItem(id)
  })
  await page.waitForFunction(() => !!window.__solidsWorkbenchHooks?.client)
  await page.evaluate(async () => {
    const h = window.__solidsWorkbenchHooks
    // The Form sphere starter (40 mm, on the XY plane at the origin), as the Form tool makes it.
    const { makeFormFeaturePayload } = await import('/src/form/formBody.ts')
    const { sphereCage } = await import('/src/form/starters.ts')
    h.dag.insertNode({ id: 'F1', kind: 'feature', consumes: [], refs: [], payload: makeFormFeaturePayload('Sphere', sphereCage()) })
    // Cylinder beside it: a circle extruded up.
    const xy = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }
    const disc = { sketchId: 'SK2', plane: xy, loops: [[{ kind: 'arc', c: [55, 0], r: 12, a0: 0, a1: Math.PI * 2, ccw: true, srcId: 'SK2-c' }]] }
    h.dag.insertNode({ id: 'SK2', kind: 'sketch', consumes: [], refs: [], payload: { name: 'Cylinder sketch', plane: 'xy', width: 24, height: 24, offset: 0, regions: [disc] } })
    h.dag.insertNode({ id: 'F2', kind: 'feature', consumes: ['SK2'], refs: [], payload: { opType: 'extrude', sketchId: 'SK2', distance: 30, direction: 'up', endCondition: 'blind', boolMode: 'newBody', name: 'Cylinder' } })
    // A plain block: its edges must look exactly as before.
    const pts = [[-75, -15], [-40, -15], [-40, 15], [-75, 15]]
    const box = { sketchId: 'SK3', plane: xy, loops: [pts.map((a, i) => ({ kind: 'line', a, b: pts[(i + 1) % 4], srcId: `SK3-e${i}` }))] }
    h.dag.insertNode({ id: 'SK3', kind: 'sketch', consumes: [], refs: [], payload: { name: 'Block sketch', plane: 'xy', width: 35, height: 30, offset: 0, regions: [box] } })
    h.dag.insertNode({ id: 'F3', kind: 'feature', consumes: ['SK3'], refs: [], payload: { opType: 'extrude', sketchId: 'SK3', distance: 20, direction: 'up', endCondition: 'blind', boolMode: 'newBody', name: 'Block' } })
    const pass = await h.fullResync(['F1', 'SK2', 'F2', 'SK3', 'F3'])
    window.__later40Pass = JSON.stringify(pass, (k, v) => (v instanceof Map ? Object.fromEntries(v) : v)).slice(0, 3000)
    const { modelPort } = await import('/src/ui2/model/modelPort.ts')
    for (const sk of ['SK2', 'SK3']) modelPort().actions.toggleHidden?.(sk)
  })
  try {
    await page.waitForFunction(() => ['F1', 'F2', 'F3'].every(f => window.__solidsWorkbenchHooks.getBodyPresentationVisible(f) === true), null, { timeout: 30000 })
  } catch (e) {
    const why = await page.evaluate(() => ({ pass: window.__later40Pass, vis: ['F1', 'F2', 'F3'].map(f => window.__solidsWorkbenchHooks.getBodyPresentationVisible(f)) }))
    throw new Error(`bodies not shown: ${JSON.stringify(why)}`)
  }
  await page.getByTestId('ui2-vtool-model-iso').click()
  await page.getByTestId('ui2-vtool-model-fit').click()
  if (EXPLORE) {
    await page.waitForTimeout(3000)
    await capture('explore.png', { provenance: async () => true })
    const ids = await page.evaluate(() => [...document.querySelectorAll('[data-testid]')].filter(e => e.offsetParent !== null).map(e => `${e.dataset.testid} | ${(e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 40)}`))
    writeFileSync(path.join(outDir, 'testids.txt'), ids.join('\n'))
    return { ids: ids.length }
  }

  const setUp = async ({ mode, projection }) => page.evaluate(async ({ mode, projection }) => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setWorkbenchCameraProjection(projection)
    const { modelPort } = await import('/src/ui2/model/modelPort.ts')
    modelPort().actions.setDisplay?.({ mode })
  }, { mode, projection })

  // The camera looks at the sphere's middle (0, 0, 20) from `dir`, as far as Fit put it.
  const look = async dir => page.evaluate(async dir => {
    const probe = window.__geo23MatrixProbe
    const pose = probe.getCameraPose()
    const t = { x: 0, y: 0, z: 20 }
    const dist = Math.hypot(pose.position.x - pose.target.x, pose.position.y - pose.target.y, pose.position.z - pose.target.z)
    const l = Math.hypot(...dir)
    probe.setCameraPose({ position: { x: t.x + dir[0] / l * dist, y: t.y + dir[1] / l * dist, z: t.z + dir[2] / l * dist }, target: t })
    probe.requestRender()
  }, dir)

  // How much of the sphere's true outline (the rim seen from this camera) is drawn: 360 points on that
  // rim, each projected to the screen; a point counts when a wireframe-colored pixel lies within 4 px.
  const rimCoverage = async () => {
    const png = (await page.screenshot()).toString('base64')
    return page.evaluate(async png => {
      const probe = window.__geo23MatrixProbe
      const pose = probe.getCameraPose()
      const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
      const persp = useUiPrefs.getState().workbenchCameraProjection === 'perspective'
      const body = window.__solidsWorkbenchHooks.getBodyPresentationIdentity('F1').geometry
      body.computeBoundingBox()
      const bb = body.boundingBox
      // The Form sphere is a subdivision surface: its true size is a little inside the 40 mm cage.
      const C = [(bb.min.x + bb.max.x) / 2, (bb.min.y + bb.max.y) / 2, (bb.min.z + bb.max.z) / 2]
      const R = ((bb.max.x - bb.min.x) + (bb.max.y - bb.min.y) + (bb.max.z - bb.min.z)) / 6
      const E = [pose.position.x, pose.position.y, pose.position.z]
      const toEye = [E[0] - C[0], E[1] - C[1], E[2] - C[2]]
      const d = Math.hypot(...toEye)
      const u = toEye.map(v => v / d)
      const off = persp ? R * R / d : 0
      const r = persp ? R * Math.sqrt(1 - (R / d) ** 2) : R
      const any = Math.abs(u[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]
      const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
      let e1 = cross(u, any); const l1 = Math.hypot(...e1); e1 = e1.map(v => v / l1)
      const e2 = cross(u, e1)
      const img = new Image()
      img.src = `data:image/png;base64,${png}`
      await img.decode()
      const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height
      const g = cv.getContext('2d'); g.drawImage(img, 0, 0)
      const px = g.getImageData(0, 0, cv.width, cv.height).data
      const canvasRect = [...document.querySelectorAll('canvas')].map(c => c.getBoundingClientRect()).sort((a, b) => b.width * b.height - a.width * a.height)[0]
      const edge = [0x8f, 0xa3, 0xb2]
      const near = (x, y) => {
        for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
          const i = ((Math.round(y) + dy) * cv.width + Math.round(x) + dx) * 4
          if (Math.abs(px[i] - edge[0]) + Math.abs(px[i + 1] - edge[1]) + Math.abs(px[i + 2] - edge[2]) < 70) return true
        }
        return false
      }
      let hit = 0, n = 360
      for (let k = 0; k < n; k++) {
        const a = k / n * 2 * Math.PI
        const P = [0, 1, 2].map(i => C[i] + u[i] * off + r * (Math.cos(a) * e1[i] + Math.sin(a) * e2[i]))
        const s = probe.projectToCanvas({ x: P[0], y: P[1], z: P[2] })
        if (s && near(canvasRect.left + s.x, canvasRect.top + s.y)) hit++
      }
      return { pct: Math.round(hit / n * 1000) / 10, sphere: { centre: C.map(v => +v.toFixed(2)), radius: +R.toFixed(2) } }
    }, png)
  }

  const VIEWS = process.env.LATER40_ONLY ? [['iso', [1, -1, 1]]] : [
    ['iso', [1, -1, 1]],
    ['front', [0, -1, 0]],
    ['top', [0, 0, 1]],
    ['turned-low', [0.8, -0.5, 0.25]],
    ['turned-high', [-0.4, -0.7, 0.9]],
  ]
  const facts = { rimCoveragePct: {}, frameMs: {} }
  for (const projection of process.env.LATER40_ONLY ? ['orthographic'] : ['orthographic', 'perspective']) {
    await setUp({ mode: 'unshaded', projection })
    await page.getByTestId('ui2-vtool-model-fit').click()
    // closer than Fit: the three bodies fill the middle of the view
    await look([1, -1, 1])
    await page.waitForTimeout(500)
    const mid = await page.evaluate(() => {
      const r = [...document.querySelectorAll('canvas')].map(c => c.getBoundingClientRect()).sort((a, b) => b.width * b.height - a.width * a.height)[0]
      const s = window.__geo23MatrixProbe.projectToCanvas({ x: 0, y: 0, z: 20 })
      return { x: r.left + s.x, y: r.top + s.y }
    })
    await page.mouse.move(mid.x, mid.y)
    for (let k = 0; k < 4; k++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(150) }
    for (const [name, dir] of VIEWS) {
      await look(dir)
      await page.mouse.move(1670, 600)
      await page.waitForTimeout(1500)
      const file = `wireframe-${projection}-${name}-1680x979.png`
      await capture(file, { provenance: async () => page.evaluate(() => !!window.__geo23MatrixProbe) })
      facts.rimCoveragePct[`${projection}-${name}`] = await rimCoverage()
    }
  }
  // Shaded with edges must look exactly as before (the outline is for the edges-only style).
  await setUp({ mode: 'shaded-edges', projection: 'orthographic' })
  await look([1, -1, 1])
  await page.waitForTimeout(1500)
  await capture('shaded-edges-orthographic-iso-1680x979.png', { provenance: async () => page.evaluate(() => !!window.__geo23MatrixProbe) })

  // Cost: frames drawn per second while the camera turns, wireframe, (SwiftShader here: relative only).
  await setUp({ mode: 'unshaded', projection: 'perspective' })
  facts.orbit = await page.evaluate(async () => {
    const probe = window.__geo23MatrixProbe
    const h = window.__solidsWorkbenchHooks
    const silhouettes = ['F1', 'F2', 'F3'].flatMap(f => h.getBodyPresentationIdentity(f).edgeLines?.children ?? [])
    const triangles = ['F1', 'F2', 'F3'].map(f => (h.getBodyPresentationIdentity(f).geometry?.index?.count ?? 0) / 3)
    const turn = async () => {
      const t0 = performance.now(); const f0 = probe.frameCount()
      for (let k = 0; k < 60; k++) {
        const a = k / 60 * 2 * Math.PI
        probe.setCameraPose({ position: { x: 150 * Math.cos(a), y: 150 * Math.sin(a), z: 90 }, target: { x: 0, y: 0, z: 20 } })
        probe.requestRender()
        await new Promise(r => requestAnimationFrame(() => r()))
      }
      return { ms: Math.round(performance.now() - t0), frames: probe.frameCount() - f0 }
    }
    const withOutline = await turn()
    for (const s of silhouettes) s.visible = false
    const without = await turn()
    for (const s of silhouettes) s.visible = true
    return {
      bodyTriangles: triangles,
      outlineInstances: ['F1', 'F2', 'F3'].map(f => (h.getBodyPresentationIdentity(f).edgeLines?.children ?? []).map(c => c.geometry.instanceCount)),
      withOutline, without,
    }
  })
  return facts
})
