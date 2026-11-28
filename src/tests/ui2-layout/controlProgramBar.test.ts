import path from 'node:path'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { CHROMIUM_CAPTURE_ARGS, dismissMachineModal, withViteCaptureServer } from '../../../tools/capture/lib/harness.mjs'

it('keeps Load and line controls aligned and retains program actions in Macros', async () => {
  await withViteCaptureServer({ port: 4662, repoRoot: path.resolve('.') }, async ({ baseUrl }) => {
    const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
    try {
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
      await page.goto(`${baseUrl}?newui=1`)
      await page.waitForFunction(() => !!(window as unknown as { __camStore: unknown }).__camStore,
        null, { timeout: 120_000 })
      await dismissMachineModal(page)
      const home = page.getByTestId('ui2-start-window')
      if (await home.isVisible()) await home.locator('[data-kit-close]').click()
      await page.getByTestId('ui2-tab-control').click()
      await page.locator('.control-program-source').waitFor()
      // Owner 2026-11-09: Show owns the view toggles; actions appear for a loaded program.
      expect(await page.locator('.control-program-source').count()).toBe(1)
      expect(await page.locator('.control-program-source [data-row]').count()).toBe(0)
      expect(await page.locator('.control-preview-empty').count()).toBe(0)
      // Owner 2026-11-18: Fit trace and Park + clamp live in the open Macros card,
      // including before a program is loaded; their availability follows the live gates.
      expect(await page.getByTestId('ui2-control-module-macros').getByTestId('control-fittrace').count()).toBe(1)
      expect(await page.getByTestId('control-fittrace').isDisabled()).toBe(true)
      await page.getByTestId('control-kind-select').selectOption('simulator')
      await page.getByTestId('control-connect').click()
      await page.getByTestId('control-disconnect').waitFor()
      await page.getByTestId('control-file-input').setInputFiles(path.resolve('examples/gcode/02-toe-clamps-uccnc.nc'))
      await page.getByTestId('control-runfrom-plan').waitFor()
      for (const [width, height] of [[1024, 600], [1920, 1080], [3840, 1907]]) {
        await page.setViewportSize({ width, height })
        await page.waitForTimeout(300)
        const row = page.locator('.control-program-source')
        expect(await row.getByTestId('control-layer-row').count()).toBe(0) // the source is the layer row itself
        for (const id of ['control-load-menu', 'control-runfrom-input', 'control-runfrom-plan']) {
          expect(await row.getByTestId(id).count(), `${width}: ${id} retained`).toBe(1)
        }
        for (const id of ['control-fittrace', 'control-clamp-pause']) {
          expect(await page.getByTestId(id).count(), `${width}: ${id} retained once`).toBe(1)
          expect(await page.getByTestId('ui2-control-module-macros').getByTestId(id).count(), `${width}: ${id} retained in Macros`).toBe(1)
        }
        expect(await page.getByTestId('control-program-context').count()).toBe(1)
        if (width >= 1920) {
          const rows = await row.evaluate(el => new Set([...el.children]
            .filter(child => child.getClientRects().length)
            .map(child => Math.round(child.getBoundingClientRect().y))).size)
          expect(rows, `${width}: at most two rows`).toBeLessThanOrEqual(2)
          const top = (await page.getByTestId('ui2-control-col-left').boundingBox())!.y
          for (const selector of ['.control-program-source', '.control-gcode-list', '.control-program-actions']) {
            expect(Math.abs((await page.locator(selector).boundingBox())!.y - top), `${width}: ${selector} top`).toBeLessThan(1)
          }
        }
        const rail = (await page.getByTestId('control-preview-rail').boundingBox())!
        const scale = await row.evaluate(el => Number(getComputedStyle(el.closest('[data-ui2]')!).getPropertyValue('--ui2-scale')) || 1)
        // Owner 2026-11-10: the rail starts level with Load, including compact Control.
        expect(Math.abs(rail.y - (await page.getByTestId('control-load-menu').boundingBox())!.y)).toBeLessThanOrEqual(1)
        const notes = page.locator('.control-setup-notes-anchor')
        if (await notes.count()) {
          const load = (await page.locator('.control-load-menu-anchor').first().boundingBox())!
          const note = (await notes.boundingBox())!
          expect(Math.abs(note.x - load.x - load.width - 8 * scale)).toBeLessThan(1)
          expect(Math.abs(note.y - load.y)).toBeLessThan(1)
        }
        await page.getByTestId('control-load-menu').click()
        const openFile = page.getByTestId('control-open-file')
        await openFile.scrollIntoViewIfNeeded()
        expect(await openFile.evaluate(el => {
          const b = el.getBoundingClientRect(), hit = document.elementFromPoint(b.x+b.width/2, b.y+b.height/2)
          return hit === el || el.contains(hit)
        }), `${width}: Load menu file action reachable`).toBe(true)
        await page.keyboard.press('Escape')
        await page.getByTestId('control-runfrom-plan').scrollIntoViewIfNeeded()
        expect(await page.getByTestId('control-runfrom-plan').evaluate(el => {
          const b = el.getBoundingClientRect(), hit = document.elementFromPoint(b.x+b.width/2, b.y+b.height/2)
          return hit === el || el.contains(hit)
        }), `${width}: Plan reachable`).toBe(true)
        const plan = await page.getByTestId('control-runfrom-plan').boundingBox()
        const source = await page.locator('.control-program-source').boundingBox()
        expect(plan, `${width}: Plan visible`).not.toBeNull()
        expect(source).not.toBeNull()
        expect(plan!.x).toBeGreaterThanOrEqual(source!.x)
        expect(plan!.x + plan!.width).toBeLessThanOrEqual(source!.x + source!.width + 1)
        const toggleControl = page.getByTestId('ui2-control-gcode-toggle')
        expect(await toggleControl.count()).toBe(width === 1024 ? 1 : 0)
        if (await toggleControl.count()) {
          const toggle = (await toggleControl.boundingBox())!
          expect(plan!.x < toggle.x + toggle.width && toggle.x < plan!.x + plan!.width
            && plan!.y < toggle.y + toggle.height && toggle.y < plan!.y + plan!.height,
          `${width}x${height}: Plan overlaps G-code`).toBe(false)
          await toggleControl.click()
          const listing = page.locator('.control-gcode-list')
          expect((await listing.boundingBox())!.height, 'drawer keeps usable listing height').toBeGreaterThan(100)
          const cube = page.getByTestId('control-preview-cube')
          expect(await cube.evaluate(el => {
            const b = el.getBoundingClientRect(), hit = document.elementFromPoint(b.x+b.width/2, b.y+b.height/2)
            return hit === el || el.contains(hit)
          }), 'drawer leaves cube reachable').toBe(true)
          await toggleControl.click()
        }
      }
      for (const id of ['left', 'right', 'gcode']) {
        const handle = page.getByTestId(`ui2-control-width-${id}`)
        const start = Number(await handle.getAttribute('aria-valuenow'))
        await handle.focus()
        await handle.press(id === 'left' ? 'ArrowRight' : 'ArrowLeft')
        expect(Number(await handle.getAttribute('aria-valuenow')), `${id}: resize retained`).toBeGreaterThan(start)
        await handle.press('Home')
      }
      const fold = page.getByTestId('control-position-toggle')
      const label = await fold.getAttribute('aria-label')
      await fold.click()
      expect(await fold.getAttribute('aria-label')).not.toBe(label)
      await fold.click()
      expect(await fold.getAttribute('aria-label')).toBe(label)
    } finally { await browser.close() }
  })
}, 180_000)
