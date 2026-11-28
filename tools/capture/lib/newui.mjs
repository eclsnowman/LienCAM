// The capture drivers' one way through the shipping New UI (Ui2Root). The Classic
// shell (mode-tab-*, tree-*, ?newui=0) is gone, so every scene, hero and clip driver
// walks the operator's New UI controls here and reads the result back from the live
// page or the app's own autosave, never from a seeded store.
import { closeHomeWindow } from './harness.mjs'
import { readAppState } from '../../examples/lib/drive.mjs'

/** The Classic mode ids the scene manifests still name, mapped to the New UI. */
const TAB_OF = { setup: 'setup', part: 'design', model: 'design', sketch: 'design', toolpath: 'toolpath', simulation: 'toolpath', control: 'control' }

export async function waitFor(page, check, { timeout = 30_000, label = 'state check' } = {}) {
  const deadline = Date.now() + timeout
  do {
    if (await check()) return true
    await page.waitForTimeout(150)
  } while (Date.now() < deadline)
  throw new Error(`${label} timed out after ${Math.round(timeout / 1000)} seconds`)
}

/** The app is up when its New project button is drawn; the start window may sit over it. */
export async function waitForShell(page, timeout = 120_000) {
  await page.getByTestId('ui2-new-project').waitFor({ timeout })
}

export const startWindowShown = page => page.getByTestId('ui2-start-window').isVisible()

/** Close the start window: the empty project behind it is what an operator starts from. */
export { closeHomeWindow }

/** Theme and scale as the shell itself applies them. */
export async function look(page) {
  const shell = page.getByTestId('ui2-shell')
  return {
    theme: await shell.getAttribute('data-ui2-theme'),
    scale: Number(await shell.evaluate(el => el.style.getPropertyValue('--ui2-scale'))),
  }
}

/** Settings > Appearance: pick the theme and the 100% interface scale, then Done. */
export async function setLook(page, { theme = 'dark', scale = 1 } = {}) {
  await page.getByTestId('ui2-open-settings').click()
  const window = page.getByTestId('settings2-window')
  await window.waitFor()
  await window.getByRole('button', { name: 'Appearance', exact: true }).click()
  await page.getByTestId(`settings2-theme-${theme}`).click()
  await page.getByTestId(`settings2-scale-${scale}`).click()
  await window.getByRole('button', { name: 'Done', exact: true }).click()
  await window.waitFor({ state: 'detached' })
  await waitFor(page, async () => { const l = await look(page); return l.theme === theme && l.scale === scale }, { label: 'theme and scale' })
}

/** Settings > Navigation > Mouse scheme (a NAV_PRESETS id), read back from its select. */
export async function setMouseScheme(page, scheme) {
  await page.getByTestId('ui2-open-settings').click()
  const window = page.getByTestId('settings2-window')
  await window.waitFor()
  await window.getByRole('button', { name: 'Navigation', exact: true }).click()
  const select = input(page, 'settings2-mouse-scheme', 'select')
  await select.selectOption(scheme)
  if (await select.inputValue() !== scheme) throw new Error(`Mouse scheme did not read back ${scheme}`)
  await window.getByRole('button', { name: 'Done', exact: true }).click()
  await window.waitFor({ state: 'detached' })
}

/** File > Open through the detached chooser, then the machine choice if the file asks for one. */
export async function openKit(page, file, { projectId, machine = 'Sample hobby router' } = {}) {
  await closeWindows(page)
  await closeHomeWindow(page)
  // A project changed by an earlier step asks to be saved first, before the chooser or (with a
  // feature open) after it; the shipped file is wanted, so Discard.
  const discard = page.getByRole('button', { name: 'Discard', exact: true })
  const chooser = page.waitForEvent('filechooser')
  await page.getByTestId('ui2-home').click()
  await page.getByTestId('ui2-home-open').click()
  const asked = await Promise.race([chooser.then(() => false), discard.waitFor().then(() => true, () => false)])
  if (asked) await discard.click()
  await (await chooser).setFiles(file)
  if (!asked && await discard.waitFor({ timeout: 3000 }).then(() => true, () => false)) await discard.click()
  // A model edited earlier is offered back from browser storage; keep the file as saved.
  const keep = page.getByRole('button', { name: 'Keep file as saved', exact: true })
  if (await keep.waitFor({ timeout: 3000 }).then(() => true, () => false)) await keep.click()
  const use = page.getByRole('button', { name: 'Use this machine', exact: true })
  await waitFor(page, async () => {
    if (await use.isVisible()) return true
    const state = await readAppState(page)
    return (!projectId || state?.project.id === projectId) && !await page.getByTestId('project-open-indicator').count()
  }, { timeout: 120_000, label: 'project open' })
  if (await use.isVisible()) {
    await page.locator('.machine-choice-item').filter({ hasText: machine }).first().click().catch(() => {})
    await use.click()
    await use.waitFor({ state: 'detached' })
  }
}

