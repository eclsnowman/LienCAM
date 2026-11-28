// Step 5: stock, a setup with its work offset, six operations, generate all.
import { assert, waitUntil } from '../lib/harness.mjs'
import { camConsole } from '../lib/app.mjs'

export const STOCK = { offsetXY: 5, offsetTop: 1 }

// Each operation: its card on the Toolpath ribbon (KIND below), its tool, its source, and any
// choice the dialog needs before it will create.
export const OPERATIONS = [
  { name: 'Journey Face', type: '2D Face', tool: 'Journey 6mm end mill', face: { targetWcs: -1 } },
  // Adaptive clears the part's Ø20 hole: the outline Section at Z also gives would make it clear
  // the part itself, which the tool-reach check rightly stops at the part's top ("Stopped short").
  { name: 'Journey Adaptive', type: '2D Adaptive Clearing', tool: 'Journey 6mm end mill', source: 'Extrude F1', holeOnly: true },
  { name: 'Journey Contour', type: '2D Contour', tool: 'Journey 6mm end mill', source: 'Extrude F1' },
  // the part's holes are Ø6 and Ø20; the 5 mm drill matches neither, so the Ø6 hole is ticked
  { name: 'Journey Drill', type: 'Drill', tool: 'Journey 5mm drill', source: 'Extrude F1', detectHoles: true, holeSize: 6 },
  { name: 'Journey Pocket', type: '2D Pocket', tool: 'Journey 6mm end mill', source: 'Contour-Test-A-InsideCorner-Notch' },
  { name: 'Journey 3D Finish', type: 'Parallel Finish (3D)', tool: 'Journey 6mm end mill', source: 'fix_freeform' },
]

// The New UI's Toolpath ribbon button for each card type above.
const KIND = {
  '2D Face': 'face', '2D Adaptive Clearing': 'adaptive_clearing_2d', '2D Contour': 'contour_2d',
  Drill: 'drill', '2D Pocket': 'pocket_2d', 'Parallel Finish (3D)': 'parallel_3d',
}
/** The part modelled in step 4 (its body is "Extrude F1"). */
const MODELLED_PART = 'Part 1'

/** Setup tab: the setup's row opens its card. */
async function openSetupCard(page) {
  await page.getByTestId('ui2-tab-setup').click()
  await page.locator('[data-testid^="browser-row-setup:"]').first().click()
  const card = page.getByTestId('setup-card')
  await card.waitFor({ timeout: 10_000 })
  return card
}

/** The first import made "Setup A" with an auto stock; set its offsets on the setup card. */
async function setStock(journey) {
  const page = journey.page
  const card = await openSetupCard(page)
  // P7-20: the one Sides margin became Left, Right, Front and Back
  const sides = ['left', 'right', 'front', 'back'].map(side => [`setup-stock-offset-${side}`, STOCK.offsetXY])
  for (const [testId, value] of [...sides, ['setup-stock-offset-top', STOCK.offsetTop]]) {
    const input = card.getByTestId(testId).locator('input').first()
    await input.fill(String(value))
    await input.press('Tab')
  }
  await page.waitForTimeout(500)
  const top = Number(await card.getByTestId('setup-stock-offset-top').locator('input').first().inputValue())
  assert(top === STOCK.offsetTop, `the auto stock top offset reads ${top}, not the ${STOCK.offsetTop} typed`)
}

/**
 * The part modelled before any setup existed is in no setup: select it under Parts and
 * press Link part, as a person adds it to Setup A. Then log the setup as its card reads.
 */
async function createSetup(journey) {
  const page = journey.page
  await page.getByTestId('ui2-tab-setup').click()
  const linked = page.locator('[data-testid^="browser-row-part-link:"]').filter({ hasText: MODELLED_PART })
  if (!(await linked.count())) {
    await page.locator('[data-testid^="browser-row-part:"]').filter({ hasText: MODELLED_PART }).first().click()
    const link = page.getByTestId('ui2-ribbon-linkPart')
    if ((await link.getAttribute('data-unavailable')) === 'true') {
      journey.note(`Setup > Link part stayed unavailable with ${MODELLED_PART} selected.`)
    } else await link.click()
    await page.waitForTimeout(500)
  }
  assert(await linked.count(), `${MODELLED_PART} is not linked to the setup after Link part`)
  const card = await openSetupCard(page)
  const text = (await card.innerText()).replace(/\s+/g, ' ')
  journey.log(`SETUP ${text.slice(0, 300)}`)
  if (!new RegExp(`Parts in stock[^]*${MODELLED_PART}`).test(text)) {
    journey.note(`${MODELLED_PART}, linked to the setup with Link part, is not listed under the stock's "Parts in stock" (${text.match(/Parts in stock.{0,120}/)?.[0] ?? 'no list'}).`)
  }
  await journey.scene('setup')
  await journey.shot('step-05a-setup-card')
}

