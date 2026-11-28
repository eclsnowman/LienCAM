// WO-3330: Adaptive Rough (3D) "Clear all stock - everything that is not the
// part" must clear the stock ring around the part outline too, down to the
// operation's bottom, never only the part's own box.
//
// Observed 2026-10-31 on main (classic UI): fix_block_pocket.step (80 x 60 x 20,
// pocket floor 8 deep) in auto stock 5 mm proud on every side and on top, 6 mm
// flat end mill: two levels above the part top, three in the pocket, and no
// cutting move outside the part outline - the 5 mm ring was never cut.
// Finding (2026-10-31): that is the "Clear around part" plan, which is what the
// New Operation dialog opens with (5/5 regions, deepest cut the pocket floor,
// src/tests/evidence/WO-3330/ui-route-default.json). With "Clear all stock"
// actually picked, the same UI route cuts the ring at every level down to the
// part base (ui-route-all.json). This pins that, on both ring widths.
// Operator 2026-10-31 (card, before/after ui-route-default-front.png vs
// ui-route-all-front.png): "Make Clear all stock the default (recommended)".
// So an operation that never chose a scope - the dialog as it opens - clears
// the ring too.
//
// Stock replay: a grid of points over the ring (inside the stock, outside the
// part outline). For each, the lowest tip Z of any cutting sample whose cutter
// covers it. Material remains where that is above the operation's floor (or
// nothing covers it at all). Both a 5 mm ring (narrower than the tool) and a
// 15 mm ring (wider than it), so "the tool does not fit" and "the outside is
// never planned" read apart.
//
// Production compute path (store computeOperationToolpath), the same way
// WO-1606/WO-1614 run it: only the browser transports are replaced.

import { describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'

vi.mock('../../lib/stepCache', async (importOriginal) => typedMock<typeof import('../../lib/stepCache')>({
  ...(await importOriginal<typeof import('../../lib/stepCache')>()),
  loadCachedStep: async (geoId: string) => (await import('../helpers/heightScenario')).solidStepBytes(geoId),
}))
vi.mock('../../cam3d/integration/parallel3dOperation', async (importOriginal) =>
  typedMock<typeof import('../../cam3d/integration/parallel3dOperation')>({
    ...(await importOriginal<typeof import('../../cam3d/integration/parallel3dOperation')>()),
    acquirePartMesh: async (source, tolerance) =>
      (await import('../helpers/heightScenario')).tessellateSolid(source, tolerance),
  }))
vi.mock('../../cam3d/integration/appClient', async (importOriginal) =>
  typedMock<typeof import('../../cam3d/integration/appClient')>({
    ...(await importOriginal<typeof import('../../cam3d/integration/appClient')>()),
    getCam3dClient: () => scenarioModule.inProcessCam3dClient(),
    disposeCam3dClient: () => {},
  }))

import * as scenarioModule from '../helpers/heightScenario'
import {
  installRealToolpathWorker, isRapid, runSolidScenario, SOLID_FILES, type SolidOperationReading, type SolidPartName,
} from '../helpers/heightScenario'
import type { ToolpathMove } from '../../types'
import { DEFAULT_ADAPTIVE3D_PARAMS } from '../../kernel/parameterDefaults'
import { readAdaptive3dParams } from '../../kernel/schema'

installRealToolpathWorker()

// The scenario helper names its solids; this order's fixture rides along under its own name.
const BLOCK_POCKET = 'block_pocket' as SolidPartName
;(SOLID_FILES as Record<string, string>)[BLOCK_POCKET] = 'test_fixtures/brep/fix_block_pocket.step'

const TOOL_D = 6
const TOOL_R = TOOL_D / 2
/** The part in the machine frame: x 0..80, y 0..60, z 0..20 (on the table). */
const PART = { x0: 0, x1: 80, y0: 0, y1: 60, z0: 0, z1: 20 }
/** Material this far above the floor still counts as cleared (cell staircase + tolerance). */
const FLOOR_SLACK_MM = 1
/** Ring points this close to the part outline belong to the wall, not the ring. */
const WALL_BAND_MM = 0.75

interface Sample { x: number; y: number; z: number }

function cuttingSamples(moves: readonly ToolpathMove[]): Sample[] {
  const out: Sample[] = []
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    if (isRapid(b)) continue
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.5))
    for (let k = 0; k <= n; k++) {
      const t = k / n
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t })
    }
  }
  return out
}

interface RingReading {
  points: number
  uncut: number
  /** Ring points the cutter covers, but never down to the floor. */
  shallow: number
  worst?: { x: number; y: number; lowestTipZ: number }
  outsideCuttingSamples: number
}

