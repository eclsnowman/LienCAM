// Workflow 1 (RELEASE-READINESS R2): sketch on a model face.
// Pick the plate's top face, start a sketch on it, draw a rectangle, extrude it
// as a cut; the body changes. Points are screen points in the walk's fixed
// 1680x979 view of the plate the walk builds first (see functional-walk.mjs).
import { bodyVolume, closeMassCard, hover, screenText, waitForText } from '../checks.mjs'

const TOP_FACE = [620, 500]               // plate top, left of the 20 mm hole
const RECT = [[868, 667], [1032, 558]]    // in the face sketch's top-down view: about 30 x 20 mm
const IN_RECT = [850, 555]                // inside that rectangle, back in the 3D view
const CUT_DEPTH = 5

export const SKETCH_ON_FACE = 'sketch-on-face'

export async function sketchOnFace(journey, checks) {
  const page = journey.page
  const id = (name) => `${SKETCH_ON_FACE}/${name}`
  const before = await bodyVolume(page)
  journey.log(`WALK body volume before ${before}`)

  await page.getByTestId('ui2-ribbon-newSketch').click()
  await hover(page, TOP_FACE)
  await checks.attempt(id('hover-names-face'), async () => {
    const said = await screenText(page)
    return [/flat face facing up at Z 15/.test(said), said.match(/Click a plane or a flat face[^.]*\.[^|]{0,120}/)?.[0] ?? said.slice(-200)]
  })
  await page.mouse.click(...TOP_FACE)
  await checks.attempt(id('click-opens-sketch-on-face'), async () => {
    const started = await waitForText(page, /New sketch started on flat face facing up/)
    const tools = await page.getByTestId('sketch-family-rectangle').isVisible().catch(() => false)
    return [started && tools, `console says sketch started on the face: ${started}; sketch tools on screen: ${tools}`]
  })

  const finish = page.getByTestId('model-sketch-finish')
  await checks.attempt(id('finish-on-screen'), async () => {
    const shown = await finish.isVisible().catch(() => false)
    const card = (await page.getByTestId('ui2-model-card-properties').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 80)
    return [shown, shown ? 'Finish shown' : `the sketch's Finish/Cancel are not on screen; the properties card shows "${card}"`]
  })
  if (!(await finish.isVisible().catch(() => false))) {
    // Work around: close the card that holds the properties slot (a person clicks its X).
    await closeMassCard(page)
    await page.waitForTimeout(1_000)
    journey.note('closed the Mass card to reach the sketch Finish')
  }

  await page.getByTestId('sketch-family-rectangle').click()
  await page.mouse.click(...RECT[0])
  await page.waitForTimeout(300)
  await page.mouse.click(...RECT[1])
  await page.waitForTimeout(500)
  await page.keyboard.press('Escape')
  await finish.click()
  await finish.waitFor({ state: 'detached', timeout: 15_000 })
  await page.waitForTimeout(1_200)
  const steps = (await page.getByTestId('ui2-model-card-browser').innerText()).replace(/\s+/g, ' ')
  const sketchName = steps.match(/Sketch (\d+)/g)?.at(-1) ?? 'Sketch 2'
  journey.log(`WALK finished ${sketchName}; browser ${steps.slice(0, 200)}`)

  await page.getByTestId('ui2-ribbon-extrude').click()
  const card = page.getByTestId('model-feature-card')
  await card.waitFor({ timeout: 15_000 })
  await page.waitForTimeout(1_200)
  await checks.attempt(id('extrude-starts-on-new-sketch'), async () => {
    const select = card.getByTestId('model-field-sketch').locator('select')
    const label = await select.evaluate((s) => s.options[s.selectedIndex]?.text ?? '')
    return [label === sketchName, `Extrude's sketch is "${label}"; the sketch just finished is "${sketchName}"`]
  })
  const dialog = page.getByTestId('dialog-shell')
  await checks.attempt(id('one-extrude-window'), async () => {
    const both = await dialog.isVisible().catch(() => false)
    return [!both, both ? 'a second Extrude window opens over the Extrude card and blocks its Result buttons' : 'one Extrude card']
  })
  // P2-26: Extrude starts holding the new sketch whole (its one region lit); a click on the lit
  // region gives it back, and a second click picks it again
  await hover(page, IN_RECT, 600)
  await page.mouse.click(...IN_RECT)
  await page.waitForTimeout(1_200)
  await checks.attempt(id('click-unpicks-held-profile'), async () => {
    const picked = (await card.getByTestId('model-field-profile').innerText()).replace(/\s+/g, ' ')
    return [/\b0 of \d+ regions/.test(picked), `clicking the auto-picked region left the profile "${picked}"`]
  })
  await hover(page, IN_RECT, 600)
  await page.mouse.click(...IN_RECT)
  await page.waitForTimeout(1_200)
  await checks.attempt(id('click-picks-face-sketch-profile'), async () => {
    // the card names the sketch in its Sketch row and the picked regions in Profile ("1 of 1 regions");
    // "Whole sketch" there means the click picked nothing
    const picked = (await card.getByTestId('model-field-profile').innerText()).replace(/\s+/g, ' ')
    const sketch = await card.getByTestId('model-field-sketch').locator('select').evaluate((s) => s.options[s.selectedIndex]?.text ?? '')
    return [sketch === sketchName && /\b[1-9]\d* of \d+ regions/.test(picked), `clicking inside the rectangle left Extrude on "${sketch}", profile "${picked}"`]
  })

  // Set the cut the way that works today: the window's own controls when it is up, else the card.
  if (await dialog.isVisible().catch(() => false)) {
    const fallback = page.getByText('Choose profile by name fallback')
    if (!(await page.getByTestId('extrude-profile-select').isVisible())) await fallback.click()
    const value = await page.getByTestId('extrude-profile-select').evaluate((s, name) => [...s.options].find((o) => o.text === name)?.value, sketchName)
    if (value) await page.getByTestId('extrude-profile-select').selectOption(value)
    await page.getByTestId('extrude-direction-select').selectOption('down')
    await page.getByTestId('extrude-distance').fill(String(CUT_DEPTH))
    await page.getByTestId('extrude-boolmode-select').selectOption('remove')
    await page.waitForTimeout(1_200)
    await page.getByTestId('dialog-shell-apply').click()
  } else {
    await card.getByTestId('model-field-direction').locator('select').selectOption('down')
    const distance = card.getByTestId('model-field-distance').locator('input').first()
    await distance.fill(String(CUT_DEPTH))
    await distance.press('Tab')
    await card.getByTestId('model-field-boolMode').getByRole('radio', { name: 'Remove' }).click()
    await card.getByRole('button', { name: 'Finish', exact: true }).click()
  }
  await page.waitForTimeout(4_000)
  await checks.attempt(id('cut-changes-body'), async () => {
    const after = await bodyVolume(page)
    const drop = before - after
    // About 30 x 20 x 5 = 3000 mm^3; the rectangle is drawn by hand, so allow a wide band.
    return [drop > 1_500 && drop < 6_000, `body volume ${before.toFixed(1)} -> ${after.toFixed(1)} mm^3 (cut ${drop.toFixed(1)})`]
  })
}
