// Link-outcome diagnostics only. These rows do not choose motion.
// Spec H3 removes inert retract/transition selectors; proof and time choose
// actual links in nonCuttingLink.ts. Keep family candidate provenance visible.

import type { OperationType } from '../../types'
import type { LinkCase, LinkOutcome } from './cases'

export interface FamilyLinkRow {
  /** Cuts on Z levels (a Z change between runs is a level change); false for surface finishers. */
  readonly levelled: boolean
  /** The code that decides this family's links today (read-only originals). */
  readonly decidedBy: string
  /** Outcomes today's family produces per case. Between regions is a planner fact the
   *  move list cannot show; its row is the union of the gap and level rows [INFERRED]. */
  readonly outcomes: Readonly<Record<LinkCase, readonly LinkOutcome[]>>
}

const ALL: readonly LinkOutcome[] = ['stay_down', 'low_rapid', 'feed_plane', 'retract_plane', 'clearance_plane']

const row = (
  levelled: boolean, decidedBy: string,
  gaps: { readonly short_gap: readonly LinkOutcome[]; readonly long_gap: readonly LinkOutcome[]; readonly level_change: readonly LinkOutcome[] },
): FamilyLinkRow => Object.freeze({
  levelled, decidedBy,
  outcomes: Object.freeze({
    ...gaps,
    between_regions: Object.freeze(ALL.filter(o => gaps.short_gap.includes(o) || gaps.long_gap.includes(o) || gaps.level_change.includes(o))),
  }),
})

// Each row's outcomes are the planes the family's own link code can reach (read from the
// code at the cited lines) and include every outcome the production runs measured.
const STAY_OR_CLEAR: readonly LinkOutcome[] = ['stay_down', 'clearance_plane']
const FACE: readonly LinkOutcome[] = ALL
// WO-3083 rule 2: hops between the features of one operation cross at Retract.
const RETRACT_OR_CLEAR: readonly LinkOutcome[] = ['retract_plane', 'clearance_plane']
// Spec L2/L6 (link ladder D13): a drill cycle's hop crosses at the next hole's R plane
// (low_rapid) when the hole linker proves it, else at the retract mode's plane.
const DRILL: readonly LinkOutcome[] = ['low_rapid', ...RETRACT_OR_CLEAR]
const same = (outcomes: readonly LinkOutcome[]) => ({ short_gap: outcomes, long_gap: outcomes, level_change: outcomes })

export const PARITY_LINK_TABLE: Readonly<Record<OperationType, FamilyLinkRow>> = Object.freeze({
  face: row(true, 'src/lib/cam/face2d/linkContract.ts -> registry -> kernel/linking/faceLinker.ts: original cutting advances, stock-proved rapid links and floor hops; authored first entry and final exit', same(FACE)),
  contour_2d: row(true, 'src/lib/cam/contour2d.ts rapidEntry / retractFrom, then moves hopsAtRetract (WO-3083): links at Retract, Clearance first and last', same(RETRACT_OR_CLEAR)),
  pocket_2d: row(true, 'src/lib/cam/pocket2d.ts:96,523,1713-1715,1786-1896: keep-down rides, low helix hops (linkZ), Retract and Clearance lifts', same(ALL)),
  adaptive_clearing_2d: row(true, 'src/lib/cam/adaptiveClearing2d/engine/emit.ts (fast_traverse rides, WO-2835 floor hop, LIFT_DISTANCE micro-lift, retract jumps)', same(ALL)),
  drill: row(true, 'src/lib/cam/drill2d.ts:174-211,277-347: between holes at the next hole\'s R plane when proved (holeLinker.ts), else the retract mode\'s plane (Retract or Clearance)', same(DRILL)),
  bore: row(true, 'src/kernel/linking/holeLinker.ts: original cutting entries, stock-proved and priced candidates or raised travel (Owner 11-07)', same(ALL)),
  thread_mill: row(true, 'src/kernel/linking/holeLinker.ts: original engagement, stock-proved and priced candidates or raised travel (Owner 11-07)', same(ALL)),
  engrave: row(true, 'src/lib/cam/engrave2d/index.ts:286-289,380-383 rapidEntry / retractFrom; trochoidal orbits stay down', same(STAY_OR_CLEAR)),
  vcarve: row(true, 'src/lib/cam/vcarve2d/index.ts:371-376,400-401,666,688,801: stepover rides, Retract then a lower rapid, retractFrom', same(ALL)),
  chamfer: row(true, 'src/lib/cam/chamfer2d.ts (moves hopTo / liftTo, WO-3083): loops linked at Retract, Clearance first and last; clear-space plans via Clearance', same(RETRACT_OR_CLEAR)),
  pattern: row(true, 'the patterned operation\'s own row', same(ALL)),
  parallel_3d: row(false, 'src/cam3d/pathbuild/index.ts linkFinishPasses (kernel finishPasses.ts on the shared linkProgram.ts): stepover ride, low re-entry at material top + standoff, traverse plane >= Clearance', same(ALL)),
  waterline_3d: row(true, 'src/cam3d/strategies/waterline/link.ts (kernel copy waterlineLinker.ts): stay down within min(stepdown, r), else the traverse plane >= Clearance', same(STAY_OR_CLEAR)),
  adaptive_3d: row(true, 'src/cam3d/rough/emit.ts + traverseSafety.ts: stay-down rides, low travels with headroom, Retract / Clearance lifts', same(ALL)),
  scallop_3d: row(false, 'src/cam3d/pathbuild/index.ts buildLinkedPath (kernel copy finishLinker3d.ts; Spiral uses it too)', same(ALL)),
  steep_shallow_3d: row(true, 'its waterline half (waterlineLinker.ts) and its parallel half (finishPasses.ts), both on linkProgram.ts', same(ALL)),
  pencil_3d: row(false, 'src/cam3d/pathbuild/index.ts linkFinishPasses (kernel finishPasses.ts on the shared linkProgram.ts)', same(ALL)),
})

/** Diagnostic outcomes the family adapter can emit, not an operator policy. */
export function familyLinkOutcomes(family: OperationType, linkCase: LinkCase): readonly LinkOutcome[] {
  return PARITY_LINK_TABLE[family].outcomes[linkCase]
}
