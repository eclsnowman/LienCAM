import { runEvidencePath } from '../lib/evidence-paths.mjs'
// Release stills, never test-evidence copies. Usage and build identity live in
// the runner so imports are also usable by the focused contract test.
import { isMain } from '../lib/is-main.mjs';
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runScenes, stampBuild, verifyBuild, withBuildServer } from './lib/scene-runner.mjs'
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, copyFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { runCaptureHarness, persistCaptureProvenance, captureProvenancedScreenshot, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'
import { readAppState } from '../examples/lib/drive.mjs'
import * as ui from './lib/newui.mjs'

// Walkthroughs use the same capture boundary as shoot.mjs. Keep their manifest
// separate: the release runner's S02..S16/SP contract remains unchanged.
export async function runWalkthroughScenes({ port = 2481, only, build, evidenceDir = '.test-scratch/src/tests/evidence/WO-2481' } = {}) {
  const manifest = JSON.parse(readFileSync('tools/capture/scenes.json', 'utf8'))
  const scenes = manifest.walkthroughScenes.filter(s => !only || only.includes(s.id))
  if (!scenes.length || only?.some(id => !scenes.some(s => s.id === id))) throw new Error('Unknown walkthrough scene')
  const output = resolve('docs/media/walkthroughs')
  const evidence = resolve(evidenceDir)
  mkdirSync(runEvidencePath(output), { recursive: true }); mkdirSync(runEvidencePath(evidence), { recursive: true })
  for (const s of scenes) for (const ext of ['png', 'json']) rmSync(runEvidencePath(resolve(output, `${s.id}.${ext}`)), { force: true })
  const readbackFile = resolve(evidence, 'scenes-readback.json')
  const readbacks = existsSync(readbackFile) ? JSON.parse(readFileSync(readbackFile, 'utf8')).filter(s => !scenes.some(next => next.id === s.id)) : []
  const wait = async (page, check, seconds = 60) => {
    for (let i = 0; i < seconds * 2; i++) {
      if (await check()) return
      await page.waitForTimeout(500)
    }
    throw new Error('Walkthrough state check timed out')
  }
  // One foreground Vite/Chromium lifetime. Projects are opened through the
  // project picker and Browse file option; each scene is checked before its picture.
  const capturePages = async ({ page }) => {
    // These published tutorials picture the shipping New UI (Classic was removed).
    await ui.waitForShell(page)
    page.setDefaultTimeout(30_000)
    page.on('pageerror', error => console.log('PAGE ERROR:', error.message))
    for (const scene of scenes) {
      try {
      console.log(`[${scene.id}] ${scene.name}`)
      await page.locator('#liencam-splash').waitFor({ state: 'hidden' })
      await ui.closeWindows(page)
      await ui.closeHomeWindow(page)
      await ui.setLook(page, { theme: 'dark', scale: 1 })
      console.log(`[${scene.id}] interface ready`)
      const project = JSON.parse(readFileSync(scene.project, 'utf8'))
      // File > Open of the shipped file: earlier scenes' Save prompt is discarded, recovered edits are not restored.
      await ui.openKit(page, resolve(scene.project), { projectId: project.id })
      console.log(`[${scene.id}] project opened`)
      const setup = project.setups[scene.setup || 0]
      if (['toolpath', 'simulate', 'post'].includes(scene.view)) {
        await ui.enterTab(page, 'toolpath')
        if (await page.getByTestId('sim-mode-toolpaths').getAttribute('aria-pressed') === 'false') await page.getByTestId('sim-mode-toolpaths').click()
        await ui.waitForToolpaths(page)
        await ui.selectSetup(page, scene.setup || 0)
        console.log(`[${scene.id}] paths ready, setup selected`)
      }
      let predicate
      switch (scene.view) {
        case 'form': {
          await ui.editModel(page)
          await ui.editFeature(page, { id: 'FRM1' })
          await page.getByTestId('form-palette').waitFor()
          const copies = page.getByRole('textbox', { name: 'Circular copies', exact: true })
          if (!await copies.isVisible()) await page.getByRole('button', { name: 'Circular', exact: true }).click()
          await copies.fill('4')
          await copies.press('Enter')
          predicate = async () => await page.getByTestId('form-palette').isVisible() &&
            await copies.inputValue() === '4' && /4 copies/.test(await page.getByTestId('form-palette').innerText())
          break
        }
        case 'setup-overview':
          await ui.enterTab(page, 'setup')
          await page.getByTestId(`browser-row-setup:${setup.id}`).click()
          predicate = async () => (await readAppState(page))?.project.activeSetupId === setup.id && await ui.tabActive(page, 'setup')
          break
        case 'second-side':
          await ui.enterTab(page, 'setup')
          await page.getByTestId('ui2-ribbon-newSetup').click()
          await ui.input(page, 'setup-second-side-of', 'select').selectOption(project.setups[0].id)
          await ui.input(page, 'setup-second-side-axis', 'select').selectOption('y')
          predicate = async () => await ui.input(page, 'setup-second-side-of', 'select').inputValue() === project.setups[0].id &&
            await ui.input(page, 'setup-second-side-axis', 'select').inputValue() === 'y'
          break
        case 'toolpath':
          predicate = async () => {
            // OPFS rotates the durable snapshot during setup changes. A missing
            // generation means wait for readback, not a product/capture failure.
            const state = await readAppState(page)
            return state?.project.activeSetupId === setup.id && state?.project.activeOperationId === null
          }
          break
        case 'simulate': {
          await ui.enterSimulate(page)
          await ui.simShow(page, { stockRemoval: true, hideToolpath: true, display: scene.simulationDisplay || 'stock',
            ...(scene.simulationDisplay === 'compare' ? { opacity: 0.5 } : {}),
            ...(scene.simulationResolution ? { resolution: scene.simulationResolution } : {}) })
          const position = await ui.seek(page, scene.simulationFraction ?? 0.7)
          predicate = async () => await ui.simDisplay(page, scene.simulationDisplay || 'stock').getAttribute('aria-pressed') === 'true' &&
            await ui.simAt(page, { at: position }) && position > 0
          // Whole-program stock removal at fine resolution takes about 100 s in the cloud.
          await wait(page, predicate, 300)
          break
        }
        case 'post':
          await ui.openPost(page)
          await ui.postChoices(page, { post: scene.post, all: true, output: scene.output, ...(scene.pause ? { pause: true } : {}) })
          if (scene.pause && !await ui.input(page, 'post-pause-between-setups').isChecked()) throw new Error('Between-setup pause did not enable')
          predicate = async () => {
            const code = await page.getByTestId('post-gcode-preview').innerText()
            return /G0|G1/.test(code) && (scene.post !== 'UCCNC' || code.includes('G64')) &&
              (!scene.pause || /M0[\s\S]*G55/.test(code))
          }
          break
        case 'relief': {
          // Reopen the example's own relief step: Edit puts its picture and every value back in the palette.
          await ui.editModel(page)
          await ui.editFeature(page, { name: 'Relief 1' })
          await page.getByTestId('relief-palette').waitFor()
          predicate = async () => await page.getByTestId('relief-palette').isVisible() && await page.getByTestId('relief-file-name').isVisible()
          break
        }
        case 'tools':
          await ui.openToolLibrary(page)
          predicate = () => page.getByTestId('tool-library-window').isVisible()
          break
        case 'control':
          await ui.enterTab(page, 'control')
          await page.getByTestId('control-load-menu').click()
          await page.locator('[data-testid^="control-load-setup-item-"]').first().click()
          predicate = () => page.getByTestId('control-gcode-list').isVisible()
          break
        case 'probing':
          await ui.enterTab(page, 'control')
          await page.getByTestId('control-view-probing').click()
          await page.getByTestId('control-work-probe-routine-insideCorner').click()
          predicate = () => page.getByTestId('probing-picture-box').isVisible()
          break
        case 'sketch':
          // The example's own drawing, opened from its Design card in the sketch editor.
          await ui.enterTab(page, 'design')
          await page.locator('[data-testid^="design-home-part-"]').filter({ hasText: '2D' }).first().dblclick()
          predicate = () => page.getByTestId('model-sketch-card').isVisible()
          await wait(page, predicate)
          // Saved cameras can crop the neighbouring gear or the sign's letters.
          // A normal wheel gesture leaves the complete example in the frame.
          await page.locator('canvas:visible').first().hover()
          await page.mouse.wheel(0, 400)
          break
        case 'model':
          // The example's own model, its first sketch step opened for editing:
          // never fabricate a model or substitute another part.
          await ui.editModel(page)
          await page.locator('[data-testid^="model-history-chip-sketch3d:"]').first().click({ button: 'right' })
          await page.getByTestId('model-history-menu-edit').click()
          predicate = () => page.getByTestId('model-sketch-card').isVisible()
          await wait(page, predicate)
          await page.locator('[data-testid="solids-workbench-canvas"]').hover()
          await page.mouse.wheel(0, 1600)
          break
        default: throw new Error(`Unknown walkthrough view ${scene.view}`)
      }
      await wait(page, predicate)
      if (scene.fitFrame) {
        // Fit through the same view context menu an operator uses. Saved
        // gear cameras centre the first blank and crop the neighbouring gear.
        await ui.viewCommand(page, 'view.fitAll')
        if (scene.cameraView) await ui.viewCommand(page, `view.${scene.cameraView}`)
        await page.mouse.move(1000, 450)
        await page.mouse.wheel(0, scene.zoomWheel || 0)
      }
      if (scene.view === 'post' && scene.scrollTo) {
        // Bring a line the operator reads (the operator stop) into the preview by scrolling it with the mouse.
        const preview = page.getByTestId('post-gcode-preview')
        const distance = await preview.evaluate((el, text) => {
          const line = el.textContent.split('\n').findIndex(t => t.includes(text))
          if (line < 0) throw new Error(`No ${text} line in preview`)
          return Math.max(0, line - 6) * parseFloat(getComputedStyle(el).lineHeight) - el.scrollTop
        }, scene.scrollTo)
        await preview.hover()
        await page.mouse.wheel(0, distance)
      }
      if (scene.view === 'post' && scene.pause) {
        // Put the actual flip boundary in the frame, not the earlier tool-change
        // M0. Scroll the app's preview with the mouse; leave its code untouched.
        const preview = page.getByTestId('post-gcode-preview')
        const distance = await preview.evaluate(el => {
          const line = el.textContent.split('\n').findIndex(text => text.trim() === 'G55')
          if (line < 0) throw new Error('No bottom-setup boundary in preview')
          return Math.max(0, line - 6) * parseFloat(getComputedStyle(el).lineHeight) - el.scrollTop
        })
        await preview.hover()
        await page.mouse.wheel(0, distance)
      }
      await page.waitForTimeout(2000)
      const state = await readAppState(page)
      const shot = await captureProvenancedScreenshot({
        page, outputPath: resolve(output, `${scene.id}.png`),
        sourcePaths: ['src', 'tools/capture/scenes.mjs', 'tools/capture/scenes.json', scene.project],
        sourceExcludePaths: ['.test-scratch/src/tests/evidence'],
        provenance: async () => (await readAppState(page))?.project.id === project.id && await predicate() &&
          await ui.look(page).then(l => l.scale === 1 && l.theme === 'dark'),
      })
      persistCaptureProvenance({ provenancePath: resolve(output, `${scene.id}.json`), shots: { [`${scene.id}.png`]: shot } })
      const wikiOutput = resolve('docs/wiki/images/walkthroughs')
      mkdirSync(runEvidencePath(wikiOutput), { recursive: true })
      copyFileSync(resolve(output, `${scene.id}.png`), runEvidencePath(resolve(wikiOutput, `${scene.id}.png`)))
      readbacks.push({ ...scene, projectId: state.project.id, projectName: state.project.name, activeSetupId: state.project.activeSetupId,
        holdingMethods: state.project.setups.map(s => ({ id: s.id, holdingMethod: s.holdingMethod ?? 'none' })),
        ...(scene.view === 'form' ? { circularCopies: Number(await page.getByRole('textbox', { name: 'Circular copies', exact: true }).inputValue()) } : {}),
        bytes: shot.bytes, sha256: shot.hash })
      writeFileSync(runEvidencePath(resolve(evidence, 'scenes-readback.json')), `${JSON.stringify(readbacks, null, 2)}\n`)
      } catch (error) {
        await page.screenshot({ path: runEvidencePath(resolve(evidence, `${scene.id}-failed.png`)) }).catch(() => {})
        writeFileSync(runEvidencePath(resolve(evidence, `${scene.id}-failed.txt`)), `${error.stack}\n${await page.locator('body').innerText().catch(() => '')}`)
        throw error
      }
    }
  }
  if (build) {
    const receipt = verifyBuild(resolve(build))
    await withBuildServer(resolve(build), async url => {
      const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
      try {
        const page = await browser.newPage({ viewport: manifest.viewport })
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120_000 })
        await capturePages({ page })
      } finally { await browser.close() }
    })
    writeFileSync(runEvidencePath(resolve(evidence, 'build-receipt.json')), `${JSON.stringify(receipt, null, 2)}\n`)
  } else {
    await runCaptureHarness({ port, outDir: evidence, viewport: manifest.viewport, timeoutMs: 300_000 }, capturePages)
  }
  if (manifest.walkthroughScenes.every(s => existsSync(resolve(output, `${s.id}.png`)))) {
    await walkthroughContactSheets(manifest.walkthroughScenes, output, evidence)
  }
}

