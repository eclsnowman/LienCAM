// Step 4: a part drawn in Sketch and built in Model, and the three import routes.
import path from 'node:path'
import { assert, clickAt, inputAfterLabel, waitUntil } from '../lib/harness.mjs'
import { answerMachineChoice, camConsole, discardIfAsked, geometryNames, importGeometry, modelConsole, startEmptyIfOffered, waitForConsole } from '../lib/app.mjs'

// The drawn part: a 100 x 60 plate with a 20 mm hole, extruded 15, plus a 6 x 5 blind hole.
export const PLATE = { width: 100, height: 60, circle: 20, thickness: 15, hole: { diameter: 6, depth: 5 } }
export const PLATE_VOLUME = PLATE.width * PLATE.height * PLATE.thickness - Math.PI * (PLATE.circle / 2) ** 2 * PLATE.thickness
export const HOLED_VOLUME = PLATE_VOLUME - Math.PI * (PLATE.hole.diameter / 2) ** 2 * PLATE.hole.depth

export const IMPORTS = [
  { file: 'fix_freeform.step', name: 'fix_freeform', kind: 'STEP' },
  { file: 'Contour-Test-A-InsideCorner-Notch.dxf', name: 'Contour-Test-A-InsideCorner-Notch', kind: 'DXF' },
  { file: 'Leadscrew_Stepper_Mount.svg', name: 'Leadscrew_Stepper_Mount', kind: 'SVG' },
]

async function modelCanvasBox(page) {
  const box = await page.getByTestId('solids-workbench-canvas').boundingBox()
  assert(box, 'the Design viewport canvas is not on screen')
  return box
}

/** Type a value into the sketch's dimension box, which opens after a dimension is placed. */
async function typeDimension(page, value) {
  const input = page.locator('.sketch-dim-input')
  await input.waitFor({ timeout: 5_000 })
  const before = Number(await input.inputValue())
  await input.fill(String(value))
  await input.press('Enter')
  await input.waitFor({ state: 'detached', timeout: 5_000 }).catch(() => {})
  await page.waitForTimeout(400)
  return before
}

/** New part asks for a plane: hover until the view names the XY plane, then click it. */
async function pickXYPlane(page) {
  const root = page.getByTestId('solids-workbench-root')
  await page.getByTestId('solids-workbench-plane-pick-hint').waitFor({ timeout: 15_000 })
  const box = await modelCanvasBox(page)
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2
  for (const [dx, dy] of [[150, 0], [120, 20], [90, 15], [180, 5], [60, 25], [-150, 0], [0, 60]]) {
    await page.mouse.move(cx + dx, cy + dy)
    await page.waitForTimeout(300)
    if (/\bXY plane\b/.test(await root.innerText())) {
      await page.mouse.click(cx + dx, cy + dy)
      await page.getByTestId('model-sketch-finish').waitFor({ timeout: 15_000 })
      return
    }
  }
  throw new Error('no point near the view centre names the XY plane to start the sketch on')
}

/** STEP 4a - New project, then Design > New part: a sketch on XY with a circle and a rectangle, each dimensioned. */
export async function sketchPart(journey) {
  const page = journey.page
  await page.getByTestId('ui2-new-project').click()
  await discardIfAsked(journey)
  await startEmptyIfOffered(journey, { timeout: 2_000 })
  await page.waitForTimeout(1_000)
  await answerMachineChoice(journey)
  assert(/\b0 bodies\b/.test(await page.getByTestId('browser-section-parts').innerText()), 'New project did not start empty')
  await page.getByTestId('ui2-tab-design').click()
  await page.getByTestId('design-home-new-part').click()
  await pickXYPlane(page)
  await page.waitForTimeout(800)

  // The sketch opens with its origin centred between the browser and properties cards.
  const box = await modelCanvasBox(page)
  const left = (await page.getByTestId('ui2-model-card-browser').boundingBox())
  const right = (await page.getByTestId('ui2-model-card-properties').boundingBox())
  const cx = left && right ? (left.x + left.width + right.x) / 2 : box.x + box.width / 2
  const cy = box.y + box.height / 2
  // Circle: drawn 120 px wide well left of the origin (clear of its snap); its dimension box
  // reports its size in mm, which gives the zoom every later pick uses.
  await page.getByTestId('sketch-family-circle').click()
  await clickAt(page, cx - 200, cy)
  await clickAt(page, cx - 140, cy)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  await page.getByTestId('sketch-tool-smart-dimension').click()
  await clickAt(page, cx - 200, cy - 60)
  await clickAt(page, cx - 290, cy - 110)
  const drawnDiameter = await typeDimension(page, PLATE.circle)
  assert(drawnDiameter > 0, 'the circle dimension box opened without a value')
  const s = 120 / drawnDiameter
  const px = (mmX, mmY) => [cx + mmX * s, cy - mmY * s]
  journey.log(`SKETCH zoom ${s.toFixed(4)} px/mm (circle drawn ${drawnDiameter.toFixed(3)} mm)`)

  // Rectangle: corners (-50, -30) and (50, 30) at the measured zoom.
  await page.keyboard.press('Escape')
  await page.getByTestId('sketch-family-rectangle').click()
  await clickAt(page, ...px(-50, -30))
  await clickAt(page, ...px(50, 30))
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)

  await page.getByTestId('sketch-tool-smart-dimension').click()
  // Dimension text sits 8 mm off each edge so it stays inside the view at this zoom.
  await clickAt(page, ...px(25, 30))
  await clickAt(page, ...px(25, 30 + 8))
  const drawnWidth = await typeDimension(page, PLATE.width)
  await clickAt(page, ...px(-50, -12))
  await clickAt(page, ...px(-50 - 8, -12))
  const drawnHeight = await typeDimension(page, PLATE.height)
  journey.log(`SKETCH rectangle drawn ${drawnWidth} x ${drawnHeight}, dimensioned ${PLATE.width} x ${PLATE.height}`)
  await page.keyboard.press('Escape')
  await journey.scene('sketch')
  await journey.shot('step-04a-sketch')
  await page.getByTestId('model-sketch-finish').click()
  await page.getByTestId('model-sketch-finish').waitFor({ state: 'detached', timeout: 15_000 })
  const step = (await page.getByTestId('model-steps').innerText()).replace(/\s+/g, ' ')
  journey.log(`SKETCH finished; steps ${step}`)
}

