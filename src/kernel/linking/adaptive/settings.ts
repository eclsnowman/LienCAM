// SPDX-License-Identifier: Apache-2.0
// Every number the 2D Adaptive link toolbox reads, in one place (Owner 11-15: "linking to be its
// own subset so that way tuning of it can be operationally agnostic").
//
// The values still come from the Adaptive policy record (kernel/ops/adaptive/policy.ts, WO-3018),
// which pins each one to the line it was measured at. This record is the linker's view of it: the
// loop-back, its fillets, the wall rides it joins and the proven floor hop read nothing else.
import { ADAPTIVE_POLICY as AP } from '../../ops/adaptive/policy'
import { standoffMm } from '../standoffs'

export const ADAPTIVE_LINK_SETTINGS = {
  /** Existing physical stock/fixture flight gap (TOOLPATH-SPEC LK1). */
  stockHopMm: standoffMm('link_hop'),
  /** Bound corridor refinement cost after a coarse safe band is found. */
  floorHopRefinementSteps: 4,
  /** Loop-back fillet radius, percent of the tool radius, when the operation names none. */
  loopbackFilletPct: AP.defaults.loopbackFilletPct,
  /** Fillet percentages the acceptance ladder tries, largest first. */
  loopbackPctLadder: AP.sharpening.loopbackPctLadder,
  loopbackMaxArcSweepDeg: AP.sharpening.loopbackMaxArcSweepDeg,
  loopbackReversalDeg: AP.sharpening.loopbackReversalDeg,
  loopbackMinRadiusMm: AP.sharpening.loopbackMinRadiusMm,
  loopbackChordFloorMm: AP.sharpening.loopbackChordFloorMm,
  loopbackChordRadii: AP.sharpening.loopbackChordRadii,
  loopbackMaxKinkDeg: AP.sharpening.loopbackMaxKinkDeg,
  loopbackRideFraction: AP.sharpening.loopbackRideFraction,
  loopbackMaxTurnDeg: AP.sharpening.loopbackMaxTurnDeg,
  loopbackRadiusLadder: AP.sharpening.loopbackRadiusLadder,
  /** Wall rides the loop-back joins. */
  rideOverlapFilletRadii: AP.sharpening.rideOverlapFilletRadii,
  rideMinMm: AP.sharpening.rideMinMm,
  rideMaxPerimeterFraction: AP.sharpening.rideMaxPerimeterFraction,
  rideClampMarginMm: AP.sharpening.rideClampMarginMm,
  /** Tangent joins between a ride and its fillet. */
  straightJoinTurnDeg: AP.sharpening.straightJoinTurnDeg,
  straightJoinStubGapFraction: AP.sharpening.straightJoinStubGapFraction,
  straightJoinStubMaxMm: AP.sharpening.straightJoinStubMaxMm,
  joinTangentSlackGapFraction: AP.sharpening.joinTangentSlackGapFraction,
  joinTangentSlackMm: AP.sharpening.joinTangentSlackMm,
  joinSweepToleranceDeg: AP.sharpening.joinSweepToleranceDeg,
  /** Lateral gap a stay-down return reserves from standing stock, mm. The release reserved
   *  none: a loop-back runs back over the floor its own pass just cleared, beside a wall that
   *  is already cut. Travel along a cleared wall has no engagement and is correct (Owner 11-15:
   *  it is not rubbing; never pull it off the wall). The 1 mm that main reserved (WO-3471,
   *  standoffs 'standing_stock') was not Owner's number and refused the approved loop-back by
   *  construction. Contact with standing stock is still refused: the corridor proof and the
   *  emitter's stock proof both test the full cutter. */
  returnSideGapMm: 0,
  /** Proven floor hop: the band at each end of a route that is fed, never hopped. */
  floorHopFallbackBandMm: AP.caps.floorHopFallbackBandMm,
} as const
