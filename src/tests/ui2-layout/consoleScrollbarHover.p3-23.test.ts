import path from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { CHROMIUM_CAPTURE_ARGS, dismissMachineModal, captureProvenancedScreenshot } from '../../../tools/capture/lib/harness.mjs'
import { withViteCaptureServer } from '../../../tools/capture/lib/provenance.mjs'

it('widens only the Console scrollbar edge and keeps the native thumb wide until an outside drag release', async () => {
  await withViteCaptureServer({ port: 4714, repoRoot: path.resolve('.'), warm: '?newui=1' }, async ({ baseUrl }) => {
    const browser = await chromium.launch({ args: CHROMIUM_CAPTURE_ARGS, ignoreDefaultArgs: ['--hide-scrollbars'] })
    try {
      const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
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
      const body = page.getByTestId('control-console')
      await expect.poll(() => body.evaluate(el => el.scrollTop)).toBeGreaterThan(1000)
      expect(await page.locator('.ui2-devbar').count()).toBe(0)
      const b = (await body.boundingBox())!
      const read = () => body.evaluate(el => ({
        width: (el as HTMLElement).offsetWidth - el.clientWidth,
        top: el.scrollTop, max: el.scrollHeight - el.clientHeight,
        box: el.getBoundingClientRect().toJSON(),
      }))
      const out = process.env.P3_23_CAPTURE
      const shots: Record<string, Awaited<ReturnType<typeof captureProvenancedScreenshot>>> = {}
      const measurements: Record<string, Awaited<ReturnType<typeof read>>> = {}
      const capture = async (name: string) => {
        measurements[name] = await read()
        if (!out) return
        mkdirSync(out, { recursive: true })
        shots[name] = await captureProvenancedScreenshot({ page, outputPath: path.join(out, `${name}.png`), repoRoot: path.resolve('.'), provenance: async () => await page.locator('.ui2-devbar').count() === 0 && await body.isVisible() })
      }
      await page.mouse.move(1, 1)
      const rest = await read()
      expect(rest.width).toBe(10)
      await capture('At-rest')
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
      expect((await read()).width, 'hovering messages keeps the thin scrollbar').toBe(rest.width)
      await page.mouse.move(b.x + b.width - 3, b.y + b.height - 20)
      await expect.poll(async () => (await read()).width).toBeGreaterThan(rest.width)
      await capture('Hover')
      expect(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('[data-testid="control-console"]')), { x: b.x + b.width - 3, y: b.y + b.height - 20 })).toBe(true)
      await page.mouse.down()
      await page.mouse.move(b.x + b.width - 3, b.y + 35, { steps: 6 })
      await expect.poll(async () => (await read()).top).toBeLessThan(rest.top - 100)
      await page.mouse.move(b.x + b.width + 40, b.y + 35, { steps: 3 })
      expect((await read()).width, 'native dragging stays wide outside the Console').toBe(measurements.Hover.width)
      await capture('Dragging')
      await page.mouse.up()
      await expect.poll(async () => (await read()).width).toBe(rest.width)
      expect(errors).toEqual([])
      if (out) {
        writeFileSync(path.join(out, 'provenance.json'), JSON.stringify({ schemaVersion: 1, shots: Object.fromEntries(Object.entries(shots).map(([name, shot]) => [name, { ...shot.sourceProvenance, screenshotBytes: shot.bytes, screenshotSha256: shot.hash }])) }, null, 2))
        writeFileSync(path.join(out, 'measurements.json'), JSON.stringify({ viewport: page.viewportSize(), dpr: await page.evaluate(() => devicePixelRatio), url: page.url(), errors, measurements }, null, 2))
      }
    } finally { await browser.close() }
  })
}, 180_000)
