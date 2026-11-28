import { closeBrowserHome } from '../support/newUiBrowser.mjs'
// Type-over with the real keyboard (the owner, 11-04: "trying to type in 10 on the fillet first puts in a 1,
// but then gets overwritten by the zero ... Make sure we can click the fillet edge, and start typing
// values and they are accepted ... look for other typeover fields for similar bugs").
// In the real app in Chromium (New UI, dark, 1920), through the production route: open Full Suite's
// part, arm each tool from the ribbon, pick in the view, then, with no click in the box:
//   type "10" -> the box reads 10 (the first key replaces the shown value, the next one appends);
//   Backspace -> 1; ".5" -> 1.5 (nothing is formatted while typing);
//   Enter -> the tool applies 1.5 (its feature lands in the history), then Undo for the next tool.
// Push/pull and Resize hole keep their two-stage Enter (the first previews, the second applies).
// Every tool listed must run: a tool whose box never shows is a failure, never a skip.
import path from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withViteCaptureServer } from '../../../tools/capture/lib/provenance.mjs'

const REPO_ROOT = path.resolve('.')
const W = 1920, H = 1080

// Owner's 11-07 11:13 AM approval widens the canvas behind the cards while
// retaining the part's screen position. These existing normalized picks are
// fractions of the former clear canvas, so resolve that frame inside the new one.
async function framedCanvasBox(page: Page) {
  return page.getByTestId('part-workspace-host').getByTestId('solids-workbench-canvas').evaluate(canvas => {
    const r = canvas.getBoundingClientRect()
    const workspace = canvas.closest<HTMLElement>('.ui2-cam[data-floating="true"]')
    const style = workspace ? getComputedStyle(workspace) : null
    const scale = r.width / (canvas.clientWidth || 1)
    const left = (Number.parseFloat(style?.getPropertyValue('--ui2-browser-inset') || '0') || 0) * scale
    const right = (Number.parseFloat(style?.getPropertyValue('--ui2-properties-inset') || '0') || 0) * scale
    return { x: r.x + left, y: r.y, width: r.width - left - right, height: r.height }
  })
}

/** A pick in the view, as fractions of the part canvas (Full Suite's part at the default view). */
type Spot = readonly [number, number]
const SHARP_EDGE: Spot[] = [[0.392, 0.633], [0.392, 0.628], [0.39, 0.638]]
const TOP_FACE: Spot[] = [[0.45, 0.42], [0.5, 0.45], [0.55, 0.4]]
const CORNER_HOLE: Spot[] = [[0.689, 0.479], [0.689, 0.472], [0.689, 0.486]]

/** `edit` opens an existing history step instead of a ribbon tool: the box edits that step, so
 *  Enter changes it and adds no step. */
type Step = { click: Spot } | { button: RegExp }
/** `over`: the keys typed with no click in the box and what the box reads after each. The default is
 *  10, Backspace, .5 (reads 1.5); a tool whose 1.5 would be refused types its own. */
interface Over { keys: [string, string, string]; reads: [string, string, string] }
interface Tool { id: string; spots: Spot[]; enters?: number; field?: string; edit?: string; steps?: Step[]; prep?: 'ring' | 'hole'; pickHole?: boolean; over?: Over }
const OVER: Over = { keys: ['10', 'Backspace', '.5'], reads: ['10', '1', '1.5'] }
const TOOLS: Tool[] = [
  { id: 'fillet', spots: SHARP_EDGE },
  { id: 'chamfer', spots: SHARP_EDGE },
  { id: 'shell', spots: TOP_FACE },
  { id: 'plane', spots: TOP_FACE },
  { id: 'hole', spots: TOP_FACE },
  { id: 'pushPull', spots: TOP_FACE, enters: 2 },
  { id: 'resizeHole', spots: CORNER_HOLE, enters: 2 },
  // Draft's two picks, in the card's fields (G13): the top face is the neutral face (taken as it is
  // picked), then a side face to draft
  { id: 'draft', steps: [{ click: [0.45, 0.42] }], spots: [[0.45, 0.6], [0.5, 0.62]] },
  // Move Hole uses the original corner-hole pick. Run it before the retained
  // Revolve/Pattern preparation changes the scene and its camera framing.
  { id: 'moveHole', spots: CORNER_HOLE, enters: 2, over: { keys: ['-1,0,1', 'Backspace', '0'], reads: ['-1,0,1', '-1,0,', '-1,0,0'] } },
  // Revolve needs a profile off its axis: a sketch on YZ beside the part (made once, kept)
  { id: 'revolve', spots: [], prep: 'ring' },
  // Pattern repeats a Hole: one is made on the top face first (kept), its step is picked, and the
  // spacing box takes 25 mm (1.5 would overlap the holes)
  { id: 'featurePattern', spots: [], prep: 'hole', pickHole: true, over: { keys: ['20', 'Backspace', '5'], reads: ['20', '2', '25'] } },
  // last, so its edit of the part's base extrude cannot move the picks above
  { id: 'extrude', spots: [], edit: 'F1' },
]

