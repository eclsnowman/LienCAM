import { closeBrowserHome } from '../support/newUiBrowser.mjs'
// Sketch type-over with the real keyboard (edit-in-view audit, live sketch keyboard pass). In the
// real app in Chromium (New UI, dark, 1920): open Full Suite's part, start a sketch on its top face,
// arm each draw tool, click its anchor and move the pointer, then, with no click in the box:
//   type "10" -> the box reads 10 (the first key replaces the live value, the next appends);
//   Backspace -> 1; ".5" -> 1.5 (nothing is formatted while typing);
//   Enter -> the tool bakes exactly 1.5 (a driving dimension of 1.5 where the tool makes one);
//   Ctrl+Z takes the new geometry back off.
// Tools with an earlier value step (slot length, ellipse major, arc radius or chord) type it first.
// Esc in the box drops the typed text and adds nothing. Every tool listed must run: a tool whose box
// never shows is a failure, never a skip. Tools are armed through the sketcher's own armTool (the
// ribbon's Circle and Arc variants sit in dropdowns); the typing, keys and baking are the real path.
import path from 'node:path'
import { chromium, type Page } from 'playwright'
import { describe, expect, it } from 'vitest'
import { withViteCaptureServer } from '../../../tools/capture/lib/provenance.mjs'

const REPO_ROOT = path.resolve('.')
const W = 1920, H = 1080

/** Pointer positions as fractions of the sketch view. */
type Spot = readonly [number, number]
interface Over { keys: [string, string, string]; reads: [string, string, string]; value: number }
interface Tool {
  id: string
  /** Clicks before the box shows (the anchor, centre or start). */
  clicks: Spot[]
  /** Earlier value steps: move to `at`, type `value`, Enter. */
  first?: { at: Spot; value: string }[]
  /** Where the pointer rests for the typed-over value. */
  at: Spot
  over?: Over
  /** The driving dimension the typed value bakes ('angle' reads radians), or none. */
  dim?: 'length' | 'angle'
}
const OVER: Over = { keys: ['10', 'Backspace', '.5'], reads: ['10', '1', '1.5'], value: 1.5 }
const A: Spot = [0.22, 0.78]
const TOOLS: Tool[] = [
  { id: 'line', clicks: [A], at: [0.3, 0.74], dim: 'length' },
  { id: 'rect-corner', clicks: [A], at: [0.3, 0.7], dim: 'length' },
  { id: 'circle-center', clicks: [A], at: [0.27, 0.78], dim: 'length' },
  { id: 'polygon', clicks: [A], at: [0.27, 0.78], dim: 'length' },
  { id: 'slot', clicks: [A], first: [{ at: [0.32, 0.78], value: '20' }], at: [0.3, 0.74], dim: 'length' },
  { id: 'ellipse', clicks: [A], first: [{ at: [0.32, 0.78], value: '20' }], at: [0.24, 0.7] },
  // G5: centre arc radius, then its sweep in degrees
  { id: 'arc-center', clicks: [A], first: [{ at: [0.3, 0.78], value: '20' }], at: [0.22, 0.68], dim: 'angle' },
  // G5: 3-point arc chord, then its radius (35: a radius under half the 20 mm chord is refused)
  { id: 'arc-3pt', clicks: [A], first: [{ at: [0.32, 0.78], value: '20' }], at: [0.27, 0.72], dim: 'length',
    over: { keys: ['30', 'Backspace', '5'], reads: ['30', '3', '35'], value: 35 } },
  // G7: the gear's module (no dimension: the gear lands as a block)
  { id: 'gear', clicks: [[0.3, 0.75]], at: [0.36, 0.75] },
]

const BOX = '.sketch-draw-value input'
const SKETCH = `import('/src/lib/sketch/sketcher/index.ts').then(m => { const s = m.sketcherDocument()?.getSketch(); return s ? { entities: s.entities.length, dims: s.dimensions.map(d => d.value) } : null })`
const sketchNow = (page: Page) => page.evaluate(SKETCH) as Promise<{ entities: number; dims: number[] } | null>
// string form: a function body here would be rewritten by the test runner's own import transform
const armTool = (page: Page, id: string) => page.evaluate(`import('/src/lib/sketch/sketcher/toolController.ts').then(m => m.armTool(${JSON.stringify(id)}))`)
const view = async (page: Page) => (await page.getByTestId('part-workspace-host').getByTestId('solids-workbench-canvas').boundingBox())!

async function openSketch(page: Page, baseUrl: string): Promise<void> {
  await page.addInitScript(() => { try { localStorage.setItem('liencam.ui2.theme', 'dark') } catch { /* private window */ } })
  await page.goto(`${baseUrl}?newui=1`)
  await page.getByTestId('ui2-view').waitFor({ state: 'visible', timeout: 180_000 })
  await closeBrowserHome(page)
  await page.waitForFunction(() => Boolean((window as unknown as { __camStore?: unknown }).__camStore), null, { timeout: 120_000 })
  const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 60_000 }), page.evaluate(`import('/src/ui2/home/homeModel.ts').then(m => m.openProjectFile())`)])
  await chooser.setFiles(path.resolve('Example Projects/Full Suite.camproject'))
  await page.waitForSelector('[data-testid="project-open-indicator"]', { state: 'detached', timeout: 300_000 })
  await page.getByTestId('ui2-tab-setup').click()
  await page.waitForTimeout(3000)
  await page.locator('.ui2-browser-node > div:first-child', { hasText: 'Modeled Part Test1' }).first().locator('[data-testid^=browser-menu-]').first().evaluate(e => (e as HTMLElement).click())
  await page.locator('[role="menuitem"]', { hasText: 'Edit part' }).first().click()
  await page.getByTestId('part-workspace-host').getByTestId('solids-workbench-canvas').waitFor({ timeout: 180_000 })
  await page.locator('[data-testid^="model-history-chip-"]').first().waitFor({ timeout: 60_000 })
  await page.waitForTimeout(3000)
  await page.getByTestId('ui2-ribbon-newSketch').first().click(); await page.waitForTimeout(2500)
  const r = await view(page)
  await page.mouse.click(r.x + r.width * 0.5, r.y + r.height * 0.4); await page.waitForTimeout(6000)
}

