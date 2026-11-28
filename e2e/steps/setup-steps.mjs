// Steps 1-3: a new PC's first launch, the operator's settings and machine, the tool library.
import { assert, formRow, waitUntil } from '../lib/harness.mjs'
import {
  answerMachineChoice, choosePicker, closeMachineLibrary, closeSettings, closeToolLibrary,
  openControlMachineDefinition, openMachineLibrary, openSettings, openToolLibrary, readAbout, closeAbout, startEmptyIfOffered,
  closeMachineWindow, fillField,
} from '../lib/app.mjs'

export const MACHINE = {
  name: 'Journey Router',
  travel: { X: 610, Y: 450, Z: 120 },
  maxRpm: 24000,
  minRpm: 6000,
  rapid: 6000,
  toolChanger: 'manual',
  safeZ: -5,
}

export const TOOLS = [
  { name: 'Journey 6mm end mill', type: 'flat_end_mill', diameter: 6, lengths: { 'Overall length': 75, 'Flute length (from tip)': 32, 'Length below holder': 40 } },
  { name: 'Journey 5mm drill', type: 'drill', diameter: 5 },
  { name: 'Journey 90deg V-bit', type: 'v_bit', diameter: 12 },
]

/** STEP 1 - the app opens on an empty profile and shows nothing left over. */
export async function firstLaunch(journey) {
  const page = journey.page
  // A first start offers the examples (WO-2532); a new user may start empty.
  assert(await startEmptyIfOffered(journey, { timeout: 30_000 }), 'a first start did not offer the Home window\'s New project')
  await answerMachineChoice(journey)
  const project = await page.getByTestId('ui2-doc-name-text').innerText()
  assert(/untitled/i.test(project), `a fresh profile opened project "${project}", not an untitled one`)
  const parts = (await page.getByTestId('browser-section-parts').innerText()).replace(/\s+/g, ' ')
  assert(/(?:^|\D)0 bodies/.test(parts), `a fresh profile already has parts: ${parts.slice(0, 120)}`)
  const settings = await openSettings(page, 'User data')
  await settings.getByTestId('user-data-row-active-project').waitFor() // the inventory loads after the page opens
  const inventory = await settings.getByTestId('user-data-inventory').innerText()
  journey.log(`USER-DATA ${inventory.replace(/\s+/g, ' ')}`)
  // The New UI stores the new untitled project at once and seeds the starter tool library:
  // at most one of each; nothing else carried over.
  for (const [row, most] of [['active-project', 1], ['tool-libraries', 1], ['post-profiles', 0]]) {
    const text = (await settings.getByTestId(`user-data-row-${row}`).innerText()).replace(/\s+/g, ' ')
    const count = Number(/\b(\d+) items?\b/.exec(text)?.[1] ?? NaN)
    assert(count <= most, `fresh profile: "${text}" holds more than ${most}`)
  }
  await closeSettings(page)
  const about = await readAbout(page)
  journey.log(`VERSION ${about.version} build ${about.commit}`)
  await closeAbout(page)
}

/** STEP 2a - Settings: units and theme, chosen in the New UI Settings window and read back. */
export async function chooseSettings(journey) {
  const page = journey.page
  const units = (window) => window.getByTestId('settings2-display-units').locator('select')
  let settings = await openSettings(page, 'General')
  await units(settings).selectOption('inch')
  await closeSettings(page)
  settings = await openSettings(page, 'General')
  assert(await units(settings).inputValue() === 'inch', 'Display units did not stay on inches after closing Settings')
  await units(settings).selectOption('mm')
  await settings.getByRole('button', { name: 'Appearance', exact: true }).click()
  const pressed = settings.locator('[data-testid^="settings2-theme-"][aria-pressed="true"]')
  const before = (await pressed.getAttribute('data-testid')).replace('settings2-theme-', '')
  await settings.getByTestId('settings2-theme-amber').click()
  await waitUntil(async () => await page.evaluate(() => document.documentElement.dataset.theme) === 'amber', { what: 'the Amber theme to apply', timeout: 5_000 })
  await journey.shot('step-02a-settings-amber')
  await settings.getByTestId(`settings2-theme-${before}`).click()
  await closeSettings(page)
  settings = await openSettings(page, 'General')
  assert(await units(settings).inputValue() === 'mm', 'Display units did not return to mm')
  await closeSettings(page)
}

