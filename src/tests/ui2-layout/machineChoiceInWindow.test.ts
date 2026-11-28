import path from 'node:path'
import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import { closeHomeWindow, withViteCaptureServer } from '../../../tools/capture/lib/harness.mjs'

// The owner 2026-11-19 at the machine (1680x979, DPR 1): "That's hanging off the right side. That's a
// failure that needs fixing." The "Choose a machine for this project" card dropped from the app-bar
// pill ran from x 1463.6 to 1777.6, about 97 px past the window, with "Use this machine" cut to "Us".
// A popup dropped from anything stays inside the window at every size (kit anchored rule).

async function openChoice(page: Page) {
  await page.evaluate(`(async () => {
    const { useCamStore } = await import('/src/store/index.ts');
    const s = useCamStore.getState();
    const base = s.project.machine;
    const a = { ...base, id: 'in-window-a', name: 'LienCNC V2' };
    const b = { ...base, id: 'in-window-b', name: 'Shop router' };
    useCamStore.setState({
      workspace: 'cam',
      appSettings: { ...s.appSettings, defaultMachineId: null },
      machineLibrary: [...s.machineLibrary.filter(m => !m.id.startsWith('in-window-')), a, b],
      project: { ...s.project, machine: { ...base, id: 'default-machine' } },
      machineChoiceRequired: true,
    });
  })()`)
  await page.getByTestId('machine-choice-card').waitFor()
}

const facts = (page: Page) => page.evaluate(() => {
  const card = document.querySelector<HTMLElement>('[data-testid="machine-choice-card"]')!
  const r = card.getBoundingClientRect()
  const use = [...card.querySelectorAll<HTMLElement>('button')].find(b => /Use this machine/.test(b.textContent ?? ''))
  const u = use?.getBoundingClientRect()
  return {
    window: { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight },
    card: { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
    use: u ? { left: u.left, right: u.right, clipped: use!.scrollWidth > use!.clientWidth + 1 } : null,
  }
})

it('the machine choice card stays inside the window at every size, even with the pill near the right edge', async () => {
  await withViteCaptureServer({ port: 4791, repoRoot: path.resolve('.') }, async ({ baseUrl }) => {
    const browser = await chromium.launch({ headless: true, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
    try {
      const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
      await page.goto(`${baseUrl}?newui=1`)
      await page.waitForFunction(() => Boolean((window as unknown as { __camStore: unknown }).__camStore))
      await closeHomeWindow(page)
      for (const [width, height] of [[1280, 800], [1680, 979], [1680, 1050], [3840, 2160]]) {
        await page.setViewportSize({ width, height })
        for (const pillLeft of [null, width - 217]) {
          // null: the app bar as drawn; a number: the pill pushed to where the owner's sat (1463.6 of 1680)
          await page.evaluate((x) => {
            const pill = document.querySelector<HTMLElement>('[data-testid="machine-pill"]')!
            pill.style.left = ''
            if (x !== null) pill.style.left = `${x - pill.getBoundingClientRect().left}px`
          }, pillLeft)
          await openChoice(page)
          await page.waitForTimeout(100)
          const f = await facts(page)
          const at = `${width}x${height} pill ${pillLeft ?? 'as drawn'}`
          expect(f.card.left, at).toBeGreaterThanOrEqual(0)
          expect(f.card.top, at).toBeGreaterThanOrEqual(0)
          expect(f.card.right, at).toBeLessThanOrEqual(f.window.width)
          expect(f.card.bottom, at).toBeLessThanOrEqual(f.window.height)
          expect(f.use, at).not.toBeNull()
          expect(f.use!.right, at).toBeLessThanOrEqual(f.window.width)
          expect(f.use!.clipped, at).toBe(false)
          await page.evaluate(`(async () => { const { useCamStore } = await import('/src/store/index.ts'); useCamStore.setState({ machineChoiceRequired: false }) })()`)
        }
      }
    } finally {
      await browser.close()
    }
  })
}, 240_000)
