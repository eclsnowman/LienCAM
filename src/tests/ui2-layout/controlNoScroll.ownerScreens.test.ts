// Owner 11-17/11-18 (Control layout restore): "nothing may push the layout into a scroll", checked on
// the owner's own screens. The touch tier (db8ccea26d) passed at 1024 and 1600 wide and still put
// both side columns of Control's Main view into a scroll at 1680 x 979, his screen. This gate drives
// the real app at 1680 x 979 and 1680 x 1050 (DPR 1) and at 3840 x 2160, with the simulator
// connected and homed, a program loaded, six macros and all six work offsets showing (his screen's
// content), idle and running, and fails if:
//   - any Control column, card or card body scrolls or clips (vertical or horizontal);
//   - a column fits only by folding, stacking or rearranging (data-tight / data-stack-level);
//   - the header status takes more than one line;
//   - Jog's Home Z / X / Y are not one row, or the window itself scrolls.
// Content lists that are meant to scroll (the G-code listing, the expanded console's lines) are the
// only exceptions. docs/UI-ARCHITECTURE.md (no-scroll rule) lists these sizes as required checks.
import path from 'node:path'
import { chromium, type Page } from 'playwright'
import { describe, expect, it } from 'vitest'
import { withViteCaptureServer } from '../../../tools/capture/lib/provenance.mjs'
import { unusedCapturePort } from '../support/capturePort'
import { closeBrowserHome } from '../support/newUiBrowser.mjs'

const REPO_ROOT = path.resolve('.')
/** The owner's screens (both DPR 1) and a 4K screen at its auto 1.5 scale. */
export const OWNER_SCREENS = [{ width: 1680, height: 979 }, { width: 1680, height: 1050 }, { width: 3840, height: 2160 }] as const
/** Lists whose job is to scroll through their content. */
const CONTENT_SCROLLERS = ['.control-gcode-list', '.control-console-lines', '.control-console-body']

const app = (page: Page, body: string) => page.evaluate(`(async () => { const load = (m) => import(m); ${body} })()`)

async function ownerState(page: Page) {
  // 11-19 board run: the owner's own profile, not the sample machine: LienCNC V2 with its four G30
  // park macros, no coolant and the vacuum on M7 (his Spindle card shows one Vacuum button)
  await app(page, `const { createLienCncMachine } = await load('/src/lib/machine/liencncSeed.ts')
    const { useCamStore } = await load('/src/store/index.ts')
    const m = { ...createLienCncMachine(), coolantCapability: { mist: false, flood: false, vacuum: { onCode: 'M7' } } }
    useCamStore.setState(s => ({ machineLibrary: [...s.machineLibrary.filter(x => x.id !== m.id), m], machineChoiceRequired: false }))
    useCamStore.getState().setProjectMachine(m)`)
  await page.getByTestId('ui2-tab-control').click()
  if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
  await page.getByTestId('control-kind-select').selectOption('simulator')
  await page.getByTestId('control-connect').click()
  await page.getByTestId('control-disconnect').waitFor()
  if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
  await page.getByTestId('control-home').click()
  await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 60_000 })
  // The owner 11-20: a program waits for its work offset ("waits for G54 - set G54 first"), so the
  // simulator's G54 is set before the file loads, or Cycle Start stays off. Z zero sits mid travel
  // (LienCNC V2 Z 0..129.1) and X/Y near the low corner, so the whole program stays inside the travel.
  const mdi = page.getByTestId('control-mdi-input')
  await mdi.fill('G53 G0 X100 Y100 Z60')
  await mdi.press('Enter')
  await page.waitForTimeout(8000)
  await page.getByTestId('control-zero-all').click()
  await page.waitForTimeout(800)
  await app(page, `const { useMachineActions } = await load('/src/store/machineActionsStore.ts')
    const { controlMachine, useCamStore } = await load('/src/store/index.ts')
    const id = controlMachine(useCamStore.getState())?.id ?? 'default'
    for (const label of ['Clamp pause', 'Park 1', 'Park 2', 'Park 3', 'Park 4', 'Tool change'])
      useMachineActions.getState().addCustom(id, { id: 'gate-' + label, label, color: 'cyan', lines: ['G4 P0'] })`)
  if (await page.getByTestId('control-offsets-show-all').count()) await page.getByTestId('control-offsets-show-all').click()
  await page.getByTestId('control-file-input').setInputFiles(path.join(REPO_ROOT, 'examples/gcode/02-toe-clamps-uccnc.nc'))
  await page.mouse.move(1, 1)
  await page.waitForTimeout(1500)
}

