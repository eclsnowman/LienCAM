import test from 'node:test'
import assert from 'node:assert/strict'
import { rankedFileVerdict, rankedOperationVerdict, rankedVerdictFails } from './ranked-verdict.mjs'

const row = (metric, rank, result, extra = {}) => ({ metric, rank, result, ...extra })
const op = (rows, verdict = 'WORSE') => ({ operation: 'x.camproject:s/o', verdict, rows })

test('the highest changed rank decides; ranks 1-2 are gates; rank 6 alone is reported', () => {
  // Full Suite 11-13: sharp turns better, one more feed change: finer points only, reported.
  assert.equal(rankedOperationVerdict(op([row('sharpTurnsWithoutSlowdown', 6, 'better'), row('feedChanges', 6, 'worse')])).rankedVerdict, 'MIXED')
  assert.equal(rankedOperationVerdict(op([row('feedChanges', 6, 'worse')])).rankedVerdict, 'MIXED')
  // A cycle rise with nothing better at or above rank 5 is worse.
  assert.equal(rankedOperationVerdict(op([row('cycleTimeMs', 5, 'worse'), row('feedChanges', 6, 'worse')])).rankedVerdict, 'WORSE')
  // A gain at a higher rank carries a lower-rank loss (named to look into).
  const gear = rankedOperationVerdict(op([row('partContactMoves', 1, 'better'), row('tinySegments', 6, 'worse')]))
  assert.deepEqual([gear.rankedVerdict, gear.decidingRank, gear.worse], ['MIXED', 1, ['tinySegments']])
  // A load rise is never bought back, even by safety.
  assert.equal(rankedOperationVerdict(op([row('partContactMoves', 1, 'better'), row('fullSlotLengthMm', 2, 'worse')])).rankedVerdict, 'WORSE')
  // Report-only rows (raw retracts, load ratios) are never judged.
  assert.equal(rankedOperationVerdict(op([row('retractCount', 3, 'worse', { reportOnly: true }), row('maxLoadRatio', 2, 'better', { reportOnly: true })], 'EQUAL-OR-BETTER')).rankedVerdict, 'EQUAL-OR-BETTER')
  // Refused and unmeasured pairs keep the CLI reading.
  assert.equal(rankedOperationVerdict({ operation: 'o', verdict: 'WORSE', error: 'Compare requires the same operation', rows: [] }).rankedVerdict, 'WORSE')
  const file = rankedFileVerdict({ comparisons: [op([row('feedChanges', 6, 'worse')]), { operation: 'u', verdict: 'UNMEASURED (moves identical)', moves: 'identical', rows: [] }] })
  assert.equal(file.verdict, 'MIXED')
  assert.equal(rankedVerdictFails(file.verdict), false)
  assert.equal(rankedVerdictFails(rankedFileVerdict({ comparisons: [{ operation: 'u', verdict: 'UNMEASURED (moves changed)', rows: [] }] }).verdict), true)
})
