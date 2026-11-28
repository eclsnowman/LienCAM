// Owner 11-18 (Fit Setup and Toolpath cards, plan first): "nothing may push the layout into a
// scroll", checked on the owner's own screens. On main the Setup card scrolled by 203 px and the
// Contour operation card by 94 px at 1680 x 979 (Bore by 199, Pocket by 177; soft jaws' Setup card
// by 329), because each card opened every section at once. This gate drives the real app at
// 1680 x 979 and 1680 x 1050 (DPR 1) and at 3840 x 2160, opens shipped samples (the toe clamps the
// capture tool shoots, and the soft jaws, the tallest Setup card and the Bore card), and for the
// Setup card and every operation's card opens EACH section in turn (the tallest state a card can
// be in) and fails if:
//   - the card body scrolls or clips (vertical or horizontal), or the card runs off the window;
//   - more than one section is open (the cards open one section at a time);
//   - the window itself scrolls.
// The machine-definition screens stay exempt (docs/UI-ARCHITECTURE.md, the owner's stated exception).
import path from 'node:path'
import { chromium, type Page } from 'playwright'
import { describe, expect, it } from 'vitest'
import { withViteCaptureServer } from '../../../tools/capture/lib/provenance.mjs'
import { openKit, enterTab, waitForToolpaths } from '../../../tools/capture/lib/newui.mjs'
import { dismissMachineModal } from '../../../tools/capture/lib/harness.mjs'
import { unusedCapturePort } from '../support/capturePort'

const REPO_ROOT = path.resolve('.')
/** The owner's screens (both DPR 1) and a 4K screen at its auto 1.5 scale. */
export const OWNER_SCREENS = [{ width: 1680, height: 979 }, { width: 1680, height: 1050 }, { width: 3840, height: 2160 }] as const
const PROJECTS = ['examples/02-toe-clamps/toe-clamps.camproject', 'examples/03-soft-jaws/soft-jaws.camproject']

/** Every way an open card breaks the no-scroll rule, as readable findings. Runs in the page. */
function cardFindings(card: string): string[] {
  const out: string[] = []
  const root = card === 'setup'
    ? document.querySelector<HTMLElement>('[data-testid="setup-card"]')
    : [...document.querySelectorAll<HTMLElement>('.kit-card-body')].find(b => b.getClientRects().length > 0 && b.querySelector('.opschema-form'))
  if (!root) return [`no ${card} card`]
  const body = (root.classList.contains('kit-card-body') ? root : root.querySelector<HTMLElement>('.kit-card-body')) ?? root
  if (body.scrollHeight > body.clientHeight + 1) out.push(`body is ${body.scrollHeight - body.clientHeight} px taller than its box`)
  if (body.scrollWidth > body.clientWidth + 1) out.push(`body is ${body.scrollWidth - body.clientWidth} px wider than its box`)
  const frame = body.closest<HTMLElement>('.kit-card') ?? body
  if (frame.getBoundingClientRect().bottom > innerHeight + 0.5) out.push(`card runs ${Math.round(frame.getBoundingClientRect().bottom - innerHeight)} px off the window`)
  const top = [...body.querySelectorAll<HTMLElement>('.kit-section')].filter(s => !s.parentElement?.closest('.kit-section'))
  const open = top.filter(s => s.dataset.open === 'true')
  if (open.length > 1) out.push(`${open.length} sections open (${open.map(s => s.dataset.testid).join(', ')})`)
  if (document.documentElement.scrollHeight > innerHeight + 1 || document.documentElement.scrollWidth > innerWidth + 1) out.push('the window scrolls')
  return out
}

/** The card's top-level section headers, by test id, in order. */
const sectionIds = (page: Page, card: string) => page.evaluate(c => {
  const root = c === 'setup'
    ? document.querySelector('[data-testid="setup-card"]')
    : [...document.querySelectorAll('.kit-card-body')].find(b => b.getClientRects().length > 0 && b.querySelector('.opschema-form'))
  return [...(root?.querySelectorAll<HTMLElement>('.kit-section') ?? [])]
    .filter(s => !s.parentElement?.closest('.kit-section') && s.dataset.testid).map(s => s.dataset.testid as string)
}, card)

