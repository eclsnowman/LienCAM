import { runEvidencePath } from '../../lib/evidence-paths.mjs'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { captureSourceProvenance, captureProvenancedScreenshot } from './provenance.mjs'
import { CHROMIUM_CAPTURE_ARGS, persistCaptureProvenance } from './harness.mjs'
import { readAppState } from '../../examples/lib/drive.mjs'
import * as ui from './newui.mjs'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const RECEIPT = 'liencam-build.json'
const BUILD_SOURCE = ['src', 'index.html', 'vite.config.mts', 'package.json', 'package-lock.json']
const writeJson = (file, value) => writeFileSync(runEvidencePath(file), `${JSON.stringify(value, null, 2)}\n`)

export function loadScenes(file = path.join(ROOT, 'tools/capture/scenes.json')) {
  const list = JSON.parse(readFileSync(file, 'utf8'))
  const expected = [...Array.from({ length: 15 }, (_, n) => `S${String(n + 2).padStart(2, '0')}`), 'SP']
  if (list.version !== 1 || list.uiScale !== 1 || list.theme !== 'dark' ||
      list.viewport?.width !== 1920 || list.viewport?.height !== 1080 ||
      JSON.stringify(list.scenes?.map(s => s.id)) !== JSON.stringify(expected)) {
    throw new Error('Scene list must declare S02..S16 and SP, 1920x1080, dark, scale 100%')
  }
  for (const scene of list.scenes) {
    if (!scene.name || !scene.view) throw new Error(`${scene.id}: name and view required`)
    for (const relative of [scene.project, scene.image, scene.tools].filter(Boolean)) {
      if (path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..') || /tests[\\/]evidence/.test(relative)) {
        throw new Error(`${scene.id}: scene input must be a repository example or brand asset, never evidence`)
      }
    }
    const size = scene.viewport || list.viewport
    if (size.width !== (scene.id === 'SP' ? 1280 : 1920) || size.height !== (scene.id === 'SP' ? 640 : 1080)) {
      throw new Error(`${scene.id}: invalid capture size`)
    }
  }
  return list
}

