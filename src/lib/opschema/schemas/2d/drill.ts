// WO-3295: Drill. The canned cycle and its peck, chip-break and dwell fields (with the Properties
// panel's peck decrement and minimum peck), the hole order, the between-hole retract and the
// breakthrough past each floor. The per-hole depth table and the model depths author the height
// plan, so they stay with the height editor.
import { defaultDrillParams } from '../../../../kernel/parameterDefaults'
import { defineOpSchema, type ParamDecl, type ParamValues } from '../..'
import {
  DEFAULT_CLEARANCE_ALLOWANCE_MM, choice, clearanceAllowance, clearanceStoredRead, geometrySlot, length, quantity, toolSlot, minimizeZTravel,
} from './shared'
import { drillBorePlanParams, drillBorePlanVirtual } from './drillBorePlan'

const pecks = (v: ParamValues) => v['params.cycleType'] === 'peck' || v['params.cycleType'] === 'chip_break'

export const HOLE_ORDERS = ['nearest_neighbor', 'by_x', 'by_y', 'none'] as const

const params: readonly ParamDecl[] = [
  toolSlot,
  clearanceAllowance,
  geometrySlot(),
  length('params.breakthroughMm', defaultDrillParams.breakthroughMm ?? 0, { group: 'heights', step: 0.1, range: { min: 0 }, name: 'breakthrough', help: true }),
  choice('params.cycleType', 'drillCycle', ['auto', 'simple', 'peck', 'chip_break', 'dwell', 'tap'], defaultDrillParams.cycleType, { name: 'drillCycle' }),
  length('params.peckDepth', defaultDrillParams.peckDepth, { range: { min: 0.1 }, visible: pecks }),
  length('params.peckDecrement', null, { step: 0.1, range: { min: 0 }, visible: pecks }),
  length('params.minPeckDepth', null, { step: 0.1, range: { min: 0.01 }, visible: pecks }),
  length('params.chipBreakRetract', defaultDrillParams.chipBreakRetract, { step: 0.25, range: { min: 0.1, max: 10 }, visible: v => v['params.cycleType'] === 'chip_break' }),
  quantity('time', 'params.dwell', defaultDrillParams.dwell, { step: 0.1, range: { min: 0 }, visible: v => v['params.cycleType'] === 'dwell' }),
  choice('params.sortStrategy', 'holeOrder', HOLE_ORDERS, defaultDrillParams.sortStrategy, { name: 'holeOrder', advanced: true }),
  choice('params.retractMode', 'retractMode', ['clearance', 'retract'], defaultDrillParams.retractMode, { group: 'linking', name: 'betweenHoles' }),
  ...drillBorePlanParams,
  minimizeZTravel,
]

export const DRILL_SCHEMA = defineOpSchema({ opType: 'drill', params }, {
  absent: { 'params.clearanceAllowanceMm': DEFAULT_CLEARANCE_ALLOWANCE_MM, 'params.breakthroughMm': 0, 'params.cycleType': 'auto' },
  storedReads: clearanceStoredRead,
  virtual: drillBorePlanVirtual,
  heightAuthoring: ['params.geometryId'],
})
