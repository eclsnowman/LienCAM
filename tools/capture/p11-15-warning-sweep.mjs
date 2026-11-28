// P11-15 warning sweep, round 2 (owner 11-25 "do the rest the same way"): one picture per screen whose
// warning sentence became a sign, in the real app (dark theme, DPR 1). Run it on the tree before and
// after; on the after tree each screen also gets a "-hover" picture with the pointer on its sign.
// Usage: node tools/capture/p11-15-warning-sweep.mjs [tag] [WxH] [--url http://127.0.0.1:5173/] [--only a,b]
//   (default tag "after", 1680x979; without --url it starts its own server on this checkout)
// Output: .test-scratch/p11-15/<tag>-<screen>-<W>x<H>.png
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const args = process.argv.slice(2)
const flag = name => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1] }
const givenUrl = flag('--url')
const only = flag('--only')?.split(',')
const tag = args.find(a => !/^\d+x\d+$/.test(a)) ?? 'after'
const [W, H] = (args.find(a => /^\d+x\d+$/.test(a)) ?? '1680x979').split('x').map(Number)
const out = path.resolve('.test-scratch/p11-15')
fs.mkdirSync(out, { recursive: true })
const executablePath = process.env.PW_CHROMIUM || undefined
const suite = fs.readFileSync(path.resolve('Example Projects/Full Suite.camproject'), 'utf8')
const blankPng = fs.readFileSync(path.resolve('src/tests/sketch/fixtures/a11/blank.png'))

async function open(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })
  await page.addInitScript(() => localStorage.setItem('liencam.ui2.theme', 'dark'))
  await page.goto(`${baseUrl}?newui=1`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
  await dismissMachineModal(page); await closeHomeWindow(page)
  await page.waitForTimeout(1200)
  return page
}

/** The sign of this screen (after tree only): pointer on it, so its words show. */
async function hoverSign(page, testId) {
  const sign = page.locator(`.ui2-warn-sign[data-testid^="${testId}"], [data-testid^="${testId}"] .ui2-warn-sign, [data-testid="${testId}"].kit-warning-mark`).first()
  if (!(await sign.count())) return false
  await sign.scrollIntoViewIfNeeded()
  const b = await sign.boundingBox()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.waitForTimeout(1500)
  return true
}

const loadSuite = async page => {
  await page.evaluate(async text => { await window.__camStore.getState().loadProjectFromFile(text) }, suite)
  await page.waitForTimeout(1500)
}

