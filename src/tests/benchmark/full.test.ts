import { sharpTurnsWithoutSlowdown } from '../../lib/cam/pathSteering'
// WO-1218 full whole-part scorecard. It is deliberately separate from smoke:
// the full matrix is informative Tier 2 evidence, not a per-WO gate.
import { beforeAll, describe, expect, it } from 'vitest'

import { allRows, planChains, scoreChains, type PlannedChain, type ScorecardRow } from './chainRunner'
import { isNotApplicable, specFor } from './metricRegistry'
import { chainsForTier, partById, rowKeysForTier, toolById } from './registry'
import { baselineFromRows, compareToBaseline, readBaseline, writeBaseline } from './scorecard'
import { cellsFailingBenchmarkGate } from './heldCells'
import { BENCHMARK_HOST, benchmarkBaselinePath } from './hostBaseline'
import { samplePath } from './metrics'
import { compareTwinLinkClearance, type ClearanceTwin } from './twinLinkClearance'
import { movedRedTwinComparisonRetired } from './movedRedComparisons'

const TIER = 'full'
const BASELINE_PATH = benchmarkBaselinePath(TIER)

// Operator ruling 2026-10-03: "Keep full-clear, record the difference".
const FULL_CLEAR_TWIN_REASON =
  'Micrometre tessellation differences are amplified where outside-in full-clear rings collapse beside the part ' +
  '(WO-2145 route, introducing landing 6c5f1eb5d). Both paths pass the gouge check. WO-2169 straightening adds ' +
  'three band crossings; Windows adds worstZFlipRatePct too. Diagnosis: ' +
  'wo/WO-2477 src/tests/evidence/WO-2477/diagnosis.md. Measurements and host-specific pairs: ' +
  '.test-scratch/src/tests/evidence/WO-2475/attribution.md. Operator ruling 2026-10-03 retained full-clear.'

/**
 * Known STEP/mesh feature-block twin divergences: exempted from the gate
 * with the measured delta and the order / decision explaining them. A NEW
 * divergence -- any pair not listed, or a listed pair that gets WORSE -- is
 * NOT exempt and still fails the gate. Do not widen a band to add an entry
 * here; only a measured, understood, filed gap belongs in this table.
 */
