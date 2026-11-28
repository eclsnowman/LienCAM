import { unusedCapturePort } from '../support/capturePort'
import { closeBrowserHome } from '../support/newUiBrowser.mjs'
// WO-3299 (UI M2 W2-6a): the layout suite for the one Sketch workspace, in the real app in
// Chromium: a CAM sketch on the Sketch tab, and a sketch on a model plane (the same ribbon as the
// `sketch.face` mode of Model). Spec 5.1 rules at the six target sizes in the three M1 themes, and
// at 75 % and 150 % interface scale:
//   1 the window never scrolls, 2 cards never overlap and never leave the window, 3 no chrome text
//   is cut off (an ellipsis needs the full text in a tooltip), 4 hit targets are at least 20 px
//   at every interface scale (checked after scaling), 5 the ribbon fits after folding (and Exit never folds), 6 the clear view keeps
//   its share, 8 interface scale (the same checks, classes read after scaling).
// Rule 7 is Control's own (no Control module is drawn here). The measuring follows the WO-3285
// suite; a missing browser FAILS unless PW_SKIP_BROWSER=1.
import path from 'node:path'
import { chromium, type Page } from 'playwright'
import { describe, expect, it } from 'vitest'
import { withViteCaptureServer } from '../../../tools/capture/lib/provenance.mjs'
import { LAYOUT } from '../../theme/tokens'

const REPO_ROOT = path.resolve('.')
const RULES = LAYOUT.rules
const SKIP = process.env.PW_SKIP_BROWSER === '1'