async function at(page: Page, spot: Spot, click = false): Promise<void> {
  const r = await view(page)
  const x = r.x + r.width * spot[0], y = r.y + r.height * spot[1]
  await page.mouse.move(x, y, { steps: 6 }); await page.waitForTimeout(300)
  if (click) { await page.mouse.click(x, y); await page.waitForTimeout(500) }
}

/** Arms the tool, makes its clicks and earlier value steps, rests at `at`; true once the box is up. */
async function arm(page: Page, tool: Tool): Promise<boolean> {
  await armTool(page, tool.id); await page.waitForTimeout(600)
  for (const c of tool.clicks) await at(page, c, true)
  for (const f of tool.first ?? []) {
    await at(page, f.at)
    await page.keyboard.type(f.value, { delay: 50 }); await page.keyboard.press('Enter'); await page.waitForTimeout(800)
  }
  await at(page, tool.at)
  return await page.locator(BOX).count() > 0
}

async function leave(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.())
  for (let i = 0; i < 3; i += 1) { await page.keyboard.press('Escape'); await page.waitForTimeout(300) }
}

async function runTool(page: Page, tool: Tool): Promise<string[]> {
  const bad: string[] = []
  const box = page.locator(BOX).first()
  const start = await sketchNow(page)
  if (start === null) return [`${tool.id}: no active sketch`]
  // 1. Esc in the box drops the typed text and adds nothing
  if (!(await arm(page, tool))) return [`${tool.id}: no value box`]
  const mid = await sketchNow(page)
  await page.keyboard.type('3'); await page.keyboard.press('Escape'); await page.waitForTimeout(600)
  if ((await sketchNow(page))?.entities !== mid?.entities) bad.push(`${tool.id}: Esc in the box added geometry`)
  if ((await box.count()) > 0 && (await box.inputValue()) === '3') bad.push(`${tool.id}: Esc left the typed 3 in the box`)
  await leave(page)
  // 2. type-over and Enter
  const before = await sketchNow(page)
  if (!(await arm(page, tool))) return [...bad, `${tool.id}: no value box the second time`]
  const over = tool.over ?? OVER
  for (let k = 0; k < 3; k += 1) {
    if (over.keys[k] === 'Backspace') await page.keyboard.press('Backspace')
    else await page.keyboard.type(over.keys[k], { delay: 50 })
    const got = await box.inputValue()
    if (got !== over.reads[k]) bad.push(`${tool.id}: after ${over.keys[k]} the box reads "${got}", not "${over.reads[k]}"`)
  }
  await page.keyboard.press('Enter'); await page.waitForTimeout(1500)
  const after = await sketchNow(page)
  if (!after || !before || after.entities <= before.entities) bad.push(`${tool.id}: Enter baked nothing (${before?.entities} -> ${after?.entities})`)
  else if (tool.dim) {
    const want = tool.dim === 'angle' ? over.value * Math.PI / 180 : over.value
    const added = after.dims.slice(before.dims.length)
    if (!added.some((v) => Math.abs(v - want) < 1e-9)) bad.push(`${tool.id}: no driving dimension of ${over.value} (added ${JSON.stringify(added)})`)
  }
  await leave(page)
  // 3. Ctrl+Z takes it back off
  if (after && before && after.entities > before.entities) {
    await page.keyboard.press('Control+z'); await page.waitForTimeout(1500)
    const undone = await sketchNow(page)
    if (undone?.entities !== before.entities) bad.push(`${tool.id}: Ctrl+Z left ${undone?.entities} entities, not ${before.entities}`)
  }
  return bad
}

describe('sketch type-over: a value typed with no click in the box is the value baked', () => {
  it('holds for every sketch draw tool with a value box: Esc drops the text; 10, Backspace, .5 and Enter bake 1.5; Ctrl+Z undoes', async () => {
    const failures: string[] = []
    await withViteCaptureServer({ port: 4644, repoRoot: REPO_ROOT }, async ({ baseUrl }) => {
      const browser = await chromium.launch({ headless: true })
      try {
        const page = await browser.newPage({ viewport: { width: W, height: H } })
        await openSketch(page, baseUrl)
        // SKETCH_TYPEOVER_ONLY=a,b runs just those tools while working on them; the gate runs them all
        const only = process.env.SKETCH_TYPEOVER_ONLY?.split(',')
        for (const tool of TOOLS.filter((t) => only === undefined || only.includes(t.id))) {
          try {
            failures.push(...await runTool(page, tool))
          } catch (error) {
            failures.push(`${tool.id}: ${(error as Error).message.split('\n')[0]}`)
          }
        }
      } finally {
        await browser.close()
      }
    })
    expect(failures).toEqual([])
  }, 1_200_000)
})
