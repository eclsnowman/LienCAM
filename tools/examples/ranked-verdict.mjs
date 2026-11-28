// Example regen verdicts by the TOOLPATH-SPEC Q1 ranked order (safety > load > needless lifts > lift
// and air > cycle > finer points), read on the CLI compare rows (tools/bench/toolpath-quality.mjs).
// The highest rank that changed decides: a gain there is not undone by a loss lower down (MIXED, the
// losses named to look into); a loss there with no gain at that rank is WORSE. Ranks 1-2 are gates;
// rank-6-only rises are MIXED (reported).
// Report-only rows (retractCount, hop counts, load ratios) are shown, never judged (Q1).

const changed = row => !row.reportOnly && (row.result === 'worse' || row.result === 'better')

/** One operation's ranked verdict from its CLI comparison. */
export function rankedOperationVerdict(comparison) {
  // Unmeasured and refused pairs keep the CLI's reading; only measured rows can be ranked.
  if (comparison.verdict.startsWith('UNMEASURED') || comparison.error) return { ...comparison, rankedVerdict: comparison.verdict }
  const rows = (comparison.rows ?? []).filter(changed)
  const worse = rows.filter(r => r.result === 'worse'), better = rows.filter(r => r.result === 'better')
  const summary = { better: better.map(r => r.metric), worse: worse.map(r => r.metric) }
  if (!rows.length) return { ...comparison, ...summary, rankedVerdict: 'EQUAL-OR-BETTER', decidingRank: null }
  // Ranks 1-2 are gates here as in --compare (Q1): a safety or load rise is never bought back.
  if (worse.some(r => r.rank <= 2)) return { ...comparison, ...summary, rankedVerdict: 'WORSE', decidingRank: Math.min(...worse.map(r => r.rank)) }
  const top = Math.min(...rows.map(r => r.rank))
  const lostTop = worse.some(r => r.rank === top), gainedTop = better.some(r => r.rank === top)
  // Rank 6 (finer points) rises are reported, never failed (Q1 decision table: column Rank 6 = Report).
  const rankedVerdict = lostTop && !gainedTop && top < 6 ? 'WORSE' : worse.length ? 'MIXED' : 'EQUAL-OR-BETTER'
  return { ...comparison, ...summary, rankedVerdict, decidingRank: top }
}

/** A whole example file: the worst of its operations, unmeasured pairs judged by their moves. */
export function rankedFileVerdict(report) {
  const operations = (report.comparisons ?? []).map(rankedOperationVerdict)
  const verdicts = operations.map(o => o.rankedVerdict)
  const unmeasured = verdicts.filter(v => v.startsWith('UNMEASURED'))
  const verdict = !verdicts.length || verdicts.includes('WORSE') ? 'WORSE'
    : unmeasured.some(v => v !== 'UNMEASURED (moves identical)') ? `UNMEASURED (moves ${unmeasured.some(v => v.includes('changed')) ? 'changed' : 'unknown'})`
    : verdicts.includes('MIXED') ? 'MIXED' : unmeasured.length ? 'UNMEASURED (moves identical)' : 'EQUAL-OR-BETTER'
  return { verdict, operations }
}

/** Exit status for a ranked file verdict: WORSE and changed/unknown unmeasured moves fail. */
export const rankedVerdictFails = verdict => verdict === 'WORSE' || /^UNMEASURED \(moves (changed|unknown)\)/.test(verdict)