/** The value box a typed key lands in: an in-view box, or the anchored entry of push/pull and
 *  resize hole. */
const BOX = '[data-inview-box] input, input[inputmode="decimal"][data-testid$="-entry-input"]'

const chips = (page: Page) => page.locator('[data-testid^="model-history-chip-"]').count()
const card = (page: Page, body: string) => page.evaluate(`import('/src/components/model3d/runtime/runningCard.ts').then(m => { const c = m.getRunningCard(); ${body} })`)

async function openPart(page: Page, baseUrl: string): Promise<void> {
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
  // the row menu shows on hover; open it the way the row's own button does
  await page.locator('.ui2-browser-node > div:first-child', { hasText: 'Modeled Part Test1' }).first().locator('[data-testid^=browser-menu-]').first().evaluate(e => (e as HTMLElement).click())
  await page.locator('[role="menuitem"]', { hasText: 'Edit part' }).first().click()
  await page.getByTestId('part-workspace-host').getByTestId('solids-workbench-canvas').waitFor({ timeout: 180_000 })
  await page.locator('[data-testid^="model-history-chip-"]').first().waitFor({ timeout: 60_000 })
  // The ribbon tools stay unavailable until the geometry engine is ready, and they flip between available
  // and unavailable while it starts, fails once and retries (its first start can fail, so the time varies).
  // Wait for the workbench to say Ready and for a tool button to stay enabled for 5 s running, not for a
  // fixed pause: a tool armed too early waits on a button that is not enabled, and every tool then fails
  // the same way.
  const enabled = () => page.evaluate(() =>
    document.querySelector('[data-testid="solids-workbench-status"]')?.textContent?.trim() === 'Ready'
    && document.querySelector('[data-testid="ui2-ribbon-fillet"]')?.getAttribute('data-unavailable') === 'false')
  let since = Date.now()
  for (const t0 = Date.now(); Date.now() - since < 5_000; await page.waitForTimeout(250)) {
    if (!(await enabled())) since = Date.now()
    if (Date.now() - t0 > 180_000) throw new Error('the part editor tools never stayed enabled for 5 s (geometry engine not ready)')
  }
  await page.waitForTimeout(1000)
}

let holeChip: string | null = null
/** A Hole on the top face, made once through the ribbon and kept, so Pattern has a seed. */
async function prepHole(page: Page): Promise<void> {
  if (holeChip !== null) return
  const r = (await framedCanvasBox(page))!
  await page.getByTestId('ui2-ribbon-hole').first().click(); await page.waitForTimeout(1500)
  await page.mouse.click(r.x + r.width * TOP_FACE[0][0], r.y + r.height * TOP_FACE[0][1]); await page.waitForTimeout(3500)
  const before = await chips(page)
  await card(page, 'return c?.apply()')
  for (let waited = 0; waited < 20_000 && (await chips(page)) === before; waited += 500) await page.waitForTimeout(500)
  await page.waitForTimeout(1500)
  const ids = await page.locator('[data-testid^="model-history-chip-"]').evaluateAll((es) => es.map((e) => e.getAttribute('data-testid') ?? ''))
  holeChip = ids[ids.length - 1] ?? null
}

let ringSketch = false
/** A sketch on YZ beside the part, off the Z axis, so Revolve (World Z) has a profile it can build.
 *  Made once, through the real UI (New sketch, the YZ plane's corner, Rectangle, Finish). */
