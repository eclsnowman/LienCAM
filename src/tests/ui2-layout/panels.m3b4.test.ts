import { closeBrowserHome } from '../support/newUiBrowser.mjs'
// M3-B4: the card slots in the real app, in Chromium. At every target size the Browser and
// Properties cards drag wider only as far as the clear view's share allows (spec 5.1 rule 6), a
// double click puts the M1 width back, a folded card leaves a rail the width of the
// compact rail and opens over the view when pointed at, and the choice survives a reload.
import path from 'node:path'
import { chromium, type Page } from 'playwright'
import { describe, expect, it } from 'vitest'
import { withViteCaptureServer } from '../../../tools/capture/lib/provenance.mjs'
import { LAYOUT } from '../../theme/tokens'

const REPO_ROOT = path.resolve('.')

const box = async (page: Page, testId: string) => {
  // Owner's 11-07 11:13 AM approval makes the canvas full width. Test the
  // original clear frame (including its 1 px border), not the whole canvas.
  const framing = testId === 'ui2-view'
  const b = await (framing ? page.locator('.ui2-cam[data-active="true"] .ui2-framing') : page.getByTestId(testId)).boundingBox({ timeout: 5_000 })
  if (!b) throw new Error(`${testId} is not on screen`)
  return framing ? { x: b.x - 1, y: b.y - 1, width: b.width + 2, height: b.height + 2 } : b
}

async function drag(page: Page, testId: string, dx: number) {
  const b = await box(page, testId)
  const x = b.x + b.width / 2, y = b.y + 30
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y, { steps: 8 })
  await page.mouse.up()
  await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height - 4)
  await page.waitForTimeout(150)
}

describe('M3-B4 panel slots in the app', () => {
  it('resize within the view share, fold to the rail, open over the view, and remember it', async () => {
    const failures: string[] = []
    await withViteCaptureServer({ port: 4631, repoRoot: REPO_ROOT }, async ({ baseUrl }) => {
      const browser = await chromium.launch({ headless: true })
      try {
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
        const page = await context.newPage()
        // a part that is not there is a finding like any other, reported with the rest
        try {
          await page.goto(`${baseUrl}?newui=1&dev=1`)
          await page.getByTestId('ui2-view').waitFor({ state: 'visible', timeout: 120_000 })
          await closeBrowserHome(page)
          await page.getByTestId('ui2-scale-select').locator('select').selectOption('1')

          // a drag of 80 px widens the Browser by 80 px
          const start = (await box(page, 'ui2-card-browser')).width
          await drag(page, 'ui2-card-browser-edge', 80)
          const grown = (await box(page, 'ui2-card-browser')).width
          if (Math.abs(grown - start - 80) > 2) failures.push(`1440: an 80 px drag grew the Browser by ${grown - start}`)

          // dragged as far as it goes, at every regular-or-wider target the view keeps its share
          for (const t of LAYOUT.targets.filter(t => t.width >= LAYOUT.compactBelow)) {
            await page.setViewportSize({ width: t.width, height: t.height })
            await page.waitForTimeout(200)
            await drag(page, 'ui2-card-browser-edge', 900)
            await drag(page, 'ui2-card-properties-edge', -900)
            const view = await box(page, 'ui2-view')
            if (view.width < t.width * LAYOUT.rules.clearWidth - 1) failures.push(`${t.width}x${t.height}: the view is ${Math.round(view.width)} px wide`)
          }
          await page.setViewportSize({ width: 1440, height: 900 })
          await page.getByTestId('ui2-card-browser-edge').dblclick({ position: { x: 2, y: 4 } })
          await page.waitForTimeout(150)
          const reset = (await box(page, 'ui2-card-browser')).width
          if (Math.abs(reset - 264) > 1) failures.push(`double click left the Browser ${reset} wide, not its M1 264`)

          // fold: the column is the rail, the card opens over the view on hover and tucks back
          await page.getByTestId('ui2-card-browser').hover()
          await page.getByTestId('ui2-card-browser-fold').click()
          const rail = await box(page, 'ui2-card-browser')
          if (Math.abs(rail.width - LAYOUT.compact.rail) > 1) failures.push(`folded Browser column is ${rail.width}, not ${LAYOUT.compact.rail}`)
          await page.getByTestId('ui2-card-browser-rail').hover()
          await page.getByTestId('ui2-browser').waitFor({ state: 'visible', timeout: 2_000 }).catch(() => failures.push('resting on the rail did not open the Browser'))
          const flyout = await box(page, 'ui2-browser')
          const view = await box(page, 'ui2-view')
          if (flyout.x + flyout.width <= view.x) failures.push('the open Browser does not lie over the view')
          await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2)
          await page.getByTestId('ui2-browser').waitFor({ state: 'hidden', timeout: 2_000 }).catch(() => failures.push('the Browser did not tuck back'))

          // the fold is the Setup workspace's; Toolpath still docks; a reload keeps both
          await page.getByTestId('ui2-tab-toolpath').click()
          await page.waitForTimeout(400)
          if ((await page.getByTestId('ui2-card-browser').getAttribute('data-railed')) !== 'false') failures.push('the Setup fold leaked into Toolpath')
          await page.keyboard.press('1')
          await page.reload()
          await page.getByTestId('ui2-view').waitFor({ state: 'visible', timeout: 120_000 })
          await closeBrowserHome(page)
          if ((await page.getByTestId('ui2-card-browser').getAttribute('data-railed')) !== 'true') failures.push('a reload forgot the fold')
          await page.getByTestId('ui2-rail-button').click()
          if ((await page.getByTestId('ui2-card-browser').getAttribute('data-railed')) !== 'false') failures.push('the chevron did not dock the Browser')
        } catch (error) {
          failures.push(`stopped: ${(error as Error).message.split('\n')[0]}`)
        }
        await context.close()
      } finally {
        await browser.close()
      }
    })
    expect(failures).toEqual([])
  }, 600_000)
})
