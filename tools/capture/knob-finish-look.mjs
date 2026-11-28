// The owner 11-18 knob finish root cause: look at the knob's finishes in the running app.
// node tools/capture/knob-finish-look.mjs <outDir> [baseUrl]
// Opens examples/06-knob-handwheel/knob-handwheel.camproject, waits for every toolpath, then saves
// pictures of the Parallel finish lines and of the simulated stock at the end of the job, several views.
import { chromium } from 'playwright'
import path from 'node:path'
import { mkdirSync } from 'node:fs'
import { waitForShell, openKit, waitForToolpaths, enterTab, enterSimulate, seek, simAt, waitFor, viewCommand, readAppState } from './lib/newui.mjs'

const out = path.resolve(process.argv[2] ?? 'knob-look')
const baseUrl = process.argv[3] ?? 'http://127.0.0.1:5197/'
mkdirSync(out, { recursive: true })
const kit = path.resolve(process.env.KIT ?? 'examples/06-knob-handwheel/knob-handwheel.camproject')
const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
page.on('pageerror', e => console.log('[pageerror]', e.message))
const shot = async name => { await page.waitForTimeout(1500); await page.screenshot({ path: path.join(out, name + '.png') }); console.log('saved', name) }
// Iso, top, then the iso rolled to look along the side walls (drag = orbit), zoomed in on the knob.
const looks = async prefix => {
  await viewCommand(page, 'view.fitAll'); await viewCommand(page, 'view.iso'); await shot(prefix + '-iso')
  await viewCommand(page, 'view.top'); await shot(prefix + '-top')
  await viewCommand(page, 'view.iso')
  for (const [k, dx, dy] of [['side-a', 0, 140], ['side-b', 260, 140]]) {
    await page.mouse.move(1000, 450); await page.mouse.down(); await page.mouse.move(1000 + dx, 450 + dy, { steps: 12 }); await page.mouse.up()
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -300)
    await shot(prefix + '-' + k)
  }
}
await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 180_000 })
await waitForShell(page)
await openKit(page, kit)
const t0 = Date.now()
await waitForToolpaths(page, 1_800_000)
console.log('toolpaths ready in', ((Date.now() - t0) / 1000).toFixed(1), 's')
const state = await readAppState(page)
for (const op of state.project.setups.flatMap(s => s.operations)) console.log('op', op.name, op.type, op.status)
await enterTab(page, 'toolpath')
await shot('01-toolpath-all')
// Each finish alone: click its row in the operation browser by name.
for (const name of (process.env.KIT_OPS ?? '3D Finish 2,Waterline Finish 3').split(',')) {
  const row = page.getByText(name, { exact: false }).first()
  if (await row.isVisible().catch(() => false)) { await row.click(); await shot('02-' + name.replace(/\W+/g, '-')) }
}
await looks('03-lines')
await enterSimulate(page)
const at = await seek(page, 1)
await waitFor(page, () => simAt(page, { at }), { timeout: 600_000, label: 'stock at end' }).catch(e => console.log('sim wait', e.message))
await shot('10-sim-end')
await looks('11-sim')
await browser.close()