async function prepRing(page: Page): Promise<void> {
  if (ringSketch) return
  const view = () => framedCanvasBox(page)
  await page.getByTestId('ui2-ribbon-newSketch').first().click(); await page.waitForTimeout(1500)
  const r = (await view())!
  await page.mouse.click(r.x + r.width * 0.648, r.y + r.height * 0.169); await page.waitForTimeout(5000)
  await page.locator('button', { hasText: /^Rectangle$/ }).first().click(); await page.waitForTimeout(800)
  const q = (await view())!
  await page.mouse.click(q.x + q.width * 0.802, q.y + q.height * 0.287); await page.waitForTimeout(600)
  await page.mouse.click(q.x + q.width * 0.9, q.y + q.height * 0.43); await page.waitForTimeout(1500)
  // the sketch card's Finish: a bare "Finish" text match found the part card's Finish first, which is
  // in the DOM but not shown while the sketch is open, so the click waited out and the sketch stayed open
  await page.getByTestId('model-sketch-finish').click(); await page.waitForTimeout(4000)
  ringSketch = true
}

async function selectRequiredFeature(page: Page, tool: Tool): Promise<void> {
  if (tool.pickHole !== true) return
  expect(holeChip, 'Feature Pattern requires the retained Hole seed').not.toBeNull()
  await page.getByTestId(holeChip!).click()
  await page.waitForTimeout(1500)
}

async function ribbonTool(page: Page, id: string) {
  // LATER-6 groups plane commands behind the Plane stack. Its menu row
  // retains the command's test id; it is no longer a permanent band button.
  if (id === 'plane') await page.getByTestId('ui2-stack-model-construct-plane').click()
  return page.getByTestId(`ui2-ribbon-${id}`).first()
}

/** Starts the tool and makes its picks; true once its value box is up. */
async function arm(page: Page, tool: Tool): Promise<boolean> {
  const box = page.locator(BOX).first()
  if (tool.prep === 'ring') await prepRing(page)
  if (tool.prep === 'hole') await prepHole(page)
  await selectRequiredFeature(page, tool)
  if (tool.edit !== undefined) await page.getByTestId(`model-history-chip-${tool.edit}`).dblclick()
  else await (await ribbonTool(page, tool.id)).click({ timeout: 15_000 })
  await page.waitForTimeout(tool.edit !== undefined ? 4000 : 1500)
  const r = await framedCanvasBox(page)
  if (r === null) return false
  for (const step of tool.steps ?? []) {
    if ('click' in step) await page.mouse.click(r.x + r.width * step.click[0], r.y + r.height * step.click[1])
    else await page.locator('button', { hasText: step.button }).first().evaluate(e => (e as HTMLElement).click())
    await page.waitForTimeout(2500)
  }
  for (const [fx, fy] of tool.spots) {
    if (await box.count() > 0) break
    await page.mouse.click(r.x + r.width * fx, r.y + r.height * fy)
    await page.waitForTimeout(2500)
  }
  // the pointer leaves the view, and no click lands in the box
  await page.mouse.move(W - 4, H / 2)
  return await box.count() > 0
}

async function leave(page: Page): Promise<void> {
  await card(page, 'c?.cancel()')
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.())
  // Reset the picks before rearming. This also clears Pattern's required Hole
  // seed, so selectRequiredFeature restores it before checking availability.
  // The one-Escape cancellation is measured in runTool before this cleanup.
  for (let i = 0; i < 2; i += 1) { await page.keyboard.press('Escape'); await page.waitForTimeout(300) }
}