/** One of the four workspace tabs (Setup, Design, Toolpath, Control). */
export async function enterTab(page, id) {
  const tab = TAB_OF[id] ?? id
  const button = page.getByTestId(`ui2-tab-${tab}`)
  await button.click()
  await waitFor(page, async () => await button.getAttribute('aria-selected') === 'true', { label: `${tab} tab` })
  if (id === 'simulation') await enterSimulate(page)
}
export const tabActive = async (page, id) => await page.getByTestId(`ui2-tab-${TAB_OF[id] ?? id}`).getAttribute('aria-selected') === 'true'

/** Toolpath's Play mode: the Simulate side of the Toolpath strip. */
export async function enterSimulate(page) {
  await page.getByTestId('sim-mode-simulate').click()
  await scrubber(page).waitFor()
}
export const scrubber = page => page.getByTestId('sim-strip-scrubber')

/** Move the playback position with the strip's own scrubber, to a fraction of the job (or 0). */
export async function seek(page, fraction) {
  const bar = scrubber(page)
  await waitFor(page, async () => Number(await bar.getAttribute('max')) > 0 && !await bar.isDisabled(), { label: 'simulation length' })
  const max = Number(await bar.getAttribute('max'))
  const value = Math.min(Math.round(max * fraction), Math.floor(max))
  await bar.fill(String(value))
  await bar.blur()
  return value
}

/** The engine's own readback (the mounted simulation panel publishes which moment its stock shows):
 *  the cut stock is exact at the scrubber's position, with no frame error. */
export async function simAt(page, { inside = false, at } = {}) {
  const bar = scrubber(page)
  const value = Number(await bar.inputValue()), max = Number(await bar.getAttribute('max'))
  const panel = page.locator('[data-sim-panel="simulation"]')
  if (at !== undefined && Math.abs(value - at) > 1) return false
  if (inside && !(value > 0 && value < max)) return false
  return await panel.getAttribute('data-stock-sync') === 'exact' &&
    Math.abs(Number(await panel.getAttribute('data-stock-ms')) - value) <= 1 && !await page.getByTestId('sim-frame-error').isVisible()
}

/** Every operation computed, none failed. */
export async function waitForToolpaths(page, timeout = 300_000) {
  await waitFor(page, async () => {
    const ops = (await readAppState(page))?.project.setups.flatMap(s => s.operations) || []
    if (ops.some(o => o.status === 'error')) throw new Error('Kit operation failed to compute')
    return ops.length > 0 && ops.every(o => o.status === 'ready')
  }, { timeout, label: 'toolpaths ready' })
}

/** Select a whole setup in the Toolpath browser, not one of its operations. */
export async function selectSetup(page, index = 0) {
  const setup = (await readAppState(page)).project.setups[index]
  await page.getByTestId(`ui2-setup-${setup.id}`).click()
  await waitFor(page, async () => { const p = (await readAppState(page))?.project; return p?.activeSetupId === setup.id && p?.activeOperationId === null }, { label: 'setup selected' })
  return setup
}

/** Design: open the project's model in the part editor from its Design home card, and wait for its bodies. */
export async function editModel(page, { name } = {}) {
  await enterTab(page, 'design')
  const editing = page.getByTestId('model-history')
  if (!await editing.isVisible()) {
    const cards = page.locator('[data-testid^="design-home-part-"]')
    await cards.first().waitFor()
    const card = name ? cards.filter({ hasText: name }).first() : cards.filter({ hasText: 'Project Model' }).first()
    // A kit of 2D drawings has no model card: the New UI converts a drawing only from a Setup layer row.
    if (!await card.waitFor({ timeout: 10_000 }).then(() => true, () => false)) throw new Error(`No ${name || 'Project Model'} card on the Design home`)
    await card.dblclick()
  }
  await editing.waitFor({ timeout: 60_000 })
  await waitFor(page, async () => await page.locator('[data-testid^="model-body-"]:not([data-testid*="-visible-"]):not([data-testid*="-more-"])').count() > 0,
    { timeout: 120_000, label: 'model bodies' })
}

/** A step of the model's history (the strip under the view), by id or by its name. */
export function historyChip(page, { id, name }) {
  return id ? page.getByTestId(`model-history-chip-${id}`)
    : page.locator('[data-testid^="model-history-chip-"]').filter({ has: page.locator(`[aria-label^="${name}"]`) })
      .or(page.locator(`[data-testid^="model-history-chip-"][aria-label^="${name}"]`)).first()
}