/** Stock replay of the ring: every 1 mm grid point inside the stock, outside the part outline. */
function replayRing(moves: readonly ToolpathMove[], ringMm: number, floorZ: number): RingReading {
  const samples = cuttingSamples(moves)
  const CELL = 2
  const grid = new Map<string, Sample[]>()
  for (const s of samples) {
    const key = `${Math.floor(s.x / CELL)},${Math.floor(s.y / CELL)}`
    let bucket = grid.get(key)
    if (!bucket) grid.set(key, bucket = [])
    bucket.push(s)
  }
  const outside = (x: number, y: number, margin: number) =>
    x < PART.x0 - margin || x > PART.x1 + margin || y < PART.y0 - margin || y > PART.y1 + margin
  let points = 0, uncut = 0, shallow = 0
  let worst: RingReading['worst']
  for (let x = PART.x0 - ringMm + 0.5; x < PART.x1 + ringMm; x += 1) {
    for (let y = PART.y0 - ringMm + 0.5; y < PART.y1 + ringMm; y += 1) {
      if (!outside(x, y, WALL_BAND_MM)) continue
      points++
      let lowest = Infinity
      const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL)
      for (let i = cx - 2; i <= cx + 2; i++) {
        for (let j = cy - 2; j <= cy + 2; j++) {
          for (const s of grid.get(`${i},${j}`) ?? []) {
            if (s.z < lowest && Math.hypot(s.x - x, s.y - y) <= TOOL_R - 0.05) lowest = s.z
          }
        }
      }
      if (lowest === Infinity) uncut++
      else if (lowest > floorZ + FLOOR_SLACK_MM) shallow++
      else continue
      if (!worst || lowest > worst.lowestTipZ) worst = { x, y, lowestTipZ: lowest }
    }
  }
  const outsideCuttingSamples = samples.filter(s => s.z < PART.z1 && outside(s.x, s.y, TOOL_R - 0.05)).length
  return { points, uncut, shallow, worst, outsideCuttingSamples }
}

/** `useStockBoundary` undefined = the operation never chose a scope (the dialog as it opens). */
function runRough(ringMm: number, useStockBoundary: boolean | undefined): Promise<SolidOperationReading> {
  return runSolidScenario({
    part: BLOCK_POCKET, z: 0,
    stock: { kind: 'auto', offsetXY: ringMm, offsetZTop: 5, offsetZBottom: 0 },
    operations: [{
      kind: 'adaptive_3d', source: 'current_material', toolDiameter: TOOL_D,
      ...(useStockBoundary === undefined ? {} : { params: { useStockBoundary } }),
    }],
  }).then(readings => readings[0])
}

describe('WO-3330: Clear all stock is the roughing scope a new 3D rough starts on', () => {
  it('the shared default and the reader of a saved op without the field both pick Clear all stock', () => {
    expect(DEFAULT_ADAPTIVE3D_PARAMS.useStockBoundary).toBe(true)
    expect(readAdaptive3dParams({}).useStockBoundary).toBe(true)
    // An explicit Clear around part is kept as chosen.
    expect(readAdaptive3dParams({ useStockBoundary: false }).useStockBoundary).toBe(false)
  })
})

describe.skipIf(process.env.LIENCAM_SLOW_TESTS !== '1')('WO-3330: Clear all stock clears the ring around the part, down to the floor', () => {
  const cases: { ringMm: number; scope: boolean | undefined; label: string }[] = [
    { ringMm: 5, scope: undefined, label: 'default scope' },
    { ringMm: 15, scope: true, label: 'Clear all stock' },
  ]
  for (const { ringMm, scope, label } of cases) {
    it(`${label}, ${ringMm} mm ring, ${TOOL_D} mm tool: no stock left outside the part outline`, async () => {
      const r = await runRough(ringMm, scope)
      expect(r.status, r.errorMessage).toBe('ready')
      const floorZ = r.deepestCutMachineZ
      const zs = [...new Set(r.worldMoves.filter(m => !isRapid(m)).map(m => m.z.toFixed(2)))]
      const ring = replayRing(r.worldMoves, ringMm, PART.z0)
      console.log(`[WO-3330] ring ${ringMm}: ${r.worldMoves.length} moves, deepest cut ${floorZ}, ` +
        `bottom row ${r.heightsRow.bottom}, ${zs.length} cutting Z values; ring points ${ring.points}, ` +
        `uncut ${ring.uncut}, shallow ${ring.shallow}, worst ${JSON.stringify(ring.worst)}, ` +
        `outside cutting samples ${ring.outsideCuttingSamples}; console ${JSON.stringify(r.consoleMessages)}`)

      // The rough reaches the part's base (the operation's bottom) outside the part.
      expect(floorZ, 'deepest cut reaches the part base').toBeLessThanOrEqual(PART.z0 + FLOOR_SLACK_MM)
      expect(ring.uncut, `ring never cut, worst ${JSON.stringify(ring.worst)}`).toBe(0)
      expect(ring.shallow, `ring cut but not to the floor, worst ${JSON.stringify(ring.worst)}`).toBe(0)
    }, 900_000)
  }
})