/** Every way the Control Main view breaks the no-scroll rule, as readable findings. */
function findings(contentScrollers: readonly string[]): string[] {
  const out: string[] = []
  const root = document.querySelector<HTMLElement>('[data-testid="ui2-control-run"]')
  if (!root) return ['no Control run view']
  const visible = (el: Element) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const name = (el: Element) => (el as HTMLElement).dataset.module ?? (el as HTMLElement).dataset.testid ?? el.className.toString().split(' ')[0]
  const content = (el: Element) => contentScrollers.some(sel => el.matches(sel) || el.closest(sel))
  // columns, cards and card bodies: never taller or wider than their box, whatever their overflow
  const boxes = [
    ...root.querySelectorAll('.ui2-control-col, .ui2-control-col-scroll, [data-module], [data-module] > section > .panel-body, [data-module] > section'),
  ].filter(visible)
  for (const el of boxes) {
    if (content(el)) continue
    const h = el as HTMLElement
    if (h.scrollHeight > h.clientHeight + 1) out.push(`${name(h)} is ${h.scrollHeight - h.clientHeight} px taller than its box`)
    if (h.scrollWidth > h.clientWidth + 1) out.push(`${name(h)} is ${h.scrollWidth - h.clientWidth} px wider than its box`)
  }
  for (const col of root.querySelectorAll<HTMLElement>('.ui2-control-col')) {
    if (col.dataset.tight) out.push(`${col.dataset.column} column fits only by tightening (level ${col.dataset.tight})`)
    if (col.dataset.stackLevel) out.push(`${col.dataset.column} column fits only by stacking cards into tabs`)
  }
  const status = document.querySelector<HTMLElement>('[data-testid="control-next-action"] .control-next-action-text')
  if (status) {
    const line = parseFloat(getComputedStyle(status).lineHeight) || parseFloat(getComputedStyle(status).fontSize) * 1.4
    if (status.getBoundingClientRect().height > line * 1.5) out.push('header status takes more than one line')
  }
  // The progress row shares the console's grid area and must sit above it.
  // Non-inherited measurements must reach that row as well as the display.
  const progress = root.querySelector<HTMLElement>('.control-transport')
  const consolePanel = root.querySelector<HTMLElement>('.ui2-control-centre .control-console-panel')
  if (progress && consolePanel && visible(progress) && visible(consolePanel)
      && progress.getBoundingClientRect().bottom > consolePanel.getBoundingClientRect().top + 1) {
    out.push('progress row overlaps the console')
  }
  const homes = [...document.querySelectorAll<HTMLElement>('[data-testid^="control-home-"][data-home-axis]')].filter(visible)
  if (homes.length > 1 && new Set(homes.map(b => Math.round(b.getBoundingClientRect().top))).size > 1) out.push('Home Z / X / Y are not one row')
  // 11-19 board run: no button in the right column clips its words or spills its glyph (a long macro
  // name shortens inside its own span, with the full name in the tooltip)
  for (const b of root.querySelectorAll<HTMLElement>('[data-column="right"] button')) {
    if (!visible(b)) continue
    if (b.scrollWidth > b.clientWidth + 1) out.push(`${(b.textContent ?? '').trim() || name(b)} clips its words`)
  }
  // follow-up to #1392: a column that has nothing to scroll draws no bar (the widest Jog showed a 10 px one)
  for (const col of root.querySelectorAll<HTMLElement>('.ui2-control-col-scroll')) {
    if (visible(col) && col.offsetWidth - col.clientWidth > 1) out.push(`${col.closest<HTMLElement>('[data-column]')?.dataset.column ?? 'a'} column draws a ${col.offsetWidth - col.clientWidth} px scrollbar`)
  }
  // the jog feed's unit stays on the value's line, and the Park macros stay tellable apart
  const feed = root.querySelector<HTMLElement>('.ui2-jog-config .control-jog-feed')
  const unit = feed?.parentElement?.querySelector<HTMLElement>('.control-field-label')
  if (feed && unit && visible(feed) && visible(unit) && unit.getBoundingClientRect().top > feed.getBoundingClientRect().bottom - 4) out.push('the jog feed unit wraps under the value')
  const parks = [...root.querySelectorAll<HTMLElement>('[data-module="macros"] .control-macro-name')].filter(el => visible(el) && /^park/i.test(el.textContent ?? ''))
  const shown = parks.map(el => ((getComputedStyle(el, '::after').content ?? '').replace(/^"|"$/g, '').replace(/^none$|^normal$/, '') || el.textContent || '').trim())
  if (new Set(shown).size < shown.length || shown.some(t => /[.\u2026]$/.test(t))) out.push(`Park macros are not distinguishable: ${shown.join(' | ')}`)
  if (document.documentElement.scrollHeight > innerHeight + 1 || document.documentElement.scrollWidth > innerWidth + 1) out.push('the window scrolls')
  return out
}