/** Rules 1 to 6 on the page as the operator sees it (after zoom, in CSS px of the window). */
async function measure(page: Page, cards: readonly string[], sketch: boolean): Promise<string[]> {
  return page.evaluate(({ minHit, clearWidth, clearHeight, expected, sketch }) => {
    const out: string[] = []
    const root = document.documentElement
    const w = window.innerWidth, h = window.innerHeight
    // 1 no page scroll
    if (root.scrollWidth > w + 1) out.push(`window scrolls sideways (${root.scrollWidth} > ${w})`)
    if (root.scrollHeight > h + 1) out.push(`window scrolls down (${root.scrollHeight} > ${h})`)
    if (document.body.scrollWidth > w + 1 || document.body.scrollHeight > h + 1) out.push('body scrolls')

    // 2 cards never overlap and never leave the window
    // Owner's approved mockup, 11-07 11:13 AM Central ("Build it"), replaces
    // fixed columns: cards overlay the canvas; the framing anchor is the clear view.
    const frameOf = (el: HTMLElement) => el.dataset.ui2Card === 'view' && el.closest('.ui2-cam[data-floating="true"]')
      ? el.querySelector<HTMLElement>('.ui2-framing') ?? el : el
    const cards = [...document.querySelectorAll<HTMLElement>('[data-ui2-card]')]
      .filter(el => el.getClientRects().length > 0)
      .map(el => ({ name: el.dataset.ui2Card ?? '?', r: frameOf(el).getBoundingClientRect() }))
    const names = new Set(cards.map(c => c.name))
    for (const n of expected) if (!names.has(n)) out.push(`card ${n} was not found`)
    for (const c of cards) {
      if (c.r.left < -0.5 || c.r.top < -0.5 || c.r.right > w + 0.5 || c.r.bottom > h + 0.5) out.push(`${c.name} leaves the window`)
      if (c.r.width < 1 || c.r.height < 1) out.push(`${c.name} has no area`)
    }
    for (let i = 0; i < cards.length; i++) {
      for (let j = i + 1; j < cards.length; j++) {
        // The edge-to-edge scene is a backdrop for floating panels, not a peer panel.
        if (document.querySelector('.ui2-cam[data-floating="true"]') && (cards[i].name === 'view' || cards[j].name === 'view')) continue
        const a = cards[i].r, b = cards[j].r
        const dx = Math.min(a.right, b.right) - Math.max(a.left, b.left)
        const dy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
        if (dx > 1 && dy > 1) out.push(`${cards[i].name} overlaps ${cards[j].name}`)
      }
    }

    // 3 and 4 on the Sketch workspace's own parts: its ribbon groups, its strip, its Browser
    // sections and its card (the hosted panels around them are their own lanes')
    // rule 4 and rule 8: 20 px at every interface scale, measured after scaling (Architect 10-29)
    const floor = minHit
    const label = (el: Element) => (el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.textContent ?? el.tagName).trim().slice(0, 40)
    const own = '[data-testid^="sketch-group-"], [data-testid="sketch-strip"], [data-testid^="sketch-browser-"], [data-testid="sketch-card"]'
    const parts = [...document.querySelectorAll<HTMLElement>(own)]
    if (sketch && !parts.some(p => p.matches('[data-testid^="sketch-group-"]'))) out.push('no Sketch ribbon group was found')
    for (const part of parts) {
      for (const el of [part, ...part.querySelectorAll<HTMLElement>('*')]) {
        if (el.getClientRects().length === 0) continue
        const cs = getComputedStyle(el)
        if (cs.visibility === 'hidden') continue
        // a visually hidden label (fold step 1) is not shown text
        if (cs.clipPath === 'inset(50%)') continue
        if (cs.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1 && el.closest('.ui2-sketch-menu') === null) {
          const scrolls = el.closest('[data-ui2-scroll]') !== null || cs.overflowX === 'auto' || cs.overflowX === 'scroll'
          // Mounted kit Tooltips advertise data-kit-tipped (same rule as layout.wo3285).
        const told = el.hasAttribute('data-tooltip') || el.hasAttribute('aria-label') || el.closest('[data-tooltip], [data-kit-tipped]') !== null
          if (!scrolls && (cs.textOverflow !== 'ellipsis' || !told)) out.push(`text cut off in ${label(el)} (${el.scrollWidth} > ${el.clientWidth})`)
        }
        // a label is never cut top or bottom either (a stacked icon and lamp can squeeze it)
        if (el.matches('.kit-button-label') && cs.overflowY !== 'visible' && el.closest('.ui2-sketch-menu') === null && el.scrollHeight > el.clientHeight + 1) {
          out.push(`label cut off in ${label(el.closest('button') ?? el)} (${el.scrollHeight} > ${el.clientHeight} high)`)
        }
        if (el.matches('button, select, input:not([type="file"]), [role="tab"], a[href]')) {
          const r = el.getBoundingClientRect()
          if (r.width < floor - 0.5 || r.height < floor - 0.5) out.push(`hit target ${label(el)} is ${Math.round(r.width)} x ${Math.round(r.height)}`)
        }
      }
    }

    // 5 the ribbon fits after folding: nothing past the band's edge and no button cut by it.
    // Repinned 11-05 (the owner's option C card, "one Finish"): the ribbon has no Exit group; the sketch's
    // Finish and Cancel are on its Properties card
    const band = document.querySelector<HTMLElement>('[data-ui2-card="ribbon"] .ui2-band[role="toolbar"]')
    if (band === null) out.push('no ribbon band')
    else {
      if (band.scrollWidth > band.clientWidth + 1) out.push(`ribbon does not fit (${band.scrollWidth} > ${band.clientWidth})`)
      const b = band.getBoundingClientRect()
      // the Sketch groups' own buttons, the mode's Exit and the shell's folded groups (the shell's
      // other plain groups are the shell's)
      for (const btn of band.querySelectorAll<HTMLElement>('[data-testid^="sketch-group-"] button, [data-testid="ui2-group-exit"] button, [data-testid^="ui2-group-fold-"]')) {
        const r = btn.getBoundingClientRect()
        if (r.width === 0) continue
        if (r.right > b.right + 1 || r.left < b.left - 1 || r.top < b.top - 1 || r.bottom > b.bottom + 1) out.push(`ribbon button ${label(btn)} is cut by the band`)
      }
      const exit = band.querySelector('[data-testid="sketch-group-exit"], [data-testid="ui2-group-exit"]')
      // a sketch has no ribbon Exit (its Finish is on its card); a mode with no card Finish (the
      // probe mode below, as Drawing and nest) keeps its Exit whole and never folded
      if (sketch && exit !== null) out.push('a ribbon Exit group is shown (one Finish: it is on the sketch card)')
      if (!sketch && exit === null) out.push('the Exit group is not shown')
      if (!sketch && band.querySelector('[data-folded="true"][data-testid="ui2-group-exit"]') !== null) out.push('the Exit group folded')
    }

    // 6 the clear view keeps its share
    const view = document.querySelector<HTMLElement>('[data-testid="ui2-view"]')
    if (expected.includes('view') && view && view.getClientRects().length > 0) {
      const r = frameOf(view).getBoundingClientRect()
      if (r.width < w * clearWidth) out.push(`clear view is ${Math.round(r.width)} wide, under ${clearWidth * 100} % of ${w}`)
      if (r.height < h * clearHeight) out.push(`clear view is ${Math.round(r.height)} high, under ${clearHeight * 100} % of ${h}`)
    } else if (expected.includes('view')) out.push('no clear view')
    return out
  }, { minHit: RULES.minHit, clearWidth: RULES.clearWidth, clearHeight: RULES.clearHeight, expected: cards, sketch })
}

