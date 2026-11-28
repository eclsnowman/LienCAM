// WO-3388 step 2: the window's Drill and Bore depth policy on the card: each hole to its own
// detected floor, or every hole between one explicit Material Start and Target End (WCS).
import { drillBoreSmartHeightDraftFromIntent } from '../../../cam/smartHeights'
import type { ParamDecl, VirtualParam } from '../..'
import { choice, length } from './shared'
import { AUTO_MODE, bottomOf, planParam, registerHeightPlan, topOf } from './heightPlan'

export const DRILL_BORE_DEPTH_MODES = [AUTO_MODE, 'detected_features', 'explicit_depth'] as const
const MODE = 'heightPlan.mode'
const START = 'heightPlan.explicitStartWcsMm'
const END = 'heightPlan.explicitEndWcsMm'

for (const type of ['drill', 'bore'] as const) {
  registerHeightPlan(type, intent => ({ ...drillBoreSmartHeightDraftFromIntent(intent, type) }))
}

const explicit = (v: Readonly<Record<string, unknown>>) => v[MODE] === 'explicit_depth'

/** The depth policy, Material Start and Target End rows (the Heights section). */
export const drillBorePlanParams: readonly ParamDecl[] = [
  choice(MODE, 'holeDepth', DRILL_BORE_DEPTH_MODES, AUTO_MODE, { group: 'heights', name: 'holeDepth', help: true, list: true }),
  length(START, null, { group: 'heights', name: 'materialStartWcs', visible: explicit }),
  length(END, null, { group: 'heights', name: 'targetEndWcs', visible: explicit }),
]

/** How each row reads and writes the plan; an explicit policy starts at the rows in effect. */
export const drillBorePlanVirtual: Readonly<Record<string, VirtualParam>> = {
  [MODE]: planParam('mode', () => AUTO_MODE, (value, op, plan) => value === 'explicit_depth' && plan.mode !== 'explicit_depth'
    ? { explicitStartWcsMm: topOf(op), explicitEndWcsMm: bottomOf(op) } : {}),
  [START]: planParam('explicitStartWcsMm', () => null),
  [END]: planParam('explicitEndWcsMm', () => null),
}
