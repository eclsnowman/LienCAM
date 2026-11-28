#!/usr/bin/env node
// P1-91 proof (the owner 11-22 18:20Z: "select the edges, then click the fillet tool and it
// automatically presumes ... and pre-fills. You could always escape or cancel those selections"):
// builds the walk's plate, then in Design with no tool open selects first and opens the tool, N times
// each: two top edges (Shift adds the second) then Fillet; one edge then Chamfer; a face then Chamfer
// (the wrong kind: left out, one line says why); the top face then Shell and Push/pull; the front face
// then Draft. After each, Escape must close the tool with nothing left selected. The first try of each
// keeps a picture. Writes preselect.json and prints the tally.
//   node e2e/walk/preselect-tool.mjs --out <dir> [--n 3]
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { withViteCaptureServer } from '../../tools/capture/lib/provenance.mjs'
import { answerMachineChoice, startEmptyIfOffered } from '../lib/app.mjs'
import { modelPart, sketchPart } from '../steps/design-steps.mjs'
import { closeMassCard, litPixels, screenText } from './checks.mjs'
import { WebJourney } from './web-journey.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const argv = process.argv.slice(2)
const out = path.resolve(argv[argv.indexOf('--out') + 1])
const n = argv.includes('--n') ? Number(argv[argv.indexOf('--n') + 1]) : 3
// the plate in the fixed 1680x979 Design view (repeat-selection.mjs uses the same points)
const EDGE_FRONT = [700, 547]
const EDGE_RIGHT = [1004, 581]
const TOP_FACE = [620, 500]
const FRONT_FACE = [700, 585]
const EMPTY = [1250, 800]

const title = async (page) => (await page.getByTestId('ui2-model-card-properties').innerText().catch(() => '')).split('\n')[0]?.trim() ?? ''
const textOf = async (page, testId) => (await page.getByTestId(testId).first().innerText({ timeout: 5_000 }).catch(() => '')).replace(/\s+/g, ' ').trim()
const shown = async (page, testId) => page.getByTestId(testId).first().isVisible().catch(() => false)

/** Open a Modify tool: its ribbon button, or the Modify group's menu for the ones kept there. */
async function openTool(page, name) {
  const button = page.getByTestId('ui2-group-model-modify').getByRole('button', { name, exact: true }).first()
  if (await button.isVisible().catch(() => false)) await button.click()
  else {
    await page.getByTestId('ui2-group-model-modify').getByRole('button').last().click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  await page.waitForTimeout(1_200)
}

async function run(baseUrl) {
  const journey = new WebJourney({ baseUrl, outDir: out })
  const tries = []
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

    const cases = [
      {
        name: 'fillet-two-edges', tool: 'Fillet',
        select: async () => { await page.mouse.click(...EDGE_FRONT); await page.waitForTimeout(400); await page.keyboard.down('Shift'); await page.mouse.click(...EDGE_RIGHT); await page.keyboard.up('Shift') },
        selectedTitle: /2 edges/i,
        check: async () => { const t = await textOf(page, 'fillet-edge-count'); return { pass: /2 edges/i.test(t), saw: t } },
        closedWhen: 'fillet-radius',
      },
      {
        name: 'chamfer-one-edge', tool: 'Chamfer',
        select: async () => { await page.mouse.click(...EDGE_FRONT) },
        selectedTitle: /^edge$/i,
        check: async () => { const t = await textOf(page, 'chamfer-edge-count'); return { pass: /1 edge\b/i.test(t), saw: t } },
        closedWhen: 'chamfer-distance',
      },
      {
        name: 'chamfer-face-wrong-kind', tool: 'Chamfer',
        select: async () => { await page.mouse.click(...TOP_FACE) },
        selectedTitle: /^face$/i,
        check: async () => {
          const t = await textOf(page, 'chamfer-edge-count')
          const said = /Chamfer takes edges, not faces\./.test(await screenText(page))
          return { pass: /0 edges/i.test(t) && said, saw: `${t}; reason on screen: ${said ? 'yes' : 'no'}` }
        },
        closedWhen: 'chamfer-distance',
      },
      {
        name: 'shell-top-face', tool: 'Shell',
        select: async () => { await page.mouse.click(...TOP_FACE) },
        selectedTitle: /^face$/i,
        check: async () => { const t = await textOf(page, 'shell-face-count'); return { pass: /1 face to open/i.test(t), saw: t } },
        closedWhen: 'shell-face-count',
      },
      {
        name: 'pushpull-top-face', tool: 'Push / pull',
        select: async () => { await page.mouse.click(...TOP_FACE) },
        selectedTitle: /^face$/i,
        check: async () => { const on = await shown(page, 'pushpull-delta-entry'); return { pass: on, saw: on ? 'distance entry open on the face' : 'no distance entry' } },
        closedWhen: 'pushpull-delta-entry',
      },
      {
        name: 'draft-front-face', tool: 'Draft',
        select: async () => { await page.mouse.click(...FRONT_FACE) },
        selectedTitle: /^face$/i,
        check: async () => { const t = await textOf(page, 'draft-neutral-face-role'); return { pass: /neutral face.*confirm/i.test(t), saw: t } },
        closedWhen: 'draft-command-card',
      },
    ]

    for (const c of cases) {
      for (let i = 0; i < n; i++) {
        const shot = async (name) => { if (i === 0) await page.screenshot({ path: path.join(out, `${c.name}-${name}.png`) }) }
        await page.keyboard.press('Escape')
        await page.mouse.click(...EMPTY)
        await page.waitForTimeout(400)
        await c.select()
        await page.waitForTimeout(600)
        const selTitle = await title(page)
        await shot('1-selected')
        await openTool(page, c.tool)
        const got = await c.check()
        await shot('2-tool-open')
        await page.mouse.move(...EMPTY)
        await page.keyboard.press('Escape')
        await page.waitForTimeout(800)
        const closed = !(await shown(page, c.closedWhen))
        const left = await litPixels(page, ...(c.name.includes('edge') ? EDGE_FRONT : TOP_FACE), 10)
        const after = await title(page)
        await shot('3-after-escape')
        tries.push(
          { case: c.name, i, what: 'selected first', pass: c.selectedTitle.test(selTitle), saw: selTitle },
          { case: c.name, i, what: `${c.tool} pre-filled`, pass: got.pass, saw: got.saw },
          { case: c.name, i, what: 'Escape closes it, nothing selected', pass: closed && left < 6 && !/edge|face/i.test(after), saw: `${closed ? 'closed' : 'still open'}, ${left} lit px, card "${after}"` },
        )
      }
    }
  } finally {
    await journey.close()
  }
  return tries
}

const tries = await withViteCaptureServer({ port: 5395, repoRoot, timeoutMs: 240_000 }, ({ baseUrl }) => run(baseUrl))
writeFileSync(path.join(out, 'preselect.json'), `${JSON.stringify(tries, null, 1)}\n`)
const tally = {}
for (const t of tries) { const k = `${t.case} / ${t.what}`; tally[k] ??= { pass: 0, of: 0, fails: [] }; tally[k].of++; if (t.pass) tally[k].pass++; else tally[k].fails.push(t.saw) }
for (const [k, v] of Object.entries(tally)) console.log(`${k}: ${v.pass} of ${v.of}${v.fails.length ? `  FAIL saw: ${[...new Set(v.fails)].join(' | ')}` : ''}`)
process.exitCode = tries.every(t => t.pass) ? 0 : 1