/** Open each section of the card in turn and collect what does not fit. */
async function everySection(page: Page, card: string, label: string, failures: string[]) {
  for (const f of await page.evaluate(cardFindings, card)) failures.push(`${label}: ${f}`)
  for (const id of await sectionIds(page, card)) {
    const section = page.getByTestId(id)
    if (await section.getAttribute('data-open') !== 'true') await section.locator(':scope > .kit-section-header, :scope > .kit-section-head > .kit-section-header').click()
    await page.mouse.move(1, 1)
    await page.waitForTimeout(250)
    for (const f of await page.evaluate(cardFindings, card)) failures.push(`${label}, ${id} open: ${f}`)
  }
}

describe('the Setup card and the operation cards fit the owner\'s screens with no scroll or clip', () => {
  it('fits at 1680x979, 1680x1050 and 3840x2160 with any one section open', async () => {
    const failures: string[] = []
    await withViteCaptureServer({ port: await unusedCapturePort(), repoRoot: REPO_ROOT, watch: false }, async ({ baseUrl }) => {
      const browser = await chromium.launch({
        headless: true,
        args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
        // a cloud container with its own preinstalled Chromium names it here
        ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}),
      })
      try {
        // one page per sample, opened and generated once, then laid out at each screen size in turn
        for (const project of PROJECTS) {
          const page = await browser.newPage({ viewport: { ...OWNER_SCREENS[0] }, deviceScaleFactor: 1 })
          const sample = path.basename(project, '.camproject')
          try {
            await page.addInitScript(() => {
              try { localStorage.setItem('liencam.ui2.theme', 'dark') } catch { /* private window */ }
              ;(globalThis as { __name?: unknown }).__name = (f: unknown) => f
            })
            await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 120_000 })
            await page.waitForFunction(() => Boolean((window as { __camStore?: unknown }).__camStore), null, { timeout: 180_000 })
            await page.getByTestId('ui2-new-project').waitFor({ timeout: 120_000 })
            await dismissMachineModal(page)
            await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' })
            await openKit(page, path.join(REPO_ROOT, project)).catch(async (error: unknown) => {
              // a window the app opened on its own (it names itself in the error): keep a picture of it
              const shot = path.join(REPO_ROOT, 'tools/capture/out', `cards-gate-${sample}-open-failed.png`)
              await page.screenshot({ path: shot }).catch(() => undefined)
              throw new Error(`${String(error)} (picture: ${shot})`)
            })
            await enterTab(page, 'toolpath')
            await waitForToolpaths(page)
            console.log(`[cards gate] ${sample} open and generated at ${Math.round(performance.now() / 1000)} s`)
            const ops = await page.evaluate(() => (window as unknown as { __camStore: { getState(): { project: { setups: { operations: { name: string; type: string }[] }[] } } } })
              .__camStore.getState().project.setups.flatMap(s => s.operations.map(o => ({ name: o.name, type: o.type }))))
              // one card per operation type and sample (the soft jaws repeat their four types in a second setup)
              .then(all => all.filter((op, i) => all.findIndex(o => o.type === op.type) === i))
            for (const { width, height } of OWNER_SCREENS) {
              await page.setViewportSize({ width, height })
              const size = `${width}x${height} ${sample}`
              await enterTab(page, 'setup')
              await page.getByTestId('setup-card').waitFor({ timeout: 30_000 })
              await page.waitForTimeout(500)
              await everySection(page, 'setup', `${size} Setup card`, failures)
              console.log(`[cards gate] ${size} Setup card checked at ${Math.round(performance.now() / 1000)} s`)
              await enterTab(page, 'toolpath')
              for (const op of ops) {
                await page.locator('[role="treeitem"]').filter({ hasText: op.name.slice(0, 18) }).first().click()
                await page.mouse.move(1, 1)
                await page.waitForTimeout(400)
                await everySection(page, 'operation', `${size} ${op.type} "${op.name}" card`, failures)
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
    expect(failures).toEqual([])
  }, 1_200_000)
})
