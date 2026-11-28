import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import { CHROMIUM_CAPTURE_ARGS, closeHomeWindow, dismissMachineModal, withViteCaptureServer } from '../../../tools/capture/lib/harness.mjs'
import { clampHoldText, toolChangeHoldText } from '../../lib/machine/holdCardText'
import type { ToolChangeState } from '../../store/machineControlStore'

const root = path.resolve('.')
const evidence = path.join(root, '.test-scratch/src/tests/evidence/tc-card-cube')
const capture = process.env.TC_CARD_CUBE_CAPTURE

// Render the production card from its session snapshot, on a connected simulator.
// No motion or Continue handler is replaced by this layout fixture.
async function showHold(page: Page, mode: ToolChangeState['mode'] | null) {
  const hold: ToolChangeState | null = mode === null ? null : {
    mode, step: 'awaiting-swap', tool: mode === 'toolChange' ? 2 : null,
    resumeLine: 5, warnings: [],
    message: mode === 'toolChange'
      ? toolChangeHoldText(2, false, true, { rpm: 12000, direction: 'cw' })
      : clampHoldText('Park 1'),
  }
  // A string keeps Vitest's server-side import transform out of the browser.
  await page.evaluate(`(async () => {
    const { useMachineControl } = await import('/src/store/machineControlStore.ts');
    useMachineControl.setState(s => ({ job: { ...s.job, phase: ${JSON.stringify(mode === null ? 'idle' : 'paused')} } }));
    useMachineControl.getState().setToolChange(${JSON.stringify(hold)});
  })()`)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  // Run and Console resize after the snapshot; their measured heights anchor the cube.
  await page.waitForTimeout(300)
}

