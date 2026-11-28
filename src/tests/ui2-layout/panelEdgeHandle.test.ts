import { closeBrowserHome } from '../support/newUiBrowser.mjs'
// Owner, 2026-11-07 9:50 AM Central: the collapse popup obstructs fields,
// buttons and checkboxes along the panel edge. The gutter is the new spec.
// Owner, 2026-11-07 ~10:30 AM Central: "Collapse shouldn't be a full edge button.
// It should be a tab off of that that highlights on hovering the edge for collapsing it."
// This supersedes the old invisible, centered fold-button placement pin.
import path from 'node:path'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { LAYOUT } from '../../theme/tokens'
import { withViteCaptureServer } from '../../../tools/capture/lib/provenance.mjs'

// The tab fades over a CSS transition: read its opacity once every running transition has
// ended (two frames first, so a just-changed hover or focus has started its transition),
// never after a fixed delay - a slow CI box is still mid-fade at any fixed number of ms.
const settledOpacity = (locator: import('playwright').Locator) => locator.evaluate(async (el) => {
  for (let i = 0; i < 2; i++) await new Promise(resolve => requestAnimationFrame(resolve))
  await Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished.catch(() => undefined)))
  return getComputedStyle(el).opacity
})

it('keeps both collapse hit areas outside content and Thread Mill edge controls clickable', async () => {
  await withViteCaptureServer({ port: 4697, repoRoot: path.resolve('.') }, async ({ baseUrl }) => {
    const browser = await chromium.launch({ headless: true })
    try {
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
      await page.goto(`${baseUrl}?newui=1`)
      await page.getByTestId('ui2-view').waitFor({ timeout: 120_000 })
      await closeBrowserHome(page)
      await page.evaluate(`(async () => {
        const text = await (await fetch('/examples/01-fixture-plate/fixture-plate.camproject')).text();
        await (await import('/src/lib/projectOpen/actions.ts')).openProjectText(text, 'fixture-plate.camproject');
        (await import('/src/ui2/shell/workspaces.ts')).enterTab('toolpath');
        const s = window.__camStore.getState();
        const setup = s.project.setups.find(st => st.operations.some(op => op.type === 'thread_mill'));
        s.setActiveSetup(setup.id);
        s.setActiveOperation(setup.operations.find(op => op.type === 'thread_mill').id);
      })()`)
      // Cards open one section at a time since 77fda86c6 (owner 11-18, fit his screens): Minimize Z
      // travel lives in Heights, so open Heights to put the checkbox at the panel edge again.
      const heights = page.getByTestId('ui2-card-properties').getByTestId('opschema-group-heights')
      await heights.waitFor({ timeout: 60_000 })
      if (await heights.getAttribute('data-open') !== 'true') await heights.locator(':scope > .kit-section-header, :scope > .kit-section-head > .kit-section-header').click()
      const checkbox = page.getByTestId('ui2-card-properties').getByRole('checkbox', { name: 'Minimize Z travel', exact: true })
      await checkbox.waitFor({ timeout: 60_000 })
      if (process.env.PANEL_FOLD_TAB_CAPTURE) {
        const dir = path.resolve('.test-scratch/src/tests/evidence/panel-fold-tab')
        mkdirSync(dir, { recursive: true })
        await page.mouse.move(1, 1)
        await page.waitForTimeout(200)
        await page.screenshot({ path: path.join(dir, 'no-hover.png') })
        const edge = page.getByTestId('ui2-card-properties-edge')
        const b = await edge.boundingBox()
        if (!b) throw new Error('Properties edge is missing')
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
        await page.waitForTimeout(200)
        expect(await edge.evaluate(el => getComputedStyle(el).cursor)).toBe('col-resize')
        expect(await settledOpacity(page.getByTestId('ui2-card-properties-fold'))).toBe('1')
        await page.screenshot({ path: path.join(dir, 'properties-edge-hover.png') })
        await page.getByTestId('ui2-card-properties-fold').click()
        await page.mouse.move(1, 1)
        await page.screenshot({ path: path.join(dir, 'folded.png') })
        await page.getByTestId('ui2-card-properties-rail-open').click()
      }
      for (const side of ['browser', 'properties']) {
        const slot = page.getByTestId(`ui2-card-${side}`)
        const content = slot.locator(':scope > :not(.ui2-panel-edge, .ui2-panel-fold)').first()
        const initial = await content.boundingBox()
        if (!initial) throw new Error(`${side} content is missing`)
        await page.mouse.move(initial.x + initial.width / 2, initial.y + initial.height / 2)
        const fold = page.getByTestId(`ui2-card-${side}-fold`)
        const quiet = Number(await settledOpacity(fold))
        expect.soft(quiet, `${side}: tab is always present but quiet`).toBeGreaterThan(0)
        expect.soft(quiet).toBeLessThan(1)
        const tab = await fold.boundingBox()
        if (!tab) throw new Error('Fold tab is missing')
        const headerHeight = await slot.evaluate(el => parseFloat(getComputedStyle(el).getPropertyValue('--h-head')))
        expect.soft(tab.width, `${side}: one hit target wide`).toBeCloseTo(LAYOUT.rules.minHit, 0)
        expect.soft(tab.height, `${side}: square tab`).toBeCloseTo(tab.width, 0)
        expect.soft(tab.y - initial.y, `${side}: below the header`).toBeGreaterThanOrEqual(headerHeight)
        expect.soft(tab.y - initial.y, `${side}: near the top`).toBeLessThanOrEqual(headerHeight + 8)
        expect.soft(await fold.evaluate(el => el.closest('[role="separator"]') === null), `${side}: fold is independent of resize`).toBe(true)
        const edge = page.getByTestId(`ui2-card-${side}-edge`)
        await edge.hover({ position: { x: 2, y: initial.height / 2 } })
        expect.soft(await edge.evaluate(el => getComputedStyle(el).cursor)).toBe('col-resize')
        expect.soft(await settledOpacity(fold)).toBe('1')
        for (const control of [edge, fold]) {
          const b = await control.boundingBox()
          if (!b) throw new Error('Edge control is missing')
          const intersects = b.x < initial.x + initial.width && b.x + b.width > initial.x && b.y < initial.y + initial.height && b.y + b.height > initial.y
          expect.soft(intersects, `${side}: ${await control.getAttribute('data-testid')} intersects content`).toBe(false)
        }
        await page.mouse.move(initial.x + initial.width / 2, initial.y + initial.height / 2)
        await settledOpacity(fold)
        await fold.hover()
        expect.soft(await settledOpacity(fold), `${side}: tab hover highlights`).toBe('1')
        expect.soft(await content.boundingBox(), `${side}: hover cannot move content`).toEqual(initial)
        const intercepted = await content.evaluate(root => [...root.querySelectorAll('input, select, button, [role="radio"]')]
          .filter(el => {
            const b = el.getBoundingClientRect()
            return b.width > 0 && b.height > 0 && document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest('.ui2-panel-edge, .ui2-panel-fold')
          }).map(el => el.getAttribute('aria-label') ?? el.getAttribute('data-testid') ?? el.tagName))
        expect.soft(intercepted, `${side}: edge never intercepts fields, buttons, radios or help`).toEqual([])
      }
      const wasChecked = await checkbox.isChecked()
      const cb = await checkbox.boundingBox()
      if (!cb) throw new Error('Checkbox is missing')
      await page.mouse.click(cb.x + cb.width / 2, cb.y + cb.height / 2)
      expect.soft(await checkbox.isChecked(), 'first-column checkbox toggles with a real pointer click').toBe(!wasChecked)
      for (const side of ['browser', 'properties']) {
        const slot = page.getByTestId(`ui2-card-${side}`)
        const edge = page.getByTestId(`ui2-card-${side}-edge`)
        const start = Number(await edge.getAttribute('aria-valuenow'))
        const b = await edge.boundingBox()
        if (!b) throw new Error('Resize edge is missing')
        for (const y of [b.y + 2, b.y + b.height / 2, b.y + b.height - 2]) {
          await page.mouse.click(b.x + b.width / 2, y)
          expect(await slot.getAttribute('data-railed'), `${side}: edge clicks only resize`).toBe('false')
        }
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
        await page.mouse.down()
        await page.mouse.move(b.x + b.width / 2 + (side === 'browser' ? 24 : -24), b.y + b.height / 2, { steps: 4 })
        await page.mouse.up()
        expect(Number(await edge.getAttribute('aria-valuenow'))).toBeGreaterThan(start)
        expect(await slot.getAttribute('data-railed'), `${side}: mid-edge drag never folds`).toBe('false')
        await page.getByTestId(`ui2-card-${side}-fold`).click()
        expect(await slot.getAttribute('data-railed')).toBe('true')
        await page.getByTestId(side === 'browser' ? 'ui2-rail-button' : 'ui2-card-properties-rail-open').click()
        expect(await slot.getAttribute('data-railed')).toBe('false')
        for (const key of ['Enter', 'Space']) {
          const fold = page.getByTestId(`ui2-card-${side}-fold`)
          await edge.focus()
          await page.keyboard.press('Tab')
          expect(await fold.evaluate(el => document.activeElement === el), `${side}: Tab reaches fold`).toBe(true)
          expect(await settledOpacity(fold)).toBe('1')
          await page.keyboard.press(key)
          expect(await slot.getAttribute('data-railed'), `${side}: ${key} folds`).toBe('true')
          await page.getByTestId(side === 'browser' ? 'ui2-rail-button' : 'ui2-card-properties-rail-open').click()
        }
      }
    } finally { await browser.close() }
  })
}, 240_000)
