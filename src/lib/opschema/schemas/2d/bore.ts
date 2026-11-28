// WO-3295: Bore. The target diameter (empty = the picked circle's or cylinder's own), the passes
// of the helical bore, the direction, the bore order, the helix or plunge entry and the
// breakthrough past each floor. Per-bore depths author the height plan and stay with the height
// editor.
import { defaultBoreParams, defaultPasses } from '../../../../kernel/parameterDefaults'
import { defineOpSchema, type ParamDecl } from '../..'
import {
  DEFAULT_CLEARANCE_ALLOWANCE_MM, choice, clearanceAllowance, clearanceStoredRead, geometrySlot, length, minimizeZTravel, quantity, toolSlot,
} from './shared'
import { drillBorePlanParams, drillBorePlanVirtual } from './drillBorePlan'
import { HOLE_ORDERS } from './drill'

const params: readonly ParamDecl[] = [
  toolSlot,
  clearanceAllowance,
  geometrySlot(),
  length('params.targetDiameter', null, { group: 'geometry', step: 0.1, range: { min: 0.1 }, help: true }),
  length('params.breakthroughMm', defaultBoreParams.breakthroughMm ?? 0, { group: 'heights', step: 0.1, range: { min: 0 }, name: 'breakthrough', help: true }),
  length('passes.stepdown', defaultPasses.stepdown, { range: { min: 0.01 }, name: 'maxStepdown' }),
  length('passes.stepover', defaultPasses.stepover, { step: 0.05, range: { min: 0.01 }, name: 'radialStepover' }),
  length('passes.stockToLeave', defaultPasses.stockToLeave, { step: 0.05, range: { min: 0 } }),
  quantity('count', 'passes.finishPasses', defaultPasses.finishPasses, { range: { min: 0, max: 10 } }),
  quantity('count', 'passes.springPasses', defaultPasses.springPasses, { range: { min: 0, max: 10 } }),
  length('passes.overlapMm', defaultPasses.overlapMm ?? 0, { step: 0.1, range: { min: 0 } }),
  choice('params.direction', 'direction', ['climb', 'conventional'], defaultBoreParams.direction),
  choice('params.sortStrategy', 'holeOrder', HOLE_ORDERS, defaultBoreParams.sortStrategy, { name: 'boreOrder', advanced: true }),
  choice('linking.entryType', 'boreEntry', ['ramp_helical', 'plunge'], 'ramp_helical', { group: 'linking', name: 'entryType' }),
  quantity('angle', 'linking.rampAngle', 3, { group: 'linking', step: 0.5, range: { min: 0.5, max: 30 }, name: 'rampAngle', visible: v => v['linking.entryType'] === 'ramp_helical' }),
  ...drillBorePlanParams,
  minimizeZTravel,
]

export const BORE_SCHEMA = defineOpSchema({ opType: 'bore', params }, {
  absent: { 'params.clearanceAllowanceMm': DEFAULT_CLEARANCE_ALLOWANCE_MM, 'params.breakthroughMm': 0, 'passes.overlapMm': 0 },
  storedReads: clearanceStoredRead,
  virtual: drillBorePlanVirtual,
  // the dialog's radial stepover stops at 80% of the tool diameter; the Properties panel's has no
  // such limit, and the wider limit stands (WO-3283 range policy)
  heightAuthoring: ['params.geometryId'],
})
