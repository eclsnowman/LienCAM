// LATER-12 / #2510: built New UI, hardware WebGL, matched stock pictures and playback.
// npm run build first, then node tools/capture/later-12.mjs <repo-root> <before|after>.
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { withBuildServer } from './lib/scene-runner.mjs'
import { dismissMachineModal } from './lib/harness.mjs'
import * as ui from './lib/newui.mjs'

const root = path.resolve(process.argv[2] || '.')
const tag = process.argv[3]
if (!['before', 'after'].includes(tag)) throw new Error('Expected before or after')
const out = path.resolve('docs/cards/later-12')
const scratch = path.resolve('.test-scratch/later-12')
const heightmapOnly = process.argv.includes('--heightmap-only')
mkdirSync(out, { recursive: true })
mkdirSync(scratch, { recursive: true })
const facts = {
  source: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  host: execFileSync('uname', ['-sm'], { encoding: 'utf8' }).trim(),
  viewport: { width: 1680, height: 979, deviceScaleFactor: 1 },
  args: ['--enable-gpu', '--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'],
  samples: [], errors: [],
}
const save = () => writeFileSync(path.join(scratch, `${tag}-results.json`), JSON.stringify(facts, null, 2) + '\n')
if (heightmapOnly) {
  const previous = JSON.parse(readFileSync(path.join(scratch, `${tag}-results.json`), 'utf8'))
  if (previous.source !== facts.source) throw new Error('Cannot retain captures from a different source')
  facts.samples = previous.samples.map(s => ({ ...s, engines: s.engines.filter(e => e.engine === 'voxel') }))
}

function renderState() {
  const vp = window.__cncViewport
  const gl = vp.renderer.getContext()
  const ext = gl.getExtension('WEBGL_debug_renderer_info')
  const bodies = []
  vp.scene.traverse(o => {
    if (!o.userData.liencamStockRemovalBody) return
    for (let p = o; p; p = p.parent) if (!p.visible) return
    bodies.push(o.userData.liencamStockRemovalBody)
  })
  return {
    gpu: gl.getParameter(ext.UNMASKED_RENDERER_WEBGL), bodies,
    camera: { position: vp.camera.position.toArray(), quaternion: vp.camera.quaternion.toArray(), zoom: vp.camera.zoom },
    detail: !!vp.stockDetailGroup,
  }
}

