// P2-34: how long the ray tracer's shader takes to compile on this computer's
// graphics card, and how many compiles one switch-on starts.
// node tools/capture/trace-compile-job.mjs [outDir] [--headed]
// Each variant runs in a fresh browser profile (no shader cache), and the app
// variant runs a second time in the same profile to show what the browser's
// shader cache saves on the next start.
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { withViteCaptureServer } from './lib/harness.mjs'

const argv = process.argv.slice(2)
const headed = argv.includes('--headed'); if (headed) argv.splice(argv.indexOf('--headed'), 1)
const out = path.resolve(argv[0] || 'tools/capture/out/trace-compile')
mkdirSync(out, { recursive: true })
const args = process.platform === 'win32'
  ? ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist']
  : ['--enable-gpu', '--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist']
const facts = {
  source: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  host: `${os.platform()} ${os.arch()} ${os.hostname()}`, headed, args, runs: [],
}
const runs = [
  { name: 'library-cold', variant: 'library', profile: 'a' },
  { name: 'app-cold', variant: 'app', profile: 'b' },
  { name: 'app-warm (same profile, second start)', variant: 'app', profile: 'b' },
  { name: 'app-no-mis-cold', variant: 'app', mis: false, profile: 'c' },
]
await withViteCaptureServer({ port: 5233, warm: false, watch: false, timeoutMs: 300000 }, async ({ baseUrl }) => {
  const profiles = {}
  try {
    for (const run of runs) {
      profiles[run.profile] ??= mkdtempSync(path.join(os.tmpdir(), 'p2-34-'))
      const context = await chromium.launchPersistentContext(profiles[run.profile], {
        headless: !headed, args, executablePath: process.env.PW_CHROMIUM || undefined,
        viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1,
      })
      facts.browser ??= context.browser()?.version()
      try {
        const page = context.pages()[0] ?? await context.newPage()
        page.setDefaultTimeout(400000)
        const errors = []
        page.on('pageerror', e => errors.push(String(e.stack || e)))
        await page.goto(new URL('tools/capture/lib/trace-compile.html', baseUrl).href)
        await page.waitForFunction(() => window.__traceCompileReady === true)
        const result = await page.evaluate(o => window.__traceCompileProbe(o), { variant: run.variant, mis: run.mis })
        const row = { name: run.name, ...result, errors }
        facts.runs.push(row)
        console.log(`${run.name}: compiles started ${row.compilesStarted}, compile done ${(row.compileDoneMs / 1000).toFixed(1)} s, first sample done ${(row.firstSampleDoneMs / 1000).toFixed(1)} s, longest frame gap ${row.longestFrameGapMs.toFixed(0)} ms, longest sample call ${row.longestSampleCallMs.toFixed(0)} ms${row.timedOut ? ' (TIMED OUT)' : ''}`)
      } catch (e) {
        facts.runs.push({ name: run.name, failure: String(e.stack || e) }); console.error(run.name, e); process.exitCode = 1
      } finally { await context.close() }
    }
  } finally {
    for (const dir of Object.values(profiles)) { try { rmSync(dir, { recursive: true, force: true }) } catch {} }
    writeFileSync(path.join(out, 'facts.json'), JSON.stringify(facts, null, 2) + '\n')
  }
})
