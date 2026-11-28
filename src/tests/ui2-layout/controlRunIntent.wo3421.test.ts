// WO-3421 (the owner picked B, 11-04): the Run section's controls wear their intent, and the three
// tiles' labels follow the panel's measured width. Checked in the browser on the simulator:
//   - dragging the Run column narrower and wider (its keyboard steps) goes one line -> two lines
//     -> one line, the labels are never under 15 px, and no label is clipped at any width;
//   - E-STOP is the fixed red with white text; CLEAR flashes at 1 Hz, and holds still under
//     reduced motion;
//   - a live Cycle Start is green, Feed Hold orange, Stop/Reset dark red; a tile that cannot be
//     pressed has a dashed ring.
import path from 'node:path'
import { chromium, type Page } from 'playwright'
import { describe, expect, it } from 'vitest'
import { withViteCaptureServer } from '../../../tools/capture/lib/provenance.mjs'
import { decideRunLabels } from '../../components/machine/runLabelFit'

const REPO_ROOT = path.resolve('.')
const app = (page: Page, body: string) => page.evaluate(`(async () => { const load = (m) => import(m); ${body} })()`)

interface RunFacts {
  width: number
  mode: string | null
  fonts: number[]
  clipped: string[]
}

async function runFacts(page: Page): Promise<RunFacts> {
  return page.evaluate(() => {
    const run = document.querySelector<HTMLElement>('.ui2-control .control-uix-transport[data-run-labels]')
    if (!run) return { width: 0, mode: null, fonts: [], clipped: ['no measured Run section'] }
    const tiles = [...run.querySelectorAll<HTMLElement>(':scope > :is(.control-btn-start, .control-btn-hold, .control-btn-stop)')]
    const clipped: string[] = []
    for (const tile of tiles) {
      const name = (tile.textContent || '').trim()
      if (tile.scrollWidth > tile.clientWidth + 1) clipped.push(`${name}: ${tile.scrollWidth} wide in ${tile.clientWidth}`)
      if (tile.scrollHeight > tile.clientHeight + 1) clipped.push(`${name}: ${tile.scrollHeight} tall in ${tile.clientHeight}`)
    }
    return {
      width: Math.round(run.getBoundingClientRect().width),
      mode: run.dataset.runLabels ?? null,
      fonts: tiles.map(tile => parseFloat(getComputedStyle(tile).fontSize)),
      clipped,
    }
  })
}

const settle = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))

describe('WO-3421 decideRunLabels', () => {
  it('is one line while every label fits and two when any does not', () => {
    expect(decideRunLabels([{ scrollWidth: 80, clientWidth: 90 }, { scrollWidth: 90, clientWidth: 90 }])).toBe('one')
    expect(decideRunLabels([{ scrollWidth: 80, clientWidth: 90 }, { scrollWidth: 92, clientWidth: 90 }])).toBe('two')
    expect(decideRunLabels([])).toBe('one')
  })
})

