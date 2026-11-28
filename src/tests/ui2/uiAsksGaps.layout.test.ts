// Owner 2026-11-08: clear every floating surface and align both Run rows within half a pixel.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import { CHROMIUM_CAPTURE_ARGS, closeHomeWindow, dismissMachineModal, withViteCaptureServer } from '../../../tools/capture/lib/harness.mjs'

const output = process.env.UI_ASKS_CAPTURE
const evidence = path.resolve('.test-scratch/src/tests/evidence/ui-asks-1108/fix')
async function capture(page: Page, item: string) {
  if (!output) return
  mkdirSync(evidence, { recursive: true })
  await page.mouse.move(1000, 500)
  await page.screenshot({ path: path.join(evidence, `${item}-${output}.png`) })
}
const settle = (page: Page) => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))

it('keeps real in-view edits clear of floating surfaces and measures shared Run columns', async () => {
  await withViteCaptureServer({ port: Number(process.env.UI_ASKS_PORT ?? 4689), repoRoot: path.resolve('.'), timeoutMs: 180_000, watch: false }, async ({ baseUrl }) => {
    const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
    try {
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
      page.setDefaultTimeout(20_000)
      await page.goto(`${baseUrl}?newui=1`)
      await page.waitForFunction('!!window.__camStore')
      await dismissMachineModal(page)
      // Home intentionally opens at startup; leave it before using Setup's controls.
      await closeHomeWindow(page)
      await page.evaluate(async () => {
        const load = new Function('p', 'return import(p)')
        const { useUiPrefs } = await load('/src/store/uiPrefs.ts')
        useUiPrefs.getState().setUiColorMode('dark')
      })
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('parts-import').click()])
      await chooser.setFiles(path.resolve('src/tests/fixtures/WO-2935/attempt3/Plate-NEMA17.stl'))
      await page.waitForFunction('window.__camStore.getState().project.geometry.length > 0')
      await page.getByRole('button', { name: 'OK', exact: true }).last().click()
      await page.getByTestId('ui2-ribbon-workholding.vise').click()
      await page.getByRole('button', { name: 'Place on Bed 1', exact: true }).click()
      await page.getByRole('button', { name: 'OK', exact: true }).last().click()
      await page.getByTestId('ui2-tab-toolpath').click()
      await page.getByTestId('ui2-ribbon-new-face').click()
      await page.getByTestId('operation-card-starter-tools').click()
      await page.getByRole('button', { name: 'Create', exact: true }).click()
      await page.getByTestId('ui2-ribbon-generate').click()
      await page.waitForFunction('window.__camStore.getState().project.setups[0].operations.every(o => o.status === "ready")', null, { timeout: 90_000 })
      await page.getByTestId('ui2-vtool-fit').click()
      await page.getByTestId('ui2-vtool-look').click()
      await settle(page)
      const edits = () => page.evaluate(() => {
        const show = document.querySelector('[data-testid="ui2-showcard"]')!.getBoundingClientRect()
        return [...document.querySelectorAll<HTMLElement>('[data-view-edit]')].map(el => ({
          id: el.dataset.viewEdit, hidden: el.dataset.densityHidden,
          boxes: [...el.querySelectorAll<HTMLElement>('.inview-box, .inview-grip')].map(box => {
            const r = box.getBoundingClientRect()
            return { x: r.x, y: r.y, width: r.width, height: r.height,
              overlapsShow: r.left < show.right && r.right > show.left && r.top < show.bottom && r.bottom > show.top }
          }),
        }))
      })
      const open = await edits()
      await capture(page, '14')
      const overlapping = open.filter(e => e.boxes.some(b => b.overlapsShow))
      expect.soft(overlapping.length, 'scene must reproduce an edit under the open Show card').toBeGreaterThan(0)
      expect.soft(overlapping.every(e => e.hidden === 'true'), 'Show must remain unobscured').toBe(true)
      await page.getByTestId('ui2-vtool-look').click()
      await settle(page)
      const closed = await edits()
      expect.soft(closed.some(e => overlapping.some(o => o.id === e.id) && e.hidden === 'false'), 'closing the card reveals the edit').toBe(true)

      // Move the real side card across an edit, then move it clear. Its slot is outside the view.
      const targetId = await page.locator('[data-view-edit][data-density-hidden="false"] .inview-box').first()
        .evaluate(el => el.closest<HTMLElement>('[data-view-edit]')!.dataset.viewEdit)
      const target = page.locator(`[data-view-edit="${targetId}"] .inview-box`)
      const targetBox = await target.boundingBox()
      expect(targetBox).not.toBeNull()
      const panel = page.locator('.ui2-cam[data-active="true"] > .ui2-panelslot[data-side="properties"]')
      const savedStyle = await panel.getAttribute('style')
      await target.locator('input').focus()
      await panel.evaluate((el, box) => {
        const r = el.getBoundingClientRect()
        el.style.transform = `translate(${box!.x - r.x}px, ${box!.y - r.y}px)`
      }, targetBox)
      await settle(page)
      expect.soft(await target.evaluate(el => el.closest<HTMLElement>('[data-view-edit]')!.dataset.densityHidden), 'side panel collision').toBe('true')
      expect.soft(await target.evaluate(el => el.contains(document.activeElement)), 'hidden edit releases keyboard focus').toBe(false)
      await panel.evaluate(el => { el.style.visibility = 'hidden' })
      await settle(page)
      expect.soft(await target.evaluate(el => el.closest<HTMLElement>('[data-view-edit]')!.dataset.densityHidden), 'hidden panel reserves no space').toBe('false')
      await panel.evaluate((el, style) => { el.setAttribute('style', style ?? '') }, savedStyle)
      await settle(page)
      expect.soft(await target.evaluate(el => el.closest<HTMLElement>('[data-view-edit]')!.dataset.densityHidden)).toBe('false')

      // The real context menu is portaled outside the view and the panel slots.
      await page.locator('[data-kit="BrowserRow"]').filter({ hasText: 'Face 1' }).last().click({ button: 'right' })
      const popover = page.locator('[data-kit="ContextMenu"]').last()
      await popover.waitFor()
      expect(await popover.evaluate(el => el.closest('.ui2-view, .ui2-panelslot') === null)).toBe(true)
      await popover.evaluate((el, box) => {
        const r = el.getBoundingClientRect()
        el.style.transform = `translate(${box!.x - r.x}px, ${box!.y - r.y}px)`
      }, targetBox)
      await settle(page)
      expect.soft(await target.evaluate(el => el.closest<HTMLElement>('[data-view-edit]')!.dataset.densityHidden), 'popover collision').toBe('true')
      await page.keyboard.press('Escape')
      await settle(page)
      expect.soft(await target.evaluate(el => el.closest<HTMLElement>('[data-view-edit]')!.dataset.densityHidden)).toBe('false')

      await page.getByTestId('ui2-tab-control').click()
      await page.getByTestId('control-kind-select').selectOption('simulator')
      await page.getByTestId('control-connect').click()
      await page.getByTestId('control-disconnect').waitFor()
      const columns = []
      for (const width of [472, 1024]) {
        await page.getByTestId('ui2-control-run').evaluate((el, w) => {
          // The floating Run card adds its own padding and border around the shared rows.
          const cs = getComputedStyle(el.querySelector('.ui2-control-run-section')!)
          const frame = [cs.paddingLeft, cs.paddingRight, cs.borderLeftWidth, cs.borderRightWidth]
            .reduce((sum, value) => sum + parseFloat(value), 0)
          el.style.setProperty('--ui2c-gcode', `${w + frame}px`)
        }, width)
        await settle(page)
        const geometry = await page.evaluate(() => {
          const box = (id: string) => {
            const r = document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect()
            return { x: r.x, width: r.width }
          }
          const row = document.querySelector('.control-uix-transport[data-run-labels]')!
          return { runWidth: row.getBoundingClientRect().width,
            top: ['control-cyclestart', 'control-feedhold', 'control-stop-reset'].map(box),
            bottom: ['control-singleblock-toggle', 'control-step-back', 'control-step-forward'].map(box) }
        })
        columns.push(geometry)
        expect.soft(geometry.runWidth).toBeCloseTo(width, 1)
        geometry.top.forEach((top, i) => {
          const bottom = geometry.bottom[i]
          expect.soft(Math.abs(top.x - bottom.x), `${width}px column ${i} x`).toBeLessThanOrEqual(0.5)
          expect.soft(Math.abs(top.width - bottom.width), `${width}px column ${i} width`).toBeLessThanOrEqual(0.5)
        })
        if (width === 472) await capture(page, '16')
      }
      if (output) writeFileSync(path.join(evidence, `geometry-${output}.json`), JSON.stringify({ open, closed, columns }, null, 2) + '\n')
    } finally { await browser.close() }
  })
}, 240_000)
