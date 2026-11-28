import path from 'node:path'
import { mkdirSync } from 'node:fs'
import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import { CHROMIUM_CAPTURE_ARGS, dismissMachineModal } from '../../../tools/capture/lib/harness.mjs'
import { withViteCaptureServer } from '../../../tools/capture/lib/provenance.mjs'

async function openConsole(page: Page, baseUrl: string) {
  await page.goto(`${baseUrl}?newui=1`)
  await page.waitForFunction('Boolean(window.__camStore)', null, { timeout: 120_000 })
  await dismissMachineModal(page)
  const home = page.getByTestId('ui2-start-window')
  if (await home.isVisible()) await home.locator('[data-kit-close]').click()
  await page.evaluate(`(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
    useUiPrefs.setState({ machineConsoleCollapsed: false })
    const machine = await (await fetch('/docs/machine/profiles/LienCNCV2.machine.json')).json()
    window.__camStore.getState().setProjectMachine(machine)
    const { useMachineControl } = await import('/src/store/machineControlStore.ts')
    for (let i = 0; i < 100; i++) useMachineControl.getState().pushConsole('rx', 'Console history line ' + (i + 1), 'info')
  })()`)
  await page.getByTestId('ui2-tab-control').click()
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-testid="control-console"]')
    return el !== null && el.scrollTop > 1000
  })
}

async function pushLine(page: Page) {
  await page.evaluate(`(async () => {
    const { useMachineControl } = await import('/src/store/machineControlStore.ts')
    useMachineControl.getState().pushConsole('rx', 'Incoming message while reading history', 'info')
  })()`)
}

async function readScroll(page: Page) {
  return page.getByTestId('control-console').evaluate(el => ({ top: el.scrollTop, max: el.scrollHeight - el.clientHeight }))
}

it('gives scrollbars and panel actions precedence while every Control seam still drags along its length', async () => {
  await withViteCaptureServer({ port: 4708, repoRoot: path.resolve('.') }, async ({ baseUrl }) => {
    // Headless Chromium hides native scrollbars by default; exercise the real thumb.
    const browser = await chromium.launch({ args: CHROMIUM_CAPTURE_ARGS, ignoreDefaultArgs: ['--hide-scrollbars'] })
    try {
      const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
      await openConsole(page, baseUrl)
      const consoleBody = page.getByTestId('control-console')
      const b = (await consoleBody.boundingBox())!
      const scrollbarThickness = await consoleBody.evaluate(el => (el as HTMLElement).offsetWidth - el.clientWidth)
      const scrollbar = { x: b.x + b.width - 4, y: b.y + b.height / 2 }
      expect(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('[data-testid="control-console"]')), scrollbar), 'native scrollbar must receive the pointer').toBe(true)
      // Drag the native scrollbar thumb from the bottom toward earlier messages.
      // Leave the native down-arrow button below the thumb.
      await page.mouse.move(scrollbar.x, b.y + b.height - scrollbarThickness - 6)
      await page.mouse.down()
      await page.mouse.move(scrollbar.x, b.y + 20, { steps: 6 })
      await page.mouse.up()
      await expect.poll(async () => (await readScroll(page)).top).toBeLessThan((await readScroll(page)).max - 100)
      const blocked = await page.locator('.ui2-control-run').evaluate(root => [...root.querySelectorAll('button, input, select, [role="button"]')].flatMap(el => {
        const r = el.getBoundingClientRect()
        if (!r.width || !r.height) return []
        return [r.left + 1, r.right - 1].flatMap(x => document.elementFromPoint(x, r.y + r.height / 2)?.closest('.ui2-control-width-handle, .ui2-console-height-handle') ? [el.outerHTML.slice(0, 100)] : [])
      }))
      expect(blocked, 'panel controls at the handle overhang stay clickable').toEqual([])
      for (const id of ['left', 'right', 'gcode']) {
        const handle = page.getByTestId(`ui2-control-width-${id}`)
        for (const fraction of [0.05, 0.5, 0.95]) {
          const rect = (await handle.boundingBox())!
          const x = rect.x + rect.width / 2
          const y = rect.y + rect.height * fraction
          const before = Number(await handle.getAttribute('aria-valuenow'))
          await page.mouse.move(x, y)
          await page.mouse.down()
          await page.mouse.move(x + (id === 'left' ? 16 : -16), y, { steps: 4 })
          await page.mouse.up()
          await expect.poll(async () => Number(await handle.getAttribute('aria-valuenow'))).toBeGreaterThan(before)
        }
      }
      const height = page.getByTestId('ui2-console-height-handle')
      for (const fraction of [0.05, 0.5, 0.95]) {
        const rect = (await height.boundingBox())!
        const x = rect.x + rect.width * fraction, y = rect.y + rect.height / 2
        const before = (await consoleBody.boundingBox())!.height
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x, y - 16, { steps: 4 })
        await page.mouse.up()
        await expect.poll(async () => (await consoleBody.boundingBox())!.height).toBeGreaterThan(before)
      }
      if (process.env.P3_22_CAPTURE) {
        mkdirSync(process.env.P3_22_CAPTURE, { recursive: true })
        await page.mouse.move(1, 1)
        await page.screenshot({ path: path.join(process.env.P3_22_CAPTURE, 'console-resize.png') })
      }
    } finally { await browser.close() }
  })
}, 180_000)

it('scrolls history with the wheel at the console edge, holds it on incoming messages, and resumes following at the bottom', async () => {
  await withViteCaptureServer({ port: 4709, repoRoot: path.resolve('.') }, async ({ baseUrl }) => {
    const browser = await chromium.launch({ args: CHROMIUM_CAPTURE_ARGS, ignoreDefaultArgs: ['--hide-scrollbars'] })
    try {
      const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
      await openConsole(page, baseUrl)
      const b = (await page.getByTestId('control-console').boundingBox())!
      const initial = await readScroll(page)
      await page.mouse.move(b.x + b.width - 4, b.y + b.height / 2)
      await page.mouse.wheel(0, -300)
      await expect.poll(async () => (await readScroll(page)).top).toBeLessThan(initial.top - 100)
      const reading = await readScroll(page)
      await pushLine(page)
      await expect.poll(async () => (await readScroll(page)).max).toBeGreaterThan(reading.max)
      await page.waitForTimeout(150)
      expect((await readScroll(page)).top, 'new messages must not snap history back').toBeCloseTo(reading.top, 0)
      await page.mouse.wheel(0, 10000)
      await expect.poll(async () => { const s = await readScroll(page); return s.max - s.top }).toBeLessThan(2)
      const bottom = await readScroll(page)
      await pushLine(page)
      await expect.poll(async () => (await readScroll(page)).top).toBeGreaterThan(bottom.top)
      expect(await readScroll(page)).toEqual(expect.objectContaining({ top: (await readScroll(page)).max }))
    } finally { await browser.close() }
  })
}, 180_000)
