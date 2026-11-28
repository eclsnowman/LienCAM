// Tonight's checks against the baseline of what good means and against last
// night: which breaks are new, which are known, which got fixed, and which
// questions the owner still owes an answer. Pure: no files, no app.

/**
 * @param {{checks: Record<string, {expect: 'good'|'ask', intent: string, row?: string}>}} baseline
 * @param {{id: string, status: 'PASS'|'FAIL', saw: string, png: string|null}[]} tonight
 * @param {{id: string, status: string}[] | null} lastNight
 */
export function compareWalk(baseline, tonight, lastNight) {
  const last = new Map((lastNight ?? []).map((c) => [c.id, c.status]))
  const out = { newlyBroken: [], stillBroken: [], fixed: [], askOwner: [], noIntent: [], passed: 0, total: tonight.length }
  for (const check of tonight) {
    const rule = baseline.checks[check.id]
    if (!rule) { out.noIntent.push(check); continue }
    const row = { ...check, intent: rule.intent, ...(rule.row ? { row: rule.row } : {}) }
    if (rule.expect === 'ask') {
      if (check.status === 'FAIL') out.askOwner.push(row)
      else out.passed++
      continue
    }
    if (check.status === 'PASS') {
      out.passed++
      if (last.get(check.id) === 'FAIL') out.fixed.push(row)
    } else if (last.get(check.id) === 'FAIL') out.stillBroken.push(row)
    else out.newlyBroken.push(row)
  }
  return out
}

/** The morning list, in plain shop words. */
export function morningText(result, { commit, lastCommit, date }) {
  const lines = [`Functional walk ${date} on ${commit.slice(0, 9)}: ${result.passed} of ${result.total} checks good.`]
  const range = lastCommit && lastCommit !== commit ? ` (changes since last night: ${lastCommit.slice(0, 9)}..${commit.slice(0, 9)})` : ''
  const list = (title, rows, withRange = false) => {
    if (!rows.length) return
    lines.push('', `${title}${withRange ? range : ''}:`)
    for (const r of rows) lines.push(`- ${r.intent} Saw: ${r.saw}${r.row ? ` [${r.row}]` : ''}${r.png ? ` (picture ${r.png})` : ''}`)
  }
  list('NEW breaks tonight', result.newlyBroken, true)
  list('Still broken', result.stillBroken)
  list('Fixed since last night', result.fixed)
  list('Not sure this is how it should work (one question each)', result.askOwner)
  if (result.noIntent.length) lines.push('', `Checks with no intent written yet: ${result.noIntent.map((c) => c.id).join(', ')}`)
  return `${lines.join('\n')}\n`
}