async function settle(page: Page): Promise<void> {
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' })
  await page.waitForTimeout(250)
}

/** A CAM sketch with a constrained profile, opened the way New sketch opens one. */
async function openCamSketch(page: Page): Promise<void> {
  await page.getByTestId('ui2-tab-design').click()
  await page.waitForTimeout(600)
  // a string, so the test runner leaves the page's own module import alone
  await page.evaluate(`(async () => {
    const { useCamStore } = await import('/src/store/index.ts')
    useCamStore.getState().closeModal()
    useCamStore.getState().startNewSketch()
    const sk = useCamStore.getState().activeSketch
    const L = (id, x0, y0, x1, y1) => ({ id, kind: 'line', construction: false, start: { x: x0, y: y0 }, end: { x: x1, y: y1 } })
    useCamStore.getState().setActiveSketch({
      ...sk,
      entities: [...sk.entities, L('l1', 0, 0, 80, 0), L('l2', 80, 0, 80, 50), L('l3', 80, 50, 0, 50), L('l4', 0, 50, 0, 0)],
      constraints: [...sk.constraints, { id: 'h1', kind: 'horizontal', line: 'l1' }, { id: 'h2', kind: 'horizontal', line: 'l3' }, { id: 'v1', kind: 'vertical', line: 'l2' }, { id: 'v2', kind: 'vertical', line: 'l4' }],
    })
  })()`)
  await page.getByTestId('sketch-group-create').waitFor({ state: 'attached', timeout: 30_000 })
}

const SESSION_ACTIVE = `import('/src/components/model3d/workbench/sketchSessionStore.ts').then(m => m.sketchSessionStore.getState().active)`

/** The plane pick is armed: the Model runtime is mounted, idle, and its New sketch pick is live. */
const PLANE_PICK_ARMED = `import('/src/components/model3d/runtime/modelRuntimeTools.ts').then(m => {
  const s = m.getModelRuntimeState()
  return s.mounted && !s.busy && s.picking
})`

/** Poll an async page expression until it is true (waitForFunction takes the pending promise of
 *  an import() expression as truthy at once, so it cannot wait on one). */
async function until(page: Page, expression: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await page.evaluate(expression)) return true
    if (Date.now() > deadline) return false
    await page.waitForTimeout(100)
  }
}

/** Pick the XY plane once the page has armed the pick, never after a fixed wait: on a slow GPU the
 *  planes were not drawn yet and the click fell through. The first frames after arming can still
 *  miss the hit test, so the click repeats until the session starts; a click that hits nothing
 *  changes nothing. */
async function pickXyPlane(page: Page): Promise<void> {
  expect(await until(page, PLANE_PICK_ARMED, 120_000), 'the plane pick is armed').toBe(true)
  const deadline = Date.now() + 30_000
  let started = false
  while (!started && Date.now() < deadline) {
    // at 1440 x 900 the XY plane lies flat through the view's middle, in its axes' positive corner
    // (the origin planes sit there since the one part editor's planes): pick its centre, right of
    // the origin, where the plane is about 155 x 75 px on screen
    await page.mouse.move(770, 508)
    await page.mouse.click(770, 508)
    started = await until(page, SESSION_ACTIVE, 1_500)
  }
  expect(started, 'a click on the XY plane starts the sketch').toBe(true)
}