describe('WO-3421 Run controls show intent', () => {
  it('labels follow the panel width, never under 15 px, never clipped; colours carry intent', async () => {
    const failures: string[] = []
    await withViteCaptureServer({ port: 4647, repoRoot: REPO_ROOT }, async ({ baseUrl }) => {
      const browser = await chromium.launch({ headless: true })
      try {
        const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
        await page.goto(`${baseUrl}?newui=1&dev=1`)
        await page.getByTestId('ui2-view').waitFor({ state: 'visible', timeout: 120_000 })
        await page.keyboard.press('Escape')
        await app(page, `(await load('/src/ui2/shell/workspaces.ts')).enterTab('control')`)
        const kind = page.locator('.ui2-control select').filter({ has: page.locator('option', { hasText: /Simulat/ }) }).first()
        await kind.waitFor({ timeout: 60_000 })
        const simulate = (await kind.locator('option').allTextContents()).find(o => /Simulat/.test(o))!
        await kind.selectOption({ label: simulate })
        await page.locator('.control-connect-btn').first().click()
        await page.locator('.ui2-control .control-ovr-step').first().waitFor({ timeout: 60_000 })
        await page.waitForTimeout(1000)

        // the E-STOP latch after connecting: CLEAR flashes at 1 Hz
        const clear = await page.evaluate(() => {
          const b = document.querySelector<HTMLElement>('[data-testid="control-estop"]')!
          const cs = getComputedStyle(b)
          return { cls: b.className, name: cs.animationName, duration: cs.animationDuration, timing: cs.animationTimingFunction }
        })
        if (!/needs-reset/.test(clear.cls)) failures.push(`E-STOP is not waiting for CLEAR after connect (${clear.cls})`)
        else if (clear.name === 'none' || clear.duration !== '1s' || !/steps\(1/.test(clear.timing)) failures.push(`CLEAR does not flash at 1 Hz: ${JSON.stringify(clear)}`)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const still = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="control-estop"]')!).animationName)
        if (still !== 'none') failures.push(`CLEAR still flashes under reduced motion (${still})`)
        await page.emulateMedia({ reducedMotion: 'no-preference' })

        // tiles that cannot be pressed: a dashed ring
        const rings = await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>('.ui2-control .control-uix-transport[data-run-labels] > :is(.control-btn-start, .control-btn-hold)')]
          .filter(b => b.disabled).map(b => getComputedStyle(b).borderTopStyle))
        if (rings.length === 0 || rings.some(style => style !== 'dashed')) failures.push(`disabled tiles have no dashed ring: ${rings.join(', ')}`)

        // clear the latch, then E-STOP and Stop/Reset show their colours
        for (let i = 0; i < 20; i++) {
          if (!/needs-reset/.test(await page.getByTestId('control-estop').getAttribute('class') ?? '')) break
          await page.waitForTimeout(1500)
          await page.getByTestId('control-estop').click().catch(() => {})
          await page.waitForTimeout(500)
        }
        const colours = await page.evaluate(() => {
          const fill = (id: string) => { const cs = getComputedStyle(document.querySelector(`[data-testid="${id}"]`)!); return `${cs.backgroundColor} / ${cs.color}` }
          return { estop: fill('control-estop'), stop: fill('control-stop-reset') }
        })
        if (colours.estop !== 'rgb(215, 25, 28) / rgb(255, 255, 255)') failures.push(`E-STOP is not the fixed red with white text: ${colours.estop}`)
        if (colours.stop !== 'rgb(139, 26, 26) / rgb(255, 255, 255)') failures.push(`Stop/Reset is not dark red with white text: ${colours.stop}`)

        // the Run column narrower and wider by its own keyboard steps
        const handle = page.getByTestId('ui2-control-width-gcode')
        await handle.focus()
        await handle.press('Home')
        await settle(page)
        const start = await runFacts(page)
        const seen: RunFacts[] = [start]
        for (const key of ['Shift+ArrowLeft', 'Shift+ArrowRight']) {
          for (let i = 0; i < 6; i++) {
            await handle.press(key)
            await settle(page)
            seen.push(await runFacts(page))
          }
        }
        await handle.press('Home')
        await settle(page)
        const back = await runFacts(page)
        seen.push(back)
        for (const f of seen) {
          if (f.mode === null) failures.push(`${f.width} px: the Run section is not measured`)
          if (f.fonts.some(px => px < 15)) failures.push(`${f.width} px: a label under 15 px (${f.fonts.join(', ')})`)
          failures.push(...f.clipped.map(c => `${f.width} px ${f.mode}: ${c}`))
        }
        console.log('[wo3421 widths]', seen.map(f => `${f.width}:${f.mode}:${f.fonts.join('/')}`).join(' '))
        const modes = new Set(seen.map(f => f.mode))
        if (!modes.has('one') || !modes.has('two')) failures.push(`the labels never changed lines: ${seen.map(f => `${f.width}:${f.mode}`).join(' ')}`)
        const narrow = Math.min(...seen.map(f => f.width)), wide = Math.max(...seen.map(f => f.width))
        if (seen.find(f => f.width === narrow)?.mode !== 'two') failures.push(`the narrowest Run (${narrow} px) is not on two lines`)
        if (seen.find(f => f.width === wide)?.mode !== 'one') failures.push(`the widest Run (${wide} px) is not on one line`)
        if (back.mode !== start.mode || back.width !== start.width) failures.push(`back at the default width the labels did not return (${start.width}:${start.mode} -> ${back.width}:${back.mode})`)
      } catch (error) {
        failures.push(`stopped: ${(error as Error).message.split('\n')[0]}`)
      } finally {
        await browser.close()
      }
    })
    expect(failures).toEqual([])
  }, 600_000)
})
