// WO-3388 step 2: the window's End condition for a Pocket or 2D Adaptive clearing cut inside a
// picked boundary: down to the boundary's own floor, through the stock (with a breakthrough), or
// to one explicit Target End (WCS). Clearing the stock has no end to choose.
import type { ParamDecl, ParamValues, VirtualParam } from '../..'
import type { MessageKey } from '../../../../notices/types'
import { choice, length } from './shared'
import { AUTO_MODE, bottomOf, planParam, registerHeightPlan, type HeightPlan } from './heightPlan'
import type { OperationHeightIntentV2 } from '../../../cam/smartHeights/types'

export const PLANAR_END_MODES = [AUTO_MODE, 'geometry_floor', 'through_stock', 'explicit_depth'] as const
const MODE = 'heightPlan.mode'
const THROUGH = 'heightPlan.throughAllowanceMm'
const TARGET = 'heightPlan.explicitTargetWcsMm'
/** The window's breakthrough for a new through-stock clearing. */
const THROUGH_MM = 0.5

/** The plan a stored clearing's formula carries (the window reads the same policy and end). */
function planarPlanFromIntent(intent: OperationHeightIntentV2): HeightPlan {
  const mode = intent.policy.variant
  const end = intent.machining.end.value as { kind: string; allowanceMm?: number; plane?: { reference: string; offsetMm: number } }
  if (mode === 'through_stock' && end.kind === 'through_stock') return { mode, throughAllowanceMm: end.allowanceMm ?? THROUGH_MM }
  if (mode === 'explicit_depth' && end.kind === 'bounded_plane' && end.plane?.reference === 'wcs_plane') return { mode, explicitTargetWcsMm: end.plane.offsetMm }
  if (mode === 'geometry_floor') return { mode }
  return {}
}
registerHeightPlan('pocket_2d', planarPlanFromIntent)
registerHeightPlan('adaptive_clearing_2d', planarPlanFromIntent)

const bounded = (v: ParamValues) => v['params.boundarySource'] !== 'stock'

export const planarPlanParams: readonly ParamDecl[] = [
  choice(MODE, 'planarEnd', PLANAR_END_MODES, AUTO_MODE, { group: 'heights', name: 'endCondition', help: true, visible: bounded }),
  length(THROUGH, THROUGH_MM, { group: 'heights', step: 0.1, range: { min: 0 }, name: 'pastStockBottom', visible: v => bounded(v) && v[MODE] === 'through_stock' }),
  length(TARGET, null, { group: 'heights', name: 'targetEndWcs', visible: v => bounded(v) && v[MODE] === 'explicit_depth' }),
]

/** The same rows with another word area's words (the Pocket pilot keeps its own). */
export function planarPlanParamsIn(word: { label(name: string): MessageKey; help(name: string): MessageKey; choice(set: string, value: string): MessageKey }): readonly ParamDecl[] {
  const names = ['endCondition', 'pastStockBottom', 'targetEndWcs']
  return planarPlanParams.map((p, i) => ({
    ...p, labelKey: word.label(names[i]), ...(p.helpKey ? { helpKey: word.help(names[i]) } : {}),
    ...(p.choices ? { choices: p.choices.map(c => ({ ...c, labelKey: word.choice('planarEnd', c.value) })) } : {}),
  }))
}

export const planarPlanVirtual: Readonly<Record<string, VirtualParam>> = {
  [MODE]: planParam('mode', () => AUTO_MODE, (value, op, plan) => ({
    ...(value === 'explicit_depth' && plan.mode !== 'explicit_depth' ? { explicitTargetWcsMm: bottomOf(op) } : {}),
    ...(value === 'through_stock' && plan.mode !== 'through_stock' ? { throughAllowanceMm: THROUGH_MM } : {}),
  })),
  [THROUGH]: planParam('throughAllowanceMm', () => THROUGH_MM),
  [TARGET]: planParam('explicitTargetWcsMm', () => null),
}
