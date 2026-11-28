import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { CHROMIUM_CAPTURE_ARGS, closeHomeWindow, dismissMachineModal, withViteCaptureServer } from '../../../tools/capture/lib/harness.mjs'
import { controlFloatingGeometry } from '../../../tools/capture/lib/control-floating-geometry.mjs'

// Owner 2026-11-10: keep the rail level with Load, also after returning from Probing.
it('pins the Control rail top to Load across Main, Probing, DPR and compact scale', async () => {
  const phase = process.env.RAIL_CAPTURE_PHASE
  const out = path.resolve('.test-scratch/src/tests/evidence/rail-top')
  const records: unknown[] = []
  if (phase) mkdirSync(out, { recursive: true })
  await withViteCaptureServer({ port: Number(process.env.RAIL_CAPTURE_PORT || 4779), repoRoot: path.resolve('.') }, async ({ baseUrl }) => {
    const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
    try {
      for (const [width, height, dpr, scale] of [
        [1680, 979, 1, 1], [1680, 979, 1.5, 1],
        [3840, 2160, 1, 1], [3840, 2160, 1.5, 1], [1280, 720, 1, 0.8], [1024, 600, 1, 1],
      ]) {
        const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr })
        await page.addInitScript(value => localStorage.setItem('liencam.ui2.scale', String(value)), scale)
        await page.goto(`${baseUrl}?newui=1`)
        await page.waitForFunction(() => !!(window as unknown as { __camStore: unknown }).__camStore)
        await dismissMachineModal(page)
        await closeHomeWindow(page)
        await page.getByTestId('ui2-tab-control').click()
        await page.getByTestId('control-load-menu').waitFor()
        if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
        await page.getByTestId('control-kind-select').selectOption('simulator')
        await page.getByTestId('control-connect').click()
        await page.getByTestId('control-disconnect').waitFor()
        const selectView = async (view: string) => {
          const select = page.getByTestId('control-view-select').locator('select')
          if (await select.isVisible()) await select.selectOption(view)
          else await page.getByTestId(`control-view-${view}`).click()
        }
        for (const loaded of [false, true]) {
          if (loaded) {
            await page.getByTestId('control-file-input').setInputFiles(path.resolve('examples/gcode/02-toe-clamps-uccnc.nc'))
            await page.getByTestId('control-runfrom-plan').waitFor()
          }
          for (const view of ['main', 'after-probing']) {
            if (view === 'after-probing') {
              await selectView('probing')
              expect(await page.getByTestId('control-preview-rail').isVisible()).toBe(false)
            }
            await selectView('main')
            await page.getByTestId('control-preview-rail').waitFor()
            await page.waitForTimeout(300)
            const facts = await page.evaluate(() => {
              const box = (selector: string) => {
                const el = document.querySelector<HTMLElement>(selector)
                if (!el || !el.getClientRects().length) return null
                const r = el.getBoundingClientRect()
                return { x: r.x, y: r.y, width: r.width, height: r.height }
              }
              const rail = box('[data-testid="control-preview-rail"]')!
              const load = box('[data-testid="control-load-menu"]')!
              const obstacles = [...document.querySelectorAll<HTMLElement>('.ui2-control-layer-row > *, .control-gcode-list')]
                .filter(el => el.getClientRects().length && el.getBoundingClientRect().width > 0)
                .filter(el => {
                  const r = el.getBoundingClientRect()
                  return rail.x < r.right - 1 && r.x < rail.x + rail.width - 1
                    && rail.y < r.bottom - 1 && r.y < rail.y + rail.height - 1
                }).map(el => el.dataset.testid || el.className)
              return { rail, load, delta: rail.y - load.y, obstacles,
                sizeClass: document.querySelector('.ui2-control-floating')?.getAttribute('data-ui2-width'),
                viewport: [innerWidth, innerHeight], dpr: devicePixelRatio,
                scale: getComputedStyle(document.querySelector('[data-testid="ui2-shell"]')!).getPropertyValue('--ui2-scale').trim() }
            })
            const label = `${width}x${height} DPR ${dpr} scale ${scale} ${view} ${loaded ? 'loaded' : 'empty'}`
            records.push({ label, ...facts })
            const geometry = await page.evaluate(controlFloatingGeometry)
            for (const id of ['top row to camera rail', 'camera rail top alignment']) {
              expect.soft(geometry.gaps.find((gap: { id: string }) => gap.id === id)?.pass, `${label}: ${id}`).toBe(true)
            }
            if (phase && loaded && view === 'main' && ((width === 1680 && dpr === 1) || (width === 3840 && dpr === 1.5))) {
              const filename = `${phase}-${width}x${height}-dpr${dpr}-${view}.jpg`
              await page.evaluate(({ phase, label, facts }) => {
                const rail = document.querySelector<HTMLElement>('[data-testid="control-preview-rail"]')!
                rail.style.outline = '2px solid #ff6b00'
                const badge = document.createElement('div')
                badge.id = 'rail-top-facts'
                badge.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:2147483647;background:#111;color:#fff;padding:8px;font:13px monospace;pointer-events:none;white-space:pre'
                badge.textContent = `${phase}: ${label}\nLoad top ${facts.load.y.toFixed(2)} | rail top ${facts.rail.y.toFixed(2)} | delta ${facts.delta.toFixed(2)} px\nclass ${facts.sizeClass} | measured DPR ${facts.dpr} | UI scale ${facts.scale} | overlaps ${facts.obstacles.length}`
                document.body.append(badge)
              }, { phase, label, facts })
              rmSync(path.join(out, filename), { force: true })
              await page.screenshot({ path: path.join(out, filename), type: 'jpeg', quality: 75, scale: 'css' })
              await page.locator('#rail-top-facts').evaluate(el => el.remove())
              await page.getByTestId('control-preview-rail').evaluate(el => el.style.removeProperty('outline'))
            }
            expect.soft(Math.abs(facts.delta), label).toBeLessThanOrEqual(1)
            expect.soft(facts.obstacles, `${label}: rail overlaps controls/list`).toEqual([])
            expect.soft(facts.rail.width, label).toBeGreaterThan(0)
            expect.soft(facts.rail.height, label).toBeGreaterThan(0)
            expect.soft(Number(facts.scale), `${label}: requested scale applied`).toBe(scale)
            expect.soft(facts.dpr, label).toBe(dpr)
            if (width === 1024) expect.soft(facts.sizeClass, label).toBe('compact')
          }
          await selectView('main')
        }
        await page.close()
      }
    } finally {
      await browser.close()
      if (phase) writeFileSync(path.join(out, `${phase}-facts.json`), JSON.stringify(records, null, 2) + '\n')
    }
  })
}, 360_000)
