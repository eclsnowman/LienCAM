// WO-3295: Adaptive clearing. Every field the old Adaptive clearing editors show: the boundary,
// the load (optimal stepover and tolerance), the depth and stock fields, the floor finish, the
// helix entry and the stay-down, wall cleanup and wall finish rows. The direction is the stored
// `climb` flag and the helix-or-plunge entry reads like the dialog's two buttons (anything but a
// plunge is the helix).
import { defaultACParams, defaultLinking, defaultPasses } from '../../../../kernel/parameterDefaults'
import { defineOpSchema, type ParamDecl, type ParamValues, type StoredOperation } from '../..'
import {
  DEFAULT_CLEARANCE_ALLOWANCE_MM, choice, clearanceAllowance, clearanceStoredRead, geometrySlot, length, quantity,
  toggle, toolSlot, minimizeZTravel,
} from './shared'
import { planarPlanParams, planarPlanVirtual } from './planarPlan'

const recordOf = (v: unknown): Readonly<Record<string, unknown>> => (v !== null && typeof v === 'object' ? v as Record<string, unknown> : {})
const helix = (v: ParamValues) => v['adaptive.entry'] === 'ramp_helical'
const DEFAULT_WALL_RIDE_FACTOR = 2

const params: readonly ParamDecl[] = [
  toolSlot,
  clearanceAllowance,
  choice('params.boundarySource', 'boundary', ['geometry', 'stock'], defaultACParams.boundarySource ?? 'geometry', { group: 'geometry', name: 'boundarySource' }),
  geometrySlot(v => v['params.boundarySource'] !== 'stock'),
  choice('adaptive.direction', 'direction', ['climb', 'conventional'], 'climb', { group: 'geometry', name: 'direction' }),
  length('passes.stepover', defaultPasses.stepover, { step: 0.1, range: { min: 0.1 }, name: 'optimalLoad', help: true }),
  length('params.tolerance', defaultACParams.tolerance ?? 0.05, { step: 0.005, range: { min: 0.005, max: 0.5 } }),
  length('passes.stepdown', defaultPasses.stepdown, { range: { min: 0.01 }, name: 'maxStepdown' }),
  length('passes.stockToLeave', defaultPasses.stockToLeave, { step: 0.05, range: { min: 0 } }),
  length('passes.floorStockToLeave', defaultPasses.floorStockToLeave ?? 0, { step: 0.05, range: { min: 0 } }),
  toggle('params.floorFinish', defaultACParams.floorFinish ?? false),
  { key: 'linking.floorHopMm', type: 'number', quantity: 'length', step: 0.1, range: { min: 0 }, default: defaultLinking.floorHopMm!, labelKey: 'ui2-opschema.wo3283:pocket.floorHop', helpKey: 'ui2-opschema.wo3283:pocket.help.floorHop', group: 'linking' },
  choice('adaptive.entry', 'adaptiveEntry', ['ramp_helical', 'plunge'], 'ramp_helical', { group: 'linking', name: 'entryType' }),
  quantity('percent', 'params.helixDiameter', defaultACParams.helixDiameter ?? 90, { group: 'linking', step: 5, range: { min: 10, max: 95 }, visible: helix }),
  quantity('angle', 'params.rampAngle', defaultACParams.rampAngle, { group: 'linking', step: 0.5, range: { min: 0.5, max: 30 }, visible: helix }),
  length('params.minHelixRadius', defaultACParams.minHelixRadius ?? 0.2, { group: 'linking', step: 0.01, range: { min: 0.01, max: 50 }, visible: helix }),
  toggle('params.integralWallFollow', defaultACParams.integralWallFollow ?? false, { group: 'linking', help: true }),
  quantity('percent', 'adaptive.wallRide', DEFAULT_WALL_RIDE_FACTOR * 100, {
    group: 'linking', step: 10, range: { min: 10, max: 1000 }, name: 'wallRide', visible: v => v['params.integralWallFollow'] === true,
  }),
  toggle('params.wallCleanupAsWeGo', defaultACParams.wallCleanupAsWeGo ?? false, { group: 'linking' }),
  quantity('percent', 'params.loopbackFilletPct', defaultACParams.loopbackFilletPct ?? 25, {
    group: 'linking', step: 5, range: { min: 5, max: 100 }, visible: v => v['params.wallCleanupAsWeGo'] === true,
  }),
  toggle('params.wallFinish', false, { group: 'linking' }),
  choice('params.wallFinishMode', 'wallFinishMode', ['final', 'each_stepdown', 'final_to_size'], 'final', { group: 'linking', visible: v => v['params.wallFinish'] === true }),
  length('linking.leadInRadius', 0, { group: 'linking', range: { min: 0, max: 50 }, name: 'wallLeadIn', visible: v => v['params.wallFinish'] === true }),
  length('linking.leadOutRadius', 0, { group: 'linking', range: { min: 0, max: 50 }, name: 'wallLeadOut', visible: v => v['params.wallFinish'] === true }),
  ...planarPlanParams,
  minimizeZTravel,
]

export const ADAPTIVE_SCHEMA = defineOpSchema({ opType: 'adaptive_clearing_2d', params }, {
  absent: {
    'params.clearanceAllowanceMm': DEFAULT_CLEARANCE_ALLOWANCE_MM,
    'params.boundarySource': 'geometry',
    'params.tolerance': 0.05,
    'params.floorFinish': false,
    'params.helixDiameter': 90,
    'params.minHelixRadius': 0.2,
    'params.integralWallFollow': false,
    'params.wallCleanupAsWeGo': false,
    'params.loopbackFilletPct': 25,
    'params.wallFinish': false,
    'params.wallFinishMode': 'final',
    'passes.floorStockToLeave': 0,
    'linking.floorHopMm': defaultLinking.floorHopMm!,
  },
  storedReads: (key, stored) => clearanceStoredRead(key, stored)
    && (key !== 'linking.floorHopMm' || (typeof stored === 'number' && Number.isFinite(stored) && stored >= 0)),
  virtual: {
    ...planarPlanVirtual,
    'adaptive.direction': {
      read: (op: StoredOperation) => recordOf(op.params).climb === false ? 'conventional' : 'climb',
      write: value => ({ 'params.climb': value !== 'conventional' }),
    },
    'adaptive.entry': {
      read: (op: StoredOperation) => recordOf(op.linking).entryType === 'plunge' ? 'plunge' : 'ramp_helical',
      write: value => ({ 'linking.entryType': value === 'plunge' ? 'plunge' : 'ramp_helical' }),
    },
    // the dialog shows the wall ride as a percent of the straight distance; it stores the factor
    'adaptive.wallRide': {
      read: (op: StoredOperation) => {
        const factor = recordOf(op.params).integralWallFollowLengthFactor
        return (typeof factor === 'number' && Number.isFinite(factor) && factor > 0 ? factor : DEFAULT_WALL_RIDE_FACTOR) * 100
      },
      write: value => ({
        'params.integralWallFollowLengthFactor': typeof value === 'number' && Number.isFinite(value) && value > 0 ? value / 100 : DEFAULT_WALL_RIDE_FACTOR,
      }),
    },
  },
  heightAuthoring: ['params.boundarySource', 'params.geometryId'],
})
