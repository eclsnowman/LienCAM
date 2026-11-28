// P4-115 public screen: the tool-change Z hold on a machine with no tool setter (#2438), real app,
// Sample hobby router (GRBL) on the app simulator, its own text route. A T1 -> T2 file written with
// M6; the start's own change is answered so the shot is the mid-program change: held, CYCLE START
// dark, "Held for a tool change - fit T2, set its G54 Z zero, then press CYCLE START."
// Usage: xvfb-run -a node tools/capture/tool-change-z-hold.mjs <outDir> [baseUrl]
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = path.resolve(process.argv[2] || 'tools/capture/out/tool-change-z-hold')
const baseUrl = process.argv[3] || 'http://127.0.0.1:5199/'
fs.mkdirSync(out, { recursive: true })
const PROGRAM = [
  '(Bracket - rough T1, finish T2)', 'G90 G94 G17 G21', 'G54', 'T1 M6', 'M3 S12000',
  'G0 X10 Y10 Z5', 'G1 Z-1 F300', 'G1 X60 F600', 'G1 Y40', 'G1 X10', 'G1 Y10', 'G0 Z5', 'M5',
  'T2 M6', 'M3 S16000', 'G0 X10 Y10 Z5', 'G1 Z-1.5 F300', 'G1 X60 F800', 'G1 Y40', 'G1 X10', 'G1 Y10', 'G0 Z15', 'M5', 'M30', '',
].join('\n')
const programPath = path.join(out, 'bracket-two-tools.nc')
fs.writeFileSync(programPath, PROGRAM)

const browser = await chromium.launch({ headless: false, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
page.on('pageerror', e => console.log('pageerror', e.message))
const consoleText = () => page.locator('.control-console-panel').innerText().catch(() => '')
const cycleStart = () => page.getByTestId('control-cyclestart')
try {
  await page.goto(baseUrl)
  await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
  await dismissMachineModal(page)
  const home = page.getByTestId('ui2-start-window')
  try { await home.waitFor({ state: 'visible', timeout: 10000 }); await home.locator('[data-kit-close]').click() } catch {}
  await page.evaluate(async () => { const { useUiPrefs } = await import('/src/store/uiPrefs.ts'); useUiPrefs.getState().setUiColorMode('dark') })
  await page.getByTestId('ui2-tab-control').click()
  if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
  await page.getByTestId('control-kind-select').selectOption('simulator')
  await page.getByTestId('control-connect').click()
  await page.getByTestId('control-disconnect').waitFor()
  if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
  await page.getByTestId('control-home').click()
  await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 60000 })
  await page.waitForTimeout(1500)
  // Over the middle of the table, tool down near the stock, XY zero set there, as an operator would
  const mdi = page.getByTestId('control-mdi-input')
  for (const line of ['G53 G0 X-200 Y-200', 'G53 G0 Z-40', 'G10 L20 P1 X0 Y0']) {
    await mdi.fill(line); await mdi.press('Enter'); await page.waitForTimeout(3000)
  }
  await page.getByTestId('control-file-input').setInputFiles(programPath)
  await page.waitForTimeout(3000)
  // The operator's own steps: the start asks for T1's Z zero, so zero Z and press CYCLE START; the
  // program then runs to the T2 change, where the shot is taken.
  let shot = false
  let zeroedT1 = false
  for (let t = 0; t < 400 && !shot; t++) {
    const text = await consoleText()
    const last = text.split('\n').filter(Boolean).slice(-3).join(' | ')
    if (t % 10 === 0) console.log(t, last.slice(0, 300))
    if (/fit T2, set its G54 Z zero/.test(await page.locator('body').innerText())) {
      await page.waitForTimeout(1500)
      await page.mouse.move(1, 1); await page.waitForTimeout(800)
      await page.screenshot({ path: path.join(out, 'tool-change-z-hold-1680x979.png'), animations: 'disabled' })
      console.log('SHOT', last, '| CYCLE START enabled:', await cycleStart().isEnabled())
      shot = true
      await page.getByTestId('control-console-toggle').first().click().catch(() => {})
      await page.waitForTimeout(800)
      fs.writeFileSync(path.join(out, 'console.txt'), await page.getByTestId('control-console').innerText())
      await page.screenshot({ path: path.join(out, 'console-open.png') })
    } else if (/fit T1, set its Z zero|Set Z zero for T1/.test(last) && !zeroedT1) {
      await page.getByTestId('control-zero-z').click(); await page.waitForTimeout(1200)
      zeroedT1 = true
      console.log('ZEROED Z at', t)
      await page.waitForTimeout(1000)
      if (await cycleStart().isEnabled()) await cycleStart().click()
    } else if (zeroedT1 && t % 4 === 0) {
      await page.screenshot({ path: path.join(out, `trace-${String(t).padStart(3, '0')}.png`) })
    } else if (!zeroedT1 && t % 6 === 0 && await cycleStart().isEnabled()) {
      await cycleStart().click()
    }
    await page.waitForTimeout(500)
  }
  if (!shot) { console.log('NO SHOT', await consoleText()); await page.getByTestId('control-console-toggle').first().click().catch(() => {}); await page.waitForTimeout(500); console.log('FULL', await consoleText()); await page.screenshot({ path: path.join(out, 'debug-no-shot.png') }) }
} finally { await browser.close() }