/** A sketch on the model's XY plane, started the way the Model ribbon starts one: its New sketch
 *  command (WO-3300's model.newSketch), then a pick on the plane. */
async function startPlaneSketch(page: Page): Promise<void> {
  await page.evaluate(`import('/src/ui2/registry/default.ts').then(m => m.workspaceRegistry.commandRegistry.run('model.newSketch', { workspace: 'model' }))`)
  await pickXyPlane(page)
}

/** The Model workbench with a part, then a plane sketch; `ribbon` waits for the Sketch ribbon.
 *  M3-D2: Design has no New Model dialog; New part makes the part and arms the plane pick itself,
 *  so the helper only picks the plane. */
async function openModelSketch(page: Page, ribbon = true): Promise<void> {
  await page.evaluate(`import('/src/store/index.ts').then(m => m.useCamStore.getState().finishSketch())`)
  await page.evaluate(`import('/src/ui2/model/newPart.ts').then(m => m.newPart())`)
  await page.getByTestId('part-workspace-host').getByTestId('solids-workbench-canvas').waitFor({ timeout: 120_000 })
  await pickXyPlane(page)
  if (ribbon) await page.getByTestId('sketch-group-create').waitFor({ state: 'attached', timeout: 30_000 })
}

/** The Model page's published Finish and Cancel (WO-3300), wrapped so each call notes which Model
 *  mode was active as it ran; the page's own command then runs. */
const WRAP_PUBLISHED = `Promise.all([import('/src/components/sketch3d-shared/sessionCommands.ts'), import('/src/ui2/registry/default.ts')]).then(([seam, { workspaceRegistry }]) => {
  window.__railCalls = window.__railCalls ?? []
  const page = seam.sketchSessionCommands('model')
  // wrapped already (the page has not published again since): leave it
  if (page.finish.noted) return
  const note = (name, run) => Object.assign(() => {
    window.__railCalls.push(name + ':' + (workspaceRegistry.activeMode('model')?.id ?? 'none'))
    return run()
  }, { noted: true })
  seam.publishSketchSessionCommands('model', { ...page, finish: note('finish', page.finish), cancel: note('cancel', page.cancel) })
})`

/** One page of the New UI in Chromium at 1440 x 900 on the branch's own server. */
async function withNewUi(port: number, run: (page: Page) => Promise<void>): Promise<void> {
  await withViteCaptureServer({ port, repoRoot: REPO_ROOT }, async ({ baseUrl }) => {
    const browser = await chromium.launch({ headless: true, executablePath: process.env.PW_CHROMIUM || undefined })
    try {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      const page = await context.newPage()
      await page.goto(`${baseUrl}?newui=1&dev=1`)
      await page.getByTestId('ui2-view').waitFor({ state: 'visible', timeout: 180_000 })
      await closeBrowserHome(page)
      await page.locator('#liencam-splash').waitFor({ state: 'detached', timeout: 30_000 }).catch(() => {})
      await page.getByTestId('ui2-scale-select').locator('select').selectOption('1')
      await settle(page)
      await run(page)
      await context.close()
    } finally {
      await browser.close()
    }
  })
}

