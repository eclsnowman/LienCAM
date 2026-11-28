import path from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { captureProvenancedScreenshot, CHROMIUM_CAPTURE_ARGS, dismissMachineModal, withViteCaptureServer } from '../../../tools/capture/lib/harness.mjs'
import { closeBrowserHome } from '../support/newUiBrowser.mjs'

// Owner 2026-11-12, P1-ASK-OPMENU: the row menu opens into the workspace at the
// panel edge, and the operation toggle means Suppress/Enable.
it('opens the operation menu outside the tree, flips up at the bottom and dismisses without blocking the workspace', async () => {
  const stage = process.env.OP_MENU_CAPTURE
  const evidence = path.resolve('.test-scratch/src/tests/evidence/opmenu-workspace')
  if (stage) mkdirSync(evidence, { recursive: true })
  await withViteCaptureServer({ port: 4687, repoRoot: path.resolve('.'), watch: false }, async ({ baseUrl }) => {
    const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
    try {
      const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
      page.setDefaultTimeout(30_000)
      await page.addInitScript(() => localStorage.setItem('liencam.ui2.theme', 'dark'))
      // Owner 2026-11-25, P0-334: optional evidence pictures use the operator route.
      await page.goto(`${baseUrl}?newui=1`)
      await page.getByTestId('ui2-view').waitFor({ timeout: 180_000 })
      await closeBrowserHome(page)
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.evaluate(`import('/src/ui2/home/homeModel.ts').then(m => m.openProjectFile())`),
      ])
      await chooser.setFiles(path.resolve('Example Projects/Full Suite.camproject'))
      await page.waitForFunction('window.__camStore.getState().project.setups.some(s => s.operations.some(o => /adaptive clearing/i.test(o.name)))', null, { timeout: 180_000 })
      await page.getByTestId('project-open-indicator').waitFor({ state: 'detached', timeout: 180_000 })
      await dismissMachineModal(page)
      await page.getByTestId('ui2-tab-toolpath').click()
      const opId = String(await page.evaluate("window.__camStore.getState().project.setups.find(s => s.name === 'Setup 1').operations.find(o => /adaptive clearing/i.test(o.name)).id"))
      const row = page.getByTestId(`ui2-op-${opId}`)
      const toggle = page.getByTestId(`ui2-op-suppress-${opId}`)
      const more = page.getByTestId(`ui2-op-menu-${opId}`)
      const menu = page.getByTestId(`ui2-op-menu-list-${opId}`)
      const tree = page.locator('[data-ui2-card="browser"]')
      await row.scrollIntoViewIfNeeded()
      await row.hover()
      await more.click()
      await menu.waitFor()
      const geometry = async () => ({
        tree: await tree.boundingBox(), row: await row.boundingBox(),
        button: await more.boundingBox(), menu: await menu.boundingBox(),
      })
      const measurements: Record<string, unknown> = {
        viewport: await page.evaluate(() => ({ innerWidth, innerHeight, DPR: devicePixelRatio })),
        open: await geometry(),
      }
      const shots: Record<string, Awaited<ReturnType<typeof captureProvenancedScreenshot>>> = {}
      const capture = async (key: string) => {
        if (!stage) return
        shots[key] = await captureProvenancedScreenshot({
          page, outputPath: path.join(evidence, `${stage}-${key}.png`),
          provenance: async () => await page.getByTestId('ui2-tab-toolpath').getAttribute('aria-selected') === 'true'
            && await row.isVisible(),
        })
      }
      await capture('more')
      // Escape also supplies the baseline capture route before the menu has a
      // dismissal handler. Clicking More closes it on both source versions.
      await more.click()
      await row.hover()
      await toggle.focus()
      measurements.enabledLabel = await toggle.getAttribute('aria-label')
      await capture('toggle-on')
      await toggle.click()
      await toggle.focus()
      measurements.suppressedLabel = await toggle.getAttribute('aria-label')
      await capture('toggle-off')
      if (stage) {
        writeFileSync(path.join(evidence, `${stage}-measurements.json`), JSON.stringify(measurements, null, 2) + '\n')
        writeFileSync(path.join(evidence, `${stage}-provenance.json`), JSON.stringify({
          schemaVersion: 1,
          shots: Object.fromEntries(Object.entries(shots).map(([name, shot]) => [name, {
            ...shot.sourceProvenance, screenshotBytes: shot.bytes, screenshotSha256: shot.hash,
          }])),
        }, null, 2) + '\n')
      }

      const open = measurements.open as Awaited<ReturnType<typeof geometry>>
      expect(open.menu!.x, 'the menu must not cover the tree panel').toBeGreaterThanOrEqual(open.tree!.x + open.tree!.width)
      expect(open.menu!.y).toBeCloseTo(open.row!.y, 0)
      expect(await toggle.getAttribute('aria-label')).toBe('Enable')
      expect(await toggle.locator('xpath=ancestor::*[@data-glyph][1]').getAttribute('data-glyph')).toBe('suppress')

      await row.hover()
      await more.click()
      await page.keyboard.press('Escape')
      expect(await menu.count()).toBe(0)
      await more.click()
      // A press on a workspace control closes the menu and still performs its action.
      await page.getByTestId('ui2-tab-setup').click()
      expect(await menu.count()).toBe(0)
      expect(await page.getByTestId('ui2-tab-setup').getAttribute('aria-selected')).toBe('true')
      await page.getByTestId('ui2-tab-toolpath').click()

      // Force this same row near the bottom by resizing and scrolling the actual tree.
      await page.setViewportSize({ width: 1680, height: 480 })
      await row.scrollIntoViewIfNeeded()
      await row.hover()
      await more.click()
      const bottom = await geometry()
      expect(bottom.menu!.x).toBeGreaterThanOrEqual(bottom.tree!.x + bottom.tree!.width)
      expect(bottom.menu!.y).toBeLessThan(bottom.row!.y)
      expect(bottom.menu!.y).toBeGreaterThanOrEqual(0)
      expect(bottom.menu!.y + bottom.menu!.height).toBeLessThanOrEqual(480)
      expect(await menu.getAttribute('data-view-obstacle')).not.toBeNull()
    } finally { await browser.close() }
  })
}, 600_000)