/** Each screen: put the warning up, return the test id of its sign (or of the element it replaced). */
const SCREENS = {
  // kit field that cannot be read: Setup > Stock, Height Z typed as "abc"
  async 'field-error'(page) {
    await page.getByRole('button', { name: 'Stock', exact: true }).first().click()
    await page.waitForTimeout(1200)
    const row = page.locator('.kit-proprow', { has: page.locator('.kit-proprow-label', { hasText: /^Height Z$/ }) }).first()
    const input = row.locator('input')
    await input.click(); await input.fill('abc'); await input.press('Enter')
    await input.evaluate(el => el.blur())
    await page.mouse.move(W / 2, H / 2)
    return { hover: async () => { await input.hover(); await page.waitForTimeout(900) } }
  },

  // machine page, Outputs & coolant: the coolant record disagrees with a stated channel
  async 'machine-coolant'(page) {
    await page.evaluate(async () => {
      const s = window.__camStore.getState()
      const { createDefaultControllerDefinition } = await import('/src/types/index.ts')
      const m = { ...s.project.machine, coolant: false, coolantCapability: { flood: true }, controllerDefinition: createDefaultControllerDefinition() }
      window.__camStore.setState({ machineLibrary: s.machineLibrary.map(x => x.id === m.id ? m : x), project: { ...s.project, machine: m } })
      ;(await import('/src/ui2/machine/index.ts')).openMachineDefinition('outputs')
    })
    await page.waitForTimeout(1500)
    return 'machine-def-panel-coolant-disagrees'
  },

  // machine page, Controller: a built-in command left empty
  async 'machine-command'(page) {
    await page.evaluate(async () => {
      const s = window.__camStore.getState()
      const { createDefaultControllerDefinition } = await import('/src/types/index.ts')
      const m = { ...s.project.machine, controllerDefinition: createDefaultControllerDefinition() }
      window.__camStore.setState({ machineLibrary: s.machineLibrary.map(x => x.id === m.id ? m : x), project: { ...s.project, machine: m } })
      ;(await import('/src/ui2/machine/index.ts')).openMachineDefinition('controller')
    })
    await page.waitForTimeout(1500)
    const box = page.getByTestId('machine-def-command-spindleOff')
    await box.fill(''); await box.evaluate(el => el.blur())
    await page.mouse.move(W - 20, H - 20)
    await page.waitForTimeout(800)
    return 'machine-def-command-spindleOff-error'
  },

  // Settings > Shortcuts: Toolpath given the key Setup already has
  async shortcuts(page) {
    await page.evaluate(async () => { (await import('/src/ui2/settings/openSettings.ts')).openSettings('shortcuts') })
    await page.waitForTimeout(1500)
    const box = page.getByTestId('ui2-shortcut-key-workspace.toolpath')
    await box.scrollIntoViewIfNeeded(); await box.focus(); await page.keyboard.press('1')
    await page.getByTestId('ui2-shortcut-apply-workspace.toolpath').click()
    await page.mouse.move(W - 20, H - 20)
    await page.waitForTimeout(800)
    return 'ui2-shortcut-problem-workspace.toolpath'
  },

  // Help > About: the project link would not open
  async about(page) {
    await page.evaluate(async () => {
      globalThis.liencamHost = { ...(globalThis.liencamHost ?? {}), openProjectLink: () => Promise.reject(new Error('no browser')) }
      ;(await import('/src/ui2/home/aboutWindow.ts')).useAboutWindow.getState().show()
    })
    await page.waitForTimeout(1200)
    await page.locator('.ui2-about-link').first().click()
    await page.mouse.move(W - 20, H - 20)
    await page.waitForTimeout(800)
    return 'ui2-about-link-failed'
  },

  // Start page: a sample that would not open
  async start(page) {
    await page.route(/\.camproject(\?.*)?$/, route => route.abort())
    await page.evaluate(async () => { (await import('/src/ui2/home/homeModel.ts')).showStartPage('examples') })
    await page.waitForTimeout(1500)
    await page.locator('.ui2-start-card[data-example-url]').first().click()
    await page.mouse.move(W - 20, H - 20)
    await page.waitForTimeout(2000)
    return 'ui2-start-error'
  },

  // Design steps: a step renamed to the name another step has
  async 'step-rename'(page) {
    await loadSuite(page)
    await page.evaluate(async () => {
      const items = window.__camStore.getState().project.modelItems ?? []
      const item = items.find(m => (m.features ?? m.document?.features ?? []).length > 2) ?? items[0]
      ;(await import('/src/ui2/context-menu/editPart.ts')).openPart(item.id)
    })
    await page.waitForTimeout(6000)
    const rows = page.locator('[data-testid^="model-step-"][data-testid]:not([data-testid*="rename"])')
    const names = await rows.evaluateAll(els => els.map(e => ({ id: e.dataset.testid, text: e.textContent.trim() })))
    const steps = names.filter(n => /^model-step-[^-]+$/.test(n.id) || /^model-step-[a-z0-9_]+$/i.test(n.id))
    if (steps.length < 2) throw new Error(`step-rename: steps not found ${JSON.stringify(names.slice(0, 8))}`)
    const target = page.getByTestId(steps[steps.length - 1].id)
    await target.click(); await target.press('F2')
    const field = page.locator('[data-testid^="model-step-rename-"]:not([data-testid*="why"]) input').first()
    await field.fill(steps[steps.length - 2].text); await field.press('Enter')
    await page.mouse.move(W - 20, H - 20)
    await page.waitForTimeout(800)
    return 'model-step-rename-why-'
  },

  // Post: a post file that would not import
  async 'post-import'(page) {
    await loadSuite(page)
    await page.evaluate(async () => {
      ;(await import('/src/ui2/shell/workspaces.ts')).enterWorkspace('toolpath')
      ;(await import('/src/ui2/post/commands.ts')).togglePost()
    })
    await page.getByTestId('post-card').waitFor({ timeout: 60000 })
    await page.getByTestId('post-import-input').setInputFiles({ name: 'broken.cps', mimeType: 'text/plain', buffer: Buffer.from('this is not a post\n\u0000\u0001') })
    await page.mouse.move(W - 20, H - 20)
    await page.waitForTimeout(1500)
    return 'post-import-error'
  },

  // File > Import a picture with no dark shapes (it opens in a new part's sketch)
  async 'picture-import'(page) {
    const chooser = page.waitForEvent('filechooser')
    await page.evaluate(async () => { (await import('/src/ui2/sketch-import/cards.ts')).openImportFromAnywhere() })
    await (await chooser).setFiles({ name: 'blank.png', mimeType: 'image/png', buffer: blankPng })
    await page.mouse.move(W - 20, H - 20)
    await page.waitForTimeout(5000)
    const field = page.locator('[data-testid="sketch-import-trace-threshold"]').first()
    return { hover: async () => { await field.hover(); await page.waitForTimeout(1500) } }
  },

  // Toolpath: a new Engrave when the project holds only a mesh
  async 'op-mesh'(page) {
    await page.evaluate(async () => {
      const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 30, z: 10 }, size: { x: 40, y: 30, z: 10 }, center: { x: 20, y: 15, z: 5 } }
      const tri = [0, 0, 0, 40, 0, 0, 40, 30, 0, 0, 0, 0, 40, 30, 0, 0, 30, 0, 0, 0, 10, 40, 0, 10, 40, 30, 10]
      const mesh = { id: 'mesh-1', name: 'Bracket.stl', filename: 'Bracket.stl', loaded: true, type: 'mesh', format: 'stl', boundingBox: box,
        position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, meshData: { vertices: tri, indices: [0, 1, 2, 3, 4, 5, 6, 7, 8] } }
      const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit', bounds: box, position: { x: 0, y: 0, z: 0 } }
      const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
        stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
        wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 10 },
          xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } } }
      const s = window.__camStore.getState()
      const tool = { id: 'em6', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, fluteLength: 20, shankDiameter: 6, overallLength: 50, numberOfFlutes: 2, toolNumber: 1,
        feedsAndSpeeds: { default: { rpm: 18000, feedRate: 1200, plungeRate: 300, depthOfCut: 2, stepover: 3 } } }
      window.__camStore.setState({ toolLibrary: [tool], project: { ...s.project, geometry: [{ ...mesh, stockId: stock.id }], stocks: [stock], setups: [setup], activeSetupId: setup.id } })
      ;(await import('/src/ui2/shell/workspaces.ts')).enterWorkspace('toolpath')
      const card = { ...(await import('/src/ui2/operation-card/index.ts')), ...(await import('/src/ui2/operation-card/createTarget.ts')) }
      card.requestOperationCreate('engrave')
    })
    await page.waitForTimeout(1500)
    await page.evaluate(async () => { (await import('/src/ui2/operation-card/createTarget.ts')).editLiveDraft('toolId', 'em6') })
    await page.waitForTimeout(2500)
    const geo = page.locator('[data-testid="opschema-group-geometry"] .kit-section-header, [data-testid="opschema-group-geometry"][aria-expanded]').first()
    if (await geo.count() && (await geo.getAttribute('aria-expanded')) !== 'true') await geo.click()
    await page.mouse.move(W - 20, H - 20)
    await page.waitForTimeout(800)
    return 'operation-card-geometry-mesh'
  },

  // Work origin: a stock that is not shown cannot be picked, and there are no stock bounds
  async 'setup-stock'(page) {
    await page.evaluate(async () => {
      const mk = (id, name, x) => ({ id, name, mode: 'explicit', bounds: { min: { x, y: 0, z: -10 }, max: { x: x + 60, y: 40, z: 0 }, size: { x: 60, y: 40, z: 10 }, center: { x: x + 30, y: 20, z: -5 } }, position: { x, y: 0, z: -10 } })
      const s = window.__camStore.getState()
      window.__camStore.setState({ project: { ...s.project, stocks: [mk('stock-a', 'Plate A', 0), mk('stock-b', 'Plate B', 80)] } })
      s.openModal('new-setup')
    })
    await page.waitForTimeout(1500)
    const select = page.locator('[data-testid="setup-stock-select"] select').first()
    if (!(await select.count())) {
      for (const b of await page.locator('.kit-section-header[aria-expanded="false"]').all()) await b.click().catch(() => {})
      await page.waitForTimeout(600)
    }
    await select.evaluate(el => { const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(el, ''); el.dispatchEvent(new Event('change', { bubbles: true })) })
    await page.mouse.move(W - 20, H - 20)
    await page.waitForTimeout(800)
    return 'setup-stock-pick-error'
  },

  // Nest: more parts asked than the one sheet holds
  async nest(page) {
    await page.evaluate(async () => {
      const sq = (id, x) => ({ id, closed: true, type: 'contour', layerId: '0', area: 0, points: [{ x, y: 0 }, { x: x + 150, y: 0 }, { x: x + 150, y: 150 }, { x, y: 150 }] })
      const part = { id: 'part-1', name: 'Square', filename: 'Square.dxf', loaded: true, type: 'curves_2d', format: 'dxf',
        boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 150, y: 150, z: 0 }, size: { x: 150, y: 150, z: 0 }, center: { x: 75, y: 75, z: 0 } },
        position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loops: [sq('sq', 0)] }
      const s = window.__camStore.getState()
      window.__camStore.setState({ project: { ...s.project, geometry: [part] } })
      s.openModal('new-nest')
    })
    await page.waitForTimeout(2000)
    await page.getByTestId('nest-part-check-part-1').click()
    await page.waitForTimeout(400)
    const qty = page.locator('[data-testid="nest-part-qty-part-1"] input, input[data-testid="nest-part-qty-part-1"]').first()
    await qty.fill('40'); await qty.press('Enter')
    for (const b of await page.locator('.kit-section-header[aria-expanded="false"]').all()) await b.click().catch(() => {})
    const calc = page.getByRole('button', { name: /^calculate$/i }).last()
    if (await calc.count()) await calc.click()
    await page.mouse.move(W - 20, H - 20)
    await page.waitForTimeout(6000)
    return 'nest-'
  },
}


