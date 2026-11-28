import { fixturePath, runEvidencePath } from '../lib/evidence-paths.mjs'
// WO-3 "no visible change" proof: the production build, the owner's screen (1680x979 at DPR 1), the
// fixture plate example, then Setup, Toolpath (the Operations list) and Control. Run once on the base
// commit and once on the change, each under its own label (SKIP_BUILD=1 reuses the last build).
//   node tools/capture/wo3-no-visible-change.mjs <label>
import { chromium } from 'playwright'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { closeHomeWindow } from './lib/harness.mjs'
import { openProjectFile } from '../examples/lib/drive.mjs'

const OUT = runEvidencePath('.test-scratch/src/tests/evidence/WO-3/no-visible-change')
const TABS = ['setup', 'toolpath', 'control']
const PROJECT = path.resolve('examples/01-fixture-plate/fixture-plate.camproject')

// The view cube settles into one of two byte states run to run (about 180 px of its edge antialiasing,
// at most 2/255, the same on the base commit), so a proof is: every AFTER shot is byte-identical to
// some BEFORE shot. Hashes come from each label's .json, so only a few PNGs need keeping.
//   COMPARE='before-1,before-2,before-3|after-1,after-2,after-3'
if (process.env.COMPARE) {
  const [before, after] = process.env.COMPARE.split('|').map(group => group.split(','))
  const hash = (label, tab) => JSON.parse(readFileSync(fixturePath(`${OUT}/${label}.json`), 'utf8'))[tab].sha256
  let same = true
  for (const tab of TABS) {
    const seen = new Set(before.map(label => hash(label, tab)))
    const missing = after.filter(label => !seen.has(hash(label, tab)))
    console.log(`${tab}: before states ${[...seen].map(h => h.slice(0, 12)).join(' ')}; after ${after.map(label => hash(label, tab).slice(0, 12)).join(' ')} -> ${missing.length ? 'DIFFERENT: ' + missing.join(',') : 'every after shot byte-identical to a before shot'}`)
    same &&= missing.length === 0
  }
  process.exit(same ? 0 : 1)
}

const label = process.argv[2]
if (!label) throw new Error('Pass a label (before / after)')
mkdirSync(runEvidencePath(OUT), { recursive: true })
const vite = path.join(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js')
const config = 'tools/bench/vite.bench.config.mts'
if (process.env.SKIP_BUILD !== '1') execFileSync(process.execPath, ['--max-old-space-size=8192', vite, 'build', '--config', config, '--logLevel', 'warn'], { stdio: 'inherit' })
const port = 5231
const server = spawn(process.execPath, [vite, 'preview', '--config', config, '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { stdio: 'ignore' })
const baseUrl = `http://127.0.0.1:${port}/`
try {
  for (let i = 0; ; i++) {
    try { if ((await fetch(baseUrl)).ok) break } catch { /* not yet */ }
    if (i > 600) throw new Error('vite preview did not start')
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  // Chrome repaints only the changed part of a tile by default, so an edge pixel next to an svg the
  // page rewrote keeps the antialiasing of whichever repaint touched it last (up to 45/255 with the
  // same DOM and the same box for every element). Whole-tile repaint makes a shot depend on the page,
  // not on how often it was repainted on the way.
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined, args: ['--disable-partial-raster'] })
  const context = await browser.newContext({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' })
  await page.getByTestId('ui2-new-project').waitFor()
  await closeHomeWindow(page)
  await openProjectFile(page, PROJECT)
  await page.waitForFunction(() => document.querySelectorAll('[data-testid^="browser-row-"]').length > 0)
  const facts = {}
  for (const tab of TABS) {
    await page.getByTestId(`ui2-tab-${tab}`).click()
    await page.mouse.move(1679, 978)
    await page.waitForTimeout(3000)
    facts[tab] = await page.evaluate(() => ({ innerWidth, innerHeight, dpr: devicePixelRatio,
      workspace: document.querySelector('.ui2-shell')?.getAttribute('data-workspace'),
      rows: document.querySelectorAll('.kit-browserrow').length }))
    // A frame still settling (the view cube redraws once its labels load) is not the picture:
    // shoot until two shots one second apart are byte-identical.
    const file = `${OUT}/${label}-${tab}.png`
    let last = null, shots = 0
    for (;;) {
      const png = await page.screenshot({ animations: 'disabled', caret: 'hide' })
      shots++
      if (last && png.equals(last)) { writeFileSync(runEvidencePath(file), png); break }
      if (shots > 15) throw new Error(`${tab} never settled`)
      last = png
      await page.waitForTimeout(1000)
    }
    facts[tab].shotsToSettle = shots
    facts[tab].sha256 = createHash('sha256').update(readFileSync(fixturePath(file))).digest('hex')
  }
  facts.commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  facts.productDiff = createHash('sha256').update(execFileSync('git', ['diff', 'HEAD', '--', 'src', ':(exclude)src/tests'])).digest('hex')
  writeFileSync(runEvidencePath(`${OUT}/${label}.json`), JSON.stringify(facts, null, 1))
  console.log(JSON.stringify(facts, null, 1))
  await browser.close()
} finally { server.kill() }
if (!existsSync(`${OUT}/${label}-control.png`)) process.exit(1)
