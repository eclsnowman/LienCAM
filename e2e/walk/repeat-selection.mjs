#!/usr/bin/env node
// P1-90 proof (the owner 11-22: "hover highlighting should work period ... not intermittently"): builds
// the walk's plate, then hovers and clicks an edge, a face and a body row N times each in Design with
// no tool open, first at the end of the history and then rolled back one step. Every try is a
// check; the first try of each kind keeps a picture. Writes repeat.json and prints the tally.
//   node e2e/walk/repeat-selection.mjs --out <dir> [--n 20]
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { withViteCaptureServer } from '../../tools/capture/lib/provenance.mjs'
import { answerMachineChoice, startEmptyIfOffered } from '../lib/app.mjs'
import { modelPart, sketchPart } from '../steps/design-steps.mjs'
import { closeMassCard, hover, litPixels } from './checks.mjs'
import { WebJourney } from './web-journey.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const argv = process.argv.slice(2)
const out = path.resolve(argv[argv.indexOf('--out') + 1])
const n = argv.includes('--n') ? Number(argv[argv.indexOf('--n') + 1]) : 20
const EDGE = [700, 547]
const TOP_FACE = [620, 500]
const EMPTY = [1250, 800]

const title = async (page) => (await page.getByTestId('ui2-model-card-properties').innerText().catch(() => '')).split('\n')[0]?.trim() ?? ''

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
    for (const history of ['end', 'rolled-back']) {
      if (history === 'rolled-back') {
        await page.getByTestId('model-history-step-prev').click()
        await page.waitForTimeout(2_500)
      }
      for (let i = 0; i < n; i++) {
        const shot = async (name) => { if (i === 0) await page.screenshot({ path: path.join(out, `${history}-${name}.png`) }) }
        await page.keyboard.press('Escape')
        await page.mouse.click(...EMPTY)
        await page.waitForTimeout(300)
        await hover(page, EDGE, 500)
        const edgeLit = await litPixels(page, ...EDGE, 8)
        await shot('hover-edge')
        await page.mouse.click(...EDGE)
        await page.waitForTimeout(500)
        const edgeTitle = await title(page)
        await shot('click-edge')
        await page.mouse.click(...EMPTY)
        await hover(page, TOP_FACE, 500)
        const faceLit = await litPixels(page, ...TOP_FACE, 14)
        await shot('hover-face')
        await page.mouse.click(...TOP_FACE)
        await page.waitForTimeout(500)
        const faceTitle = await title(page)
        await shot('click-face')
        await page.mouse.click(...EMPTY)
        await page.waitForTimeout(300)
        const row = page.locator('[data-testid^="model-body-"]').first()
        const bodyName = (await row.innerText()).trim()
        await row.click()
        await page.waitForTimeout(500)
        const bodyTitle = await title(page)
        await shot('click-body-row')
        tries.push(
          { history, i, what: 'hover edge', pass: edgeLit >= 6, saw: `${edgeLit} lit px` },
          { history, i, what: 'click edge', pass: /edge/i.test(edgeTitle), saw: edgeTitle },
          { history, i, what: 'hover face', pass: faceLit >= 20, saw: `${faceLit} lit px` },
          { history, i, what: 'click face', pass: /face/i.test(faceTitle), saw: faceTitle },
          { history, i, what: 'click body row', pass: bodyTitle.includes(bodyName), saw: bodyTitle },
        )
      }
    }
  } finally {
    await journey.close()
  }
  return tries
}

const tries = await withViteCaptureServer({ port: 5393, repoRoot, timeoutMs: 240_000 }, ({ baseUrl }) => run(baseUrl))
writeFileSync(path.join(out, 'repeat.json'), `${JSON.stringify(tries, null, 1)}\n`)
const tally = {}
for (const t of tries) { const k = `${t.history} / ${t.what}`; tally[k] ??= { pass: 0, of: 0, fails: [] }; tally[k].of++; if (t.pass) tally[k].pass++; else tally[k].fails.push(t.saw) }
for (const [k, v] of Object.entries(tally)) console.log(`${k}: ${v.pass} of ${v.of}${v.fails.length ? `  FAIL saw: ${[...new Set(v.fails)].join(' | ')}` : ''}`)
process.exitCode = tries.every(t => t.pass) ? 0 : 1