/** The Machine page's Whole machine section (home order, Safe Z) opens folded. */
async function wholeMachine(def) {
  const safeZ = def.getByTestId('machine-def-safe-z')
  if (!(await safeZ.isVisible().catch(() => false))) await def.getByTestId('machine-whole').getByRole('button').first().click()
  await safeZ.waitFor()
  return safeZ.locator('input')
}

/** STEP 2b - define a machine from scratch: the Machine Library editor, then the machine window's Machine page. */
export async function defineMachine(journey) {
  const page = journey.page
  const panel = await openMachineLibrary(page)
  await panel.getByRole('button', { name: 'New', exact: true }).click()
  await page.waitForTimeout(500)
  await formRow(panel, 'Name').fill(MACHINE.name)
  await formRow(panel, 'Controller').selectOption('grbl')
  for (const id of ['travel', 'spindle', 'feeds']) {
    const header = page.getByTestId(`disclosure-machine-${id}`)
    if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click()
  }
  const xyz = panel.locator('.mform-xyz-cell input')
  await xyz.nth(0).fill(String(MACHINE.travel.X))
  await xyz.nth(1).fill(String(MACHINE.travel.Y))
  await xyz.nth(2).fill(String(MACHINE.travel.Z))
  await formRow(panel, 'Max RPM').fill(String(MACHINE.maxRpm))
  await formRow(panel, 'Min RPM').fill(String(MACHINE.minRpm))
  await formRow(panel, 'Rapid / fast-traverse max (mm/min)').fill(String(MACHINE.rapid))
  await formRow(panel, 'Tool changer').selectOption(MACHINE.toolChanger)
  await formRow(panel, 'Name').click()
  await panel.getByRole('button', { name: 'Save Changes' }).click()
  await page.waitForTimeout(400)
  await panel.getByRole('button', { name: 'Set as Default' }).click()
  await page.waitForTimeout(400)
  const list = await panel.innerText()
  assert(list.includes(MACHINE.name), `the Machine Library does not list "${MACHINE.name}" after Save Changes`)
  await journey.shot('step-02b-machine-library')
  const use = panel.getByRole('button', { name: /Use this machine|Use for this project|Active machine/ })
  if (/Use this machine|Use for this project/.test(await use.innerText())) await use.click()
  await page.waitForTimeout(400)
  if (await panel.isVisible().catch(() => false)) await closeMachineLibrary(page)
  await waitUntil(async () => (await page.getByTestId('machine-pill').innerText()).includes(MACHINE.name),
    { what: `the machine pill to show ${MACHINE.name}`, timeout: 10_000 })

  // The control half: axes, homing, soft limits and safe Z live on the machine window's Machine page.
  const def = await openControlMachineDefinition(page)
  const started = {}
  for (const axis of ['X', 'Y', 'Z']) {
    await def.getByTestId(`machine-axis-pick-${axis}`).click()
    started[axis] = {
      min: await def.getByTestId(`machine-axis-min-${axis}`).locator('input').inputValue(),
      max: await def.getByTestId(`machine-axis-max-${axis}`).locator('input').inputValue(),
    }
  }
  journey.log(`DEFINITION started from ${JSON.stringify(started)}`)
  if (started.X.min === started.X.max) {
    journey.note(`Machine > Machine started with X travel ${started.X.min}..${started.X.max} although the Machine Library says X ${MACHINE.travel.X}; the operator types the travel a second time.`)
  }
  for (const [axis, travel] of Object.entries(MACHINE.travel)) {
    await def.getByTestId(`machine-axis-pick-${axis}`).click()
    await fillField(def, `machine-axis-min-${axis}`, -travel)
    await fillField(def, `machine-axis-max-${axis}`, 0)
    await def.getByTestId(`machine-axis-homes-to-${axis}`).getByRole('radio', { name: 'Max', exact: true }).click()
  }
  const safeZField = await wholeMachine(def)
  await safeZField.fill(String(MACHINE.safeZ))
  await safeZField.press('Tab')
  await def.getByRole('button', { name: 'Apply', exact: true }).click()
  // The card's Revert stays live after Apply; the axis table and the restart (step 2c) prove it applied.
  await page.waitForTimeout(500)
  const travel = []
  for (const axis of ['X', 'Y', 'Z']) travel.push((await def.getByTestId(`machine-axis-travel-${axis}`).innerText()).trim())
  journey.log(`DEFINITION travel ${travel.join(' / ')}`)
  for (const [i, axis] of ['X', 'Y', 'Z'].entries()) {
    assert(new RegExp(`\\b${MACHINE.travel[axis]}\\b`).test(travel[i]), `definition ${axis} travel reads "${travel[i]}", not ${MACHINE.travel[axis]}`)
  }
  await closeMachineWindow(page)
}