/** Choose the option of a kit Select whose label contains `text`; false when there is none. */
async function chooseOption(select, text) {
  const value = await select.locator('option').filter({ hasText: text }).first().getAttribute('value', { timeout: 2_000 }).catch(() => null)
  if (value === null) return false
  await select.selectOption(value)
  return true
}

async function openCardSection(card, group) {
  const header = card.getByTestId(`opschema-group-${group}`).locator('.kit-section-header').first()
  if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click()
}

/**
 * After Section at Z on the modelled part, keep only its hole: under the card's Loops list the
 * section's loops are the ones switched on, outline first and then the hole inside it (the order
 * the section finds them in on this part), so every switched-on loop but the last is switched off.
 */
async function keepHoleLoop(card, op) {
  const loops = card.getByTestId('operation-card-loops')
  const header = loops.locator('.kit-section-header').first()
  if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click()
  const toggles = loops.locator('[data-kit="Toggle"] input[type="checkbox"]')
  const on = []
  for (let i = 0; i < await toggles.count(); i++) if (await toggles.nth(i).isChecked()) on.push(toggles.nth(i))
  assert(on.length === 2, `${op.type}: Section at Z on ${op.source} picked ${on.length} loops, not the outline and its hole`)
  await on[0].uncheck()
  const chip = card.getByTestId('operation-card-loop-count')
  await waitUntil(async () => (await chip.innerText().catch(() => '')).trim() === '1', { what: `${op.type}: the outline to switch off`, timeout: 5_000 })
}

/**
 * New UI: Toolpath ribbon > the operation's button opens its card; More > Rename names it;
 * the source is the 3D part pick, a drawing in the geometry list, Section at Z on the modelled
 * part, or Find holes on it; Create makes it.
 */
export async function createOperation(journey, op) {
  const page = journey.page
  await page.getByTestId('ui2-tab-toolpath').click()
  await page.getByTestId(`ui2-ribbon-new-${KIND[op.type]}`).click()
  const card = page.getByTestId('operation-card')
  await card.waitFor()
  await card.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByTestId('operation-card-rename').click()
  const name = card.getByTestId('operation-card-name').locator('input').first()
  await name.fill(op.name)
  await name.press('Enter')
  // The open section carries over from the previous card.
  await openCardSection(card, 'tool')
  assert(await chooseOption(card.getByTestId('operation-card-tool-select').locator('select'), op.tool), `${op.type}: no tool "${op.tool}" in the card's tool list`)
  // The card opens one section at a time. Choosing the tool leaves Geometry
  // folded, with its selectors and buttons unmounted until the header opens.
  if (op.source || op.detectHoles) {
    await openCardSection(card, 'geometry')
  }
  const chip = card.getByTestId('operation-card-geometry-name')
  if (op.detectHoles) {
    await card.getByTestId('operation-card-find-holes').click()
    await waitUntil(async () => Number(await card.getByTestId('operation-card-loop-count').innerText().catch(() => '0')) > 0
      || await card.getByTestId('operation-card-holes-note').isVisible().catch(() => false),
    { what: 'Find holes to finish', timeout: 30_000 })
    const note = await card.getByTestId('operation-card-holes-note').innerText().catch(() => '')
    if (/none matches/i.test(note) && op.holeSize) {
      // the part's holes are found, none the drill's size: the card says so; tick the hole to drill
      journey.log(`HOLES ${note}`)
      await card.getByTestId(`operation-card-hole-group-${op.holeSize}`).locator('input[type="checkbox"]').check()
      await waitUntil(async () => Number(await card.getByTestId('operation-card-loop-count').innerText().catch(() => '0')) > 0,
        { what: `the Ø${op.holeSize} holes to be picked`, timeout: 5_000 })
    } else assert(!note, `${op.type}: Find holes on ${MODELLED_PART}: ${note}`)
  } else if (op.source) {
    const part = card.getByTestId('operation-card-part-select').locator('select')
    const geometry = card.getByTestId('operation-card-geometry-select').locator('select')
    if (await part.count()) {
      assert(await chooseOption(part, op.source), `${op.type}: no "${op.source}" in the part list`)
    } else if (!(await chooseOption(geometry, op.source))) {
      // A solid is not in the drawing list; Section at Z (mid-height by default) makes its loops.
      await card.getByTestId('operation-card-section-take').click()
      await waitUntil(async () => (await chip.innerText()).includes(op.source)
        || await card.getByTestId('operation-card-section-note').isVisible().catch(() => false),
      { what: `Section at Z to take ${op.source}`, timeout: 30_000 })
      const note = await card.getByTestId('operation-card-section-note').innerText().catch(() => '')
      assert(!note, `${op.type}: Section at Z on ${op.source}: ${note}`)
      if (op.holeOnly) await keepHoleLoop(card, op)
    }
    await page.waitForTimeout(800)
  }
  const create = card.getByRole('button', { name: 'Create', exact: true })
  await waitUntil(async () => (await create.getAttribute('data-unavailable')) !== 'true', { timeout: 60_000, what: `Create to enable for ${op.type}` }).catch(async (error) => {
    throw new Error(`${op.type}: Create stayed unavailable (${(await card.getByTestId('operation-card-create-why').innerText().catch(() => '')).replace(/\s+/g, ' ')}) - ${error.message}`)
  })
  await create.click()
  await create.waitFor({ state: 'detached', timeout: 30_000 })
}

