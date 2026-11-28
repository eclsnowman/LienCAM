// Workflow 2 (RELEASE-READINESS R2): selection highlight. Hover and click an
// edge, a face and the body in Design; each lights up and the screen names it.
// Then the same edge inside a tool that picks edges (Fillet). Points are screen
// points in the walk's fixed 1680x979 view of the walk's plate.
import { closeMassCard, hover, litPixels, screenText } from '../checks.mjs'

const EDGE = [700, 547]       // top front-left edge of the plate, middle
const TOP_FACE = [620, 500]
const EMPTY = [1250, 800]     // empty floor, away from the part

export const SELECTION_HIGHLIGHT = 'selection-highlight'

async function propertiesTitle(page) {
  return (await page.getByTestId('ui2-model-card-properties').innerText().catch(() => '')).split('\n')[0]?.trim() ?? ''
}

export async function selectionHighlight(journey, checks) {
  const page = journey.page
  const id = (name) => `${SELECTION_HIGHLIGHT}/${name}`
  await page.keyboard.press('Escape')
  // The walk reads volumes from the Mass card; close it so the properties card is free to name picks.
  await closeMassCard(page)
  await page.mouse.click(...EMPTY)
  await page.waitForTimeout(800)

  await hover(page, EDGE)
  await checks.attempt(id('design-hover-edge-lights'), async () => {
    const lit = await litPixels(page, ...EDGE, 8)
    return [lit >= 6, `${lit} highlight pixels around the hovered edge`]
  })
  await page.mouse.click(...EDGE)
  await page.waitForTimeout(1_000)
  await checks.attempt(id('design-click-edge-names-edge'), async () => {
    const title = await propertiesTitle(page)
    return [/edge/i.test(title), `after clicking the edge the properties card is "${title}"`]
  })

  await page.mouse.click(...EMPTY)
  await hover(page, TOP_FACE)
  await checks.attempt(id('design-hover-face-lights'), async () => {
    const lit = await litPixels(page, ...TOP_FACE, 14)
    return [lit >= 20, `${lit} highlight pixels on the hovered face`]
  })
  await page.mouse.click(...TOP_FACE)
  await page.waitForTimeout(1_000)
  await checks.attempt(id('design-click-face-names-face'), async () => {
    const title = await propertiesTitle(page)
    return [/face/i.test(title), `after clicking the face the properties card is "${title}"`]
  })

  await page.mouse.click(...EMPTY)
  await page.waitForTimeout(600)
  const bodyRow = page.locator('[data-testid^="model-body-"]').first()
  const bodyName = (await bodyRow.innerText()).trim()
  await bodyRow.click()
  await page.waitForTimeout(1_000)
  await checks.attempt(id('body-row-click-lights-body'), async () => {
    const lit = await litPixels(page, ...TOP_FACE, 14)
    return [lit >= 100, `${lit} highlight pixels on the body after clicking "${bodyName}" in Bodies`]
  })
  await checks.attempt(id('body-row-click-names-body'), async () => {
    const title = await propertiesTitle(page)
    return [title.includes(bodyName) || /body/i.test(title), `after clicking "${bodyName}" the properties card is "${title}"`]
  })

  await page.keyboard.press('Escape')
  await page.mouse.click(...EMPTY)
  await page.getByTestId('ui2-ribbon-fillet').click()
  await page.getByTestId('model-feature-card').waitFor({ timeout: 15_000 })
  await hover(page, EDGE)
  await checks.attempt(id('fillet-hover-edge-lights'), async () => {
    const lit = await litPixels(page, ...EDGE, 8)
    return [lit >= 6, `${lit} highlight pixels around the hovered edge in Fillet`]
  })
  await page.mouse.click(...EDGE)
  await page.waitForTimeout(1_200)
  await checks.attempt(id('fillet-click-edge-named'), async () => {
    const said = await screenText(page)
    return [/1 edge selected/.test(said), said.match(/Edges[^A-Z]{0,40}/)?.[0] ?? 'no edge count on the Fillet card']
  })
  await page.getByTestId('model-feature-card').getByRole('button', { name: 'Cancel', exact: true }).click().catch(() => {})
  await page.waitForTimeout(800)

  // Pre-selection: pick the edge first, then open Fillet; the edge should already be in its list.
  await page.keyboard.press('Escape')
  await page.mouse.click(...EMPTY)
  await hover(page, EDGE)
  await page.mouse.click(...EDGE)
  await page.waitForTimeout(800)
  await page.getByTestId('ui2-ribbon-fillet').click()
  await page.getByTestId('model-feature-card').waitFor({ timeout: 15_000 })
  await page.waitForTimeout(1_200)
  await checks.attempt(id('preselected-edge-fills-fillet'), async () => {
    const said = await screenText(page)
    return [/1 edge selected/.test(said), `Fillet opened after clicking the edge shows ${said.match(/Edges[^A-Z]{0,40}/)?.[0] ?? 'no edge count'}`]
  })
  await page.getByTestId('model-feature-card').getByRole('button', { name: 'Cancel', exact: true }).click().catch(() => {})
}