await withBuildServer(path.join(root, 'dist'), async baseUrl => {
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || '/usr/bin/google-chrome', headless: true, args: facts.args })
  facts.browser = browser.version()
  let activePage
  try {
    for (const sample of [
      { id: 'fixture', name: 'Fixture Plate', setup: 0 },
      { id: 'x', name: 'Full Suite', setup: 1 },
    ]) {
      const context = await browser.newContext({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
      const page = await context.newPage()
      activePage = page
      page.setDefaultTimeout(120_000)
      page.on('pageerror', e => { facts.errors.push({ sample: sample.id, text: e.stack }); save() })
      page.on('console', m => { if (m.type() === 'error') { facts.errors.push({ sample: sample.id, text: m.text() }); save() } })
      console.log(tag, sample.id, 'open sample')
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' })
      console.log(tag, sample.id, 'document loaded')
      await ui.waitForShell(page)
      console.log(tag, sample.id, 'shell ready')
      await dismissMachineModal(page)
      console.log(tag, sample.id, 'select sample card')
      await page.getByTestId('ui2-start-examples').getByRole('button', { name: new RegExp(sample.name, 'i') }).click()
      await page.getByTestId('project-open-indicator').waitFor({ state: 'detached', timeout: 300_000 })
      await ui.waitFor(page, async () => (await ui.readAppState(page))?.project?.name?.toLowerCase().includes(sample.id === 'fixture' ? 'fixture' : 'full suite'), { timeout: 120_000, label: 'sample loaded' })
      console.log(tag, sample.id, 'sample loaded')
      await page.getByTestId('ui2-start-window').waitFor({ state: 'detached' })
      await dismissMachineModal(page)
      await ui.setLook(page, { theme: 'dark', scale: 1 })
      console.log(tag, sample.id, 'look set')
      await ui.enterTab(page, 'toolpath')
      const setup = await ui.selectSetup(page, sample.setup)
      await ui.enterSimulate(page)
      console.log(tag, sample.id, 'simulate ready')
      await ui.simShow(page, { stockRemoval: true, hideToolpath: true, display: 'stock', opacity: 1 })
      let entry = facts.samples.find(s => s.id === sample.id)
      if (!entry) { entry = { id: sample.id, setup: setup.name, setupId: setup.id, engines: [] }; facts.samples.push(entry) }
      for (const engine of heightmapOnly ? ['heightmap'] : ['voxel', 'heightmap']) {
        console.log(tag, sample.id, engine, 'select engine')
        await page.getByTestId('ui2-open-settings').click()
        const settings = page.getByTestId('settings2-window')
        await settings.getByRole('button', { name: 'Performance', exact: true }).click()
        await ui.input(page, 'settings2-sim-engine', 'select').selectOption(engine)
        await settings.getByRole('button', { name: 'Done', exact: true }).click()
        await settings.waitFor({ state: 'detached' })
        if (engine === 'heightmap') await page.getByTestId('ui2-vtool-toolpath').click()
        const record = { engine, captures: [], runs: [] }
        entry.engines.push(record)
        for (const [phase, fraction] of [['mid', .5], ['finished', 1]]) {
          console.log(tag, sample.id, engine, phase)
          if (fraction === 1) await page.getByTestId('sim-strip-end').click()
          else await ui.seek(page, fraction)
          // The slider spans drawn operation segments, including gaps; its numeric
          // value is not program time. Read the engine's settled time directly.
          await page.waitForFunction(finished => {
            const panel = document.querySelector('[data-sim-panel="simulation"]')
            const total = Number(document.querySelector('[data-testid="sim-strip-scrubber"]').max)
            const time = Number(panel?.getAttribute('data-stock-ms'))
            return panel?.getAttribute('data-stock-sync') === 'exact' && total > 0 &&
              (finished ? Math.abs(time - total) <= 1 : time > 0 && time < total)
          }, fraction === 1, { timeout: 300_000 })
          // The refined heightmap window starts after the camera has stopped.
          await page.waitForTimeout(1500)
          await page.waitForFunction(() => !window.__cncViewport.stockDetailTimer && !window.__cncViewport.stockDetailReplay?.worker, null, { timeout: 300_000 })
          if (engine === 'heightmap' && phase === 'mid') {
            // A full-stock view needs no refined window. Zoom through the normal
            // navigation until the app actually displays its refined cut surface.
            record.zoomSteps = 0
            while (!await page.evaluate(() => !!window.__cncViewport.stockDetailGroup) && record.zoomSteps < 10) {
              await page.mouse.move(810, 500)
              await page.mouse.wheel(0, -600)
              record.zoomSteps++
              await page.waitForTimeout(1500)
              await page.waitForFunction(() => !window.__cncViewport.stockDetailTimer && !window.__cncViewport.stockDetailReplay?.worker, null, { timeout: 300_000 })
            }
            if (!await page.evaluate(() => !!window.__cncViewport.stockDetailGroup)) {
              record.refinementBlocker = await page.evaluate(renderState)
              console.log('REFINEMENT INCOMPLETE', JSON.stringify(record.refinementBlocker))
              await page.mouse.wheel(0, 600 * record.zoomSteps)
              await page.waitForTimeout(1500)
              await page.waitForFunction(() => !window.__cncViewport.stockDetailTimer && !window.__cncViewport.stockDetailReplay?.worker, null, { timeout: 300_000 })
            }
          }
          const state = await page.evaluate(renderState)
          if (/swiftshader|llvmpipe|software/i.test(state.gpu)) throw new Error(`Hardware GPU required: ${state.gpu}`)
          if (state.bodies.length !== 1 || state.bodies[0] !== engine) throw new Error(`Wrong visible engine: ${JSON.stringify(state)}`)
          const file = `${tag}-${sample.id}-${engine}-${phase}.png`
          await page.mouse.move(4, 500)
          await page.screenshot({ path: path.join(out, file), scale: 'css' })
          record.captures.push({ file, ...state, stockMs: await page.locator('[data-sim-panel="simulation"]').getAttribute('data-stock-ms'), totalMs: await ui.scrubber(page).getAttribute('max') })
          save()
        }
        // Three 15-second windows, each from program start at 1x, on the same fixture.
        // RAF timestamps measure displayed frame cadence, including carve/upload work.
        if (sample.id === 'fixture') {
          await ui.playbackSpeed(page, 1)
          for (let run = 1; run <= 3; run++) {
            await page.getByTestId('sim-strip-start').click()
            await ui.waitFor(page, () => ui.simAt(page, { at: 0 }), { timeout: 300_000, label: 'rewound stock' })
            await page.waitForTimeout(1500)
            await page.evaluate(() => {
              const p = window.__later12 = { intervals: [], last: null, active: false }
              const tick = t => {
                if (p.active) {
                  if (p.last !== null) p.intervals.push(t - p.last)
                  p.last = t
                } else p.last = null
                p.raf = requestAnimationFrame(tick)
              }
              p.raf = requestAnimationFrame(tick)
            })
            await page.getByTestId('sim-strip-play').click()
            await ui.waitFor(page, async () => /pause/i.test(await page.getByTestId('sim-strip-play').getAttribute('aria-label')), { label: 'playback started' })
            await page.evaluate(() => { window.__later12.active = true })
            await page.waitForTimeout(15_000)
            const result = await page.evaluate(() => {
              const p = window.__later12
              p.active = false
              cancelAnimationFrame(p.raf)
              const ms = p.intervals.reduce((a, b) => a + b, 0)
              return { frames: p.intervals.length, elapsedMs: ms, meanFrameMs: ms / p.intervals.length, stockMs: document.querySelector('[data-sim-panel="simulation"]').getAttribute('data-stock-ms') }
            })
            await page.getByTestId('sim-strip-play').click()
            if (result.frames < 10) throw new Error('Too few playback frames')
            record.runs.push({ run, ...result })
            console.log(tag, engine, run, result)
            save()
          }
        }
      }
      await context.close()
    }
    if (facts.errors.length) throw new Error('Browser errors recorded; inspect results')
  } catch (error) {
    if (activePage && !activePage.isClosed()) {
      await activePage.screenshot({ path: path.join(scratch, `${tag}-blocked.png`) }).catch(() => {})
      console.error((await activePage.locator('body').innerText().catch(() => '')).slice(0, 8000))
    }
    throw error
  } finally { save(); await browser.close() }
})
