import type { Operation, Tool } from '../../types'
import { ADAPTIVE_POLICY, SIDE_ENTRY_ENGAGEMENT_CAP } from '../../kernel/ops/adaptive/policy'
import type { HelixEntryRules } from './toolpathHelixEntry'

/** Resolve the authored 2D entry rules with the same defaults as Generate.
 * These do not change strategy ceilings or grant any stock-clearance credit. */
export function qualityHelixEntryRules(op: Operation, tool: Tool, family: string): HelixEntryRules | undefined {
  const params=op.params as Record<string,unknown>,policy=ADAPTIVE_POLICY
  const positive=(value:unknown,fallback:number)=>typeof value==='number'&&Number.isFinite(value)&&value>0?value:fallback
  // P1-T2 (Architect 11-12): the same overlapping-bore rules judge every family's circular entry,
  // each at its own authored size and angle. Pocket: helixDiameter is a percentage of the tool
  // and the angle is the linking ramp angle. Adaptive 3D: helixDiameter is in mm, the angle is
  // helixAngleDeg, and its entry circle is tagged ramp.
  if(family==='pocket_2d') {
    if(op.linking?.entryType!=='ramp_helical')return undefined
    return {minRadiusMm:policy.helix.minDescentRadiusMm,
      maxDiameterMm:tool.diameter*positive(params.helixDiameter,policy.defaults.helixDiameterPctOfTool)/100,
      maxRampAngleDeg:positive(op.linking?.rampAngle,policy.defaults.rampAngleDeg),edgeBackoffMm:0}
  }
  if(family==='adaptive_3d') {
    const diameter=positive(params.helixDiameter,0),angle=positive(params.helixAngleDeg,0)
    if(!(diameter>0&&angle>0))return undefined
    // The 3D emitter backs its nominal entry radius off by the same 0.01 mm
    // as the 2D emitter. Judge the nominal minimum, not that sampling backoff.
    return {minRadiusMm:policy.helix.minDescentRadiusMm,maxDiameterMm:diameter,maxRampAngleDeg:angle,edgeBackoffMm:policy.helix.edgeBackoffMm,roles:['ramp','helix']}
  }
  if(family!=='adaptive_clearing_2d')return undefined
  const minRadiusMm=Math.max(policy.helix.minDescentRadiusMm,positive(params.minHelixRadius,policy.defaults.minHelixRadiusMm))
  const diameterPct=op.linking?.entryType==='plunge'?policy.defaults.helixDiameterPctOfTool:positive(params.helixDiameter,policy.defaults.helixDiameterPctOfTool)
  return {minRadiusMm,maxDiameterMm:Math.max(tool.diameter*diameterPct/100,2*minRadiusMm),
    maxRampAngleDeg:Math.max(policy.helix.minAngleDeg,positive(params.rampAngle,op.linking?.rampAngle??policy.defaults.rampAngleDeg)),
    edgeBackoffMm:policy.helix.edgeBackoffMm}
}

/** Optimal load/stepover is a planning target, not the strategy's overload
 * ceiling.
 * Keep the real ceilings owned by their strategies; do not invent bench caps.
 * The scorecard still reports instantaneous entry and cutting peaks; verified
 * 2D bores use entry rules for overload accounting, not this radial ceiling. The
 * 3D strategy's separate gate uses a sustained, volume-equivalent measure. */
export function qualityRadialLimit(op: Operation, tool: Tool, family: string): number | null {
  if(family==='adaptive_clearing_2d')return ADAPTIVE_POLICY.caps.slotCeilingDiameters*tool.diameter
  if(family==='adaptive_3d')return SIDE_ENTRY_ENGAGEMENT_CAP*tool.diameter
  if(family==='face')return op.passes.stepover
  const reference=tool.feedsAndSpeeds?.default?.stepover
  return reference>0&&Number.isFinite(reference)?reference:null
}

export function qualityStepoverMm(op: Operation, tool: Tool, family: string): number {
  const params=op.params as Record<string,unknown>
  return family==='adaptive_3d'?Number(params.stepover)*tool.diameter:family==='adaptive_clearing_2d'?op.passes.stepover:Number(params.stepover??op.passes.stepover)
}

/** Finish intent consumes roughing stock. Do not call its final-to-size pass an
 * allowance violation (spec T3 / section 7 final-depth finish). */
export function qualityFinalAllowances(op: Operation, family: string) {
  const params=op.params as Record<string,unknown>
  const finishedBore=family==='bore'&&(op.passes.finishPasses>0||op.passes.springPasses>0)
  const finishedPocket=family==='pocket_2d'&&params.finishContour!==false
  const netWall=family==='adaptive_clearing_2d'&&(params.wallFinishToNet===true||params.wallFinishMode==='final_to_size')
  return {
    radialLeaveMm:finishedBore||finishedPocket||netWall?0:Number(params.radialStockToLeave??params.stockToLeave??op.passes.stockToLeave??0),
    axialLeaveMm:finishedPocket?0:Number(params.axialStockToLeave??params.surfaceStockToLeave??params.stockToLeave??op.passes.floorStockToLeave??0),
  }
}
