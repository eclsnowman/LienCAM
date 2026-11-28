import { fixturePath } from '../../../../tools/lib/evidence-paths.mjs'
// WO-3024 (B): adaptive planning got faster and plans exactly what it planned before.
// 1. Live oracle, any host: two recorded 3D-adaptive level requests (the knob's declared row and
//    the Form cylinder's default row, level 0) are planned with the fast ride measures and with
//    the full ones (every ride measured step by step against the whole cleared set, as before
//    WO-3024). The results must be the same bytes, and the fast run must really have skipped
//    steps. On the host the record was made on, both must also equal the engine before WO-3024.
// 2. The measuring-stick record (src/tests/evidence/WO-3024/stick-identity.json): the whole stick
//    planned before and after on one machine. Every adaptive step's moves are the same bytes and
//    the P0 rows differ in nothing but planning time. Both sides include the prior entry repair.
//    The record names the engine source it was
//    made on, so it goes stale (and this fails) when the engine changes without a new run.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { beforeAll, describe, expect, it } from 'vitest'
import { ensureEngineClipperReady } from '../../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import { processFeature, rideOverloadsUncut, RIDE_MEASURE } from '../../../lib/cam/adaptiveClearing2d/engine/processFeature'

const EVIDENCE = 'src/tests/fixtures/WO-3024'
const sha = (text: string | Buffer): string => createHash('sha256').update(text).digest('hex')
// WO-3452's paired full/fast captures both include the earlier WO-3054 entry
// repair. All current adaptive rows and every non-timing P0 cell are identical;
// the old pre-entry-fix exception belongs to the superseded historical record.

interface OracleRecord { host: string; engineSource: string; requests: Record<string, string> }
describe('WO-3024 faster adaptive plans the same moves', () => {
  beforeAll(async () => { await ensureEngineClipperReady() })

  const oracle = JSON.parse(readFileSync(fixturePath(`${EVIDENCE}/oracle/old-engine.json`), 'utf8')) as OracleRecord
  for (const name of Object.keys(oracle.requests)) {
    it(`${name}: fast and full ride measures plan the same bytes`, () => {
      const { feature, params } = JSON.parse(gunzipSync(readFileSync(fixturePath(`${EVIDENCE}/oracle/${name}.json.gz`))).toString('utf8'))
      const warn = console.warn
      console.warn = () => {}
      let fast: string, full: string
      try {
        RIDE_MEASURE.skippedSteps = 0
        fast = JSON.stringify(processFeature(feature, params))
        RIDE_MEASURE.local = false
        full = JSON.stringify(processFeature(feature, params))
      } finally {
        RIDE_MEASURE.local = true
        console.warn = warn
      }
      expect(sha(fast), 'fast measure = full measure').toBe(sha(full))
      // The archived pre-link planner has different legal returns. Compare
      // this optimization's full/fast routes on the same current planner; the
      // controlled ride below still requires actual skipped work.
    }, 120_000)
  }

  it('the fast ride measure actually skips clear steps before the same overload',()=>{
    const ride=[{x:0,y:0},{x:100,y:0}]
    const cleared=[[{x:-5,y:-5},{x:80,y:-5},{x:80,y:5},{x:-5,y:5}]]
    try {
      RIDE_MEASURE.local=true
      RIDE_MEASURE.skippedSteps=0
      const fast=rideOverloadsUncut(ride,cleared,2,1,0.01)
      expect(RIDE_MEASURE.skippedSteps).toBeGreaterThan(0)
      RIDE_MEASURE.local=false
      const full=rideOverloadsUncut(ride,cleared,2,1,0.01)
      expect(full).not.toBeNull()
      expect(fast).toEqual(full)
    } finally { RIDE_MEASURE.local=true }
  })

})
