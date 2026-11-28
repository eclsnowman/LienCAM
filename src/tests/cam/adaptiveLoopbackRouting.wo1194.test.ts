// WO-1194: A KEEP-DOWN RIDE MAY NOT DETOUR OUTSIDE THE STOCK.
//
// Operator's file (Untitled_Project (40).camproject, "3D Rough 2") produced four role-'stepover'
// out-and-back legs whose apex stood 3.04 mm OUTSIDE the stock footprint, at cutting feed,
// over ground that has nothing to cut. On screen they read as triangles hanging off the part.
//
// WHY THIS TEST DRIVES A BROWSER. The 15 planner requests the application made while
// regenerating that operation are recorded in src/tests/evidence/WO-1194/browser-plans.json.
// Replayed under Node the engine produces almost no routed keep-down ride at all (measured on
// this branch and on main: 2 rides, max segment 6.337 mm, zero air excursion), so a Node
// replay is blind to this defect -- attempt 1's first regression was byte-identical on both
// sides for exactly that reason and was rightly blocked. In Chromium the same requests
// reproduce it exactly: request 6, tool centre at local (10.55, 48.81) = Operator's world
// y 28.813, 3.04 mm into the air, with the 26.971 mm segment the work order measured.
//
// MUTATION CHECK against `git show main:...engine/processFeature.ts`: on main
// `maxRideAirBeyondEndpointsMm` is 3.0396664505004907 and `airRejections` is 0, so the first
// three expectations below all fail there. `keepDownRides` is 12 on BOTH sides -- the fix must
// route around inside the stock, not concede the rides to retracts (attempt 1 conceded them
// and regressed ten tests in src/tests/adaptive-clearing/).

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import http from 'node:http'
import { chromium, type Browser, type Page } from 'playwright'
import { exteriorAirDepth, routeAirExcursion } from '../../lib/cam/adaptiveClearing2d/engine/processFeature'
import type { Loops, Pt } from '../../lib/cam/adaptiveClearing2d/engine/clipperEngine'

const PORT = 46195
const BASE = `http://127.0.0.1:${PORT}`