/** The operation rows under Toolpath > Operations: name, state (the row's status) and its meta line. */
export async function operationStatuses(page) {
  return page.locator('[data-kit="BrowserRow"][data-testid^="ui2-op-"]').evaluateAll((rows) => rows
    .filter((row) => /^ui2-op-[0-9a-z-]+$/i.test(row.dataset.testid) && row.closest('[data-testid="ui2-operations"]'))
    .map((row) => {
      const meta = row.querySelector('.kit-browserrow-meta')?.textContent.trim() ?? ''
      const tone = row.dataset.status
      // While computing the meta line is the progress ("42%") or "Computing...".
      const state = /comput|^\d+%$/i.test(meta) ? 'computing'
        : tone === 'ok' ? 'ready' : tone === 'err' ? 'error' : tone === 'warn' ? 'outdated' : 'pending'
      return { name: row.querySelector('.kit-browserrow-name')?.textContent.trim() ?? '', state, message: meta }
    }))
}

/** Press Generate all and wait until nothing is computing. Returns the operation rows. */
export async function regenerateAll(journey, expectedCount = 1) {
  const page = journey.page
  await page.getByTestId('ui2-tab-toolpath').click()
  await page.getByTestId('ui2-ribbon-generate-all').click()
  return settleOperations(journey, expectedCount)
}

/** Wait until no operation is computing and the list has been quiet for 3 s. */
export async function settleOperations(journey, expectedCount = 1) {
  const page = journey.page
  let statuses = []
  let quietSince = 0
  await waitUntil(async () => {
    statuses = await operationStatuses(page)
    const busy = statuses.length < expectedCount || statuses.some((s) => s.state === 'computing')
    if (busy) { quietSince = 0; return false }
    quietSince ||= Date.now()
    return Date.now() - quietSince > 3_000
  }, { timeout: 300_000, interval: 1_000, what: 'every operation to finish computing' })
  return operationStatuses(page)
}

/**
 * Generate all, then - when an operation still reads not ready - press Generate on its row
 * menu, up to three rounds (generating one can make the ones after it outdated). Every extra
 * round is recorded as a note.
 */