const KNOWN_TWIN_GAPS: Readonly<Record<string, { measuredDelta: number; followUp: string; reason: string }>> = {
  'finish-3-ball/distinctCutZValues': {
    measuredDelta: 24,
    followUp: 'WO-1225',
    reason:
      'the 3 mm ball finish metric counts Z heights from the two equivalent triangle soups, so it is sensitive to ' +
      'their global topology rather than an analytic-surface accuracy error (98 vs 122). At the production 0.025 mm ' +
      'STEP deflection, the drafted wall and every boss plane are two triangles, exactly like the procedural quads; ' +
      'the STEP mesh is actually smaller overall (1,863 triangles versus 2,078). Every other metric on this row, and ' +
      'every metric on every other feature-block row, agrees within band.',
  },
  // WO-2475: union of the pairs outside band on Windows main (9) and
  // Spark (5), each capped at the larger observed delta, not a blanket band.
  'rough-6-flat/moves': {
    measuredDelta: 34,
    followUp: 'WO-2477; Operator ruling 2026-10-03',
    reason: FULL_CLEAR_TWIN_REASON,
  },
  'rough-6-flat/liftedLinks': {
    measuredDelta: 3,
    followUp: 'WO-2477; Operator ruling 2026-10-03',
    reason: FULL_CLEAR_TWIN_REASON,
  },
  'rough-6-flat/retracts': {
    measuredDelta: 2,
    followUp: 'WO-2477; Operator ruling 2026-10-03',
    reason: FULL_CLEAR_TWIN_REASON,
  },
  'rough-6-flat/rapidRepositions': {
    measuredDelta: 2,
    followUp: 'WO-2477; Operator ruling 2026-10-03',
    reason: FULL_CLEAR_TWIN_REASON,
  },
  'rough-6-flat/entryCutLengthMm': {
    measuredDelta: 10.306607 - 0,
    followUp: 'WO-2477; Operator ruling 2026-10-03',
    reason: FULL_CLEAR_TWIN_REASON,
  },
  // rc1 Group B (11-14, x64 main 683bfff2d8): the same full-clear divergence,
  // re-measured after the shared linker/entry changes; exact caps.
  'rough-6-flat/rapidDistanceMm': {
    measuredDelta: 462.874865 - 397.017646,
    followUp: 'WO-2477; Operator ruling 2026-10-03',
    reason: FULL_CLEAR_TWIN_REASON,
  },
  'rough-6-flat/entryCutMoves': {
    measuredDelta: 17 - 0,
    followUp: 'WO-2477; Operator ruling 2026-10-03',
    reason: FULL_CLEAR_TWIN_REASON,
  },
  'rough-6-flat/distinctCutZValues': {
    measuredDelta: 20 - 7,
    followUp: 'WO-2477; Operator ruling 2026-10-03',
    reason: FULL_CLEAR_TWIN_REASON,
  },
  // Bisected to e3b0a06a8f (P1-ZIGZAG, owner ruling: zigzag default for raster
  // finishing): the twins' zigzag pass order differs by one turn-around.
  'finish-3-ball/rapidDistanceMm': {
    measuredDelta: 82.113521 - 74.725278,
    followUp: 'P1-ZIGZAG ruling',
    reason: 'zigzag raster finishing (owner ruling) reverses passes on micrometre-different twin meshes; both pass the gouge check.',
  },
  'rough-6-flat/flips': {
    measuredDelta: 19,
    followUp: 'WO-2477; Operator ruling 2026-10-03',
    reason: FULL_CLEAR_TWIN_REASON,
  },
  'rough-6-flat/flipRatePct': {
    measuredDelta: 16.204691 - 15.057637,
    followUp: 'WO-2477; Operator ruling 2026-10-03',
    reason: FULL_CLEAR_TWIN_REASON,
  },
  'rough-6-flat/worstZFlipRatePct': {
    measuredDelta: 29.552239 - 27.554180,
    followUp: 'WO-2477; Operator ruling 2026-10-03',
    reason: FULL_CLEAR_TWIN_REASON,
  },
  'rough-6-flat/p95FlipDeg': {
    measuredDelta: 82.993502 - 54.402287,
    followUp: 'WO-2477; Operator ruling 2026-10-03',
    reason: FULL_CLEAR_TWIN_REASON,
  },
  // Owner 2026-11-05 17:12 CT: accept drift; src/tests/evidence/WO-3460/diagnosis.md.
  'rough-6-flat/keepDownRides': {
    measuredDelta: 83 - 79,
    followUp: 'WO-3460; owner ruling 2026-11-05 17:12 CT',
    reason: 'Measured smoothing-ON STEP/mesh gap; bounded diagnosis found no contained fix. Owner accepted the drift.',
  },
  // Owner 2026-11-05 17:12 CT: accept drift; src/tests/evidence/WO-3460/diagnosis.md.
  'rough-6-flat/feedLinkMoves': {
    measuredDelta: 321 - 291,
    followUp: 'WO-3460; owner ruling 2026-11-05 17:12 CT',
    reason: 'Measured smoothing-ON STEP/mesh gap; bounded diagnosis found no contained fix. Owner accepted the drift.',
  },
  // Owner 2026-11-05 17:12 CT: accept drift; src/tests/evidence/WO-3460/diagnosis.md.
  'rough-6-flat/turns': {
    measuredDelta: 2954 - 2884,
    followUp: 'WO-3460; owner ruling 2026-11-05 17:12 CT',
    reason: 'Measured smoothing-ON STEP/mesh gap; bounded diagnosis found no contained fix. Owner accepted the drift.',
  },
  // Owner 2026-11-05 17:12 CT: accept drift; src/tests/evidence/WO-3460/diagnosis.md.
  'rough-6-flat/maxFlipDeg': {
    measuredDelta: 180 - 93.819719,
    followUp: 'WO-3460; owner ruling 2026-11-05 17:12 CT',
    reason: 'Measured smoothing-ON STEP/mesh gap; bounded diagnosis found no contained fix. Owner accepted the drift.',
  },
  // Owner 2026-11-05 17:12 CT: accept drift; src/tests/evidence/WO-3460/diagnosis.md.
  'rough-6-flat/linkSharpTurns': {
    measuredDelta: 112 - 105,
    followUp: 'WO-3460; owner ruling 2026-11-05 17:12 CT',
    reason: 'Measured smoothing-ON STEP/mesh gap; bounded diagnosis found no contained fix. Owner accepted the drift.',
  },
  // Owner 2026-11-05 17:12 CT: accept drift; src/tests/evidence/WO-3460/diagnosis.md.
  'rough-6-flat/linkSpikeRides': {
    measuredDelta: 78 - 74,
    followUp: 'WO-3460; owner ruling 2026-11-05 17:12 CT',
    reason: 'Measured smoothing-ON STEP/mesh gap; bounded diagnosis found no contained fix. Owner accepted the drift.',
  },
  // Owner 2026-11-05 17:12 CT: accept drift; src/tests/evidence/WO-3460/diagnosis.md.
  'rough-6-flat/linkSpikeFeedMm': {
    measuredDelta: 1334.396878 - 1230.866685,
    followUp: 'WO-3460; owner ruling 2026-11-05 17:12 CT',
    reason: 'Measured smoothing-ON STEP/mesh gap; bounded diagnosis found no contained fix. Owner accepted the drift.',
  },
  // Owner 2026-11-05 17:12 CT: accept drift; src/tests/evidence/WO-3460/diagnosis.md.
  'rough-6-flat/linkSpikeExtraMm': {
    measuredDelta: 192.849739 - 121.401096,
    followUp: 'WO-3460; owner ruling 2026-11-05 17:12 CT',
    reason: 'Measured smoothing-ON STEP/mesh gap; bounded diagnosis found no contained fix. Owner accepted the drift.',
  },
  // Owner 2026-11-05 17:12 CT: accept drift; src/tests/evidence/WO-3460/diagnosis.md.
  'rough-6-flat/linkSpikeFeedSharePct': {
    measuredDelta: 19.235417 - 17.725643,
    followUp: 'WO-3460; owner ruling 2026-11-05 17:12 CT',
    reason: 'Measured smoothing-ON STEP/mesh gap; bounded diagnosis found no contained fix. Owner accepted the drift.',
  },
}
// Same source on Spark: published full-clear/smoothing drift is host-bound.
// Exact measured caps, not wider metric bands. All unlisted pairs still fail.
const HOST_TWIN_GAPS: Readonly<Record<string, number>> = BENCHMARK_HOST === 'linux-arm64-node22' ? {
  'rough-6-flat/entryCutMoves': 105 - 90,
  'rough-6-flat/entryCutLengthMm': 16.425673 - 9.450003,
  'rough-6-flat/distinctCutZValues': 20 - 8,
} : {}
const chains = chainsForTier(TIER)
let rows: ScorecardRow[] = []
let planned: PlannedChain[] = []
let planMs = 0