async function walkthroughContactSheets(scenes, output, evidence) {
  const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
  const browser = await chromium.launch({ headless: true })
  try {
    for (const pageName of new Set(scenes.map(s => s.page))) {
      const pageScenes = scenes.filter(s => s.page === pageName)
      const html = `<!doctype html><meta charset="utf-8"><title>${pageName}</title><style>body{background:#12161c;color:#eee;font:18px Arial;margin:24px}main{display:grid;grid-template-columns:1fr 1fr;gap:20px}figure{margin:0}img{width:100%}figcaption{padding:8px}</style><h1>${pageName}</h1><main>${pageScenes.map(s => `<figure><img src="data:image/png;base64,${readFileSync(resolve(output, `${s.id}.png`)).toString('base64')}"><figcaption>${s.id}: ${escape(s.name)}</figcaption></figure>`).join('')}</main>`
      writeFileSync(runEvidencePath(resolve(evidence, `${pageName}.html`)), html)
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
      await page.setContent(html)
      await page.locator('img').evaluateAll(images => Promise.all(images.map(img => img.decode())))
      await page.screenshot({ path: runEvidencePath(resolve(evidence, `${pageName}.png`)), fullPage: true })
      await page.close()
    }
  } finally { await browser.close() }
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  try {
    if (args[0] === '--walkthroughs') {
      const option = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined
      await runWalkthroughScenes({ port: Number(option('--port') || 2481), only: option('--only')?.split(','), build: option('--build'), evidenceDir: option('--evidence') })
    }
    else if (args[0] === '--stamp') stampBuild(resolve(args[1] || 'dist'))
    else {
      if (!args[0]) throw new Error('Usage: node tools/capture/scenes.mjs <build-directory> [--only S02,S03] [--evidence directory]. Build with VITE_DEMO_BUILD=true npm run build:media for S16.')
      const option = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined
      await runScenes({ build: resolve(args[0]), only: option('--only')?.split(','), evidence: option('--evidence') })
    }
  } catch (error) {
    console.error(error.stack || error)
    process.exitCode = 1
  }
}
