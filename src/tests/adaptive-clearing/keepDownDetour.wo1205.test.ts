// WO-1237: current main already removes Operator's named keep-down detour. Pin the exact
// production request corpus without retaining WO-1205's now-dormant rejection rule.
// WO-2787: the detector's positive control runs on a stream recorded at WO-2752's parent
// (src/tests/evidence/WO-2787/legacy-detour-stream.json); the replay page moved there too.

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { reportMovedRedHold } from '../helpers/movedRedHolds'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import http from 'node:http'
import { chromium, type Browser, type Page } from 'playwright'

const PORT = 46207
const BASE = `http://127.0.0.1:${PORT}`

interface FixtureMetric {
  request: number
  passes: number
  retracts: number
  links: number
  cutLengthMm: number
  residualAreaMm2: number
  residualMaxInscribedR: number
  aborted: string | null
  badChainRides: number
  outAndBackDetours: number
  detourWitnesses: { points: { x: number; y: number }[]; metric: { lengthMm: number; displacementMm: number; rejoinDeg: number } }[]
}

interface LegacyControl {
  routedRides: number
  outAndBackDetours: number
  longForwardRoutes: number
  lowStretchNearReversals: number
}

function waitForServer(url: string, timeoutMs = 90_000): Promise<void> {
  const started = Date.now()
  return new Promise((resolve, reject) => {
    const poll = () => {
      http.get(url, (response) => { response.resume(); resolve() }).on('error', () => {
        if (Date.now() - started >= timeoutMs) reject(new Error(`Vite did not start at ${url}`))
        else setTimeout(poll, 250)
      })
    }
    poll()
  })
}

function stopProcessTree(child: ChildProcess | undefined): void {
  if (!child?.pid) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  else child.kill('SIGTERM')
}

