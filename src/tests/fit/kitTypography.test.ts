import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

// Keep the child process's private capture dependency visible to public-test
// selection. The release export deliberately does not ship this fixture/helper.
const captureUrl = new URL('../fixtures/WO-103/capture.mjs', import.meta.url).href

it('contains single-line kit text in its own box using the production fonts and styles', async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
    import { chromium } from 'playwright'
    const { startDevServer } = await import(${JSON.stringify(captureUrl)})
    import { openProjectPage } from './src/tests/fit/fit-sweep.mjs'
    const server = await startDevServer()
    const browser = await chromium.launch()
    try {
      const { context, page } = await openProjectPage(browser, { width: 1440, height: 900 }, server.base)
      await page.getByTestId('ui2-tab-setup').click()
      await page.evaluate(() => document.fonts.ready)
      const rows = await page.locator('.kit-button-label, .kit-card-title, .kit-browserrow-name').evaluateAll(elements =>
        elements.filter(el => el.getClientRects().length && el.textContent.trim()).map(el => {
          const range = document.createRange()
          range.selectNodeContents(el)
          const text = range.getBoundingClientRect()
          const box = el.getBoundingClientRect()
          return { className: el.className, text: el.textContent.trim(),
            above: Math.max(0, box.top - text.top), below: Math.max(0, text.bottom - box.bottom),
            scroll: el.scrollHeight, client: el.clientHeight }
        }))
      console.log(JSON.stringify(rows))
      await context.close()
    } finally { await browser.close(); server.stop() }
  `], { cwd: fileURLToPath(new URL('../../..', import.meta.url)), timeout: 180_000 })
  const rows = JSON.parse(stdout) as { className: string; text: string; above: number; below: number; scroll: number; client: number }[]
  for (const className of ['kit-button-label', 'kit-card-title', 'kit-browserrow-name']) {
    expect(rows.some(row => row.className.split(' ').includes(className)), className).toBe(true)
  }
  expect(rows.filter(row => row.above > 0 || row.below > 0 || row.scroll > row.client)).toEqual([])
}, 200_000)

// Owner 2026-11-09: part sizes belong in hover details and Properties, never in the row.
it('keeps Setup part sizes in hover details and Properties at the existing panel width', async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
    import { chromium } from 'playwright'
    const { startDevServer } = await import(${JSON.stringify(captureUrl)})
    import { openProjectPage } from './src/tests/fit/fit-sweep.mjs'
    const server = await startDevServer()
    const browser = await chromium.launch()
    const results = []
    try {
      for (const width of [1440, 1680]) {
        const { context, page } = await openProjectPage(browser, { width, height: 900 }, server.base)
        try {
          await page.getByTestId('ui2-tab-setup').click()
          await page.evaluate(() => document.fonts.ready)
          const row = page.locator('[data-testid^="browser-row-part:"]').first()
          const facts = await row.evaluate(el => {
            const name = el.querySelector('.kit-browserrow-name')
            const label = name.cloneNode(true)
            label.querySelectorAll('.ui2-browser-chips').forEach(chips => chips.remove())
            return {
              name: label.textContent.trim(),
              nameClipped: name.scrollWidth > name.clientWidth + 1,
              meta: el.querySelector('.kit-browserrow-meta')?.textContent ?? null,
              tip: el.closest('[data-tooltip]').getAttribute('data-tooltip'),
              text: el.textContent,
            }
          })
          await row.locator('.kit-browserrow-name').hover()
          const tooltip = page.locator('[role="tooltip"]').filter({ hasText: facts.tip })
          await tooltip.waitFor({ state: 'visible' })
          facts.hover = await tooltip.textContent()
          await row.click()
          facts.properties = await page.getByTestId('link-card-size').textContent()
          results.push(facts)
        } finally { await context.close() }
      }
      console.log(JSON.stringify(results))
    } finally { await browser.close(); server.stop() }
  `], { cwd: fileURLToPath(new URL('../../..', import.meta.url)), timeout: 240_000 })
  const results = JSON.parse(stdout) as {
    name: string; nameClipped: boolean; meta: string | null; tip: string; text: string
    hover: string; properties: string
  }[]
  expect(results).toHaveLength(2)
  for (const row of results) {
    expect(row.nameClipped).toBe(false)
    expect(row.meta).toBeNull()
    expect(row.tip).toBe(`50 x 35 x 0 mm`)
    expect(row.text).not.toContain('50')
    expect(row.hover).toContain(row.tip)
    expect(row.properties.trim()).toBe('50 x 35 x 0 mm')
  }
}, 260_000)