async function runTool(page: Page, tool: Tool): Promise<string[]> {
  const bad: string[] = []
  const box = page.locator(BOX).first()
  const value = () => box.inputValue()
  // 1. Esc: one press in the box cancels the tool, and nothing is added
  if (!(await arm(page, tool))) {
    if (process.env.TYPEOVER_CAPTURE) await page.screenshot({ path: process.env.TYPEOVER_CAPTURE })
    return [`${tool.id}: no value box after the pick`]
  }
  const before = await chips(page)
  await page.keyboard.type('3')
  await page.keyboard.press('Escape'); await page.waitForTimeout(1500)
  if (await box.count() > 0 || (await chips(page)) !== before) bad.push(`${tool.id}: one Esc did not cancel (box ${await box.count()}, history ${before} -> ${await chips(page)})`)
  await leave(page)
  // Escape must release the command in the ribbon as well as closing its value box.
  // A stale disabled button used to strand every following tool in this shared page.
  if (tool.edit === undefined) {
    if (tool.id === 'fillet' && process.env.TYPEOVER_CAPTURE) await page.screenshot({ path: process.env.TYPEOVER_CAPTURE })
    // Availability requires a selected seed as well as a released command.
    await selectRequiredFeature(page, tool)
    const button = await ribbonTool(page, tool.id)
    // The kit menu omits aria-disabled for an available item; Button spells false.
    expect(await button.getAttribute('aria-disabled'), `${tool.id} released after Escape`).toBe(tool.id === 'plane' ? null : 'false')
    if (tool.id === 'plane') await page.keyboard.press('Escape')
  }
  // 2. type-over and Enter
  if (!(await arm(page, tool))) return [...bad, `${tool.id}: no value box after the second pick`]
  const expectValue = async (step: string, want: string) => {
    const got = await value()
    if (got !== want) bad.push(`${tool.id}: after ${step} the box reads "${got}", not "${want}"`)
  }
  const over = tool.over ?? OVER
  for (let k = 0; k < 3; k += 1) {
    if (over.keys[k] === 'Backspace') await page.keyboard.press('Backspace')
    else await page.keyboard.type(over.keys[k], { delay: 50 })
    await expectValue(over.keys[k] === 'Backspace' ? 'Backspace' : `typing ${over.keys[k]}`, over.reads[k])
  }
  for (let i = 0; i < (tool.enters ?? 1); i += 1) { await page.keyboard.press('Enter'); await page.waitForTimeout(2500) }
  // the tool applies once its preview of 1.5 is ready: wait for the feature to land (20 s at most)
  const want = tool.edit !== undefined ? before : before + 1
  const done = async () => (await chips(page)) === want && (await box.count()) === 0
  for (let waited = 0; waited < 20_000 && !(await done()); waited += 500) await page.waitForTimeout(500)
  await page.waitForTimeout(1000)
  const after = await chips(page)
  const open = await card(page, 'return c === null ? null : c.kind')
  const stillTyping = await box.count() > 0
  if (after !== want || stillTyping) bad.push(`${tool.id}: Enter did not apply (history ${before} -> ${after}, card ${String(open)}, box ${stillTyping ? 'still up' : 'gone'})`)
  await leave(page)
  // 3. Ctrl+Z takes the new step back off (an edit keeps its step)
  if (after === want && !stillTyping) {
    await page.keyboard.press('Control+z'); await page.waitForTimeout(3000)
    if ((await chips(page)) !== before) bad.push(`${tool.id}: Ctrl+Z left history at ${await chips(page)}, not ${before}`)
  }
  for (let i = 0; i < 2; i += 1) { await page.keyboard.press('Escape'); await page.waitForTimeout(300) }
  return bad
}

// One test per tool, so a slow or failing tool names itself and no single test runs for minutes. The part
// opens once and the tools run in order in the same page (Pattern needs the Hole kept before it, Extrude
// goes last so its edit cannot move the picks), so the tests are sequential and share that page.
describe.sequential('type-over: a value typed with no click in the box is the value applied', () => {
  let browser: Browser | undefined
  let page: Page
  let stopServer: (() => void) | undefined
  let serverRun: Promise<void> | undefined
  // TYPEOVER_ONLY=a,b runs just those tools while working on them; the gate runs them all
  const only = process.env.TYPEOVER_ONLY?.split(',')

  beforeAll(async () => {
    const baseUrl = await new Promise<string>((resolve, reject) => {
      serverRun = withViteCaptureServer({ port: 4644, repoRoot: REPO_ROOT }, ({ baseUrl: url }) => {
        resolve(url)
        return new Promise<void>((done) => { stopServer = done })
      }).catch(reject)
    })
    browser = await chromium.launch({ headless: true, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
    page = await browser.newPage({ viewport: { width: W, height: H } })
    await openPart(page, baseUrl)
  }, 600_000)

  afterAll(async () => {
    await browser?.close()
    stopServer?.()
    await serverRun
  }, 60_000)

  for (const tool of TOOLS) {
    it.skipIf(only !== undefined && !only.includes(tool.id))(`${tool.id}: one Esc cancels; 10, Backspace, .5 and Enter apply; Ctrl+Z undoes`, async () => {
      const failures = await runTool(page, tool)
      expect(failures, failures.join('\n')).toEqual([])
    }, 180_000)
  }
})