// Nest: a 3D part 40 mm tall on a 12 mm sheet (after tree only: before this PR it showed nothing)
SCREENS['nest-taller'] = async page => {
  await page.evaluate(() => {
    const c = [[0, 0, 0], [40, 0, 0], [40, 30, 0], [0, 30, 0], [0, 0, 40], [40, 0, 40], [40, 30, 40], [0, 30, 40]]
    const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]
    const part = { id: 'tall', name: 'Tall block', filename: 'Tall block.stl', loaded: true, type: 'mesh', format: 'stl',
      position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
      boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 30, z: 40 }, size: { x: 40, y: 30, z: 40 }, center: { x: 20, y: 15, z: 20 } },
      modelBody: { display: { positions: c.flat(), indices: faces.flat() } } }
    const s = window.__camStore.getState()
    s.addGeometry(part)
    s.openModal('new-nest')
  })
  await page.waitForTimeout(2000)
  await page.getByTestId('nest-part-check-tall').click()
  await page.mouse.move(W - 20, H - 20)
  await page.waitForTimeout(1500)
  return 'nest-taller-than-sheet-tall'
}

async function shoot(browser, baseUrl) {
  for (const [name, put] of Object.entries(SCREENS)) {
    if (only && !only.includes(name)) continue
    const page = await open(browser, baseUrl)
    const file = shot => path.join(out, `${tag}-${shot}-${W}x${H}.png`)
    try {
      const sign = await put(page)
      await page.screenshot({ path: file(name) })
      if (tag !== 'before') {
        const hovered = typeof sign === 'object' ? (await sign.hover(), true) : await hoverSign(page, sign)
        if (hovered) await page.screenshot({ path: file(`${name}-hover`) })
        else console.log(`${name}: no sign found to hover`)
      }
      console.log(`${name}: ok`)
    } catch (error) {
      console.log(`${name}: FAILED ${error.message.split('\n')[0]}`)
      await page.screenshot({ path: file(`${name}-failed`) }).catch(() => {})
    } finally { await page.close() }
  }
}

const run = async baseUrl => {
  const browser = await chromium.launch({ headless: true, executablePath, args: CHROMIUM_CAPTURE_ARGS })
  try { await shoot(browser, baseUrl) } finally { await browser.close() }
}
if (givenUrl) await run(givenUrl)
else await withViteCaptureServer({ port: 5215, repoRoot: process.cwd(), timeoutMs: 300000, watch: false }, ({ baseUrl }) => run(baseUrl))
