import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { captureProvenancedScreenshot, closeHomeWindow, dismissMachineModal, withViteCaptureServer } from '../../../tools/capture/lib/harness.mjs'
import { persistCaptureProvenance } from '../../../tools/capture/shoot.mjs'

// Owner 2026-11-13: All settings uses the panel and shows units once, in Unit.
it('fills the All settings panel and keeps units in the Unit column', async () => {
  const phase = process.env.ALL_SETTINGS_CAPTURE_PHASE
  const out = path.resolve('.test-scratch/src/tests/evidence/all-settings-fill')
  const records: unknown[] = []
  const shots: Record<string, Awaited<ReturnType<typeof captureProvenancedScreenshot>>> = {}
  if (phase) mkdirSync(out, { recursive: true })
  await withViteCaptureServer({ port: 4783, repoRoot: path.resolve('.') }, async ({ baseUrl }) => {
    const browser = await chromium.launch({ headless: true,
      args: process.platform === 'win32' ? ['--enable-gpu', '--use-angle=d3d11'] : [] })
    try {
      const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
      await page.goto(`${baseUrl}?newui=1`)
      await page.waitForFunction(() => Boolean((window as unknown as { __camStore: unknown }).__camStore))
      await dismissMachineModal(page)
      await closeHomeWindow(page)
      await page.getByTestId('ui2-tab-control').click()
      await page.evaluate(`(async () => {
        const { useCamStore } = await import('/src/store/index.ts');
        const { createDefaultControllerDefinition } = await import('/src/types/index.ts');
        const s = useCamStore.getState();
        const machine = { ...s.project.machine, id: 'all-settings-fill', name: 'Bench router',
          controller: 'uccnc', controllerDefinition: createDefaultControllerDefinition() };
        useCamStore.setState({ machineLibrary: [machine], project: { ...s.project, machine }, machineChoiceRequired: false });
      })()`)
      const viewSelect = page.getByTestId('control-view-select').locator('select')
      if (await viewSelect.isVisible()) await viewSelect.selectOption('machine')
      else await page.getByTestId('control-view-machine').click()
      await page.getByTestId('machine-def-tab-allSettings').click()
      await page.mouse.move(0, 0)
      await page.getByTestId('machine-def-all-settings-viewport').waitFor()
      const gpu = await page.evaluate(() => {
        const gl = document.createElement('canvas').getContext('webgl2')
        const ext = gl?.getExtension('WEBGL_debug_renderer_info')
        return ext ? gl!.getParameter(ext.UNMASKED_RENDERER_WEBGL) as string : 'unavailable'
      })
      if (phase) expect(gpu).not.toMatch(/swiftshader|llvmpipe|software|basic render|unavailable/i)
      for (const [width, height] of [[1680, 979], [3840, 2160]]) {
        await page.setViewportSize({ width, height })
        await page.waitForTimeout(500)
        const facts = await page.evaluate(() => {
          const viewport = document.querySelector<HTMLElement>('[data-testid="machine-def-all-settings-viewport"]')!
          const pane = viewport.closest('.machine-definition-panel')!.querySelector<HTMLElement>(':scope > .panel-body')!
          const r = viewport.getBoundingClientRect()
          const freeHeight = pane.getBoundingClientRect().bottom - parseFloat(getComputedStyle(pane).paddingBottom) - r.top
          const rows = [...viewport.querySelectorAll<HTMLTableRowElement>('tbody tr[data-row-source]')]
          const duplicatedUnits = rows.filter(row => {
            const unit = row.cells[3].textContent?.trim()
            return unit && [...row.cells[2].querySelectorAll<HTMLElement>('[data-setting-unit]')]
              .some(el => getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0)
          }).map(row => row.dataset.testid)
          const ancestry = []
          for (let el: HTMLElement | null = viewport; el; el = el.parentElement) {
            ancestry.push({ element: el.dataset.testid || el.className, height: el.clientHeight, display: getComputedStyle(el).display })
            if (el === pane) break
          }
          return { height: r.height, freeHeight, ratio: r.height / freeHeight, duplicatedUnits,
            scrollHeight: viewport.scrollHeight, paneScrollHeight: pane.scrollHeight, paneHeight: pane.clientHeight,
            compaccel: rows.some(row => row.dataset.testid?.includes('Compaccel')), ancestry }
        })
        records.push({ windowWidth: width, windowHeight: height, gpu, ...facts })
        if (phase) {
          const name = `${phase}-${width}x${height}.png`
          rmSync(path.join(out, name), { force: true })
          shots[name] = await captureProvenancedScreenshot({ page, outputPath: path.join(out, name), repoRoot: path.resolve('.'),
            provenance: async () => await page.getByTestId('machine-def-all-settings-count').isVisible(),
            sourcePaths: ['src/ui2/control/control.css', 'src/components/machine/definition/AllSettingsTable.tsx'] })
          expect(statSync(path.join(out, name)).size).toBeGreaterThan(0)
        }
        expect.soft(facts.compaccel, 'catalogue numeric row is present').toBe(true)
        expect.soft(facts.ratio, `${width}x${height}: table fills free panel height`).toBeGreaterThanOrEqual(0.8)
        expect.soft(facts.height).toBeLessThanOrEqual(facts.freeHeight + 1)
        expect.soft(facts.paneScrollHeight).toBeLessThanOrEqual(facts.paneHeight + 1)
        expect.soft(facts.scrollHeight).toBeGreaterThan(facts.height)
        expect.soft(facts.duplicatedUnits, `${width}x${height}: units appear only in Unit`).toEqual([])
      }
    } finally {
      await browser.close()
      if (phase) {
        writeFileSync(path.join(out, `${phase}-facts.json`), JSON.stringify(records, null, 2) + '\n')
        if (Object.keys(shots).length) persistCaptureProvenance({ provenancePath: path.join(out, `${phase}-provenance.json`), shots })
      }
    }
  })
}, 180_000)