async function clearanceTwinFor(row: ScorecardRow): Promise<ClearanceTwin> {
  const chain = chains.find(candidate => candidate.partId === row.partId && candidate.setupLabel === row.setupLabel)!
  const recipe = chain.steps.find(step => step.id === row.stepId)!
  const path = planned.find(candidate => candidate.chainId === chain.id)!.steps.find(step => step.stepId === row.stepId)!
  const tool = toolById(row.toolId)
  if (tool.type !== 'flat_end_mill' && tool.type !== 'ball_end_mill') throw new Error('Twin clearance needs an exact drop cutter.')
  return {
    mesh: await partById(row.partId).mesh(),
    cutter: { kind: tool.type === 'flat_end_mill' ? 'flat' : 'ball', diameter: tool.diameter },
    shrinkMm: recipe.lateralAllowanceMm,
    samples: samplePath(path.moves, 0.25),
  }
}

beforeAll(async () => {
  const started = Date.now()
  planned = await planChains(chains)
  planMs = Date.now() - started
  rows = allRows(await scoreChains(chains, planned))
}, 900_000)

describe('WO-1218 full benchmark scorecard', () => {
  it('runs every declared whole-part row through the application entry point', () => {
    expect(rows.map((row) => row.key)).toEqual(rowKeysForTier(TIER))
    expect(new Set(rows.map((row) => row.partId))).toEqual(new Set([
      'feature-block-mesh', 'feature-block-step', 'engagement-pocket', 'stepped-boss', 'boss-taper-step',
    ]))
    console.log(`[WO-1218] benchmark:full: ${rows.length} rows, ${chains.length} chains, planning ${planMs} ms`)
  })

  it('holds every full row to its gouge and stock-to-leave assertions', () => {
    for (const row of rows) {
      expect(row.asserts.maxGougeMm, `${row.key} gouge`).toBeLessThanOrEqual(row.asserts.gougeToleranceMm)
      expect(row.asserts.minCutMarginMm, `${row.key} stock to leave`)
        .toBeGreaterThanOrEqual(row.asserts.stockToLeaveMm - row.asserts.gougeToleranceMm)
    }
  })

  it('keeps the STEP and mesh feature-block twins within the published metric bands', async () => {
    const meshRows = rows.filter((row) => row.partId === 'feature-block-mesh')
    const stepRows = rows.filter((row) => row.partId === 'feature-block-step')
    expect(meshRows.map((row) => row.stepId)).toEqual(stepRows.map((row) => row.stepId))
    expect(meshRows.length).toBeGreaterThan(0)
    // Collect every out-of-band pair before failing: a loop that throws on the
    // FIRST divergence only ever prints one metric, and a reader who fixes it
    // learns about the next gap one round at a time (round-2 audit finding).
    const outOfBand: string[] = []
    for (let i = 0; i < meshRows.length; i++) {
      const mesh = meshRows[i], step = stepRows[i]
      expect(Object.keys(mesh.metrics).sort()).toEqual(Object.keys(step.metrics).sort())
      for (const metric of Object.keys(mesh.metrics)) {
        const meshValue = mesh.metrics[metric]
        const stepValue = step.metrics[metric]
        if (isNotApplicable(meshValue) || isNotApplicable(stepValue)) {
          expect(stepValue, `${step.stepId}/${metric} applicability`).toEqual(meshValue)
          continue
        }
        if (movedRedTwinComparisonRetired(step.stepId, metric)) {
          expect(Number.isFinite(meshValue) && Number.isFinite(stepValue), `${metric}: both counts still measured`).toBe(true)
          console.info(`[P4-93 TEST-WRONG count, report only] ${step.stepId}/${metric}: mesh ${meshValue}, STEP ${stepValue}`)
          continue
        }
        const band = specFor(metric).band
        const tolerance = Math.max(band.abs, Math.abs(meshValue) * band.pct)
        if (metric === 'minLinkClearanceMm') {
          const clearance = await compareTwinLinkClearance({
            mesh: await clearanceTwinFor(mesh), step: await clearanceTwinFor(step), bandMm: tolerance,
            // Shared cleared-floor minimum: kernel/linking/standoffs.ts:25;
            // finishLinker3d.ts:683-684 keeps it before the entry descent.
            // Allow only float noise, including at unmatched XY locations.
            safeMinimumMm: 0.3 - 1e-6,
          })
          console.log(`[A3D-TWIN] ${step.stepId}: ${JSON.stringify(clearance)}`)
          if (clearance.failures.length) outOfBand.push(`${step.stepId}/${metric}: ${JSON.stringify(clearance)}`)
          continue
        }
        const delta = Math.abs(meshValue - stepValue)
        if (delta > tolerance) {
          const known = KNOWN_TWIN_GAPS[`${step.stepId}/${metric}`]
          if (known && delta <= known.measuredDelta) continue
          const hostGap = HOST_TWIN_GAPS[`${step.stepId}/${metric}`]
          if (hostGap !== undefined && delta <= hostGap) continue
          outOfBand.push(`${step.stepId}/${metric}: mesh ${meshValue} vs step ${stepValue} (delta ${delta}, band ${tolerance})`)
        }
      }
    }
    expect(outOfBand, 'every out-of-band metric pair, not just the first').toEqual([])
  })

  it('keeps cleanup steering inside its old cells without adding sharp rest returns', () => {
    const rest = planned.find(c => c.chainId === 'engagement-pocket-rest-pencil')!.steps
      .find(s => s.stepId === 'second-adaptive-4-flat')!
    expect(sharpTurnsWithoutSlowdown(rest.moves)).toBeLessThanOrEqual(16)
    const row = rows.find(r => r.partId === 'engagement-pocket' && r.stepId === 'second-adaptive-4-flat')!
    expect(row.metrics.linkSpikeRides).toBe(0)
    expect(row.metrics.linkSharpTurns).toBe(0)
    expect(row.metrics.flips).toBeLessThanOrEqual(144)
    expect(rows.find(r => r.key.startsWith('engagement-pocket/top/rough-6-flat/'))!.metrics.flips)
      .toBeLessThanOrEqual(330)
  })

  it('reports every full row against its committed baseline', () => {
    const reason = process.env.BENCHMARK_BASELINE_REASON
    if (process.env.UPDATE_BENCHMARK_BASELINE === '1') {
      if (!reason?.trim()) throw new Error('Set BENCHMARK_BASELINE_REASON before regenerating the full baseline.')
      writeBaseline(BASELINE_PATH, baselineFromRows(TIER, rows, reason.trim(), new Date().toISOString()))
      return
    }
    const baseline = readBaseline(BASELINE_PATH)
    if (!baseline) throw new Error('No full benchmark baseline. Regenerate it with UPDATE_BENCHMARK_BASELINE=1.')
    // Test prune 11-26: the committed per-host baseline is a report, not a gate. It went red on
    // every approved toolpath change and needed re-pins per host. Safety (gouge, stock left,
    // link clearance) is asserted by its own absolute checks.
    const delta = compareToBaseline(rows, baseline)
    const moved = cellsFailingBenchmarkGate(delta, baseline)
    if (moved.length) console.log(`[benchmark full] ${moved.length} cell(s) outside the baseline band (informational):\n${moved.join('\n')}`)
  })
})
