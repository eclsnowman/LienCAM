#!/usr/bin/env node
// Nightly functional walk (P4-52, RELEASE-READINESS R2). Drives the real app
// through the owner's core workflows with no Claude run, compares each check with
// the baseline of what good means (baseline.json) and with last night, and
// writes a short morning list.
//
//   node e2e/walk/functional-walk.mjs --out <dir> [--last <last night's dir>] [--url <running app>] [--post]
//
// Without --url it serves this checkout with Vite. --post sends the morning list
// to Mission Control as a note (dev box only). Exit 0 = no new break tonight.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { withViteCaptureServer } from '../../tools/capture/lib/provenance.mjs'
import { answerMachineChoice, startEmptyIfOffered } from '../lib/app.mjs'
import { modelPart, sketchPart } from '../steps/design-steps.mjs'
import { Checks } from './checks.mjs'
import { compareWalk, morningText } from './compare.mjs'
import { WebJourney } from './web-journey.mjs'
import { sketchOnFace } from './workflows/sketch-on-face.mjs'
import { selectionHighlight } from './workflows/selection-highlight.mjs'
import { hoverCensus } from './workflows/hover-census.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../..')

function args(argv) {
  const o = { out: '', last: '', url: '', post: false, port: 5392 }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--out') o.out = path.resolve(argv[++i])
    else if (a === '--last') o.last = path.resolve(argv[++i])
    else if (a === '--url') o.url = argv[++i]
    else if (a === '--port') o.port = Number(argv[++i])
    else if (a === '--post') o.post = true
    else throw new Error(`unknown option ${a}`)
  }
  if (!o.out) throw new Error('usage: node e2e/walk/functional-walk.mjs --out <dir> [--last <dir>] [--url <url>] [--post]')
  return o
}

async function walk(baseUrl, outDir) {
  const journey = new WebJourney({ baseUrl, outDir })
  const checks = new Checks(journey)
  try {
    await journey.launch()
    await startEmptyIfOffered(journey, { timeout: 15_000 })
    await answerMachineChoice(journey)
    const built = await journey.step(1, 'build the plate', async () => {
      await sketchPart(journey)
      await modelPart(journey)
      await journey.page.getByTestId('ui2-tab-design').click()
      await journey.page.waitForTimeout(2_000)
    })
    await checks.record('walk/build-plate', built.status === 'PASS', built.reason || 'plate built, volume right')
    if (built.status === 'PASS') {
      await journey.step(2, 'sketch on a face', () => sketchOnFace(journey, checks))
      await journey.step(3, 'selection highlight', () => selectionHighlight(journey, checks))
      await journey.step(4, 'hover in every pick mode', () => hoverCensus(journey, checks))
    }
  } finally {
    journey.finish({ checks: checks.list })
    await journey.close()
  }
  return { steps: journey.steps, checks: checks.list }
}

const o = args(process.argv.slice(2))
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim()
const startedAt = new Date().toISOString()
const run = o.url ? await walk(o.url, o.out)
  : await withViteCaptureServer({ port: o.port, repoRoot, timeoutMs: 240_000 }, ({ baseUrl }) => walk(baseUrl, o.out))

const baseline = JSON.parse(readFileSync(path.join(here, 'baseline.json'), 'utf8'))
const lastFile = o.last ? path.join(o.last, 'walk.json') : ''
const last = lastFile && existsSync(lastFile) ? JSON.parse(readFileSync(lastFile, 'utf8')) : null
// A step that threw before its checks ran shows as a FAIL of the step, never as silence.
for (const step of run.steps.filter((s) => s.status === 'FAIL' && s.n > 1)) {
  run.checks.push({ id: `walk/step-${step.n}`, status: 'FAIL', saw: `${step.name} stopped: ${step.reason}`, png: null })
}
const result = compareWalk(baseline, run.checks, last?.checks ?? null)
const text = morningText(result, { commit, lastCommit: last?.commit ?? '', date: startedAt.slice(0, 10) })
writeFileSync(path.join(o.out, 'walk.json'), `${JSON.stringify({ commit, startedAt, finishedAt: new Date().toISOString(), checks: run.checks, result }, null, 2)}\n`)
writeFileSync(path.join(o.out, 'morning.txt'), text)
process.stdout.write(`\n${text}`)
if (o.post) {
  execFileSync(process.execPath, [path.join(repoRoot, 'tools/mc/note.mjs'), '--from', 'functional-walk', '--file', path.join(o.out, 'morning.txt')], { stdio: 'inherit' })
}
process.exitCode = result.newlyBroken.length || result.noIntent.length ? 1 : 0
