// Design rules C2 (2026-11-18): which red is E-STOP? Real-app captures of every surface that shows
// a stop red, at 1680 x 979, DPR 1, dark theme: Control Main idle with a program loaded, Control in
// ALARM after E-STOP (CLEAR flashing), and the phone pendant. Run it once per code variant; the
// variants are real source edits (tools/capture/estop-reds/<variant>.patch), applied before the run.
// Usage: node tools/capture/estop-reds.mjs <outDir> [baseUrl]
// The dev server must already run (npx vite --port 5199 --strictPort).
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = path.resolve(process.argv[2] || 'tools/capture/out/estop-reds')
const baseUrl = process.argv[3] || 'http://127.0.0.1:5199/'
const repoRoot = path.resolve('.')
fs.mkdirSync(out, { recursive: true })

/** Every element painted in a red, with the colour and box, so a picture can be marked. */
const reds = () => {
  const box = el => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } }
  const parse = c => (c.match(/[\d.]+/g) || []).map(Number)
  const hex = ([r, g, b]) => '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('')
  const isRed = ([r, g, b, a = 1]) => a > 0.3 && r > 110 && r > g * 2 && r > b * 2
  const out = []
  for (const el of document.querySelectorAll('body *')) {
    if (!el.getClientRects().length || el.closest('svg, canvas')) continue
    const s = getComputedStyle(el)
    if (s.visibility === 'hidden') continue
    const b = box(el)
    if (b.w < 6 || b.h < 6) continue
    for (const [what, c] of [['fill', s.backgroundColor], ['edge', s.borderTopColor], ['text', s.color]]) {
      if (what === 'edge' && parseFloat(s.borderTopWidth) === 0) continue
      const v = parse(c)
      if (v.length >= 3 && isRed(v)) out.push({ what, colour: hex(v), testid: el.closest('[data-testid]')?.dataset.testid ?? '', cls: el.className.toString().slice(0, 60), text: (el.textContent || '').trim().slice(0, 20), ...b })
    }
  }
  return out
}

const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
const report = {}
try {
  const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
  await page.goto(baseUrl)
  await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
  await dismissMachineModal(page)
  const home = page.getByTestId('ui2-start-window')
  try { await home.waitFor({ state: 'visible', timeout: 10000 }); await home.locator('[data-kit-close]').click() } catch { /* no home */ }
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
  })
  await page.getByTestId('ui2-tab-control').click()
  if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
  await page.getByTestId('control-kind-select').selectOption('simulator')
  await page.getByTestId('control-connect').click()
  await page.getByTestId('control-disconnect').waitFor()
  if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
  await page.getByTestId('control-home').click()
  await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 60000 })
  await page.getByTestId('control-file-input').setInputFiles(path.join(repoRoot, 'examples/gcode/02-toe-clamps-uccnc.nc'))
  await page.mouse.move(1, 1)
  await page.waitForTimeout(2500)
  await page.screenshot({ path: path.join(out, '1-control-idle-1680x979.png'), animations: 'disabled' })
  report.idle = await page.evaluate(reds)

  // E-STOP pressed: the machine is in ALARM and CLEAR is offered
  await page.getByTestId('control-estop').click()
  await page.waitForTimeout(2000)
  await page.mouse.move(1, 1)
  await page.screenshot({ path: path.join(out, '2-control-estop-alarm-1680x979.png'), animations: 'disabled' })
  report.alarm = await page.evaluate(reds)
  await page.close()

  // the phone pendant, as it opens before pairing (its header carries HOLD and RESET)
  const phone = await browser.newPage({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1 })
  await phone.goto(new URL('pendant/app/index.html', baseUrl).href)
  await phone.waitForTimeout(3000)
  await phone.screenshot({ path: path.join(out, '3-pendant-412x915.png'), animations: 'disabled' })
  report.pendant = await phone.evaluate(reds)
  await phone.close()
} finally {
  await browser.close()
}
fs.writeFileSync(path.join(out, 'reds.json'), JSON.stringify(report, null, 2) + '\n')
for (const [k, v] of Object.entries(report)) console.log(k, [...new Set(v.map(r => `${r.colour} ${r.what} ${r.testid || r.cls}`))].slice(0, 14).join(' | '))