// Repinned 11-05 (the owner's option C card, "one Finish"): a model sketch's Finish and Cancel are in its
// Properties card header only; the ribbon draws no Exit group
describe('WO-3299 the model-sketch Finish and Cancel in the real shell', () => {
  it('a model sketch opens the Sketch ribbon with no Exit, its card has Finish and Cancel, and the ribbon leaves when the page ends the session', async () => {
    if (SKIP) return
    await withNewUi(4614, async page => {
      const mode = () => page.evaluate(`import('/src/ui2/registry/default.ts').then(m => m.workspaceRegistry.activeMode('model')?.id ?? 'none')`)
      await openModelSketch(page)
      expect(await mode()).toBe('sketch.face')
      expect(await page.locator('[data-testid="ui2-group-exit"]').count(), 'no ribbon Exit').toBe(0)
      await page.getByTestId('model-sketch-finish').waitFor({ timeout: 30_000 })
      expect(await page.getByTestId('model-sketch-cancel').count(), 'Cancel beside Finish on the card').toBe(1)
      // one Finish while sketching (Architect 11-06): no second Finish in the page at all, shown or
      // not, since a hidden one can still take Tab focus and be read out by a screen reader
      const finishes = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('button, [role="button"]')]
        .filter(b => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim() === 'Finish')
        .map(b => b.dataset.testid ?? b.className))
      expect(finishes, 'exactly one Finish in the page while a sketch is open').toEqual(['model-sketch-finish'])
      // The owner 11-01: every full-size button of the sketch ribbon shows its icon over its label
      const bare = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-testid^="sketch-group-"] .kit-button[data-form="big"]')]
        .filter(b => b.getClientRects().length > 0 && b.querySelector('.kit-icon[data-glyph] svg') === null)
        .map(b => b.dataset.testid ?? b.textContent))
      expect(bare, 'full-size sketch ribbon buttons with no icon').toEqual([])
      await page.evaluate(`import('/src/components/sketch3d-shared/sessionCommands.ts').then(m => m.sketchSessionCommands('model').finish())`)
      await until(page, `${SESSION_ACTIVE}.then(a => !a)`, 10_000)
      expect(await page.evaluate(SESSION_ACTIVE), 'the page ended the session').toBe(false)
      expect(await mode(), 'the mode left with the session').toBe('none')
      expect(await page.getByTestId('sketch-group-create').count(), 'no Sketch ribbon after the session').toBe(0)
    })
  }, 600_000)

  it('the card\'s Finish and Cancel end a model sketch through the page\'s own commands while the mode is still in place', async () => {
    if (SKIP) return
    await withNewUi(4615, async page => {
      const mode = () => page.evaluate(`import('/src/ui2/registry/default.ts').then(m => m.workspaceRegistry.activeMode('model')?.id ?? 'none')`)
      await openModelSketch(page)
      await page.evaluate(WRAP_PUBLISHED)
      expect(await mode()).toBe('sketch.face')
      await page.getByTestId('model-sketch-finish').click()
      await until(page, `${SESSION_ACTIVE}.then(a => !a)`, 10_000)
      expect(await page.evaluate(SESSION_ACTIVE), 'the card\'s Finish ended the session').toBe(false)
      expect(await page.evaluate('window.__railCalls'), 'Finish ran with the Sketch mode still in place').toEqual(['finish:sketch.face'])
      expect(await mode(), 'the mode left with the session').toBe('none')

      await startPlaneSketch(page)
      await page.getByTestId('sketch-group-create').waitFor({ state: 'attached', timeout: 30_000 })
      await page.evaluate(WRAP_PUBLISHED)
      await page.getByTestId('model-sketch-cancel').click()
      await until(page, `${SESSION_ACTIVE}.then(a => !a)`, 10_000)
      expect(await page.evaluate(SESSION_ACTIVE), 'the card\'s Cancel ended the session').toBe(false)
      expect(await page.evaluate('window.__railCalls'), 'Cancel ran with the Sketch mode still in place').toEqual(['finish:sketch.face', 'cancel:sketch.face'])
      expect(await mode(), 'the mode left with the session').toBe('none')
    })
  }, 600_000)
})