export function buildHash(build) {
  const digest = createHash('sha256')
  const visit = relative => {
    for (const entry of readdirSync(path.join(build, relative), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const name = path.join(relative, entry.name)
      if (name === RECEIPT) continue
      if (entry.isSymbolicLink()) throw new Error('Build must contain regular files, not symlinks')
      if (entry.isDirectory()) visit(name)
      else {
        const bytes = readFileSync(path.join(build, name))
        digest.update(`${name.split(path.sep).join('/')}\0${bytes.length}\0`).update(bytes)
      }
    }
  }
  visit('')
  return digest.digest('hex')
}

// Called at the END of npm run build:media, while source and output are known to
// belong together. A later capture refuses changed source or changed bundles.
export function stampBuild(build, repoRoot = ROOT) {
  if (!existsSync(path.join(build, 'index.html'))) throw new Error(`No release build at ${build}`)
  const receipt = { schemaVersion: 1, ...captureSourceProvenance({ repoRoot, sourcePaths: BUILD_SOURCE }),
    buildHash: buildHash(build), demoBuild: process.env.VITE_DEMO_BUILD === 'true' }
  if (receipt.workingTreeDirty) throw new Error('Build identity requires committed application source')
  writeJson(path.join(build, RECEIPT), receipt)
  console.log(`Release build stamped: ${receipt.commit} ${receipt.buildHash}`)
  return receipt
}

export function verifyBuild(build, repoRoot = ROOT) {
  const receipt = JSON.parse(readFileSync(path.join(build, RECEIPT), 'utf8'))
  const source = captureSourceProvenance({ repoRoot, sourcePaths: BUILD_SOURCE })
  if (receipt.schemaVersion !== 1 || receipt.workingTreeDirty || !/^[a-f0-9]{40}$/.test(receipt.commit) ||
      receipt.sourceHash !== source.sourceHash || source.workingTreeDirty || receipt.buildHash !== buildHash(build)) {
    throw new Error('Release build identity differs from its receipt. Run npm run build:media again.')
  }
  return receipt
}

export async function withBuildServer(build, run) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' }
  const server = createServer((req, res) => {
    try {
      const relative = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '') || 'index.html'
      const file = path.resolve(build, relative)
      if (!file.startsWith(`${build}${path.sep}`) || !existsSync(file) || !statSync(file).isFile()) {
        res.writeHead(404).end(); return
      }
      res.setHeader('content-type', types[path.extname(file)] || 'application/octet-stream')
      res.end(readFileSync(file))
    } catch { res.writeHead(400).end() }
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  try { return await run(`http://127.0.0.1:${server.address().port}/`) }
  finally { await new Promise(resolve => server.close(resolve)) }
}

async function waitCheck(page, check, timeout = 30_000) {
  const deadline = Date.now() + timeout
  do {
    if (await check()) return true
    await page.waitForTimeout(150)
  } while (Date.now() < deadline)
  throw new Error('State check timed out after 30 seconds')
}

async function prepareScene(page, scene, log) {
  const step = async (action, act, check) => {
    const entry = { action, passed: false }
    log.push(entry)
    console.log(`[${scene.id}] ${action}`)
    await act()
    await waitCheck(page, check)
    entry.passed = true
    const snapshot = await readAppState(page)
    entry.readback = { projectId: snapshot?.project.id, projectName: snapshot?.project.name,
      machine: snapshot?.project.machine?.name,
      activeOperationId: snapshot?.project.activeOperationId,
      operations: snapshot?.project.setups.flatMap(s => s.operations.map(o => ({ name: o.name, type: o.type, status: o.status }))) }
    if (scene.view === 'control' && await page.getByTestId('control-dro-work-x').first().isVisible()) {
      entry.simulatorReadback = await page.evaluate(() => ({
        state: document.querySelector('[data-testid="control-state-chip"]')?.textContent,
        homed: document.querySelector('[data-testid="control-homed-led"]')?.classList.contains('control-led-ok'),
        work: ['x', 'y', 'z'].map(axis => document.querySelector(`[data-testid="control-dro-work-${axis}"]`)?.value),
        machine: ['x', 'y', 'z'].map(axis => document.querySelector(`[data-testid="control-dro-machine-${axis}"]`)?.value),
        progress: document.querySelector('[data-testid="control-progress-text"]')?.textContent,
      }))
    }
    console.log(`[${scene.id}] state check passed`)
  }
  const visible = id => page.getByTestId(id).isVisible()
  const tab = async (id, check = () => ui.tabActive(page, id)) => step(`Open ${id}`, () => ui.enterTab(page, id), check)
  // Every scene here pictures the kit's own model: open it the operator's way,
  // from its card on the Design home, and picture the finished bodies.
  const editModel = async () => {
    await step('Edit the kit model from its Design card', () => ui.editModel(page), () => visible('model-history'))
  }
  const editFeature = (label, feature, check) => step(label, () => ui.editFeature(page, feature), check)
  const state = () => readAppState(page)
  const themeIs = async theme => { const l = await ui.look(page); return l.scale === 1 && l.theme === theme }
  await ui.waitForShell(page)
  await page.locator('#liencam-splash').waitFor({ state: 'hidden' })
  if (scene.view === 'demo') {
    // The first-open start window of the production demo, dark, 100%.
    const predicate = async () => await ui.startWindowShown(page) && await themeIs('dark')
    await waitCheck(page, predicate)
    log.push({ action: 'Production demo first-open start window, dark theme, 100% scale', passed: true })
    return predicate
  }
  await step('Start with the empty project behind the start window', () => ui.closeHomeWindow(page), async () => !await ui.startWindowShown(page))
  await step('Set interface scale to 100% and color theme', () => ui.setLook(page, { theme: scene.theme === 'light' ? 'light' : 'dark', scale: 1 }),
    () => themeIs(scene.theme === 'light' ? 'light' : 'dark'))
  if (scene.project) {
    const project = JSON.parse(readFileSync(path.join(ROOT, scene.project), 'utf8'))
    await step(`Open kit example ${scene.project}`, () => ui.openKit(page, path.join(ROOT, scene.project), { projectId: project.id }),
      async () => (await state())?.project.id === project.id && !await page.getByTestId('project-open-indicator').count())
    await step('Verify generic starter machine', async () => {}, async () => (await state())?.project.machine.name === 'Sample hobby router (GRBL)')
  }
  if (['toolpath', 'toolpath3d', 'simulate', 'post', 'control'].includes(scene.view)) {
    await tab('toolpath')
    await step('Wait for production toolpaths', () => ui.waitForToolpaths(page), async () => true)
    await step('Show the complete setup, not one operation', () => ui.selectSetup(page, 0), async () => (await state())?.project.activeOperationId === null)
  }
  switch (scene.view) {
    case 'toolpath': case 'toolpath3d':
      return () => ui.tabActive(page, 'toolpath')
    case 'model': case 'social':
      await editModel()
      if (scene.view === 'social') {
        await step('Wait for the finished knob body, not only its history', async () => {}, () => visible('model-body-RIMF'))
        return () => visible('model-body-RIMF')
      }
      return () => visible('model-history')
    case 'sketch':
      await editModel()
      await editFeature('Edit kit profile sketch', { id: 'sketch3d:SK1' }, () => visible('model-sketch-card'))
      if (scene.sketchCenter) {
        // WO-2848: the frozen build opens the sketch centred on its origin,
        // so the 80 mm side and both dimensions ran off the view. Pan the
        // operator's way (Ctrl + middle drag) until the sketch's middle sits
        // in the middle of the canvas, as the alpha.1 picture framed it.
        const centre = () => page.evaluate(c => {
          const h = window.__solidsWorkbenchHooks, r = document.querySelector('[data-testid="solids-workbench-canvas"]').getBoundingClientRect(), q = h.projectToCanvas(c)
          return q && { x: r.left + q.x, y: r.top + q.y, cx: r.left + r.width / 2, cy: r.top + r.height / 2, left: r.left, top: r.top }
        }, scene.sketchCenter)
        const centred = async () => { const p = await centre(); return !!p && Math.hypot(p.x - p.cx, p.y - p.cy) < 4 }
        await step('Pan the sketch into the middle of the view', async () => {
          for (let n = 0; n < 4 && !await centred(); n++) {
            const p = await centre()
            if (!p) throw new Error('Sketch centre is not on the canvas')
            log.at(-1).panFrom ??= p
            await page.keyboard.down('Control')
            await page.mouse.move(p.x, p.y)
            await page.mouse.down({ button: 'middle' })
            await page.mouse.move(p.cx, p.cy, { steps: 12 })
            await page.mouse.up({ button: 'middle' })
            await page.keyboard.up('Control')
            await page.waitForTimeout(300)
          }
          // The drag ends over the sketch and hover-lights its diagonal;
          // rest the pointer on empty canvas so nothing is highlighted.
          const p = await centre()
          await page.mouse.move(p.left + 40, p.top + 40)
          await page.waitForTimeout(300)
        }, centred)
      }
      return () => visible('model-sketch-card')
    case 'form':
      await editModel()
      if (scene.hideBodies) {
        // WO-2848: re-editing a finished Form draws its body under the cage
        // (z-fighting in the frozen build). Picture the cage and its skin
        // alone, as alpha.1 did: hide the bodies with the Bodies list's own eyes.
        const eyes = page.locator('[data-testid^="model-body-visible-"]')
        await step('Hide the finished bodies from the Bodies list', async () => {
          for (const eye of await eyes.all()) {
            if (!await eye.locator('xpath=..').evaluate(el => el.classList.contains('ui2-model-eye-off'))) await eye.click()
          }
        }, async () => await eyes.count() > 0 && (await eyes.evaluateAll(els => els.every(el => el.parentElement.classList.contains('ui2-model-eye-off')))))
      }
      await editFeature('Edit knob Form cage', { id: 'FRM1' }, () => visible('form-palette'))
      return () => visible('form-palette')
    case 'relief': {
      await editModel()
      const openBrandPicture = () => step('Open approved brand picture', async () => {
        const raster = await page.context().newPage()
        try {
          await raster.setViewportSize({ width: 256, height: 256 })
          const svg = readFileSync(path.join(ROOT, scene.image)).toString('base64')
          await raster.setContent(`<body style="margin:0;background:black"><img width="256" height="256" src="data:image/svg+xml;base64,${svg}"></body>`)
          await raster.locator('img').evaluate(image => image.decode())
          await page.getByTestId('relief-file-input').setInputFiles({ name: 'LienCAM-mark.png', mimeType: 'image/png', buffer: await raster.screenshot() })
        } finally { await raster.close() }
      }, async () => await visible('relief-file-name') && (await page.getByTestId('relief-palette').innerText()).includes('LienCAM-mark.png'))
      const bodyIds = () => page.locator('[data-testid^="model-body-"]:not([data-testid*="-visible-"]):not([data-testid*="-more-"])')
        .evaluateAll(els => els.map(e => e.dataset.testid.slice('model-body-'.length)))
      if (scene.reliefFeature) {
        // WO-2848 (the operator, 2026-10-15): the mark goes on a part made for it -
        // the relief medallion's flat round disc - not on a narrow soft jaw.
        // Edit keeps the relief on its face; Open another lays the mark there,
        // fitted and centred, as an operator swapping the picture would.
        await editFeature(`Reopen ${scene.reliefFeature} from its history step`, { name: scene.reliefFeature },
          async () => await visible('relief-palette') && await visible('relief-file-name'))
        if (scene.image) await openBrandPicture()
        // A picture fitted to the round disc's bounding square overhangs the
        // rim; the operator types a size that keeps the square on the face.
        if (scene.reliefWidthMm) {
          const width = page.getByLabel('Relief width', { exact: true }), height = page.getByLabel('Relief height', { exact: true })
          await step(`Size the relief ${scene.reliefWidthMm} mm wide`, async () => {
            await width.fill(String(scene.reliefWidthMm))
            await width.press('Enter')
          }, async () => Number(await width.inputValue()) === scene.reliefWidthMm && Number(await height.inputValue()) === scene.reliefWidthMm)
          // Typing scrolled the palette to Size; show the height map again.
          await page.getByTestId('relief-palette-shell').evaluate(shell => [shell, ...shell.querySelectorAll('*')].forEach(el => { el.scrollTop = 0 })).catch(() => {})
        }
        const shown = async () => await visible('relief-palette') && await visible('relief-file-name') &&
          (!scene.image || (await page.getByTestId('relief-palette').innerText()).includes('LienCAM-mark.png'))
        await step('Zoom the viewport onto the disc with the mouse wheel', async () => {
          const ids = await bodyIds()
          const p = await page.evaluate(ids => {
            const h = window.__solidsWorkbenchHooks, r = document.querySelector('[data-testid="solids-workbench-canvas"]').getBoundingClientRect()
            for (const id of ids) {
              const top = h.getBodyTopPoint(id), q = top && h.projectToCanvas(top)
              if (q) return { id, x: r.left + q.x, y: r.top + q.y }
            }
            return null
          }, ids)
          if (!p) throw new Error('No disc body on the canvas')
          log.at(-1).zoomPoint = p
          await page.mouse.move(p.x, p.y)
          for (let n = 0; n < (scene.zoomSteps ?? 0); n++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(80) }
          await page.waitForTimeout(500)
        }, shown)
        await step('Read back the relief settings on the disc face', async () => {}, shown)
        log.at(-1).reliefReadback = await page.evaluate(() => ({
          picture: document.querySelector('[data-testid="relief-file-name"]')?.textContent,
          file: /LienCAM-mark\.png/.test(document.querySelector('[data-testid="relief-palette"]')?.textContent ?? '') ? 'LienCAM-mark.png' : null,
          face: document.querySelector('[data-testid="relief-face"]')?.textContent,
          applyEnabled: !document.querySelector('[data-testid="relief-apply"]')?.disabled,
        }))
        return shown
      }
      await step('Open Relief', () => page.getByTestId('ui2-ribbon-relief').click(), () => visible('relief-palette'))
      await openBrandPicture()
      await step('Lay picture on flat jaw face', async () => {
        // WO-2708: a fixed pixel stopped landing on the jaw once the Model
        // layout moved. Ask the live viewport where each kit body's top face
        // is and click real points on it until the Relief takes a face.
        const ids = await bodyIds()
        const points = await page.evaluate(ids => {
          const h = window.__solidsWorkbenchHooks, r = document.querySelector('[data-testid="solids-workbench-canvas"]').getBoundingClientRect(), out = []
          for (const id of ids) {
            const top = h.getBodyTopPoint(id); if (!top) continue
            for (const [dx, dy] of [[0, 0], [-25, 0], [25, 0], [0, -6], [0, 6], [-35, 0], [35, 0], [-15, 0], [15, 0]]) {
              const p = h.projectToCanvas({ x: top.x + dx, y: top.y + dy, z: top.z - 0.01 })
              if (p) out.push({ id, dx, dy, x: r.left + p.x, y: r.top + p.y })
            }
          }
          return out
        }, ids)
        for (const p of points) {
          await page.mouse.click(p.x, p.y)
          if (await page.getByTestId('relief-apply').isEnabled({ timeout: 1500 }).catch(() => false)) { log.at(-1).facePoint = p; break }
          await page.waitForTimeout(400)
          if (await page.getByTestId('relief-apply').isEnabled()) { log.at(-1).facePoint = p; break }
        }
      }, () => page.getByTestId('relief-apply').isEnabled())
      return () => page.getByTestId('relief-apply').isEnabled()
    }
    case 'setup':
      await tab('setup')
      return async () => await ui.tabActive(page, 'setup') && (await state())?.project.geometry.filter(g => g.workholding).length >= 2
    case 'simulate': {
      await step('Open Simulate from the Toolpath strip', () => ui.enterSimulate(page), () => ui.scrubber(page).isVisible())
      await step('Enable production stock removal', async () => { log.at(-1).show = await ui.simShow(page, { stockRemoval: true, hideToolpath: true, display: 'stock' }) },
        async () => await ui.simDisplay(page, 'stock').getAttribute('aria-pressed') === 'true')
      await step('Seek to middle of real cut', () => ui.seek(page, 0.55), () => ui.simAt(page, { inside: true }))
      await page.waitForTimeout(2000)
      return () => ui.simAt(page, { inside: true })
    }
    case 'post':
      await step('Open Post from the Toolpath ribbon', () => ui.openPost(page), () => visible('post-gcode-preview'))
      return async () => /G0|G1/.test(await page.getByTestId('post-gcode-preview').innerText())
    case 'tools': {
      let library
      await step('Open the Tool library', async () => { library = await ui.openToolLibrary(page) }, () => visible('tool-library-window'))
      await step('Import starter end mills, drills and V-bit through Tool Library', async () => {
        const chooser = page.waitForEvent('filechooser')
        await library.getByRole('button', { name: 'Import…', exact: true }).click()
        await (await chooser).setFiles(path.join(ROOT, scene.tools))
      }, async () => {
        const types = (await state())?.toolLibrary.map(t => t.type) || []
        return ['flat_end_mill', 'drill', 'v_bit'].every(type => types.includes(type))
      })
      return async () => await visible('tool-library-window') &&
        await page.getByTestId('tool-library-window').getByText('6 mm 60 deg V-bit').first().isVisible()
    }
    case 'machine': case 'probing': case 'control': {
      await tab('control', () => visible('control-view-main'))
      if (scene.view !== 'probing') {
        await step('Define the sample router using its existing travel', async () => {
          await page.getByTestId('control-view-machine').click()
          await page.getByTestId('machine-def-panel-define').click()
          await page.getByTestId('machine-def-panel-save').click()
        }, async () => Boolean((await state())?.project.machine.controllerDefinition))
      }
      if (scene.view === 'machine') {
        await step('Show travels and spindle in definition overview', () => page.getByTestId('machine-def-tab-overview').click(), () => visible('machine-definition-panel'))
        return () => visible('machine-definition-panel')
      }
      await step('Return to Control main', () => page.getByTestId('control-view-main').click(), () => visible('control-kind-select'))
      if (scene.view === 'probing') {
        await step('Open probing', () => page.getByTestId('control-view-probing').click(), () => visible('control-probing-panel'))
        await step('Select inside corner preview', () => page.getByTestId('control-work-probe-routine-insideCorner').click(), () => visible('probing-picture-box'))
        return () => visible('probing-picture-box')
      }
      await step('Connect exclusively to simulator', async () => {
        await page.getByTestId('control-kind-select').selectOption('simulator')
        await page.getByTestId('control-connect').click()
      }, async () => await visible('control-disconnect') &&
        await page.getByTestId('control-kind-select').inputValue() === 'simulator' &&
        await page.getByText('LienCAM Simulated Controller', { exact: true }).isVisible())
      await step('Clear simulator software stop', async () => {
        const clear = page.getByRole('button', { name: 'CLEAR', exact: true })
        if (await clear.isVisible()) await clear.click()
      }, async () => !await page.getByRole('button', { name: 'CLEAR', exact: true }).isVisible())
      await step('Home the simulator and read back its datum', () => page.getByTestId('control-home').click(),
        async () => !await page.getByTestId('control-datum-chip').isVisible() && /[0-9]/.test(await page.getByTestId('control-dro-work-x').inputValue()))
      await step('Set simulator G54 inside sample travel through MDI', async () => {
        const mdi = page.getByTestId('control-mdi-input')
        await mdi.fill('G10 L2 P1 X-150 Y-150 Z-25')
        await mdi.press('Enter')
      }, async () => Number(await page.getByTestId('control-dro-work-x').inputValue()) === 150)
      await step('Load fixture plate through Control', async () => {
        await page.getByTestId('control-load-menu').click()
        await page.locator('[data-testid^="control-load-setup-item-"]').first().click()
      }, async () => (await page.getByTestId('control-program-context').innerText()).includes('Setup 1') && await visible('control-gcode-list'))
      await step('Cycle start in simulator', () => page.getByTestId('control-cyclestart').click(), async () => /Run|Running/.test(await page.getByTestId('control-state-chip').innerText()))
      await step('Read back execution inside the program', async () => {}, async () => {
        const match = (await page.getByTestId('control-progress-text').innerText()).replace(/\s/g, '').match(/(\d+)\/(\d+)/)
        return Boolean(match && Number(match[1]) > 0 && Number(match[1]) < Number(match[2]))
      })
      await step('Feed hold for repeatable mid-run picture', () => page.getByTestId('control-feedhold').click(), async () => /Hold|Held/.test(await page.getByTestId('control-state-chip').innerText()))
      return async () => /Hold|Held/.test(await page.getByTestId('control-state-chip').innerText())
    }
    default: throw new Error(`Unknown view ${scene.view}`)
  }
}

export async function runScenes({ build, only, evidence = '.test-scratch/src/tests/evidence/WO-2391', repoRoot = ROOT }) {
  const list = loadScenes()
  const receipt = verifyBuild(build, repoRoot)
  if (!receipt.demoBuild) throw new Error('S16 requires the release browser demo. Build with VITE_DEMO_BUILD=true npm run build:media.')
  if (only?.some(id => !list.scenes.some(s => s.id === id))) throw new Error('Unknown scene in --only')
  const scenes = list.scenes.filter(s => !only || only.includes(s.id))
  const output = path.join(repoRoot, 'docs/media')
  const evidencePath = runEvidencePath(path.resolve(repoRoot, evidence))
  mkdirSync(runEvidencePath(output), { recursive: true }); mkdirSync(runEvidencePath(evidencePath), { recursive: true })
  const previous = Object.fromEntries(scenes.map(s => [s.id, existsSync(path.join(output, `${s.id}.png`)) ? statSync(path.join(output, `${s.id}.png`)).mtimeMs : null]))
  for (const s of scenes) for (const extension of ['png', 'json']) rmSync(runEvidencePath(path.join(output, `${s.id}.${extension}`)), { force: true })
  const result = { buildCommit: receipt.commit, buildHash: receipt.buildHash, startedAt: new Date().toISOString(), scenes: [] }
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
  try {
    await withBuildServer(build, async baseUrl => {
      // Menus and face-picking depend on the active page. Keep native UI
      // interactions serial even though the storage contexts are isolated.
      for (const scene of scenes) {
        const entry = { id: scene.id, actions: [], status: 'running' }
        result.scenes.push(entry)
        const context = await browser.newContext({ viewport: list.viewport, deviceScaleFactor: 1 })
        const page = await context.newPage()
        page.setDefaultTimeout(30_000)
        const errors = []
        page.on('pageerror', error => errors.push(error.message))
        try {
          await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 120_000 })
          const predicate = await prepareScene(page, scene, entry.actions)
          await page.mouse.move(1910, 1070)
          await page.waitForTimeout(600)
          if (errors.length) throw new Error(`Browser errors: ${errors.join('; ')}`)
          if (scene.view === 'social') {
            // CAM stays mounted but hidden while Model is active. Select the
            // largest VISIBLE canvas, never the suspended CAM canvas or cube.
            const canvases = await page.locator('canvas:visible').all()
            let largest, area = 0
            for (const canvas of canvases) {
              const box = await canvas.boundingBox()
              if (box && box.width * box.height > area) { largest = canvas; area = box.width * box.height }
            }
            if (!largest || area < 100_000) throw new Error('No visible production part canvas')
            const part = await largest.screenshot()
            const logo = readFileSync(path.join(repoRoot, 'site/media/wordmark.svg'))
            await page.setViewportSize(scene.viewport)
            await page.setContent(`<html><body style="margin:0;background:#12161c;color:#eef0f3;font:28px Arial;display:flex;align-items:center;height:640px"><div style="padding:48px;width:450px"><img alt="LienCAM" width="420" src="data:image/svg+xml;base64,${logo.toString('base64')}"><p>Design. Cut. Control.</p><p style="font-size:20px;color:#b6bbc3">Free, open source CNC CAM</p></div><img alt="Knob made in LienCAM" style="width:680px;height:560px;object-fit:contain" src="data:image/png;base64,${part.toString('base64')}"></body></html>`)
            await page.locator('img').evaluateAll(images => Promise.all(images.map(image => image.decode())))
          }
          const size = scene.viewport || list.viewport
          const shot = await captureProvenancedScreenshot({ page, outputPath: path.join(output, `${scene.id}.png`), repoRoot,
            sourcePaths: [path.relative(repoRoot, build).split(path.sep).join('/')], sourceExcludePaths: [],
            provenance: scene.view === 'social' ? async () => page.locator('img').count().then(count => count === 2) : predicate })
          const record = { ...shot, sourceProvenance: { ...shot.sourceProvenance, captureCommit: shot.sourceProvenance.commit,
            commit: receipt.commit, buildCommit: receipt.commit, buildHash: receipt.buildHash, sceneId: scene.id, width: size.width, height: size.height } }
          persistCaptureProvenance({ provenancePath: path.join(output, `${scene.id}.json`), shots: { [`${scene.id}.png`]: record } })
          entry.status = 'passed'; entry.bytes = shot.bytes; entry.sha256 = shot.hash
          entry.previousMtimeMs = previous[scene.id]; entry.mtimeMs = statSync(shot.outputPath).mtimeMs
          entry.replaced = previous[scene.id] === null || entry.mtimeMs > previous[scene.id]
        } catch (error) {
          entry.status = 'failed'; entry.error = `${scene.id}: ${error.message}`
          await page.screenshot({ path: runEvidencePath(path.join(evidencePath, `${scene.id}-failed.png`)) }).catch(() => {})
          console.error(entry.error)
        } finally {
          await context.close()
          writeJson(path.join(evidencePath, 'run.json'), result)
        }
      }
    })
  } finally { await browser.close() }
  const failed = result.scenes.filter(s => s.status !== 'passed')
  if (failed.length) throw new Error(`Scene run failed: ${failed.map(s => s.error).join('\n')}`)
  if (!only) await makeContactSheet(list, output, evidencePath, receipt)
  return result
}

async function makeContactSheet(list, output, evidencePath, receipt) {
  const cards = list.scenes.map(scene => `<figure><img src="data:image/png;base64,${readFileSync(path.join(output, `${scene.id}.png`)).toString('base64')}"><figcaption>${scene.id} ${scene.name}</figcaption></figure>`).join('')
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>WO-2391 release scenes</title><style>body{margin:0;padding:20px;background:#12161c;color:#eee;font:16px Arial}h1{font-size:22px}main{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}figure{margin:0}img{width:100%;aspect-ratio:16/9;object-fit:contain;background:#090c10}figcaption{padding:5px}p{font-size:14px}</style></head><body><h1>Release scenes - WO-2391</h1><p>Build ${receipt.commit}. Architect: compare each scene to the live app and request the operator's picture verdict before publication.</p><main>${cards}</main></body></html>`
  writeFileSync(runEvidencePath(path.join(evidencePath, 'contact-sheet.html')), html)
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1250 } })
    await page.setContent(html)
    await page.locator('img').evaluateAll(images => Promise.all(images.map(image => image.decode())))
    await page.screenshot({ path: runEvidencePath(path.join(evidencePath, 'contact-sheet.png')), fullPage: true })
  } finally { await browser.close() }
}
