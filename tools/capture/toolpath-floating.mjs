import { runEvidencePath } from '../lib/evidence-paths.mjs'
// Owner 2026-11-08: Toolpaths and Simulate share Setup/Design's floating shell.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { withViteCaptureServer, dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const tag = process.env.CAPTURE_TAG || 'after'
const out = runEvidencePath(path.resolve('.test-scratch/src/tests/evidence/toolpath-floating'))
fs.mkdirSync(runEvidencePath(out), { recursive: true })
const records = []
await withViteCaptureServer({ port: 5194, repoRoot: process.cwd(), timeoutMs: 300000 }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
    await page.addInitScript(() => localStorage.setItem('liencam.ui2.theme', 'dark'))
    await page.goto(`${baseUrl}?newui=1`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.__camStore, null, { timeout: 120000 })
    await dismissMachineModal(page)
    await page.getByTestId('ui2-home').click()
    const chooser = page.waitForEvent('filechooser')
    await page.getByTestId('ui2-home-open').click()
    await (await chooser).setFiles(path.resolve('examples/01-fixture-plate/fixture-plate.camproject'))
    await page.locator('.ui2-docname-text').filter({ hasText: '01 Fixture plate' }).waitFor({ timeout: 120000 })
    await page.getByTestId('ui2-tab-toolpath').click()
    await page.waitForTimeout(1500)
    for (const [width, height] of [[1920, 1080], [3840, 2000]]) {
      await page.setViewportSize({ width, height })
      await page.getByTestId('sim-mode-toolpaths').click()
      await page.evaluate(() => window.__camStore.getState().setActiveOperation(null))
      for (const mode of ['list', 'operation', 'playing']) {
        if (mode === 'operation') {
          await page.getByText('Thread Mill 3', { exact: true }).first().click()
          await page.locator('.opcard .kit-card-header').filter({ hasText: 'Thread Mill 3' }).waitFor()
        }
        if (mode === 'playing') {
          await page.getByTestId('sim-mode-simulate').click()
          await page.waitForFunction(async () => {
            const m = await import('/src/components/simulation/simController.ts')
            return !m.getSimSnapshot().idle && m.getSimSnapshot().totalMs > 0
          }, null, { timeout: 300000 })
          await page.getByTestId('sim-strip-play').click()
          await page.locator('[data-testid="sim-strip-play"] .kit-icon[data-icon="pause-bars"]').waitFor()
        }
        await page.waitForTimeout(mode === 'playing' ? 600 : 800)
        const geometry = await page.evaluate(() => {
          const root = document.querySelector('.ui2-cam[data-active="true"]')
          const box = el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } }
          return { floating: root.dataset.floating, main: box(document.querySelector('.ui2-main')),
            view: box(root.querySelector('.ui2-view')), canvas: box(root.querySelector('canvas')),
            panels: [...root.querySelectorAll(':scope > .ui2-panelslot')].map(box),
            show: box(pageElement('ui2-showcard')), toolbar: box(pageElement('ui2-viewtoolbar')) }
          function pageElement(id) { return document.querySelector(`[data-testid="${id}"]`) }
        })
        records.push({ width, height, mode, ...geometry })
        await page.screenshot({ path: runEvidencePath(path.join(out, `${tag}-${width}x${height}-${mode}.png`)) })
        if (tag === 'after') {
          assert.equal(geometry.floating, 'true')
          assert.equal(Math.round(geometry.view.x), 0)
          assert.equal(Math.round(geometry.view.w), width)
          assert.ok(geometry.panels[0].h < geometry.main.h - 50, 'Operations must use content height')
          const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
          assert.ok(geometry.panels.every(p => !overlap(p, geometry.show)), 'Show must clear panels')
        }
        if (mode === 'playing') await page.getByTestId('sim-strip-play').click()
      }
    }
  } finally { await browser.close(); fs.writeFileSync(runEvidencePath(path.join(out, `${tag}-geometry.json`)), JSON.stringify(records, null, 2) + '\n') }
})