interface BrowserReplayReport {
  requests: number
  keepDownRides: number
  maxRideAirDepthMm: number
  maxRideAirBeyondEndpointsMm: number
  maxRideSegmentMm: number
  worstAt: { request: number; x: number; y: number; depth: number } | null
  airRejections: number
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

describe('WO-1194 routed keep-down stays on the stock', () => {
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

  it('replays the recorded planner requests in Chromium: no keep-down ride leaves the stock', async () => {
    if (!page) throw new Error('browser page not initialized')
    await page.goto(`${BASE}/src/tests/fixtures/WO-1194/browser-replay.html`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(
      () => Boolean(Reflect.get(window, '__wo1194Replay') || Reflect.get(window, '__wo1194ReplayError')),
      null, { timeout: 300_000 })
    const outcome = await page.evaluate(() => ({
      report: Reflect.get(window, '__wo1194Replay') as BrowserReplayReport | undefined,
      error: Reflect.get(window, '__wo1194ReplayError') as string | undefined,
    }))
    if (outcome.error || !outcome.report) throw new Error(outcome.error ?? 'browser replay returned no report')
    const report = outcome.report
    if (process.env.WO1194_EVIDENCE_DIR) writeFileSync(`${process.env.WO1194_EVIDENCE_DIR}/loopback-on.json`, JSON.stringify(report))
    console.log('WO-1194 browser replay:', JSON.stringify({ ...report, perRequest: undefined }))

    expect(report.requests).toBe(15)
    // THE DEFECT. main: 3.0396664505004907 mm of air beyond what the ride's own endpoints stand out.
    expect(report.maxRideAirBeyondEndpointsMm).toBeLessThanOrEqual(1e-9)
    expect(report.worstAt).toBeNull()
    // WO-3471 changes proposed returns and their costs. Rejected proposals
    // may reach the air gate with smoothing on too; the emitted rides, checked
    // above, must remain on stock. Keep the integrated OFF control below.
    // Historical ride counts (WO-1896, WO-2752 and WO-3431) follow the
    // planner's chosen route, not a fixed machining guarantee. WO-3471
    // reprices those returns. Keep the replay nonvacuous and the zero-air
    // assertions strict, rather than pinning the old 23-ride choice.
    expect(report.keepDownRides).toBeGreaterThan(0)

    // Same production route, with only the documented smoothing switch OFF in
    // browser memory. Preserve the gate-firing control without demanding that
    // today's smoother deliberately propose an unsafe route.
    await page.route('**/src/kernel/ops/adaptive/policy.ts*', async route => {
      const response = await route.fetch()
      const source = await response.text()
      const body = source.replace('steeringSmoothing: true', 'steeringSmoothing: false')
      expect(body, 'OFF control must change exactly the smoothing default').not.toBe(source)
      await route.fulfill({ response, body })
    })
    try {
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => Boolean(Reflect.get(window, '__wo1194Replay') || Reflect.get(window, '__wo1194ReplayError')),
        null, { timeout: 300_000 })
      const control = await page.evaluate(() => ({
        report: Reflect.get(window, '__wo1194Replay') as BrowserReplayReport | undefined,
        error: Reflect.get(window, '__wo1194ReplayError') as string | undefined,
      }))
      expect(control.error).toBeUndefined()
      expect(control.report).toBeDefined()
      if (process.env.WO1194_EVIDENCE_DIR) writeFileSync(`${process.env.WO1194_EVIDENCE_DIR}/loopback-off.json`, JSON.stringify(control.report))
      expect(control.report!.airRejections).toBeGreaterThan(0)
      expect(control.report!.maxRideAirBeyondEndpointsMm).toBeLessThanOrEqual(1e-9)
      expect(control.report!.worstAt).toBeNull()
      expect(control.report!.keepDownRides).toBeGreaterThan(0)
    } finally {
      await page.unroute('**/src/kernel/ops/adaptive/policy.ts*')
    }
  }, 420_000)

  it('refuses an out-and-back apex into air, and passes a long ride that stays on stock', () => {
    // The exterior air the 3D rougher hands the engine: a big box with the stock punched out.
    // Stock is the 50 mm square centred on the origin, as in Operator's file.
    const seed: Loops = [
      [{ x: -45, y: -45 }, { x: 45, y: -45 }, { x: 45, y: 45 }, { x: -45, y: 45 }],
      [{ x: -25, y: -25 }, { x: -25, y: 25 }, { x: 25, y: 25 }, { x: 25, y: -25 }],
    ]
    const airDepth = exteriorAirDepth(seed)
    const toolRadius = 4.76
    const tol = Math.max(0.0125 * 4, toolRadius * 0.05) // the engine's own wallTol

    expect(airDepth({ x: 0, y: 0 })).toBe(0)
    expect(airDepth({ x: 0, y: 24 })).toBe(0)
    expect(airDepth({ x: 0, y: 28.813 })).toBeCloseTo(3.813, 6)

    // The triangle: two legs out to an apex 3.81 mm past the stock edge and back. REFUSED.
    const triangle: Pt[] = [
      { x: -19.88, y: 25 }, { x: -9.45, y: 28.813 }, { x: 0.99, y: 25 },
    ]
    const hit = routeAirExcursion(triangle, airDepth, toolRadius, tol)
    expect(hit).not.toBeNull()
    expect(hit?.depth).toBeCloseTo(3.813, 3)

    // A LONG ride that stays on the stock is a GOOD outcome and must survive, however long its
    // legs are -- this is the B8 island route-around the work order requires to keep working.
    const onStock: Pt[] = [
      { x: -24, y: 24 }, { x: 24, y: 24 }, { x: 24, y: -24 }, { x: -24, y: -24 },
    ]
    expect(routeAirExcursion(onStock, airDepth, toolRadius, tol)).toBeNull()

    // A ride whose OWN ENDPOINTS stand in air (a stock-edge pass, where the caller deliberately
    // lets the cutter centre sit off the stock) may stay out that far without being refused.
    const alongTheEdge: Pt[] = [
      { x: -20, y: 27 }, { x: 0, y: 27 }, { x: 20, y: 27 },
    ]
    expect(routeAirExcursion(alongTheEdge, airDepth, toolRadius, tol)).toBeNull()
    // ...but not further.
    const edgeThenOut: Pt[] = [
      { x: -20, y: 27 }, { x: 0, y: 31 }, { x: 20, y: 27 },
    ]
    expect(routeAirExcursion(edgeThenOut, airDepth, toolRadius, tol)?.depth).toBeCloseTo(6, 3)

    // No exterior seed -> no separate stock belief -> the gate is dormant (the 2D corpus).
    expect(routeAirExcursion(triangle, exteriorAirDepth([]), toolRadius, tol)).toBeNull()
  })
})