/** Edit a history step through its own right-click menu. */
export async function editFeature(page, feature) {
  await historyChip(page, feature).click({ button: 'right' })
  await page.getByTestId('model-history-menu-edit').click()
}

/** The Post window from the Toolpath ribbon. */
export async function openPost(page) {
  await enterTab(page, 'toolpath')
  if (await page.getByTestId('sim-mode-toolpaths').getAttribute('aria-pressed') === 'false') await page.getByTestId('sim-mode-toolpaths').click()
  await page.getByTestId('ui2-ribbon-post').click()
  await page.getByTestId('post-gcode-preview').waitFor()
}

/** The Tool library window from the app bar. */
export async function openToolLibrary(page) {
  await page.getByTestId('ui2-open-tool-library').click()
  await page.getByTestId('tool-library-window').waitFor()
  return page.getByTestId('tool-library-window')
}

/** Right-click the visible view for its context menu (Fit all, named views). */
export async function viewMenu(page, action, at = { x: 960, y: 540 }) {
  await page.mouse.click(at.x, at.y, { button: 'right' })
  await page.locator(`[role="menuitem"][data-action="${action}"]`).click()
}

export { readAppState }

/** A kit control's own input: the test id sits on the kit wrapper, the control inside it. */
export const input = (page, testId, tag = 'input') => page.getByTestId(testId).locator(tag)

/** The Simulate card's Show rows, set the way an operator sets them. */
export async function simShow(page, { stockRemoval, hideToolpath, display, opacity, resolution, keepOpen } = {}) {
  await openShowCard(page)
  if (stockRemoval !== undefined) await input(page, 'sim-stock-removal').setChecked(stockRemoval)
  if (resolution !== undefined) await input(page, 'sim-resolution', 'select').selectOption(String(resolution))
  if (hideToolpath !== undefined) await input(page, 'sim-hide-toolpath', 'select').selectOption(hideToolpath ? 'hidden' : 'shown')
  if (display !== undefined) await simDisplay(page, display).click()
  if (opacity !== undefined) await input(page, 'sim-stock-opacity').fill(String(opacity))
  // Read every row back before folding the card (folded, its rows are not drawn).
  const shown = {
    stockRemoval: await input(page, 'sim-stock-removal').isChecked(),
    hideToolpath: await input(page, 'sim-hide-toolpath', 'select').inputValue() === 'hidden',
    opacity: Number(await input(page, 'sim-stock-opacity').inputValue()),
    resolution: await input(page, 'sim-resolution', 'select').count() ? Number(await input(page, 'sim-resolution', 'select').inputValue()) : null,
    display: await simDisplay(page, display ?? 'stock').getAttribute('aria-pressed') === 'true' ? (display ?? 'stock') : null,
  }
  for (const [key, want] of Object.entries({ stockRemoval, hideToolpath, opacity, resolution, display })) {
    if (want !== undefined && shown[key] !== want) throw new Error(`Simulate ${key} reads ${shown[key]}, not ${want}`)
  }
  if (keepOpen !== true) await closeShowCard(page)
  return shown
}

export async function openShowCard(page) {
  const rows = page.getByTestId('sim-stock-removal')
  if (await rows.isVisible()) return
  await page.getByTestId('ui2-showcard').getByRole('button', { name: /^Show/ }).first().click()
  await rows.waitFor()
}

/** The Show card opens over the view while its rows are set; fold it again so it never sits in a picture. */
export async function closeShowCard(page) {
  const rows = page.getByTestId('sim-stock-removal')
  if (!await rows.isVisible()) return
  await page.keyboard.press('Escape')
  if (await rows.isVisible()) await page.getByTestId('ui2-showcard').getByRole('button', { name: /^Show/ }).first().click()
  await waitFor(page, async () => !await rows.isVisible(), { label: 'Show card folded' })
}

/** The view toolbar's View style flyout: Shaded, + Edges, Wireframe, Translucent. */
export async function viewStyle(page, label) {
  await page.getByTestId('ui2-vtool-look').click()
  // A flyout in Toolpaths; in Simulate the Look row sits on the Show card as a choice group.
  const choice = page.getByRole('button', { name: label, exact: true }).or(page.getByRole('radio', { name: label, exact: true }))
    .locator('visible=true').first()
  await choice.click()
  const pressed = await choice.getAttribute('aria-pressed') ?? await choice.getAttribute('aria-checked')
  await page.keyboard.press('Escape')
  await closeShowCard(page)
  return pressed === 'true'
}

