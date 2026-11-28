import { closeBrowserHome } from '../support/newUiBrowser.mjs'
// M3 B13 round 3 (new-user audit round 3, O2): outside Main the Control stop cluster (E-STOP or
// CLEAR, Feed hold, Stop/Reset) sat in a strip the Run section's size container measured as 0 px
// wide, so on Tools, Offsets and Machine its buttons were squeezed into a clipped 12-20 px column
// ("CLEAR" cut off). Each button must be wide enough to read and show its whole label.
import path from 'node:path'
import { chromium } from 'playwright'
import { describe, expect, it } from 'vitest'
import { withViteCaptureServer } from '../../../tools/capture/lib/provenance.mjs'

const REPO_ROOT = path.resolve('.')
const VIEWS = ['tools', 'offsets', 'machine'] as const
const BUTTONS = ['control-estop', 'control-feedhold', 'control-stop-reset'] as const
/** Wide enough for a short word and its icon. */
const MIN_WIDTH = 80

describe('M3 B13 Control stop cluster outside Main', () => {
  it('shows E-STOP, Feed hold and Stop/Reset whole on Tools, Offsets and Machine at 1440 x 900 and 1024 x 600', async () => {
    const problems: string[] = []
    await withViteCaptureServer({ port: 4741, repoRoot: REPO_ROOT }, async ({ baseUrl }) => {
      const browser = await chromium.launch({ headless: true })
      try {
        for (const [width, height] of [[1440, 900], [1024, 600]] as const) {
          const context = await browser.newContext({ viewport: { width, height } })
          await context.addInitScript(() => { try { localStorage.setItem('liencam.ui2.theme', 'dark') } catch { /* private window */ } })
          const page = await context.newPage()
          await page.goto(`${baseUrl}?newui=1`)
          await page.getByTestId('ui2-view').waitFor({ state: 'visible', timeout: 180_000 })
          await closeBrowserHome(page)
          await page.waitForTimeout(1500)
          await page.getByTestId('ui2-tab-control').click()
          await page.waitForTimeout(2500)
          for (const view of VIEWS) {
            const tab = page.locator(`[data-testid="control-view-${view}"]:visible`).first()
            // a narrow window folds the view tabs into a choice
            if (await tab.count() > 0) await tab.click()
            else await page.locator(`select:visible:has(option[value="${view}"])`).first().selectOption(view)
            await page.waitForTimeout(1200)
            const seen = await page.evaluate(({ ids, min }) => ids.map((id) => {
              const el = [...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)]
                .find((b) => b.closest('[data-testid="control-aux-authority"]') !== null)
              if (!el) return `${id}: not shown`
              const r = el.getBoundingClientRect()
              if (r.width < min) return `${id}: ${Math.round(r.width)} px wide`
              if (el.scrollWidth > el.clientWidth + 1) return `${id}: label clipped (${el.scrollWidth} > ${el.clientWidth})`
              return ''
            }), { ids: [...BUTTONS], min: MIN_WIDTH })
            for (const s of seen) if (s) problems.push(`${width}x${height} ${view}: ${s}`)
          }
          await context.close()
        }
      } finally {
        await browser.close()
      }
    })
    expect(problems).toEqual([])
  }, 600_000)
})
