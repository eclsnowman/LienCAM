// Owner 2026-11-10: one clipping/overflow check per New UI screen at compact, desk and 4K sizes.
import path from 'node:path'
import { chromium, type Page } from 'playwright'
import { describe, expect, it } from 'vitest'
import { withViteCaptureServer } from '../../../tools/capture/lib/provenance.mjs'
import { unusedCapturePort } from '../support/capturePort'
import { closeBrowserHome } from '../support/newUiBrowser.mjs'
import { measureLayout, type CensusSurface } from './support/layoutCensus'

const REPO_ROOT = path.resolve('.')
const SIZES = [{ width: 1024, height: 600 }, { width: 1600, height: 1000 }, { width: 3840, height: 2160 }]
/** Only these workspaces when set (comma list), to measure one lane's part quickly. */
const ONLY = process.env.LAYOUT_CENSUS_ONLY?.split(',').map(s => s.trim().toLowerCase()) ?? null
/** A folder to save a picture of each measured surface in, to look at what a finding names. */
const SHOTS = process.env.LAYOUT_CENSUS_SHOTS ?? null

const app = (page: Page, body: string) => page.evaluate(`(async () => { const load = (m) => import(m); ${body} })()`)
const tab = (id: string) => async (page: Page) => {
  await page.getByTestId(`ui2-tab-${id}`).click()
  await page.waitForTimeout(600)
  await page.waitForLoadState('networkidle')
}

const showCard = async (page: Page) => {
  const card = page.locator('.kit-showcard:visible').first()
  await card.waitFor({ timeout: 30_000 })
  if (await card.getAttribute('data-open') !== 'true') await card.locator('.kit-showcard-header').click()
  await page.locator('.kit-showcard[data-open="true"]').first().waitFor({ timeout: 10_000 })
}
const escape = async (page: Page) => { await page.keyboard.press('Escape'); await page.waitForTimeout(300) }
/** A Control view: its tab in the strip, or (a compact window) the one view select there. */
const controlView = (view: string) => async (page: Page) => {
  const button = page.getByTestId(`control-view-${view}`)
  // The workspace mounts asynchronously. Choose its live wide/compact
  // navigation only after one is visible, rather than treating not-yet-mounted
  // tabs as proof that this viewport has a compact select.
  await page.locator(`[data-testid="control-view-${view}"]:visible, [data-testid="control-view-select"] select:visible`).first().waitFor({ state: 'visible' })
  if (await button.isVisible()) await button.click()
  else await page.getByTestId('control-view-select').locator('select').selectOption(view)
  await page.waitForTimeout(600)
}

const modal = (name: string, id: string, testId: string): CensusSurface => ({
  name, within: `[data-testid="${testId}"]`,
  open: async page => {
    await app(page, `const { useCamStore } = await load('/src/store/index.ts'); useCamStore.getState().openModal(${JSON.stringify(id)})`)
    await page.getByTestId(testId).waitFor({ state: 'visible' })
  },
  close: async page => {
    await app(page, `const { useCamStore } = await load('/src/store/index.ts'); useCamStore.getState().closeModal()`)
    await page.getByTestId(testId).waitFor({ state: 'hidden' })
  },
})

