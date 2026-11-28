#!/usr/bin/env node
// P2-17 proof (the owner 11-22 19:28Z: "chamfer size + Angle, or two length chamfer (6mm side + 4mm
// side for example)"): builds the walk's 100 x 60 x 15 plate, then in Design chamfers its front top
// edge (100 mm long) as Two distances 6 x 4, then Flip, then Distance + angle 3 x 30, reading the
// body volume each time (removed = leg1 x leg2 / 2 x 100), and reopens the chamfer to read its values
// back. On old main the card has no Type and the run records that. Writes chamfer.json + pictures.
//   node e2e/walk/chamfer-uneven.mjs --out <dir>
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { withViteCaptureServer } from '../../tools/capture/lib/provenance.mjs'
import { answerMachineChoice, startEmptyIfOffered } from '../lib/app.mjs'
import { waitUntil } from '../lib/harness.mjs'
import { HOLED_VOLUME, modelPart, sketchPart } from '../steps/design-steps.mjs'
import { bodyVolume, closeMassCard } from './checks.mjs'
import { WebJourney } from './web-journey.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const argv = process.argv.slice(2)
const out = path.resolve(argv[argv.indexOf('--out') + 1])
// the plate in the fixed 1680x979 Design view (repeat-selection.mjs uses the same points)
const EDGE_FRONT = [700, 547]
const EMPTY = [1250, 800]
const L = 100

async function openTool(page, name) {
  const button = page.getByTestId('ui2-group-model-modify').getByRole('button', { name, exact: true }).first()
  if (await button.isVisible().catch(() => false)) await button.click()
  else {
    await page.getByTestId('ui2-group-model-modify').getByRole('button').last().click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  await page.waitForTimeout(1_200)
}

const card = (page) => page.getByTestId('model-feature-card')
async function field(page, id, value) {
  const input = card(page).getByTestId(`model-field-${id}`).locator('input').first()
  await input.fill(String(value))
  await input.press('Tab')
  await page.waitForTimeout(600)
}
async function finish(page) {
  const b = card(page).getByRole('button', { name: 'Finish', exact: true })
  await waitUntil(() => b.isEnabled(), { timeout: 60_000, what: 'Chamfer Finish' })
  await b.click()
  await card(page).waitFor({ state: 'detached', timeout: 60_000 })
  await page.waitForTimeout(1_500)
}

async function run(baseUrl) {
  const journey = new WebJourney({ baseUrl, outDir: out })
  const checks = []
  const check = (what, pass, saw) => { checks.push({ what, pass, saw }); console.log(`${pass ? 'PASS' : 'FAIL'} ${what}: ${saw}`) }
  try {
    await journey.launch()
    await startEmptyIfOffered(journey, { timeout: 15_000 })
    await answerMachineChoice(journey)
    await sketchPart(journey)
    await modelPart(journey)
    const page = journey.page
    await page.getByTestId('ui2-tab-design').click()
    await page.waitForTimeout(2_000)
    await closeMassCard(page)
    const shot = (name) => page.screenshot({ path: path.join(out, `${name}.png`) })

    await page.mouse.click(...EMPTY)
    await openTool(page, 'Chamfer')
    await page.mouse.click(...EDGE_FRONT)
    await page.waitForTimeout(1_500)
    await shot('1-chamfer-card')
    const hasType = await card(page).getByTestId('model-field-chamferKind').isVisible().catch(() => false)
    check('Chamfer card has a Type (equal / two distances / distance + angle)', hasType, hasType ? 'yes' : (await card(page).innerText()).replace(/\s+/g, ' '))
    if (!hasType) return checks

    const kind = (label) => card(page).getByTestId('model-field-chamferKind').getByRole('radio', { name: label, exact: true }).click().then(() => page.waitForTimeout(800))
    await kind('Two sides')
    await field(page, 'distance', 6)
    await field(page, 'distance2', 4)
    await page.waitForTimeout(2_000)
    await shot('2-two-distances-6x4-preview')
    await finish(page)
    const v1 = await bodyVolume(page)
    const want1 = HOLED_VOLUME - 6 * 4 / 2 * L
    check('6 x 4 chamfer: body volume', Math.abs(v1 - want1) < 0.05, `${v1} mm^3, expected ${want1.toFixed(2)}`)
    await closeMassCard(page)
    await shot('3-two-distances-6x4-done')

    // reopen from the history (its chip), check the values came back, then Flip and Distance + angle
    await page.getByTestId('model-steps').getByText(/Chamfer/).last().dblclick()
    await page.waitForTimeout(2_000)
    const readBack = async (id) => (await card(page).getByTestId(`model-field-${id}`).locator('input').first().inputValue().catch(() => '')).trim()
    const r1 = await readBack('distance'), r2 = await readBack('distance2')
    check('edit reopens on 6 and 4', parseFloat(r1) === 6 && parseFloat(r2) === 4, `${r1} / ${r2}`)
    await shot('4-edit-reopened')
    const flipBox = card(page).getByTestId('model-field-flip').getByRole('checkbox').first()
    await ((await flipBox.count()) > 0 ? flipBox : card(page).getByText('Flip', { exact: true }).last()).click()
    await page.waitForTimeout(2_500)
    await shot('5-flipped-preview')
    const flipped = await card(page).getByTestId('model-field-flip').getByRole('checkbox').first().isChecked().catch(() => false)
    check('Flip turns on', flipped, flipped ? 'on' : 'still off')
    await kind('Angle')
    await field(page, 'distance', 3)
    await field(page, 'angleDeg', 30)
    await page.waitForTimeout(2_000)
    await shot('6-distance-angle-3x30-preview')
    await finish(page)
    const v2 = await bodyVolume(page)
    const want2 = HOLED_VOLUME - 3 * 3 * Math.tan(Math.PI / 6) / 2 * L
    check('3 x 30 deg chamfer: body volume', Math.abs(v2 - want2) < 0.05, `${v2} mm^3, expected ${want2.toFixed(2)}`)
    await closeMassCard(page)
    await shot('7-distance-angle-3x30-done')
  } finally {
    await journey.close()
  }
  return checks
}

const checks = await withViteCaptureServer({ port: 5396, repoRoot, timeoutMs: 240_000 }, ({ baseUrl }) => run(baseUrl))
writeFileSync(path.join(out, 'chamfer.json'), `${JSON.stringify(checks, null, 1)}\n`)
process.exitCode = checks.every((c) => c.pass) ? 0 : 1