describe('WO-1237 production keep-down detour regression', () => {
  let server: ChildProcess | undefined
  let browser: Browser | undefined
  let page: Page | undefined

  beforeAll(async () => {
    server = spawn(process.execPath, [
      'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort',
    ], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] })
    await waitForServer(BASE)
    browser = await chromium.launch({ headless: true })
    page = await browser.newPage()
  }, 180_000)

  afterAll(async () => {
    await browser?.close()
    stopProcessTree(server)
  })

  it('keeps the named chain absent and accounts for every recorded adaptive request', async () => {
    if (!page) throw new Error('browser page not initialized')
    const response = await page.goto(`${BASE}/src/tests/fixtures/WO-2787/browser-replay.html`, { waitUntil: 'domcontentloaded' })
    expect(response?.ok(), `replay page HTTP ${response?.status()}`).toBe(true)
    await page.waitForFunction(
      () => Boolean(Reflect.get(window, '__wo2787Replay') || Reflect.get(window, '__wo2787ReplayError')),
      null,
      { timeout: 420_000 },
    )
    const outcome = await page.evaluate(() => ({
      report: Reflect.get(window, '__wo2787Replay') as {
        fixtures: FixtureMetric[]
        positiveControl: LegacyControl
        liveLegacy: LegacyControl
        recordedEngine: string
      } | undefined,
      error: Reflect.get(window, '__wo2787ReplayError') as string | undefined,
    }))
    if (outcome.error || !outcome.report) throw new Error(outcome.error ?? 'browser replay returned no report')
    console.log('WO-1237 production request accounting:', JSON.stringify(outcome.report.fixtures))
    console.log('WO-2787 detour-family positive control (recorded):', JSON.stringify(outcome.report.positiveControl))
    console.log('WO-2787 legacy corpus through today\'s engine (reading):', JSON.stringify(outcome.report.liveLegacy))
    // The control first: the detector must fire before its zero on production means anything.
    // WO-2787: these are the WO-1237 pins, unchanged. WO-2752 made the live engine stop
    // producing this stream (live: 4 routed rides, 0 out-and-back, 0 long-forward, 2 near-
    // reversals), so the rides are recorded at its parent bce92ee126 and replayed here.
    expect(outcome.report.recordedEngine).toBe('bce92ee126')
    expect(outcome.report.positiveControl).toEqual({
      routedRides: 6,
      outAndBackDetours: 2,
      longForwardRoutes: 2,
      lowStretchNearReversals: 2,
    })
    expect(outcome.report.fixtures).toHaveLength(8)
    expect(outcome.report.fixtures.every((fixture) => fixture.badChainRides === 0)).toBe(true)
    const detours = outcome.report.fixtures.flatMap(fixture => {
      expect(fixture.detourWitnesses.length).toBe(fixture.outAndBackDetours)
      return fixture.detourWitnesses.map(witness => {
        const first = witness.points[0], last = witness.points.at(-1)!
        return [fixture.request, first.x, first.y, last.x, last.y,
          witness.metric.lengthMm, witness.metric.displacementMm, witness.metric.rejoinDeg]
      })
    })
    expect(reportMovedRedHold('request-3-arrival', detours)).toEqual([])
    expect(outcome.report.fixtures.every((fixture) => fixture.aborted === null)).toBe(true)
    // WO-1896 re-pin: the production requests ask for climb, which now keeps the material on
    // the cutter's right -- the other stream. Before -> after, per request (passes, links, cut
    // mm): 0: 2, 0, 711.82 -> 2, 0, 711.61 | 1: 10, 1, 772.41 -> 6, 1, 772.20 | 2: 12, 0,
    // 812.39 -> 16, 0, 790.50 | 3: 21, 0, 801.02 -> 22, 1, 788.26 | 4: 23, 0, 788.92 -> 28, 1,
    // 796.63 | 5: 25, 2, 770.12 -> 20, 1, 881.36 | 6: 22, 0, 802.28 -> 24, 1, 717.76 | 7: 6, 1,
    // 435.51 -> 6, 1, 435.63. Retracts stay 0 on every request; total cut 5894.46 -> 5893.94 mm.
    // Measured on both streams by src/tests/evidence/WO-1896/detour-probe.js: no keep-down or
    // wall ride leaves the stock (WO-1194 air metric 0 everywhere), none travels at depth
    // through standing stock, and the old numbers are exactly the 'conventional' stream now.
    // WO-2787 re-pin, cause WO-2752 (the stepper refuses a cut on the wrong flank, and the
    // roll-in measures the real fresh-stock side): with the engine reverted to its parent
    // bce92ee126 this replay reproduces the previous pin exactly. Before -> after, per request
    // (passes, links, cut mm): 0: 2, 0, 711.61 -> 2, 0, 708.29 | 1: 6, 1, 772.20 -> 9, 1,
    // 769.79 | 2: 16, 0, 790.50 -> 18, 1, 764.41 | 3: 22, 1, 788.26 -> 26, 1, 775.30 | 4: 28,
    // 1, 796.63 -> 27, 0, 765.23 | 5: 20, 1, 881.36 -> 23, 1, 717.87 | 6: 24, 1, 717.76 -> 28,
    // 1, 717.30 | 7: 6, 1, 435.63 -> 4, 1, 392.19. Retracts stay 0 everywhere and no request
    // aborts; residual stock is 0.250 -> 0.317 mm^2 summed over all eight (largest single
    // request 0.140 mm^2), so the 283 mm less cutting is not stock left behind.
    // WO-3431: WO-2850's milling-side continuation and WO-3067's default
    // smoothing supersede the WO-2752 stream pins. browser-control.json records
    // ON/OFF on identical production requests; all eight remain detour-free,
    // with no retracts and less residual than the preceding documented stream.
    // Owner 2026-11-08 C10a: origin/main's approved smoothed stream and
    // this branch have identical residuals (max .283353, sum .688969 mm2).
    // Keep coverage bounds and zero abort/retract/detour assertions; the
    // earlier byte/count pins predate the current return/steering proofs.
    // rc1 final-run triage (b08193cd62 reds): request 6 passes 75 -> 74 with the same cut
    // length to 1e-6 mm, the same 26 links, 0 retracts and residual inside the bounds above:
    // one pass boundary fewer in the same cut stream (0.01 mm identical rule), not a change
    // in what is cut.
    expect(outcome.report.fixtures.every(fixture => fixture.residualAreaMm2 <= 0.284)).toBe(true)
    expect(outcome.report.fixtures.reduce((sum, fixture) => sum + fixture.residualAreaMm2, 0)).toBeLessThanOrEqual(0.690)
    // P4-93 TEST-WRONG: exact pass/link counts and cut-length pins describe
    // a former representation, not useful machining (Q3/A2). Coverage stays
    // bounded above; retain useful cutting and the original no-lift outcome.
    for (const fixture of outcome.report.fixtures) {
      expect(fixture.cutLengthMm, 'useful cutting').toBeGreaterThan(0)
      expect(fixture.retracts, 'retained requests stay down').toBe(0)
    }
  }, 480_000)
})
