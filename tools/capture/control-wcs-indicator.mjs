// Architect 11-18: the program's work offset while another is active - main's yellow note under
// the left column vs the branch's amber mark on the program's WCS button (+ its tooltip).
// Usage: node tools/capture/control-wcs-indicator.mjs <outDir> [baseUrl]   SIZES=1680x979,1680x1050
// Simulator; the dev server must already run. G54 and G57 set, a G54 file loaded, then G57 selected.
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = path.resolve(process.argv[2] || 'tools/capture/out/control-wcs-indicator')
const baseUrl = process.argv[3] || 'http://127.0.0.1:5199/'
const sizes = (process.env.SIZES || '1680x979,1680x1050').split(',').map(s => s.split('x').map(Number))
fs.mkdirSync(out, { recursive: true })
const file = path.join(out, 'g54-program.nc')
fs.writeFileSync(file, ['G21 G90 G54', 'G0 X0 Y0 Z5', 'G1 Z-2 F300', 'G1 X60 F800', 'G1 Y40', 'G1 X0', 'G1 Y0', 'G0 Z5', 'M30', ''].join('\n'))

async function mdi(page, line) {
  const r = await page.evaluate(async (l) => {
    const m = await import('/src/lib/machine/machineSession.ts')
    const res = await m.sendAppCommandAwait(l)
    return res ? { ok: res.ok } : null
  }, line)
  if (!r?.ok) throw new Error(`${line}: ${JSON.stringify(r)}`)
}

const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
const facts = {}
try {
  for (const [width, height] of sizes) {
    const size = `${width}x${height}`
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.goto(baseUrl)
    await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
    await dismissMachineModal(page)
    const home = page.getByTestId('ui2-start-window')
    try { await home.waitFor({ state: 'visible', timeout: 10000 }); await home.locator('[data-kit-close]').click() } catch { /* no Home */ }
    await page.evaluate(async () => {
      const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
      useUiPrefs.getState().setUiColorMode('dark')
      // The owner's machine (MERGE-READY item 5): LienCNC V2 on the project and the Control session.
      const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts')
      const machine = createLienCncMachine()
      const st = window.__camStore.getState()
      st.addMachineToLibrary?.(machine)
      st.setProjectMachine(machine)
      st.setControlSessionMachine(machine)
      window.__camStore.setState({ machineChoiceRequired: false })
    })
    await page.getByTestId('ui2-tab-control').click()
    if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
    await page.getByTestId('control-kind-select').selectOption('simulator')
    await page.getByTestId('control-connect').click()
    await page.getByTestId('control-disconnect').waitFor()
    if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
    await page.getByTestId('control-home').click()
    await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 60000 })
    await mdi(page, 'G10 L2 P1 X100 Y100 Z50')
    await mdi(page, 'G10 L2 P4 X300 Y200 Z40')
    await page.getByTestId('control-file-input').setInputFiles(file)
    await page.waitForTimeout(2000)
    // G57 picked the way the Work offsets panel's button does (selectWorkOffset).
    await page.evaluate(async () => { (await import('/src/lib/machine/machineSession.ts')).selectWorkOffset('G57') })
    await page.waitForTimeout(1500)
    await page.mouse.move(1, 1)
    await page.waitForTimeout(500)
    await page.screenshot({ path: path.join(out, `wcs-${size}.png`), animations: 'disabled' })
    const mark = page.locator('.control-wcs-program-elsewhere').first()
    facts[size] = {
      machine: await page.evaluate(() => window.__camStore.getState().project.machine?.name ?? null),
      activeWcs: await page.evaluate(async () => (await import('/src/store/machineControlStore.ts')).useMachineControl.getState().activeWcs),
      note: await page.getByTestId('control-program-mismatch').innerText().catch(() => null),
      noteHeight: await page.getByTestId('control-program-mismatch').evaluate(e => e.getBoundingClientRect().height).catch(() => null),
      markTooltip: await mark.getAttribute('data-tooltip').catch(() => null),
      errors,
    }
    if (await mark.count()) {
      await mark.hover()
      await page.waitForTimeout(1200)
      await page.screenshot({ path: path.join(out, `wcs-tooltip-${size}.png`), animations: 'disabled' })
    }
    console.log(size, JSON.stringify(facts[size]))
    await page.close()
  }
} finally {
  await browser.close()
}
fs.writeFileSync(path.join(out, 'facts.json'), JSON.stringify(facts, null, 2) + '\n')
