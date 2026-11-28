import { closeBrowserHome } from '../support/newUiBrowser.mjs'
// Control readability (Architect ruling on #492): every jog button keeps a 44 px touch target, so
// the XY pad is never under 132 px (three 44 px targets across) and each Z button is at least
// 44 px tall and wide. The pad may grow with the space; it never shrinks below the minimum, in the
// stacked short-window layout, the compact width, or the full layout. Resizing the same page
// proves the minimum holds as the window changes rather than at one hard-coded size.
import path from 'node:path'
import { chromium } from 'playwright'
import { describe, expect, it } from 'vitest'
import { withViteCaptureServer } from '../../../tools/capture/lib/provenance.mjs'

const REPO_ROOT = path.resolve('.')
const SIZES: Array<[number, number]> = [[1024, 600], [1024, 560], [800, 600], [900, 700], [1280, 720], [1366, 768], [1920, 1080], [3840, 2160], [1024, 600]]
const MIN_TARGET = 44
const MIN_PAD = 3 * MIN_TARGET

describe('Jog pad keeps its touch targets', () => {
  it('never shrinks the XY pad under 132 px or a Z button under 44 px as the window is resized', async () => {
    const seen: Array<{ size: string; pad: number; z: number[] }> = []
    await withViteCaptureServer({ port: 4735, repoRoot: REPO_ROOT, watch: false }, async ({ baseUrl }) => {
      const browser = await chromium.launch({ headless: true })
      try {
        const context = await browser.newContext({ viewport: { width: SIZES[0][0], height: SIZES[0][1] } })
        await context.addInitScript(() => { try { localStorage.setItem('liencam.ui2.theme', 'dark') } catch { /* private window */ } })
        const page = await context.newPage()
        await page.goto(`${baseUrl}?newui=1`)
        await page.getByTestId('ui2-view').waitFor({ state: 'visible', timeout: 180_000 })
        await closeBrowserHome(page)
        await page.getByTestId('ui2-tab-control').click()
        await page.waitForTimeout(2500)
        for (const [width, height] of SIZES) {
          await page.setViewportSize({ width, height })
          await page.waitForTimeout(600)
          seen.push(await page.evaluate((size) => {
            const pad = document.querySelector<HTMLElement>('.control-jog-pad')?.getBoundingClientRect()
            const z = ['control-jog-z-plus', 'control-jog-z-minus'].flatMap((id) => {
              const r = document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect()
              return r ? [Math.round(Math.min(r.width, r.height))] : [0]
            })
            return { size, pad: Math.round(Math.min(pad?.width ?? 0, pad?.height ?? 0)), z }
          }, `${width}x${height}`))
        }
        await context.close()
      } finally {
        await browser.close()
      }
    })
    for (const s of seen) {
      expect(s.pad, `${s.size}: the XY pad`).toBeGreaterThanOrEqual(MIN_PAD)
      for (const z of s.z) expect(z, `${s.size}: a Z button`).toBeGreaterThanOrEqual(MIN_TARGET)
    }
    // the pad still follows the space where there is room: the full layout gives it more
    const pad = (size: string) => seen.find((s) => s.size === size)!.pad
    expect(pad('3840x2160')).toBeGreaterThan(pad('1024x600'))
    expect(seen[seen.length - 1].pad).toBe(seen[0].pad)
  }, 300_000)
})