describe('Control Main fits the owner\'s screens with no scroll or clip', () => {
  it('fits at 1680x979, 1680x1050 and 3840x2160, idle, running and with the Jog column at its narrowest', async () => {
    const failures: string[] = []
    await withViteCaptureServer({ port: await unusedCapturePort(), repoRoot: REPO_ROOT, watch: false }, async ({ baseUrl }) => {
      const browser = await chromium.launch({
        headless: true,
        args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
        // a cloud container with its own preinstalled Chromium names it here
        ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}),
      })
      try {
        for (const { width, height } of OWNER_SCREENS) {
          const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
          try {
            await page.addInitScript(() => {
              try { localStorage.setItem('liencam.ui2.theme', 'dark') } catch { /* private window */ }
              ;(globalThis as { __name?: unknown }).__name = (f: unknown) => f
            })
            await page.goto(`${baseUrl}?newui=1&dev=1`)
            await page.getByTestId('ui2-view').waitFor({ state: 'visible', timeout: 120_000 })
            await closeBrowserHome(page)
            await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' })
            await ownerState(page)
            for (const f of await page.evaluate(findings, CONTENT_SCROLLERS)) failures.push(`${width}x${height} idle: ${f}`)
            await page.getByTestId('control-cyclestart').click()
            await page.waitForTimeout(4000)
            for (const f of await page.evaluate(findings, CONTENT_SCROLLERS)) failures.push(`${width}x${height} running: ${f}`)
            // The owner 11-19: "narrowing the column that holds Jog makes the text overlap": the right column at
            // its narrowest still fits with nothing clipped
            const handle = page.getByTestId('ui2-control-width-right')
            await handle.focus()
            const towardNarrow = await handle.evaluate(el => (el.getBoundingClientRect().left < innerWidth / 2 ? 'Shift+ArrowLeft' : 'Shift+ArrowRight'))
            for (let i = 0; i < 12; i++) await page.keyboard.press(towardNarrow)
            await page.mouse.move(1, 1)
            await page.waitForTimeout(800)
            for (const f of await page.evaluate(findings, CONTENT_SCROLLERS)) failures.push(`${width}x${height} running, Jog column narrowest: ${f}`)
            await handle.focus()
            await page.keyboard.press('Home')
            // default width, then the widest Jog column (the end opposite the narrowest)
            for (const f of await page.evaluate(findings, CONTENT_SCROLLERS)) failures.push(`${width}x${height} running, Jog column at Home: ${f}`)
            const towardWide = towardNarrow === 'Shift+ArrowLeft' ? 'Shift+ArrowRight' : 'Shift+ArrowLeft'
            for (let i = 0; i < 12; i++) await page.keyboard.press(towardWide)
            await page.mouse.move(1, 1)
            await page.waitForTimeout(800)
            for (const f of await page.evaluate(findings, CONTENT_SCROLLERS)) failures.push(`${width}x${height} running, Jog column widest: ${f}`)
          } finally {
            await page.close()
          }
        }
      } finally {
        await browser.close()
      }
    })
    expect(failures, failures.join('\n')).toEqual([])
  }, 600_000)
})
