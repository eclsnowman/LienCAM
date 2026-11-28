import { runEvidencePath } from '../lib/evidence-paths.mjs'
// Reproducible M1 evidence. All connections and commands use the built-in simulator.
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import assert from 'node:assert/strict'
import { captureProvenancedScreenshot, withViteCaptureServer, dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = runEvidencePath(path.resolve(process.env.CONTROL_CAPTURE_OUT || '.test-scratch/src/tests/evidence/control-restore-m1'))
const sizes = process.env.CONTROL_CAPTURE_SIZES
  ? process.env.CONTROL_CAPTURE_SIZES.split(',').map(size => size.split('x').map(Number))
  : [[3840, 1905], [1920, 1080], [1280, 720], [1024, 600]]
fs.mkdirSync(runEvidencePath(out), { recursive: true })
await withViteCaptureServer({ port: 5184, repoRoot: process.cwd(), timeoutMs: 300000 }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
  const errors = []
  try {
    const page = await browser.newPage({ viewport: { width: 3840, height: 1905 }, deviceScaleFactor: 1 })
    page.on('pageerror', e => errors.push(e.message))
    await page.goto(new URL("?newui=1", baseUrl).href, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.__camStore)
    await dismissMachineModal(page)
    await page.evaluate(async () => {
      const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
      useUiPrefs.getState().setUiColorMode('dark')
    })
    await page.getByTestId('ui2-tab-control').click()
    await page.getByTestId('control-kind-select').selectOption('simulator')
    await page.getByTestId('control-connect').click()
    await page.getByTestId('control-disconnect').waitFor()
    await page.getByTestId('control-file-input').setInputFiles(path.resolve('examples/gcode/02-toe-clamps-uccnc.nc'))
    await page.waitForFunction(() => document.querySelector('[data-testid="control-preview-fit-program"]')?.getAttribute('aria-disabled') !== 'true')
    // Real simulator override command; readback is verified, never painted into the DOM.
    await page.getByTestId('control-ovr-feed').fill('110')
    await page.getByTestId('control-ovr-feed').press('Enter')
    await page.waitForFunction(() => document.querySelector('[data-testid="control-ovr-feed"]')?.getAttribute('aria-valuenow') === '110')
    await page.getByTestId('control-preview-view-iso').click()
    await page.getByTestId('control-preview-fit-program').click()
    const records = []
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height })
      await page.getByTestId('control-preview-rail').waitFor()
      await page.waitForTimeout(1200)
      const record = await page.evaluate(() => {
        const bounds = el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } }
        const rail = document.querySelector('[data-testid="control-preview-rail"]')
        const preview = document.querySelector('[data-testid="control-preview"]')
        return {
          url: location.href, theme: { mode: 'dark', app: getComputedStyle(document.querySelector('[data-ui2]')).getPropertyValue('--app') }, rail: bounds(rail), preview: bounds(preview),
          buttons: [...rail.querySelectorAll('button')].map(el => ({ text: el.textContent, ...bounds(el) })),
          chips: [...document.querySelectorAll('[data-testid="control-layer-row"] label')].map(el => ({ text: el.textContent, ...bounds(el) })),
          tool: document.querySelector('[data-testid="control-tool-glance"]')?.textContent,
          overflow: document.documentElement.scrollWidth > innerWidth,
        }
      })
      // A loaded program exposes Plan; the unloaded census missed this collision.
      const plan = await page.getByTestId('control-runfrom-plan').boundingBox()
      assert.ok(plan && plan.width > 0 && plan.height > 0, 'Plan is visible')
      const toggleControl = page.getByTestId('ui2-control-gcode-toggle')
      const toggle = await toggleControl.count() ? await toggleControl.boundingBox() : null
      if (toggle) {
        const intersects = plan.x < toggle.x + toggle.width && toggle.x < plan.x + plan.width
          && plan.y < toggle.y + toggle.height && toggle.y < plan.y + plan.height
        assert.equal(intersects, false, `${width}x${height}: Plan and G-code overlap: ${JSON.stringify({ plan, toggle })}`)
        // The same control must still open and close the existing drawer.
        await page.getByTestId('ui2-control-gcode-toggle').click()
        await page.locator('.control-gcode-list').waitFor({ state: 'visible' })
        await page.getByTestId('ui2-control-gcode-toggle').click()
        await page.locator('.control-gcode-list').waitFor({ state: 'hidden' })
      }
      const source = await page.locator('.control-program-source').boundingBox()
      assert.ok(source && plan.x >= source.x && plan.x + plan.width <= source.x + source.width + 1,
        `${width}x${height}: Plan stays inside its program bar`)
      record.programBar = { plan, toggle }
      const file = path.join(out, `control-main-dark-${width}x${height}.png`)
      fs.rmSync(runEvidencePath(file), { force: true })
      await page.mouse.move(1, 1)
      const shot = await captureProvenancedScreenshot({ page, outputPath: file,
        sourcePaths: ['src/components/machine/ProgramPanel.tsx', 'src/ui2/control/ControlRunLayout.tsx', 'src/i18n/locales/en/ui2-control.wo3298.ts', 'src/components/machine/ProgramPreview.tsx', 'src/components/machine/ToolGlance.tsx', 'src/components/machine/OverridePanel.tsx', 'src/ui2/control/PreviewViewControls.tsx', 'src/ui2/control/control.css'],
        screenshotOptions: { animations: 'disabled' },
        provenance: async p => new URL(p.url()).searchParams.get('newui') === '1'
          && await p.evaluate(async () => {
            const { useMachineControl } = await import('/src/store/machineControlStore.ts')
            const state = useMachineControl.getState()
            return state.connectionKind === 'simulator' && state.connectionPhase === 'connected' && state.stagedProgram !== null
          })
          && await p.getByTestId('control-preview-rail').isVisible()
          && (await p.getByTestId('control-preview-rail').innerText()).includes('PGM'),
      })
      records.push({ width, height, ...record, source: shot.sourceProvenance, sha256: shot.hash, bytes: fs.statSync(file).size })
      console.log(JSON.stringify(records.at(-1)))
    }
    if (sizes.some(([width, height]) => width === 3840 && height === 1905)) {
      fs.copyFileSync('docs/design/control/png/c1-run-dark.png', runEvidencePath(path.join(out, 'c1-run-dark.png')))
      const reference = await sharp('docs/design/control/png/c1-run-dark.png').metadata()
      const actual = await sharp(path.join(out, 'control-main-dark-3840x1905.png')).resize({ width: reference.width }).png().toBuffer()
      const size = await sharp(actual).metadata()
      const pair = path.join(out, 'c1-run-dark-side-by-side.png')
      fs.rmSync(runEvidencePath(pair), { force: true })
      await sharp({ create: { width: reference.width * 2, height: Math.max(reference.height, size.height), channels: 3, background: '#101217' } })
        .composite([{ input: 'docs/design/control/png/c1-run-dark.png', left: 0, top: 0 }, { input: actual, left: reference.width, top: 0 }]).png().toFile(runEvidencePath(pair))
    }
    fs.writeFileSync(runEvidencePath(path.join(out, 'capture.json')), JSON.stringify({ records, errors, capturedAt: new Date().toLocaleString('en-US', { timeZone: 'America/Chicago' }) + ' Central' }, null, 2))
    if (errors.length) throw new Error(JSON.stringify(errors))
  } finally { await browser.close() }
})
