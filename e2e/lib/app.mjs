// Small, named moves through LienCAM's own UI that several steps share.
import path from 'node:path'
import { escapeRegex, waitUntil } from './harness.mjs'

/** The CAM workspace's one-line console (the Model workspace has its own). */
export function camConsole(page) {
  return page.getByTestId('ui2-console')
}

export function modelConsole(page) {
  return page.getByTestId('ui2-console')
}

/**
 * The app asks "Choose a machine for this project" whenever a project is not
 * bound to one of the operator's machines. A person answers it with the
 * button, so the journey does too - and says so in the log.
 */
/**
 * The desktop app offers its project picker ("Open a project"; "Try an example"
 * before WO-2725) when it starts on an empty project (WO-2532). The journey
 * builds its own part, so it answers as a new user starting from scratch would.
 */
export async function startEmptyIfOffered(journey, { timeout = 500 } = {}) {
  const page = journey.page
  // B3: the New UI opens on its Home window (Start page). A new user starting
  // from scratch presses its New project.
  const home = page.getByRole('dialog', { name: 'Home' })
  const create = home.getByTestId('ui2-start-new-project')
  try {
    await create.waitFor({ state: 'visible', timeout })
  } catch {
    return false
  }
  journey.log('HOME answered: New project')
  await create.click()
  // A project restored at startup counts as unsaved (WO-2698), so New asks Save/Discard/Cancel first.
  await discardIfAsked(journey)
  await home.waitFor({ state: 'detached', timeout: 10_000 })
  return true
}

/**
 * Open a project file. The New UI opens it from its Home window (the app bar's Home):
 * Browse... asks Save/Discard/Cancel when the open project is unsaved (WO-2704), then
 * the native Open dialog.
 */
export async function openProjectFile(journey, file) {
  const page = journey.page
  const answered = await journey.answerNextOpenDialog(file)
  const home = page.getByRole('dialog', { name: 'Home' })
  if (!(await home.isVisible().catch(() => false))) await page.getByTestId('ui2-home-page').click()
  await home.getByTestId('ui2-start-browse').click()
  await discardIfAsked(journey)
  await answered()
}

/**
 * New and Open ask "Save changes to ...?" (Save / Discard / Cancel) when the
 * open project is not saved to a file (WO-2698, WO-2704). The journey has
 * nothing to keep at those points, so it answers Discard, as a person would.
 */
export async function discardIfAsked(journey, { timeout = 2_000 } = {}) {
  const page = journey.page
  const discard = page.getByTestId('confirm-dialog-alt')
  try {
    await discard.waitFor({ state: 'visible', timeout })
  } catch {
    return false
  }
  const text = await page.getByTestId('confirm-dialog').innerText().catch(() => '')
  journey.log(`SAVE-CHANGES question answered Discard: ${text.replace(/\s+/g, ' ').slice(0, 200)}`)
  await discard.click()
  await discard.waitFor({ state: 'detached', timeout: 5_000 }).catch(() => {})
  return true
}

export async function answerMachineChoice(journey, { timeout = 1_500 } = {}) {
  const page = journey.page
  await startEmptyIfOffered(journey)
  // The machine window and the Machine Library editor carry their own "Use this machine";
  // only the project's machine-choice prompt is answered here.
  const button = page.getByRole('button', { name: /^use this machine$/i })
    .and(page.locator(':not([data-testid=machine-modal-panel] *):not([data-testid=machine-window] *)'))
  try {
    await button.first().waitFor({ state: 'visible', timeout })
  } catch {
    return false
  }
  const text = await page.locator('.modal-backdrop').filter({ has: button }).first().innerText().catch(() => '')
  journey.log(`MACHINE-CHOICE modal answered: ${text.replace(/\s+/g, ' ').slice(0, 200)}`)
  await button.first().click()
  await button.first().waitFor({ state: 'detached', timeout: 5_000 }).catch(() => {})
  return true
}

/** The New UI's Settings window; `section` is a page in its list ("General", "User data"...). */
export async function openSettings(page, section) {
  const window = page.getByTestId('settings2-window')
  if (!(await window.count())) await page.getByTestId('ui2-open-settings').click()
  await window.waitFor()
  if (section) await window.getByRole('button', { name: section, exact: true }).click()
  return window
}

export async function closeSettings(page) {
  const window = page.getByTestId('settings2-window')
  await window.getByRole('button', { name: 'Done', exact: true }).click()
  await window.waitFor({ state: 'detached' })
}

/** Help > About LienCAM: the version line and build commit the installed app shows. */
export async function readAbout(page) {
  await page.getByTestId('ui2-help-menu').click()
  await page.getByTestId('ui2-help-about').click()
  const about = page.getByTestId('about-modal')
  await about.waitFor()
  const version = (await about.locator('.ui2-about-version').innerText()).trim()
  const commit = (await about.locator('.ui2-about-build dd').first().innerText()).trim() // "Build commit"
  return { about, version, commit }
}

export async function closeAbout(page) {
  const about = page.getByTestId('about-modal')
  await about.getByRole('button', { name: 'Close', exact: true }).first().click()
  await about.waitFor({ state: 'detached' })
}

/** Pick an option in one of the Settings pickers (a button that opens a list). */
export async function choosePicker(page, testId, optionValue) {
  await page.getByTestId(testId).click()
  await page.getByTestId(`${testId}-option-${optionValue}`).click()
  await page.waitForTimeout(250)
}