const WORKSPACES: Record<string, readonly CensusSurface[]> = {
  setup: [
    { name: 'Setup, the workspace', open: tab('setup') },
    { name: 'Setup, the Show card', open: showCard },
    {
      name: 'Setup, the new setup card',
      open: async page => { await page.getByTestId('ui2-ribbon-newSetup').click(); await page.getByTestId('setup-form-card').waitFor({ timeout: 30_000 }) },
      close: escape,
    },
  ],
  toolpath: [
    { name: 'Toolpath, the workspace', open: tab('toolpath') },
    modal('Post', 'post-process', 'post-window'),
    {
      name: 'Toolpath, the first operation in its card',
      open: async page => {
        // another operation than the one the project opens on: the card follows the pick
        // (a compact window folds the browser to its rail, whose items pick the same operations)
        const row = page.locator('.ui2-operations [data-testid^="ui2-op-"]').first()
        if (await row.isVisible()) await row.click()
        else {
          await page.locator('[data-testid^="ui2-card-browser-rail-item-"]:not([data-testid*="-setup-"])').first().click()
          // the rail item opens the browser over the view to pick from; close it, as the operator does
          await page.getByTestId('ui2-browser').getByRole('button', { name: 'Close the Browser' }).click()
        }
        await page.getByTestId('operation-card').waitFor({ state: 'visible', timeout: 30_000 })
      },
      close: escape,
    },
    {
      // M3 B7: Simulate is Toolpath's Play mode
      name: 'Toolpath, Simulate',
      open: async page => { await app(page, `(await load('/src/ui2/shell/workspaces.ts')).enterWorkspace('simulate')`); await page.waitForTimeout(600) },
      close: async page => { await tab('toolpath')(page) },
    },
  ],
  control: [
    { name: 'Control, the Run page', open: tab('control') },
    ...(['offsets', 'tools', 'probing', 'routines', 'machine'] as const).map(view => ({
      name: `Control, the ${view[0].toUpperCase()}${view.slice(1)} view`,
      open: controlView(view),
    })),
    {
      // Start probing, Pause and Stop stay reachable at every size (the Architect, M9): on a short
      // window the Probing rail scrolls, so scroll it to them, as the operator does, and measure there
      name: 'Control, the Probing view scrolled to Start, Pause and Stop',
      open: async page => {
        await controlView('probing')(page)
        await page.getByTestId('control-probe-command-cluster').scrollIntoViewIfNeeded()
        for (const id of ['control-probe-run-guided', 'control-probe-pause', 'control-probe-stop']) {
          const box = await page.getByTestId(id).boundingBox()
          const rail = await page.getByTestId('control-probing-right').boundingBox()
          if (!box || !rail || box.y < rail.y - 1 || box.y + box.height > rail.y + rail.height + 1) throw new Error(`${id} is not whole in sight`)
        }
      },
    },
    { name: 'Control, back to Run', open: controlView('main') },
  ],
  design: [{ name: 'Design, the workspace', open: tab('design') }],
  windows: [
    modal('Settings', 'settings', 'settings2-window'),
    modal('Tool library', 'tool-library', 'tool-library-window'),
    {
      name: 'Main Home', within: '[data-testid="ui2-start-window"]',
      open: async page => {
        await page.getByTestId('ui2-home').click()
        await page.getByTestId('ui2-home-start').click()
        await page.getByTestId('ui2-start-window').waitFor({ state: 'visible' })
      },
      close: closeBrowserHome,
    },
    ...(['overview', 'machine', 'spindle', 'outputs', 'probing', 'controller', 'allSettings'] as const).map(view => ({
      name: `Machine, ${view}`, within: '[data-testid="machine-window"]',
      open: async (page: Page) => {
        await app(page, `const m = await load('/src/ui2/machine/windowState.ts'); m.openMachineDefinition(${JSON.stringify(view)})`)
        await page.getByTestId('machine-window').waitFor({ state: 'visible' })
      },
      close: async (page: Page) => {
        await app(page, `(await load('/src/ui2/machine/windowState.ts')).closeMachineWindow()`)
        await page.getByTestId('machine-window').waitFor({ state: 'hidden' })
      },
    })),
  ],
}

describe('New UI screens: no clipping, overlap or window scroll', () => {
  it('fits each screen at compact, desk and 4K sizes', async () => {
    const failures: string[] = []
    const surfaces = Object.entries(WORKSPACES).filter(([w]) => ONLY === null || ONLY.includes(w)).flatMap(([, s]) => s)
    await withViteCaptureServer({ port: await unusedCapturePort(), repoRoot: REPO_ROOT, watch: false }, async ({ baseUrl }) => {
      const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
      try {
        for (const { width, height } of SIZES) {
          const page = await browser.newPage({ viewport: { width, height } })
          try {
            await page.addInitScript(() => {
              try { localStorage.setItem('liencam.ui2.theme', 'dark') } catch { /* private window */ }
              // esbuild names functions with a __name helper; the census function runs in the page
              ;(globalThis as { __name?: unknown }).__name = (f: unknown) => f
            })
            await page.goto(`${baseUrl}?newui=1`)
            await page.getByTestId('ui2-view').waitFor({ state: 'visible', timeout: 120_000 })
            await closeBrowserHome(page)
            await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' })
            await app(page, `const text = await (await fetch('/examples/01-fixture-plate/fixture-plate.camproject')).text();
              await (await load('/src/lib/projectOpen/actions.ts')).openProjectText(text, 'fixture-plate.camproject')`)
            await page.waitForTimeout(2000)
            await page.keyboard.press('Escape')
            for (const s of surfaces) {
              try {
                await s.open(page)
                await page.mouse.move(1, Math.round(height / 2))
                await page.waitForTimeout(300)
                const { measured, findings } = await measureLayout(page, s)
                const scrolls = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1
                  || document.documentElement.scrollHeight > innerHeight + 1)
                if (scrolls) failures.push(`${width}x${height}, ${s.name}: window scrolls`)
                if (measured === 0) failures.push(`${width}x${height}, ${s.name}: nothing measured`)
                for (const f of findings) failures.push(`${width}x${height}, ${s.name}: ${f}`)
                if (SHOTS !== null) await page.screenshot({ path: path.join(SHOTS, `${width}x${height}-${s.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`) })
              } catch (error) {
                failures.push(`${width}x${height}, ${s.name}: did not open (${(error as Error).message.split('\n')[0]})`)
              } finally {
                await s.close?.(page)
              }
            }
          } finally {
            await page.close()
          }
        }
      } finally {
        await browser.close()
      }
    })
    expect(failures, failures.join('\n')).toEqual([])
  }, 1_800_000)
})
