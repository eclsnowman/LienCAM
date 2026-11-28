// Step 7: save the project, close the app, reopen it and the project file;
// the operations, their toolpaths and the posted G-code must come back identical.
import { existsSync, statSync } from 'node:fs'
import { assert, waitUntil } from '../lib/harness.mjs'
import { answerMachineChoice, openProjectFile, revisitModel } from '../lib/app.mjs'
import { bringAllReady, expandSetups, markPartials, operationStatuses } from './cam-steps.mjs'
import { postToFile } from './post-steps.mjs'

const LINE_BREAK = /\r?\n/
const LCX_LINE = /^\( LCX1 /
const LCX_CHUNK = /^\( LCX1 \d+\/\d+ (\S+) \)$/

/** The posted program: every line except the LCX1 provenance trailer. */
function programLines(bytes) {
  return bytes.toString('utf8').split(LINE_BREAK).filter((line) => !LCX_LINE.test(line))
}

/** The decoded LCX1 trailer, or null when the post carries none. */
function lcxTrailer(bytes) {
  const chunks = bytes.toString('utf8').split(LINE_BREAK)
    .map((line) => line.match(LCX_CHUNK)?.[1]).filter(Boolean)
  if (!chunks.length) return null
  try {
    return JSON.parse(Buffer.from(chunks.join(''), 'base64').toString('utf8'))
  } catch {
    return null
  }
}

async function projectFacts(page) {
  await expandSetups(page)
  // a warn row is read from its card, as Generate does (a Ready result that left path uncut is ready)
  const operations = await markPartials(page, await operationStatuses(page))
  // The bed and setup rows above the operations ("Setup A G54" ...), as one line.
  const setupRow = (await page.getByTestId('ui2-operations').locator('[data-kit="BrowserRow"]:not([data-testid^="ui2-op-"])')
    .evaluateAll((rows) => rows.map((row) => row.querySelector('.kit-browserrow-name')?.textContent.trim() ?? '').join(' | ')).catch(() => ''))
  const legend = (await page.getByTestId('tp-legend-chip-badge').innerText().catch(() => '')).trim()
  return { operations, setupRow, legend }
}

/** STEP 7 */
export async function saveCloseReopen(ctx) {
  const { journey, profileDir, filesDir } = ctx
  let page = journey.page
  const before = await projectFacts(page)
  journey.log(`PROJECT before save ${JSON.stringify(before)}`)
  const postedBefore = await postToFile(journey, filesDir, 'before-save-')

  const saved = await journey.answerNextSaveDialog(filesDir, '')
  await page.getByTestId('ui2-save').click()
  const projectFile = await saved()
  await waitUntil(() => existsSync(projectFile) && statSync(projectFile).size > 0, { what: `${projectFile} to be written` })
  journey.log(`PROJECT saved ${projectFile} (${statSync(projectFile).size} bytes)`)
  ctx.data.projectFile = projectFile

  await journey.close()
  page = await journey.launch(profileDir)
  await answerMachineChoice(journey)
  // Open asks Save / Discard / Cancel (WO-2704); its Save would open a Save
  // dialog, so openProjectFile answers Discard before any other confirmation.
  await openProjectFile(journey, projectFile)
  const confirm = page.getByTestId('confirm-dialog-confirm')
  if (await confirm.isVisible({ timeout: 2_000 }).catch(() => false)) {
    journey.log(`CONFIRM ${await page.getByTestId('confirm-dialog').innerText()}`)
    await confirm.click()
  }
  await page.getByTestId('project-open-indicator').waitFor({ state: 'detached', timeout: 300_000 }).catch(() => {})
  await page.waitForTimeout(2_000)
  await answerMachineChoice(journey)
  const reopened = await projectFacts(page)
  journey.log(`PROJECT reopened ${JSON.stringify(reopened)}`)
  const stale = reopened.operations.filter((o) => o.state !== 'ready')
  if (stale.length) journey.note(`After reopening, ${stale.length} operation(s) were not ready (${stale.map((o) => `${o.name}: ${o.state}`).join(', ')}); pressed Generate all.`)
  const regenerated = await bringAllReady(journey, before.operations.length)
  const unsupported = regenerated.filter((o) => o.state === 'unsupported')
  if (unsupported.length) {
    journey.note(`After reopening, Generate all left ${unsupported.map((o) => `${o.name} "unsupported" (${o.message})`).join('; ')}; opened the Design tab on the part, and brought the operations ready again.`)
    await revisitModel(journey)
    await bringAllReady(journey, before.operations.length)
  }
  const after = await projectFacts(page)
  journey.log(`PROJECT after regenerate ${JSON.stringify(after)}`)
  const postedAfter = await postToFile(journey, filesDir, 'after-reopen-')

  const names = (facts) => facts.operations.map((o) => `${o.name}:${o.state}`).join(', ')
  const differences = []
  if (names(after) !== names(before)) differences.push(`operations before [${names(before)}] after [${names(after)}]`)
  if (after.setupRow !== before.setupRow) differences.push(`setup row "${before.setupRow}" vs "${after.setupRow}"`)
  if (after.legend !== before.legend) differences.push(`toolpath legend count ${before.legend} vs ${after.legend}`)
  // WO-2271: the program is compared byte for byte; the LCX1 provenance trailer
  // after it is not, because it stamps the post time (generatedAt), so two
  // posts of the same program never match. Its motion digest must still match.
  const a = programLines(postedBefore.bytes)
  const b = programLines(postedAfter.bytes)
  if (a.join('\n') !== b.join('\n')) {
    const at = a.findIndex((line, i) => line !== b[i])
    differences.push(`posted G-code ${postedBefore.bytes.length} bytes / ${postedBefore.lines} lines before, ${postedAfter.bytes.length} bytes / ${postedAfter.lines} lines after; first program difference at line ${at + 1}: "${a[at]}" vs "${b[at]}"`)
  }
  const trailerBefore = lcxTrailer(postedBefore.bytes)
  const trailerAfter = lcxTrailer(postedAfter.bytes)
  if (trailerBefore?.motionDigest !== trailerAfter?.motionDigest) {
    differences.push(`posted motion digest ${trailerBefore?.motionDigest} before, ${trailerAfter?.motionDigest} after`)
  }
  const drifted = (trailerBefore?.operations ?? []).filter((op, i) =>
    op.generationFingerprint !== trailerAfter?.operations?.[i]?.generationFingerprint).map((op) => op.name)
  if (drifted.length) journey.note(`Posted program identical; the trailer's generation fingerprint changed for ${drifted.join(', ')}.`)
  ctx.data.reopenDifferences = differences
  assert(!differences.length, `after save, close and reopen: ${differences.join('; ')}`)
  ctx.data.reopen = { operations: after.operations.length, gcodeBytes: postedAfter.bytes.length, gcodeLines: postedAfter.lines }
}