/** The view's right-click menu: kit-ctxmenu-item-view.fitAll, view.top, view.hide.showGrid ... */
export async function viewCommand(page, command, at = { x: 1000, y: 450 }) {
  await page.mouse.click(at.x, at.y, { button: 'right' })
  const item = page.getByTestId(`kit-ctxmenu-item-${command}`)
  if (!await item.isVisible().catch(() => false)) { await page.keyboard.press('Escape'); return false }
  await item.click()
  return true
}

/** Playback speed on the strip, by the multiple the scene names ("50x"). */
export async function playbackSpeed(page, speed) {
  const select = input(page, 'sim-strip-speed', 'select')
  const wanted = String(speed).replace(/x$/i, '')
  const value = await select.evaluate((el, n) => [...el.options].find(o => o.textContent.replace(/[^\d.]/g, '') === n)?.value, wanted)
  if (value === undefined) throw new Error(`No ${speed} playback speed`)
  await select.selectOption(value)
}
export const speedShown = async (page, speed) => {
  const select = input(page, 'sim-strip-speed', 'select')
  return (await select.evaluate(el => el.selectedOptions[0]?.textContent ?? '')).replace(/[^\d.]/g, '') === String(speed).replace(/x$/i, '')
}

/** A 2D part (drawing or imported profile) opened in the sketch editor from its Design card. */
export async function editDrawing(page, name) {
  await enterTab(page, 'design')
  await page.locator('[data-testid^="design-home-part-"]').filter({ hasText: name }).first().dblclick()
  await page.getByTestId('model-sketch-card').waitFor({ timeout: 60_000 })
}

/** The Post window's choices: post by its listed name, All operations, one file or per setup, pause. */
export async function postChoices(page, { post, all = true, output, pause } = {}) {
  if (post) {
    const select = input(page, 'post-definition-select', 'select')
    const value = await select.evaluate((el, name) => [...el.options].find(o => o.textContent.trim() === name)?.value, post)
    if (value === undefined) throw new Error(`No ${post} post definition`)
    await select.selectOption(value)
  }
  if (all) await check(page, 'post-scope-all', true)
  if (output) await page.getByTestId(`post-output-${output}`).click()
  if (pause !== undefined) await check(page, 'post-pause-between-setups', pause)
}

/** A kit checkbox: the box drawn over its input takes the click, so click the box until the input reads back the wanted state (a mixed box needs two). */
export async function check(page, testId, want) {
  const box = input(page, testId)
  for (let n = 0; n < 3; n++) {
    if (await box.isChecked() === want && await box.getAttribute('data-state') !== 'mixed') return
    await page.getByTestId(testId).click()
    await page.waitForTimeout(150)
  }
  throw new Error(`${testId} did not read back ${want}`)
}

/** Select an operation in the Toolpath browser and open one group of its card (Geometry, Heights, Linking). */
export async function showOperation(page, operation, group) {
  await page.getByTestId(`ui2-op-${operation.id}`).click()
  await waitFor(page, async () => (await readAppState(page))?.project.activeOperationId === operation.id, { label: 'operation selected' })
  const card = page.getByTestId('operation-card')
  await card.waitFor()
  if (!group) return card
  const section = page.getByTestId(`opschema-group-${group.toLowerCase()}`)
  await section.scrollIntoViewIfNeeded()
  const header = section.getByRole('button').first()
  if (await header.getAttribute('aria-expanded') === 'false') await header.click()
  return section
}

/** The display mode button (Cut stock, Compare, Target): drawn in the ribbon and on the Simulate card, the same choice. */
export const simDisplay = (page, mode) => page.getByTestId(`sim-display-${mode}`).locator('visible=true').first()

/** Close whatever the last scene left open (a feature edit, Post, Tool library, Settings), as an operator would. */
export async function closeWindows(page) {
  // A feature left open (Relief, Form, a sketch) is left by its own Cancel, so the next Open prompts as usual.
  for (const cancel of ['relief-cancel', 'form-cancel', 'model-sketch-cancel']) {
    const button = page.getByTestId(cancel)
    if (await button.isVisible()) { await button.click(); await button.waitFor({ state: 'hidden' }) }
  }
  for (let n = 0; n < 4; n++) {
    const open = page.locator('[role="dialog"]:visible')
    if (!await open.count()) return
    await page.keyboard.press('Escape')
    await page.waitForTimeout(250)
  }
  const left = await page.locator('[role="dialog"]:visible').evaluateAll(list => list.map(d =>
    [d.getAttribute('data-testid'), d.getAttribute('aria-label'), d.querySelector('h1, h2, h3, [class*="title"]')?.textContent?.trim()]
      .filter(Boolean).join(' / ') || d.outerHTML.slice(0, 200)))
  if (left.length) throw new Error(`A window stayed open after Esc: ${left.join('; ')}`)
}
