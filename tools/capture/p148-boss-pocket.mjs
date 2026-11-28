// P1-48: in-app Top + iso + zoom of the boss Pocket with Minimize Z travel OFF.
// Usage: node tools/capture/p148-boss-pocket.mjs <main|head> ; env P148_ROOT = repo to serve (main checkout for "main").
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'
const tag = process.argv[2]
const project = readFileSync(path.resolve('src/tests/evidence/link-holes/boss.camproject'), 'utf8')
const outDir = path.resolve('src/tests/evidence/p1-48-boss-pocket')
mkdirSync(outDir, { recursive: true })
const provenance = async live => live.evaluate(() => innerWidth === 1680 && innerHeight === 979 && devicePixelRatio === 1 && !!window.__cncViewport)
await runCaptureHarness({ port: tag === 'main' ? 5201 : 5202, outDir, viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1,
  repoRoot: process.env.P148_ROOT ?? process.cwd(), resultName: `${tag}-result.json`, timeoutMs: 300000 }, async ({ page, capture }) => {
  const stats = await page.evaluate(async json => {
    const input = JSON.parse(json)
    for (const op of input.setups[0].operations) op.heights.minimizeZTravel = false
    const s = window.__camStore.getState()
    await s.loadProjectFromFile(JSON.stringify(input))
    window.__camStore.setState({ machineChoiceRequired: false, activeModal: null })
    const setup = window.__camStore.getState().project.setups[0]
    const pocket = setup.operations.find(o => o.type === 'pocket_2d')
    await window.__camStore.getState().computeOperationToolpath(setup.id, pocket.id)
    const st = window.__camStore.getState()
    const op = st.project.setups[0].operations.find(o => o.id === pocket.id)
    if (op.status !== 'ready') throw new Error(op.errorMessage)
    const m = op.toolpathMoves, z0 = st.project.setups[0].wcs.origin.z
    const rapid = st.project.machine.rapidRate || 3000
    let sec = 0
    for (let i = 1; i < m.length; i++) {
      const d = Math.hypot(m[i].x - m[i-1].x, m[i].y - m[i-1].y, m[i].z - m[i-1].z)
      sec += d / ((m[i].type === 'rapid' ? rapid : (m[i].feed || rapid)) / 60)
    }
    const lifts = m.filter((p, i) => i > 0 && p.type === 'rapid' && p.x === m[i-1].x && p.y === m[i-1].y && p.z > m[i-1].z + .5)
    const air = m.filter(p => p.role === 'fast_traverse' && p.type !== 'rapid')
    const retractRapids = m.filter(p => p.type === 'rapid' && p.z - z0 > 12).length, rapids = m.filter(p => p.type === 'rapid').length, rapidZ = [...new Set(m.filter(p => p.type === 'rapid').map(p => +(p.z - z0).toFixed(2)))].sort((a, b) => a - b)
    st.setActiveOperation(pocket.id)
    const rapidList = m.flatMap((p, i) => p.type === 'rapid' ? [[i, +p.x.toFixed(1), +p.y.toFixed(1), +(p.z - z0).toFixed(1)]] : [])
    return { rapidList, retractRapids, rapids, rapidZ, moves: m.length, lifts: lifts.length, liftToZ: lifts.map(p => +(p.z - z0).toFixed(2)),
      airMiddleZ: [...new Set(air.map(p => +(p.z - z0).toFixed(2)))], estCycleSec: +sec.toFixed(1), z0 }
  }, project)
  await page.getByRole('button', { name: 'Use this machine' }).click({ timeout: 3000 }).catch(() => {})
  await page.getByTestId('ui2-tab-toolpath').click()
  await page.waitForTimeout(4000)
  await page.getByRole('button', { name: 'Close', exact: true }).click().catch(() => {})
  await page.evaluate(() => window.__cncViewport.fitToolpath?.())
  await page.evaluate(() => window.__cncViewport.setCameraView('top'))
  await page.waitForTimeout(1500)
  await capture(`${tag}-top.png`, { provenance })
  await page.evaluate(() => window.__cncViewport.setCameraView('iso'))
  await page.waitForTimeout(1500)
  await capture(`${tag}-iso.png`, { provenance })
  const pose = await page.evaluate(z0 => {
    const v = window.__cncViewport
    v.setCameraView('iso')
    const t = v.controls.target
    const dx = 11.7 - t.x, dy = 11.1 - t.y
    v.camera.position.x += dx; v.camera.position.y += dy; t.x += dx; t.y += dy; v.camera.position.z += 9 - t.z; t.z = 9
    v.camera.zoom *= 3; v.camera.updateProjectionMatrix(); v.controls.update()
    return { target: [t.x, t.y, t.z], zoom: v.camera.zoom }
  }, stats.z0)
  await page.waitForTimeout(1500)
  await capture(`${tag}-zoom.png`, { provenance })
  writeFileSync(path.join(outDir, `${tag}-stats.json`), JSON.stringify({ tag, ...stats, pose }, null, 2) + '\n')
  console.log(tag, JSON.stringify({ ...stats, pose }))
})
