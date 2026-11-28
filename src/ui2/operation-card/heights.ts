// M3 B11: the heights the card shows are the heights the operation cuts at. An operation's stored
// `heights` are its authoring seed; the planes a cut uses come from its Smart Height plan. The card
// read the seed, so a Pocket on a picked floor said "bottom -42" in its summary and figure while its
// plan (and the cut) went to -24, and the summary never moved after an edit. These read the plan:
// the one the card resolves for the current inputs, else the one the last generation used, else the
// seed. The bottom is the cutter's end, as the full editor's Bottom row reads it.
import type { ResolvedHeightPlanV2, ResolvedSmartHeightComponent } from '../../lib/cam/smartHeights/types'
import type { HeightPlaneName, Operation } from '../../types'
import { resolveMessage, type MessageKey } from '../../notices'

export type Heights = Operation['heights']

/** Where the cutter ends: the plan's end, else the deepest feature end, else the floor it targets
 *  (the full editor's resolvedPlanTargetEndWcs). */
export function planBottomWcs(plan: ResolvedHeightPlanV2): number | undefined {
  if (plan.machining.cutterCenterEnd) return plan.machining.cutterCenterEnd.wcsMm
  const ends = (plan.machining.featureEndpoints ?? []).map(e => e.cutterCenterEnd.wcsMm).filter(Number.isFinite)
  if (ends.length > 0) return Math.min(...ends)
  return plan.machining.physicalTarget?.wcsMm
}

/** The five planes the card draws and sums up. */
export function shownHeights(op: { heights?: unknown; resolvedHeights?: Operation['resolvedHeights'] }, plan: ResolvedHeightPlanV2 | undefined): Heights | undefined {
  const seed = op.heights as Heights | undefined
  if (!seed) return undefined
  if (plan) {
    return {
      ...seed,
      clearanceHeight: plan.safety.clearance.wcsMm,
      retractHeight: plan.safety.retract.wcsMm,
      feedHeight: plan.safety.feed.wcsMm,
      topHeight: plan.machining.materialStart.wcsMm,
      bottomHeight: planBottomWcs(plan) ?? seed.bottomHeight,
    }
  }
  const used = op.resolvedHeights?.wcs
  if (used) {
    return { ...seed, clearanceHeight: used.clearance, retractHeight: used.retract, feedHeight: used.feed, topHeight: used.top, bottomHeight: used.bottom }
  }
  return seed
}

/** Who set a plane, by the full editor's rule: the person (a value they typed or a feature end they
 *  set), or the software from the setup, the stock and what was picked. A floor the person picked is
 *  the picked geometry's own bottom, so it reads as worked out, as the full editor's Bottom row reads
 *  it; a depth the person typed reads as theirs. */
export function planeSetBy(plan: ResolvedHeightPlanV2, plane: HeightPlaneName): 'person' | 'worked' {
  const person = (c: ResolvedSmartHeightComponent | undefined) => c?.owner.kind === 'user_override'
  switch (plane) {
    case 'clearance': return person(plan.safety.clearance) ? 'person' : 'worked'
    case 'retract': return person(plan.safety.retract) ? 'person' : 'worked'
    case 'feed': return person(plan.safety.feed) ? 'person' : 'worked'
    case 'top': return person(plan.machining.materialStart) ? 'person' : 'worked'
    case 'bottom': {
      const picked = plan.policy.variant === 'geometry_floor' || plan.policy.variant === 'target_face'
      const typedEnd = !picked && person(plan.machining.cutterCenterEnd ?? plan.machining.physicalTarget)
      return typedEnd || (plan.machining.featureEndpoints ?? []).some(e => person(e.cutterCenterEnd)) ? 'person' : 'worked'
    }
  }
}

// M3 B11 (new-user audit): "How was this calculated" listed every plane as "Worked out" without
// saying from what. Each plane's proof names the evidence it rests on (the stock top, the part, a
// picked face); the note says the first one a person would recognise.
const QUIET_ROLES: ReadonlySet<string> = new Set(['scope', 'cutter_end_allowance'])
const SAY = (key: string, params?: Readonly<Record<string, string>>) =>
  resolveMessage(`ui2-operation-card.wo3295:${key}` as MessageKey, params)

function componentOf(plan: ResolvedHeightPlanV2, plane: HeightPlaneName): ResolvedSmartHeightComponent | undefined {
  switch (plane) {
    case 'clearance': return plan.safety.clearance
    case 'retract': return plan.safety.retract
    case 'feed': return plan.safety.feed
    case 'top': return plan.machining.materialStart
    case 'bottom': return plan.machining.cutterCenterEnd ?? plan.machining.featureEndpoints?.[0]?.cutterCenterEnd ?? plan.machining.physicalTarget
  }
}

/** What a plane comes from, in words: "Set by you", "Setup default, from the stock top", "Worked
 *  out from the part's shape" (or "Worked out" when its proof names nothing a person would know). */
export function planeNote(plan: ResolvedHeightPlanV2, plane: HeightPlaneName): string {
  if (planeSetBy(plan, plane) === 'person') return SAY('setBy.person')
  const component = componentOf(plan, plane)
  const role = (component?.proofNodeIds ?? [])
    .map(id => plan.evidenceGraph.find(node => node.id === id)?.role)
    .find((r): r is NonNullable<typeof r> => r !== undefined && !QUIET_ROLES.has(r))
  if (!role) return SAY('setBy.worked')
  const source = SAY(`source.${role}`)
  return SAY(component?.owner.kind === 'setup' ? 'setBy.setupFrom' : 'setBy.workedFrom', { source })
}
