import { runEvidencePath } from '../lib/evidence-paths.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { withViteCaptureServer, captureProvenancedScreenshot, dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'
const out = runEvidencePath(path.resolve('.test-scratch/src/tests/evidence/control-readable-sizes'))
fs.mkdirSync(runEvidencePath(out), { recursive: true })
const records = []
const errors = []
await withViteCaptureServer({ port: 5185, repoRoot: process.cwd(), timeoutMs: 300000 }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
  try {
    for (const ui of ['classic', 'new']) {
      const page = await browser.newPage({ viewport: { width: 3840, height: 1905 } })
      page.on('pageerror', error => errors.push(error.message))
      await page.goto(`${baseUrl}?newui=${ui === 'new' ? 1 : 0}`)
      await page.waitForFunction(() => !!window.__camStore)
      await dismissMachineModal(page)
      await page.getByTestId(ui === 'new' ? 'ui2-tab-control' : 'mode-tab-control').click()
      await page.getByTestId('control-kind-select').selectOption('simulator')
      await page.getByTestId('control-connect').click()
      await page.getByTestId('control-disconnect').waitFor()
      if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
      await page.getByTestId('control-home').click()
      await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 60000 })
      if (ui === 'new') await page.getByTestId('control-offsets-show-all').click()
      await page.getByTestId('control-file-input').setInputFiles(path.resolve('examples/gcode/02-toe-clamps-uccnc.nc'))
      for (const [width, height] of ui === 'new' ? [[3840,1905],[1920,1080],[1024,600]] : [[3840,1905],[1920,1080]]) {
        await page.setViewportSize({ width, height })
        await page.mouse.move(1, 1)
        await page.waitForTimeout(1200)
        const metrics = await page.evaluate(() => {
          const box = e => { if (!e) return null; const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return { width:r.width, height:r.height, font:parseFloat(s.fontSize), renderedFont:parseFloat(s.fontSize) * r.height / e.offsetHeight, text:e.textContent, padding:parseFloat(s.paddingLeft)+parseFloat(s.paddingRight), client:e.clientWidth, scroll:e.scrollWidth } }
          return { clipped:[...document.querySelectorAll('input.control-dro-work, input.control-dro-machine, .control-offsets-table input, .control-ovr-step, .control-ovr-value-input')].filter(e => e.getBoundingClientRect().width > 0 && e.scrollWidth > e.clientWidth + 1).map(e => e.getAttribute('data-testid') || e.textContent), work:box(document.querySelector('input.control-dro-work')), machine:box(document.querySelector('input.control-dro-machine')), offset:box(document.querySelector('.control-offsets-table input')), steps:[...document.querySelectorAll('.control-ovr-step')].map(box), value:box(document.querySelector('.control-ovr-value-input')), overflow:document.documentElement.scrollWidth > innerWidth, rapid:[...document.querySelectorAll('.control-ovr-seg')].map(box), scale:document.documentElement.dataset.uiScale }
        })
        const file = path.join(out, `${ui}-${width}x${height}.png`)
        fs.rmSync(runEvidencePath(file), { force:true })
        const shot = await captureProvenancedScreenshot({ page, outputPath:file, sourcePaths:['src/ui2/control/control.css', 'src/ui2/control/fitText.ts'], screenshotOptions:{ animations:'disabled' }, provenance:async p => await p.evaluate(async () => { const { getMachineController } = await import('/src/lib/machine/machineSession.ts'); const { useMachineControl } = await import('/src/store/machineControlStore.ts'); return getMachineController().homedThisSession() && useMachineControl.getState().stagedProgram !== null }) })
        records.push({ ui,width,height,...metrics,hash:shot.hash,source:shot.sourceProvenance })
        console.log(JSON.stringify(records.at(-1)))
        if (ui === 'new' && width === 1024) {
          await page.getByTestId('ui2-control-stack-tabs-right').getByRole('radio', { name:'Overrides' }).click()
          await page.mouse.move(1,1)
          await page.waitForTimeout(300)
          const extra = path.join(out,'new-1024x600-overrides.png')
          fs.rmSync(runEvidencePath(extra),{force:true})
          await page.screenshot({path:runEvidencePath(extra), animations:'disabled'})
        }
      }
      await page.close()
    }
  } finally { await browser.close() }
})
fs.writeFileSync(runEvidencePath(path.join(out,'measurements.json')), JSON.stringify(records,null,2))
// Native-pixel crops. Owner's original is 3838 x 1899; no enlargement or
// downsampling can make one side's text appear larger than it really is.
const panels = [
  ['owner-annotated.png', {left:20,top:420,width:635,height:1100}, 0, 40],
  ['owner-annotated.png', {left:3320,top:660,width:500,height:300}, 650, 40],
  ['new-3840x1905.png', {left:20,top:490,width:490,height:1100}, 1170, 40],
  ['new-3840x1905.png', {left:3320,top:660,width:500,height:330}, 1820, 40],
]
const tiles = []
for (const [file, rect, left, top] of panels) tiles.push({input:await sharp(path.join(out,file)).extract(rect).png().toBuffer(),left,top})
const title = Buffer.from('<svg width="2340" height="40"><text x="10" y="27" fill="white" font-family="sans-serif" font-size="22">Owner 11-07, original regions</text><text x="1180" y="27" fill="white" font-family="sans-serif" font-size="22">New UI, 3840 x 1905, same pixel scale</text></svg>')
const pair = path.join(out,'owner-vs-new-regions.png')
fs.rmSync(runEvidencePath(pair),{force:true})
await sharp({create:{width:2340,height:1150,channels:3,background:'#101217'}}).composite([...tiles,{input:title,left:0,top:0}]).png().toFile(runEvidencePath(pair))
  for (const width of [3840,1920]) {
    const newer = records.find(r => r.ui === 'new' && r.width === width)
    const classic = records.find(r => r.ui === 'classic' && r.width === width)
    for (const field of ['work','machine','offset']) assert.ok(newer[field].renderedFont >= classic[field].renderedFont, `${width} ${field}: ${newer[field].renderedFont} < Classic ${classic[field].renderedFont}`)
    for (const step of newer.steps) assert.ok(step.height >= 44, `${width}: step height ${step.height}`)
    assert.ok(Math.max(...newer.rapid.map(r => r.width)) - Math.min(...newer.rapid.map(r => r.width)) < 1, 'Rapid segments have equal widths')
  }
  for (const record of records.filter(r => r.ui === 'new')) {
    assert.equal(record.overflow, false)
    assert.deepEqual(record.clipped, [], `${record.width}: no clipped readouts or override labels`)
  }
  assert.deepEqual(errors, [], 'no page errors')