/** A model card field (a kit NumberField): type the value and commit it. */
async function modelField(page, id, value) {
  const input = page.getByTestId('model-feature-card').getByTestId(`model-field-${id}`).locator('input').first()
  await input.fill(String(value))
  await input.press('Tab')
}

async function finishFeature(page, name) {
  const card = page.getByTestId('model-feature-card')
  const finish = card.getByRole('button', { name: 'Finish', exact: true })
  await waitUntil(() => finish.isEnabled(), { timeout: 60_000, what: `${name} Finish` }).catch(async () => {
    throw new Error(`${name} never became finishable: ${(await card.innerText()).replace(/\s+/g, ' ').slice(-200)}`)
  })
  await finish.click()
  await card.waitFor({ state: 'detached', timeout: 60_000 })
}

/** Inspect > Mass: the body volume the app reports (mm^3). */
async function readBodyVolume(page) {
  const value = page.getByTestId('model-inspect-mass').getByTestId('mass-volume-value')
  if (!(await value.isVisible().catch(() => false))) {
    await page.getByTestId('ui2-group-model-inspect').getByRole('button').last().click()
    await page.getByRole('menuitem', { name: 'Mass', exact: true }).click()
  }
  await value.waitFor({ timeout: 30_000 })
  await page.waitForTimeout(1_000) // the readout follows the latest body
  return Number((await value.innerText()).replace(/[^0-9.]/g, ''))
}

/** STEP 4b - Model: extrude the sketch, add a hole; the body's volume proves every dimension. */
export async function modelPart(journey) {
  const page = journey.page
  await page.getByTestId('ui2-ribbon-extrude').click()
  await page.getByTestId('model-feature-card').waitFor({ timeout: 15_000 })
  await modelField(page, 'distance', PLATE.thickness)
  await finishFeature(page, 'Extrude')
  await page.getByTestId('model-body-F1').waitFor({ timeout: 60_000 })
  const volume = await readBodyVolume(page)
  journey.log(`MODEL Extrude F1 volume ${volume}`)
  assert(Math.abs(volume - PLATE_VOLUME) < 0.05, `the extruded plate is ${volume} mm^3; 100 x 60 x 15 less the 20 mm hole is ${PLATE_VOLUME.toFixed(2)}`)

  await page.getByTestId('ui2-ribbon-hole').click()
  await page.getByTestId('solids-workbench-dressup-hint').waitFor({ timeout: 15_000 })
  const canvas = await page.getByTestId('solids-workbench-canvas').boundingBox()
  assert(canvas, 'the Model canvas is not on screen')
  // Pick the plate's top face between the drawn hole and the origin; try a few points near there.
  const card = page.getByTestId('model-feature-card')
  let picked = false
  for (const [fx, fy] of [[0.453, 0.511], [0.47, 0.5], [0.43, 0.52], [0.49, 0.53], [0.45, 0.49]]) {
    await clickAt(page, canvas.x + canvas.width * fx, canvas.y + canvas.height * fy)
    if (await card.getByTestId('model-field-diameter').isVisible({ timeout: 1_500 }).catch(() => false)) { picked = true; break }
  }
  assert(picked, 'clicking the plate top face did not open the Hole card')
  await modelField(page, 'diameter', PLATE.hole.diameter)
  await modelField(page, 'depth', PLATE.hole.depth)
  await finishFeature(page, 'Hole')
  await page.waitForTimeout(1_000)
  const holed = await readBodyVolume(page)
  journey.log(`MODEL after Hole volume ${holed}`)
  assert(Math.abs(holed - HOLED_VOLUME) < 0.05, `after the 6 x 5 hole the body is ${holed} mm^3; expected ${HOLED_VOLUME.toFixed(2)}`)
  await journey.scene('model')
  await journey.shot('step-04b-model')
  await page.getByTestId('ui2-tab-setup').click()
  await waitUntil(async () => /\b1 bod(y|ies)\b/.test(await page.getByTestId('browser-section-parts').innerText()),
    { what: 'the modelled part to appear under Parts in Setup', timeout: 30_000 })
}

/** STEP 4c - the import route: a STEP, a DXF and an SVG from Sample Parts. */
export async function importParts(journey, samplesDir) {
  const page = journey.page
  for (const part of IMPORTS) {
    await importGeometry(journey, path.join(samplesDir, part.file))
    const said = await camConsole(page).innerText()
    journey.log(`IMPORT ${part.file}: ${said}`)
    const names = await geometryNames(page)
    assert(names.includes(part.name), `after importing ${part.file} the geometry list is [${names.join(', ')}]`)
  }
  await journey.shot('step-04c-imports')
}
