import { runEvidencePath } from '../lib/evidence-paths.mjs'
// Owner 2026-11-10: compare two ribbon Playback variants against the same loaded project.
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS, captureProvenancedScreenshot, persistCaptureProvenance } from './lib/harness.mjs'

const tag = process.argv[2] || 'before'
if (!['before', 'a', 'b', 'b2'].includes(tag)) throw new Error('Expected before, a, b or b2')
const out = runEvidencePath(path.resolve('.test-scratch/src/tests/evidence/sim-playback'))
fs.mkdirSync(runEvidencePath(out), { recursive: true })
const project = 'examples/01-fixture-plate/fixture-plate.camproject'
await withViteCaptureServer({ port: 5198, repoRoot: process.cwd(), timeoutMs: 300000 }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 })
    await page.addInitScript(() => localStorage.setItem('liencam.ui2.theme', 'dark'))
    await page.goto(new URL('?newui=1', baseUrl).href, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.__camStore, null, { timeout: 120000 })
    await dismissMachineModal(page)
    await closeHomeWindow(page)
    await page.evaluate(async text => { await window.__camStore.getState().loadProjectFromFile(text) }, fs.readFileSync(project, 'utf8'))
    await page.getByTestId('ui2-view').waitFor({ timeout: 120000 })
    await page.getByTestId('ui2-tab-toolpath').click()
    await page.evaluate(() => {
      const s = window.__camStore.getState()
      const setup = s.project.setups.find(x => x.operations.length > 0)
      s.setActiveSetup(setup.id)
      s.setActiveOperation(null)
      if (setup.operations.some(o => o.status === 'pending')) void s.computeAllToolpaths()
    })
    await page.waitForFunction(() => window.__camStore.getState().project.setups.every(s => s.operations.every(o => !['computing', 'pending'].includes(o.status))), null, { timeout: 600000 })
    await page.getByTestId('sim-mode-simulate').click()
    await page.waitForFunction(`import('/src/components/simulation/simController.ts').then(m => !m.getSimSnapshot().idle && m.getSimSnapshot().totalMs > 0)`, null, { timeout: 300000 })
    await page.waitForTimeout(1500)
    const provenance = async () => await page.getByTestId('sim-strip').isVisible() && await page.getByTestId('sim-card').isVisible()
    const full = await captureProvenancedScreenshot({ page, outputPath: path.join(out, `sim-playback-${tag}.png`), provenance, screenshotOptions: { scale: 'css' } })
    const ribbon = await page.getByTestId(tag === 'b2' ? 'sim-strip' : 'ui2-group-sim-mode').boundingBox()
    const clip = tag === 'b2' ? ribbon : { x: 0, y: Math.max(0, ribbon.y - 4), width: 1120, height: ribbon.height + 8 }
    const zoom = await captureProvenancedScreenshot({ page, outputPath: path.join(out, `sim-playback-${tag}-${tag === 'b2' ? 'bar' : 'ribbon'}-2x.png`), provenance, screenshotOptions: { clip } })
    persistCaptureProvenance({ provenancePath: path.join(out, `${tag}-provenance.json`), shots: { full, zoom } })
    const measurements = await page.evaluate(() => ['ui2-ribbon-rewind', 'ui2-ribbon-playPause', 'ui2-ribbon-skipEnd', 'sim-ribbon-stock-removal', 'ui2-ribbon-section', 'ui2-ribbon-cycleTime'].map(id => {
      const el = document.querySelector(`[data-testid="${id}"]`)
      const rect = sel => { const node = el?.querySelector(sel); if (!node) return null; const r = node.getBoundingClientRect(); const c = getComputedStyle(node); return { x: r.x, y: r.y, width: r.width, height: r.height, fontSize: c.fontSize, fontWeight: c.fontWeight } }
      return { id, present: !!el, icon: rect('.kit-icon'), label: rect('.kit-button-label'), lamp: !!el?.querySelector('.kit-lamp') }
    }))
    if (tag === 'a') {
      assert(measurements.every(m => m.present && !m.lamp), 'Ribbon buttons must have no lamp')
      assert.equal(new Set(measurements.map(m => m.icon.y)).size, 1, 'Icon baselines')
      assert.equal(new Set(measurements.map(m => m.label.y)).size, 1, 'Label baselines')
      assert(measurements.every(m => m.icon.width === 32 && m.icon.height === 32 && m.label.fontSize === '11px'), 'Shared ribbon sizes')
    }
    if (tag === 'b' || tag === 'b2') {
      assert(measurements.slice(0, 3).every(m => !m.present), 'No duplicate transport controls')
      assert.equal(await page.getByTestId('sim-ribbon-speed').count(), 0)
      assert(await page.getByTestId('sim-strip-speed').isVisible(), 'Speed remains in the bottom bar')
    }
    if (tag === 'b2') {
      const bar = await page.evaluate(() => {
        const ids = ['sim-strip-start', 'sim-strip-play', 'sim-strip-end', 'sim-strip-speed', 'sim-strip-time', 'sim-strip-bar', 'sim-strip-total']
        return ids.map(id => {
          const el = document.querySelector(`[data-testid="${id}"]`)
          const r = el.getBoundingClientRect()
          return { id, x: r.x, y: r.y, width: r.width, height: r.height }
        })
      })
      assert(bar.every((r, i) => i === 0 || r.x >= bar[i - 1].x + bar[i - 1].width), 'Transport, speed, elapsed, scrubber, total order')
      assert(bar.slice(0, 4).every(r => r.height === bar[0].height && r.y === bar[0].y), 'Shared control height and baseline')
      fs.writeFileSync(runEvidencePath(path.join(out, 'b2-bar-measurements.json')), JSON.stringify(bar, null, 2) + '\n')
    }
    fs.writeFileSync(runEvidencePath(path.join(out, `${tag}-measurements.json`)), JSON.stringify({ project, viewport: '1600x1000', theme: 'dark', measurements }, null, 2) + '\n')
    console.log(JSON.stringify(measurements))
  } finally { await browser.close() }
})
