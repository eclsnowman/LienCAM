// P4-93 / ANSWER 7123523916: retire these count-only comparisons, not their
// measurements or the associated physical checks. Original JSON is historical
// attribution; these entries are no longer active holds. No other host/row/
// metric is exempted. In particular, sharp turns and cutter-side direction stay.
const finishKey = (part: string) => `${part}/top/finish-3-ball/bm-ball-3/whole/distinctCutZValues`
const retiredCells: Readonly<Record<string, readonly string[]>> = {
  [finishKey('feature-block-mesh')]: ['full'],
  [finishKey('feature-block-step')]: ['full'],
  [finishKey('stepped-boss')]: ['full', 'smoke'],
  [finishKey('boss-taper-step')]: ['full'],
  'engagement-pocket/rest-pencil/pencil-2-ball/bm-ball-2/whole/turns': ['full'],
}

export function movedRedComparisonRetired(key: string, tier: string, host: string): boolean {
  return host === 'win32-x64-node25' && (retiredCells[key]?.includes(tier) ?? false)
}

export function movedRedTwinComparisonRetired(step: string, metric: string): boolean {
  return step === 'finish-3-ball' && ['moves', 'cutMoves', 'distinctCutZValues'].includes(metric)
}