/** The machine window (the app bar's machine pill). */
export async function openMachineWindow(page) {
  const window = page.getByTestId('machine-window')
  if (!(await window.count())) await page.getByTestId('machine-pill-open').click()
  await window.waitFor()
  return window
}

export async function closeMachineWindow(page) {
  const window = page.getByTestId('machine-window')
  await window.getByRole('button', { name: 'Close', exact: true }).last().click()
  await window.waitFor({ state: 'detached' })
}

/** The Machine Library editor: machine window > machine menu > "Edit details and import profile...". */
export async function openMachineLibrary(page) {
  const window = await openMachineWindow(page)
  await window.getByTestId('machine-menu').click()
  await page.getByRole('menuitem', { name: /^Edit details/ }).click()
  const panel = page.getByTestId('machine-modal-panel')
  await panel.waitFor()
  return panel
}

export async function closeMachineLibrary(page) {
  const panel = page.getByTestId('machine-modal-panel')
  await panel.locator('.modal-close-btn').first().click()
  await panel.waitFor({ state: 'detached' })
}

/** The New UI Tool library window (app bar). */
export async function openToolLibrary(page) {
  const scope = page.getByTestId('tool-library-window')
  if (!(await scope.count())) await page.getByTestId('ui2-open-tool-library').click()
  await scope.waitFor()
  return scope
}

export async function closeToolLibrary(page) {
  const scope = page.getByTestId('tool-library-window')
  await scope.getByRole('button', { name: 'Close', exact: true }).last().click()
  await scope.waitFor({ state: 'detached', timeout: 10_000 })
}

/** The control half of the machine: machine window > Machine page (Define it when it has none). */
export async function openControlMachineDefinition(page) {
  const window = await openMachineWindow(page)
  await window.getByTestId('machine-nav-machine').click()
  const define = window.getByTestId('machine-def-section-define')
  if (await define.isVisible().catch(() => false)) await define.click()
  await window.getByTestId('machine-axis-table').waitFor()
  return window
}

/** A kit NumberField/TextField: type the value and commit it (Tab). */
export async function fillField(scope, testId, value) {
  const input = scope.getByTestId(testId).locator('input').first()
  await input.fill(String(value))
  await input.press('Tab')
}

/** Import a file through Setup > Parts > Import part (the OS file dialog answers with `file`). */
export async function importGeometry(journey, file) {
  const page = journey.page
  await page.getByTestId('ui2-tab-setup').click()
  const name = path.basename(file).replace(/\.[^.]+$/, '')
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 10_000 }),
    page.getByTestId('parts-import').click(),
  ])
  journey.log(`FILE-DIALOG answer ${file}`)
  await chooser.setFiles(file)
  await waitForConsole(page, new RegExp(`Imported "${escapeRegex(name)}"|could not|failed`, 'i'), { timeout: 180_000 })
  await answerMachineChoice(journey, { timeout: 500 })
}

/** The part names under Setup > Parts. */
export async function geometryNames(page) {
  const rows = page.getByTestId('browser-section-parts').locator('[data-testid^="browser-row-part:"]')
  // A row reads "<kind> <name>" (the kind badge first, e.g. "STEP fix_freeform").
  return (await rows.allInnerTexts()).map((s) => s.trim().split('\n').map(t => t.trim()).filter(Boolean).at(-1) ?? '')
}

export async function waitForConsole(page, pattern, { timeout = 60_000, locator } = {}) {
  const strip = locator ?? camConsole(page)
  return waitUntil(async () => {
    const text = await strip.innerText()
    return pattern.test(text) ? text : null
  }, { timeout, what: `console to say ${pattern}` })
}

/**
 * A step that failed part-way can leave a dialog open. Close it the way a
 * person would (its X button) so the next step starts from the app itself.
 */
export async function closeLeftoverDialogs(journey) {
  const page = journey.page
  if (!page) return
  for (let i = 0; i < 4; i++) {
    // The New UI's windows and dialogs sit on a .kit-scrim; the older modals on a .modal-backdrop.
    const backdrop = page.locator('.modal-backdrop:visible, .kit-scrim:visible').first()
    if (!(await backdrop.isVisible().catch(() => false))) return
    const title = (await backdrop.innerText().catch(() => '')).split('\n')[0]
    journey.log(`LEFTOVER dialog closed: ${title}`)
    const close = backdrop.locator('.modal-close-btn, [data-kit-close]').first()
    if (await close.isVisible().catch(() => false)) await close.click().catch(() => {})
    else await page.keyboard.press('Escape')
    await page.waitForTimeout(500)
  }
}

/**
 * Open the Design tab on the project's model and come back to Toolpath - what the app's
 * own OP_MODEL_REFS_UNVERIFIED message tells the operator to do (open each referenced part once).
 */
export async function revisitModel(journey) {
  const page = journey.page
  await page.getByTestId('ui2-tab-design').click()
  const bodies = page.locator('[role=treeitem][data-testid^="model-body-"]')
  await bodies.first().waitFor({ timeout: 120_000 })
  journey.log(`MODEL revisited: ${await bodies.count()} bodies`)
  await page.getByTestId('ui2-tab-toolpath').click()
  await page.waitForTimeout(1_000)
}