export async function bringAllReady(journey, expectedCount = 1) {
  let statuses = await regenerateAll(journey, expectedCount)
  for (let round = 1; round <= 3; round++) {
    statuses = await markPartials(journey.page, statuses)
    const outdated = statuses.filter((s) => s.state === 'outdated' || s.state === 'pending').map((s) => s.name)
    if (!outdated.length) break
    journey.note(`After ${round === 1 ? 'Generate all' : `Generate round ${round - 1}`} settled, ${outdated.join(', ')} still read not ready; pressed Generate on each.`)
    for (const name of outdated) {
      await computeOperation(journey, name).catch((error) => journey.log(`Generate on ${name}: ${firstLine(error)}`))
      await settleOperations(journey, expectedCount)
    }
    statuses = await operationStatuses(journey.page)
  }
  return markPartials(journey.page, statuses)
}

/**
 * A row's warn tone is either outdated or an operation with a result that left path uncut. Only
 * the card's own state decides (Architect ruling 11-14, rc1): a pill reading Ready is ready (the
 * trim kept full depth; its reason is logged); "Stopped short" is a result of its own state,
 * reported with the card's reason and never regenerated, since Generate cannot change it; any
 * other pill (Outdated, Part changed) stays outdated.
 */
export async function markPartials(page, statuses) {
  const out = []
  for (const s of statuses) {
    if (s.state !== 'outdated') { out.push(s); continue }
    const card = await operationCardState(page, s.name)
    out.push(/^ready\b/i.test(card) ? { ...s, state: 'ready', reason: card }
      : /stopped short|partial/i.test(card) ? { ...s, state: 'partial', reason: card } : s)
  }
  return out
}

/** An operation row's More > Generate. */
export async function computeOperation(journey, name) {
  const page = journey.page
  const row = page.getByTestId('ui2-operations').locator('[data-kit="BrowserRow"][data-testid^="ui2-op-"]')
    .filter({ has: page.locator('.kit-browserrow-name', { hasText: new RegExp(`^${name}$`) }) }).first()
  const id = (await row.getAttribute('data-testid')).replace(/^ui2-op-/, '')
  await row.hover()
  await page.getByTestId(`ui2-op-menu-${id}`).click()
  await page.getByTestId(`ui2-op-generate-${id}`).click()
}

/** Select an operation's row; its card says why it is not ready. */
async function operationCardState(page, name) {
  await page.getByTestId('ui2-operations').locator('.kit-browserrow-name', { hasText: new RegExp(`^${name}$`) }).first().click()
  const card = page.getByTestId('operation-card')
  await card.waitFor({ timeout: 5_000 }).catch(() => {})
  const text = await card.getByTestId('operation-card-state').innerText().catch(() => '')
  return text.replace(/\s+/g, ' ').slice(0, 300) || '(the card shows no state)'
}

/** The New UI's Operations list shows every setup open; nothing to expand. */
export async function expandSetups(page) {
  await page.getByTestId('ui2-tab-toolpath').click()
}

/** STEP 5 */
export async function setupAndToolpaths(ctx) {
  const { journey } = ctx
  const page = journey.page
  await setStock(journey)
  await createSetup(journey)
  const failures = []
  for (const op of OPERATIONS) {
    try {
      await createOperation(journey, op)
      journey.log(`OPERATION created ${op.name}`)
    } catch (error) {
      failures.push(`${op.name}: ${error.message.split('\n')[0]}`)
      journey.log(`OPERATION ${op.name} could not be created: ${error.stack ?? error}`)
      const card = page.getByTestId('operation-card')
      if (await card.count()) {
        await journey.shot(`step-05-${op.name.toLowerCase().replace(/\W+/g, '-')}-refused`)
        const cancel = card.getByRole('button', { name: /^(Cancel|Close)$/ }).first()
        await cancel.click().catch(() => {})
      }
    }
  }
  const statuses = await bringAllReady(journey, OPERATIONS.length - failures.length).catch((error) => {
    failures.push(error.message)
    return []
  })
  journey.log(`OPERATIONS ${JSON.stringify(statuses)}`)
  ctx.data.operations = statuses
  for (const s of statuses.filter((x) => x.state !== 'ready')) failures.push(`${s.name} is ${s.state}: ${await operationCardState(page, s.name)}`)
  journey.log(`CONSOLE ${await camConsole(page).innerText()}`)
  await journey.scene('hero-toolpaths')
  assert(!failures.length, failures.join(' | '))
}

function firstLine(error) {
  return String(error?.message ?? error).split(/\r?\n/)[0]
}