/** STEP 2c - after a restart on the same profile, the machine is still there. */
export async function machineSurvivesRestart(journey) {
  const page = journey.page
  await answerMachineChoice(journey)
  const chip = await page.getByTestId('machine-pill').innerText()
  assert(chip.includes(MACHINE.name), `after restart the project's machine is "${chip.replace(/\s+/g, ' ')}", not ${MACHINE.name}`)
  const panel = await openMachineLibrary(page)
  await panel.getByText(MACHINE.name, { exact: true }).first().click()
  const travelHeader = page.getByTestId('disclosure-machine-travel')
  if ((await travelHeader.getAttribute('aria-expanded')) !== 'true') await travelHeader.click()
  const xyz = panel.locator('.mform-xyz-cell input')
  const travel = [await xyz.nth(0).inputValue(), await xyz.nth(1).inputValue(), await xyz.nth(2).inputValue()]
  assert(travel.join('/') === `${MACHINE.travel.X}/${MACHINE.travel.Y}/${MACHINE.travel.Z}`, `after restart the library travel is ${travel.join('/')}`)
  await closeMachineLibrary(page)
  const def = await openControlMachineDefinition(page)
  const safeZ = await (await wholeMachine(def)).inputValue()
  assert(Number(safeZ) === MACHINE.safeZ, `after restart Safe Z reads "${safeZ}", not ${MACHINE.safeZ}`)
  await def.getByTestId('machine-axis-pick-X').click()
  const xmin = await def.getByTestId('machine-axis-min-X').locator('input').inputValue()
  assert(Number(xmin) === -MACHINE.travel.X, `after restart X soft limit minimum reads "${xmin}"`)
  await closeMachineWindow(page)
}

/** STEP 3 - Tool library: an end mill, a drill and a V-bit, kept after closing and reopening the window. */
const TOOL_FIELDS = { 'Overall length': 'tl-f-overall', 'Flute length (from tip)': 'tl-f-flute' }
export async function buildToolLibrary(journey) {
  const page = journey.page
  let scope = await openToolLibrary(page)
  for (const [index, tool] of TOOLS.entries()) {
    await scope.getByTestId('tl-new-tool').click()
    const card = scope.getByTestId('tl-tool-card')
    await card.getByTestId('tl-f-name').waitFor()
    await card.getByTestId('tl-f-type').locator('select').selectOption(tool.type)
    await fillField(card, 'tl-f-name', tool.name)
    await fillField(card, 'tl-f-diameter', tool.diameter)
    for (const [label, value] of Object.entries(tool.lengths ?? {})) {
      if (TOOL_FIELDS[label]) await fillField(card, TOOL_FIELDS[label], value)
      else journey.log(`TOOL ${tool.name}: "${label}" has no field on the New UI tool card; left at its default`)
    }
    await scope.getByRole('button', { name: 'Save tool', exact: true }).click()
    await page.waitForTimeout(500)
    assert((await scope.getByTestId('tl-browser').innerText()).includes(tool.name), `tool ${index + 1} "${tool.name}" is not in the list after it was made`)
  }
  await journey.scene('tool-library')
  await closeToolLibrary(page)
  scope = await openToolLibrary(page)
  const text = await scope.getByTestId('tl-browser').innerText()
  for (const tool of TOOLS) assert(text.includes(tool.name), `"${tool.name}" is gone after closing and reopening the Tool library`)
  const count = /My Tools\s*·\s*(\d+) tools?/.exec(await scope.innerText())?.[1]
  assert(count === String(TOOLS.length), `the library count is ${count ?? '?'}, not ${TOOLS.length}`)
  await journey.shot('step-03-tool-library-reopened')
  await closeToolLibrary(page)
}