describe('WO-3299 Sketch workspace layout', () => {
  it('holds spec 5.1 on a CAM sketch and on a model plane at compact, desk and 4K sizes', async () => {
    if (SKIP) return
    const failures: string[] = []
    let checks = 0
    await withViteCaptureServer({ port: await unusedCapturePort(), repoRoot: REPO_ROOT, watch: false }, async ({ baseUrl }) => {
      const browser = await chromium.launch({ headless: true, executablePath: process.env.PW_CHROMIUM || undefined })
      try {
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
        const page = await context.newPage()
        await page.addInitScript(() => { try { localStorage.setItem('liencam.ui2.theme', 'dark') } catch { /* private window */ } })
        await page.goto(`${baseUrl}?newui=1&dev=1`)
        await page.getByTestId('ui2-view').waitFor({ state: 'visible', timeout: 180_000 })
        await closeBrowserHome(page)
        await page.locator('#liencam-splash').waitFor({ state: 'detached', timeout: 30_000 }).catch(() => {})
        const setTheme = (theme: string) => page.getByTestId('ui2-theme-select').locator('select').selectOption(theme)
        const setScale = (scale: string) => page.getByTestId('ui2-scale-select').locator('select').selectOption(scale)
        const resize = async (width: number, height: number) => {
          await page.setViewportSize({ width, height })
          await page.waitForTimeout(250)
        }
        let cards: readonly string[] = []
        let sketch = true
        const check = async (label: string) => {
          checks++
          // folding settles a task or two after layout; a band that never fits is still a finding
          await page.waitForFunction(`(() => { const b = document.querySelector('[data-ui2-card="ribbon"] .ui2-band[role="toolbar"]'); return b === null || b.scrollWidth <= b.clientWidth + 1 })()`, undefined, { timeout: 3_000 }).catch(() => {})
          for (const v of await measure(page, cards, sketch)) failures.push(`${label}: ${v}`)
        }
        const sweep = async (session: string) => {
          await setTheme('dark')
          await setScale('1')
          for (const t of [{ width: 1024, height: 600 }, { width: 1600, height: 1000 }, { width: 3840, height: 2160 }]) {
            await resize(t.width, t.height)
            await check(`${session} ${t.width}x${t.height}`)
          }
          await resize(1440, 900)
        }

        await setScale('1')
        await settle(page)
        // the Sketch tab has the whole frame; Model's own frame (Browser, Properties) is hosted by
        // its lane, so on a model plane the Sketch parts and the ribbon are what is held here
        cards = ['appbar', 'ribbon', 'view', 'browser', 'properties']
        await openCamSketch(page)
        await sweep('cam sketch')
        cards = ['appbar', 'ribbon']
        // the Model page publishes its Finish and Cancel (WO-3300)
        await openModelSketch(page)
        await sweep('model plane')
        // a mode whose groups are drawn from their actions and do not fit: they fold into menus, right
        // to left, and the mode's Exit stays whole in the band
        await page.evaluate(`import('/src/components/model3d/workbench/sketchSessionStore.ts').then(m => m.sketchSessionStore.end())`)
        await page.evaluate(`import('/src/ui2/registry/default.ts').then(({ workspaceRegistry }) => {
          const group = n => ({ id: 'probe.g' + n, workspace: 'model', order: 300 + n, mode: 'probe.mode', captionKey: 'ui2-sketch.wo3299:project',
            actions: [0, 1, 2, 3, 4, 5].map(i => ({ id: 'probe.a' + n + i, labelKey: 'ui2-sketch.wo3299:glyphs', run: () => {} })) })
          workspaceRegistry.register({ owner: 'layout-probe', ribbonGroups: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(group),
            modes: [{ id: 'probe.mode', workspace: 'model', labelKey: 'ui2-sketch.wo3299:sketch', exitLabelKey: 'sketch-and-model-workbench:SketchChrome.finish' }] })
          workspaceRegistry.enterMode('probe.mode')
        })`)
        await page.getByTestId('ui2-group-exit').waitFor({ state: 'attached', timeout: 10_000 })
        sketch = false
        await sweep('plain mode')
        await page.waitForTimeout(500)
        const folds = await page.locator('[data-testid^="ui2-group-fold-probe."]').count()
        expect(folds, 'the plain mode folds at 1440 x 900').toBeGreaterThan(0)
        await context.close()
      } finally {
        await browser.close()
      }
    })
    expect(checks, 'three sessions at three key sizes').toBe(9)
    // every finding in full, so a red run says what broke
    if (failures.length > 0) console.log(`WO-3299 layout findings:\n${failures.join('\n')}`)
    expect(failures, failures.join('\n')).toEqual([])
  }, 1_800_000)
})
