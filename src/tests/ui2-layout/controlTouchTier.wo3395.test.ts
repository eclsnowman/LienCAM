// WO-3395 (Design C2): the Control run view on the desktop tier (recon section D, tokens.ts
// CONTROL_TIER). Checked in the browser at 1600 x 1000, before and after the simulator connects:
//   - module titles are 15 px semibold in sentence case (no caps); Jog keeps its size, in sentence case;
//   - Owner 2026-11-18 (card C1): desktop targets use targetDesk, headers headDesk;
//     Owner 2026-11-11: Work offsets uses the compact kit row instead.
//   - the DRO, Jog, E-STOP and the transport tiles keep their sizes (controlRestyle checks E-STOP
//     leads; control.wo3298 checks the DRO fits and the 1024 x 600 window, which keeps the M1 sizes).
import path from 'node:path'
import { chromium, type Page } from 'playwright'
import { describe, expect, it } from 'vitest'
import { withViteCaptureServer } from '../../../tools/capture/lib/provenance.mjs'
import { CONTROL_TIER } from '../../theme/tokens'

const REPO_ROOT = path.resolve('.')
const app = (page: Page, body: string) => page.evaluate(`(async () => { const load = (m) => import(m); ${body} })()`)
const KEEP = '.control-btn-estop, .control-btn-start, .control-btn-hold, .control-btn-stop, .control-chip-btn, .ui2-control-width-handle'

async function tier(page: Page) {
  return page.evaluate(({ keep, target, head }) => {
    const off: string[] = []
    const seen = (e: Element) => e.getClientRects().length > 0
    const run = document.querySelector('.ui2-control-run')!
    for (const t of [...run.querySelectorAll<HTMLElement>('.panel-title, .ui2-run-title, .ui2-console-title')].filter(seen)) {
      const cs = getComputedStyle(t)
      const jog = t.closest('[data-module="jog"]') !== null
      if (!jog && parseFloat(cs.fontSize) < 15) off.push(`title "${t.textContent?.trim()}" ${cs.fontSize}`)
      if (cs.textTransform === 'uppercase') off.push(`title "${t.textContent?.trim()}" in caps`)
      if (!jog && Number(cs.fontWeight) < 600) off.push(`title "${t.textContent?.trim()}" weight ${cs.fontWeight}`)
    }
    for (const b of [...run.querySelectorAll<HTMLElement>('.ui2-control-module button, .ui2-control-module select')].filter(seen)) {
      if (b.matches(keep) || b.closest('[data-module="jog"], [data-module="offsets"], .control-dro-row, .control-uix-steprow')) continue
      const r = b.getBoundingClientRect()
      const minimum = (b.closest('.panel-header') ? head : target) - 0.5
      const min = b.tagName === 'SELECT' ? 0 : minimum
      if (r.height < minimum || r.width < min) off.push(`target "${(b.textContent || b.getAttribute('aria-label') || '').trim().slice(0, 16)}" ${Math.round(r.width)}x${Math.round(r.height)}`)
    }
    return { off }
  }, { keep: KEEP, target: CONTROL_TIER.height.targetDesk, head: CONTROL_TIER.height.headDesk })
}

describe('WO-3395 Control touch tier', () => {
  it('holds before and after the simulator connects', async () => {
    const failures: string[] = []
    await withViteCaptureServer({ port: 4646, repoRoot: REPO_ROOT }, async ({ baseUrl }) => {
      const browser = await chromium.launch({ headless: true })
      try {
        const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
        await page.goto(`${baseUrl}?newui=1&dev=1`)
        await page.getByTestId('ui2-view').waitFor({ state: 'visible', timeout: 120_000 })
        await page.keyboard.press('Escape')
        await app(page, `(await load('/src/ui2/shell/workspaces.ts')).enterTab('control')`)
        const kind = page.locator('.ui2-control select').filter({ has: page.locator('option', { hasText: /Simulat/ }) }).first()
        await kind.waitFor({ timeout: 60_000 })
        await page.waitForTimeout(500)
        const before = await tier(page)
        failures.push(...before.off.map(o => `not connected: ${o}`))
        const simulate = (await kind.locator('option').allTextContents()).find(o => /Simulat/.test(o))!
        await kind.selectOption({ label: simulate })
        await page.locator('.control-connect-btn').first().click()
        await page.locator('.ui2-control .control-ovr-step').first().waitFor({ timeout: 60_000 })
        await page.waitForTimeout(1000)
        failures.push(...(await tier(page)).off.map(o => `connected: ${o}`))
      } catch (error) {
        failures.push(`stopped: ${(error as Error).message.split('\n')[0]}`)
      } finally {
        await browser.close()
      }
    })
    expect(failures).toEqual([])
  }, 600_000)
})