it('keeps hold-card actions and the ViewCube clear at machine and desk sizes', async () => {
  const records: unknown[] = []
  await withViteCaptureServer({ port: 4668, repoRoot: root }, async ({ baseUrl }) => {
    const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
    try {
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1.5 })
      page.setDefaultTimeout(20_000)
      await page.goto(`${baseUrl}?newui=1`)
      // Parallel captures need the app's boot budget, rather than the short interaction timeout.
      await page.waitForFunction(() => !!(window as unknown as { __camStore: unknown }).__camStore,
        null, { timeout: 120_000 })
      await dismissMachineModal(page)
      await closeHomeWindow(page)
      await page.getByTestId('ui2-tab-control').click()
      await page.getByTestId('control-kind-select').selectOption('simulator')
      await page.getByTestId('control-connect').click()
      await page.getByTestId('control-disconnect').waitFor()
      await page.getByTestId('control-file-input').setInputFiles({
        name: 'hold-card.nc', mimeType: 'text/plain',
        buffer: Buffer.from('G21 G90\nT1 M6\nG1 X2 F6000\nT2 M6\nG1 X4 F6000\nM30\n'),
      })
      await page.getByTestId('control-runfrom-plan').waitFor()
      const cube = page.getByTestId('control-preview-cube')
      for (const [width, height] of [[1120, 630], [1600, 1000]]) {
        await page.setViewportSize({ width, height })
        await showHold(page, null)
        expect.soft(await cube.isVisible(), `${width}: cube returns without a card`).toBe(true)
        for (const mode of ['toolChange', 'clampPause'] as const) {
          await showHold(page, mode)
          const button = page.getByTestId('control-tc-continue')
          await button.waitFor({ state: 'visible' })
          // Use the real displayed action's scroll/hit path, without firing it.
          await button.scrollIntoViewIfNeeded()
          const hits = await button.evaluate(el => {
            const b = el.getBoundingClientRect()
            return [0.1, 0.5, 0.9].map(fraction => {
              const hit = document.elementFromPoint(b.x + fraction * b.width, b.y + b.height / 2)
              return { fraction, button: hit === el || el.contains(hit), target: hit?.closest('[data-testid]')?.getAttribute('data-testid') ?? hit?.tagName ?? null }
            })
          })
          records.push({ width, height, dpr: 1.5, mode, hits })
          if (capture && width === 1120) {
            mkdirSync(evidence, { recursive: true })
            await page.screenshot({ path: path.join(evidence, `${capture}-${mode}-1120x630-dpr1.5.png`) })
          }
          for (const hit of hits) expect.soft(hit.button, `${width}x${height} ${mode} at ${hit.fraction * 100}%: ${hit.target}`).toBe(true)
          // P4-80 / Owner 2026-11-21: the centered action dialog may cover view furniture.
          // Its own content and both actions must stay inside the display and receive hits.
          expect.soft(await cube.isVisible(), `${width} ${mode}: cube remains available`).toBe(true)
          const dialog = await page.getByTestId('control-toolchange-card').evaluate(card => {
            const box = card.getBoundingClientRect()
            const clip = card.closest('.ui2-control-display')!.getBoundingClientRect()
            return {
              bounds: { x: box.x, y: box.y, width: box.width, height: box.height },
              inside: box.left >= Math.max(0, clip.left) && box.right <= Math.min(innerWidth, clip.right)
                && box.top >= Math.max(0, clip.top) && box.bottom <= Math.min(innerHeight, clip.bottom),
              centerOffset: { x: box.x + box.width / 2 - (clip.x + clip.width / 2), y: box.y + box.height / 2 - (clip.y + clip.height / 2) },
              content: [...card.querySelectorAll<HTMLElement>('.control-tc-title, [data-testid="control-tc-message"], button')].map(el => {
                // Text owns its rendered words, not the empty width of a block span.
                const range = document.createRange()
                range.selectNodeContents(el)
                const b = el.matches('button') ? el.getBoundingClientRect() : range.getBoundingClientRect()
                const hits = [0.1, 0.5, 0.9].flatMap(x => [0.1, 0.5, 0.9].map(y => {
                  const hit = document.elementFromPoint(b.x + b.width * x, b.y + b.height * y)
                  return { x, y, self: hit === el || el.contains(hit), target: hit?.closest('[data-testid]')?.getAttribute('data-testid') ?? hit?.tagName }
                }))
                return { label: el.dataset.testid ?? el.className,
                  inside: b.width > 0 && b.height > 0 && b.left >= box.left && b.right <= box.right && b.top >= box.top && b.bottom <= box.bottom,
                  hits }
              }),
            }
          })
          records.push({ width, height, mode, dialog })
          expect.soft(dialog.inside, `${width} ${mode}: dialog fits display and window`).toBe(true)
          expect.soft(dialog.centerOffset.x).toBeCloseTo(0, 0)
          expect.soft(dialog.centerOffset.y).toBeCloseTo(0, 0)
          expect(dialog.content).toHaveLength(4)
          for (const item of dialog.content) {
            expect.soft(item.inside, `${width} ${mode}: ${item.label} fits dialog`).toBe(true)
            for (const hit of item.hits) expect.soft(hit.self, `${width} ${mode}: ${item.label} at ${hit.x},${hit.y} hit ${hit.target}`).toBe(true)
          }
          // Playwright checks the real pointer path without invoking machine actions.
          if (hits.every(hit => hit.button)) await button.click({ trial: true })
          await page.getByTestId('control-tc-cancel').click({ trial: true })
          await showHold(page, null)
          expect(await page.getByTestId('control-toolchange-card').count()).toBe(0)
          expect(await cube.isVisible()).toBe(true)
          // The underlying controls are checked in their usable state, after the hold ends.
          for (const id of ['control-setup-notes-button', 'control-preview-view-top', 'control-preview-view-front', 'control-preview-tool-follow', 'control-preview-remaining-path']) {
            await page.getByTestId(id).click({ trial: true })
          }
          await cube.locator('[data-view="top"]').click({ trial: true })
        }
      }
      await showHold(page, null)
      expect(await cube.isVisible()).toBe(true)
    } finally {
      if (capture) {
        mkdirSync(evidence, { recursive: true })
        writeFileSync(path.join(evidence, `${capture}-hits.json`), JSON.stringify({
          source: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), records,
        }, null, 2) + '\n')
      }
      await browser.close()
    }
  })
}, 180_000)
