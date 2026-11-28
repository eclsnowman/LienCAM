// WO-3295: Contour. Every field the old Contour editors show: the side (closed loops) or the cut
// side (open paths), the direction, the cutting strategy (read from the passes as the dialog and
// the Properties panel read it, and stored through contourPassParamsForMode as the panel stores
// it), trochoidal roughing, corner relief, the entry and the holding tabs.
import { profileLinking } from './profileLinking'
import { defaultContourParams, defaultPasses } from '../../../../kernel/parameterDefaults'
import { CORNER_RELIEF_STYLES, gentleEngagementLimits } from '../../../cam/cornerRelief2d'
import { trochoidalFieldLimits } from '../../../cam/trochoidal2d'
import {
  DEFAULT_CONTOUR_TABS, contourPassParamsForMode, deriveContourMode, type ContourCuttingStrategy,
} from '../../../cam/types'
import { defineOpSchema, type ParamDecl, type ParamValues, type StoredOperation } from '../..'
import {
  DEFAULT_CLEARANCE_ALLOWANCE_MM, choice, clearanceAllowance, clearanceStoredRead, geometrySlot, length,
  quantity, toggle, toolSlot, minimizeZTravel,
} from './shared'
import { contourSmartHeightDraftFromIntent } from '../../../cam/smartHeights'
import { AUTO_MODE, bottomOf, planParam, registerHeightPlan } from './heightPlan'

export const CONTOUR_STRATEGIES = ['cut_at_geometry', 'roughing_only', 'rough_finish_each', 'rough_finish_final'] as const

const closed = (v: ParamValues) => v['params.pathType'] !== 'open'
const roughing = (v: ParamValues) => v['contour.strategy'] !== 'cut_at_geometry'
const relieved = (v: ParamValues) => closed(v) && v['params.cornerRelief'] !== 'none'
const tabbed = (v: ParamValues) => closed(v) && v['params.tabs'] === true

const recordOf = (v: unknown): Readonly<Record<string, unknown>> => (v !== null && typeof v === 'object' ? v as Record<string, unknown> : {})

/** WO-3388: the window's Contour Target End choices, after the starting policy (auto). */
export const CONTOUR_END_MODES = [AUTO_MODE, 'selected_feature', 'stock_bottom', 'through_stock', 'model_bottom', 'explicit_depth'] as const
const CONTOUR_END = 'heightPlan.mode'
const CONTOUR_THROUGH = 'heightPlan.throughAllowanceMm'
const CONTOUR_TARGET = 'heightPlan.explicitTargetWcsMm'
/** The window's breakthrough past the stock bottom for a new through-stock Contour. */
const CONTOUR_THROUGH_MM = 0.5
registerHeightPlan('contour_2d', intent => ({ ...contourSmartHeightDraftFromIntent(intent) }))

const params: readonly ParamDecl[] = [
  toolSlot,
  clearanceAllowance,
  geometrySlot(),
  choice('params.pathType', 'pathType', ['closed', 'open'], 'closed', { group: 'geometry' }),
  choice('params.side', 'contourSide', ['outer', 'inner', 'auto'], defaultContourParams.side, { group: 'geometry', name: 'contourSide', visible: closed }),
  choice('params.openSide', 'openSide', ['left', 'right'], 'left', { group: 'geometry', visible: v => !closed(v) }),
  choice('params.direction', 'direction', ['climb', 'conventional'], defaultContourParams.direction, { group: 'geometry' }),
  length('passes.stepdown', defaultPasses.stepdown, { range: { min: 0.01 } }),
  choice('contour.strategy', 'contourStrategy', CONTOUR_STRATEGIES, 'cut_at_geometry', { name: 'contourStrategy', help: true }),
  choice('params.roughingStyle', 'roughingStyle', ['offset', 'trochoidal'], 'offset', { visible: v => closed(v) && roughing(v) }),
  length('params.trochoidalWidth', null, { name: 'channelWidth', visible: v => closed(v) && roughing(v) && v['params.roughingStyle'] === 'trochoidal' }),
  length('params.trochoidalAdvance', null, { step: 0.1, name: 'advancePerOrbit', visible: v => closed(v) && roughing(v) && v['params.roughingStyle'] === 'trochoidal' }),
  length('passes.stockToLeave', defaultPasses.stockToLeave, { step: 0.05, range: { min: 0 }, visible: roughing }),
  length('passes.floorStockToLeave', defaultPasses.floorStockToLeave ?? 0, { step: 0.05, range: { min: 0 }, visible: roughing }),
  quantity('count', 'passes.finishPasses', defaultPasses.finishPasses, {
    range: { min: 1 }, visible: v => v['contour.strategy'] === 'rough_finish_each' || v['contour.strategy'] === 'rough_finish_final',
  }),
  quantity('count', 'passes.springPasses', defaultPasses.springPasses, { range: { min: 0 }, advanced: true }),
  choice('params.cornerRelief', 'corner', CORNER_RELIEF_STYLES, 'none', { group: 'custom:corners', advanced: true, help: true, visible: closed }),
  toggle('params.cornerReliefGentle', false, { group: 'custom:corners', advanced: true, visible: relieved }),
  length('params.cornerReliefEngagement', null, { group: 'custom:corners', step: 0.1, advanced: true, visible: v => relieved(v) && v['params.cornerReliefGentle'] === true }),
  ...profileLinking({ key: 'passes.overlapMm', default: 1, max: 50, visible: closed }),
  toggle('params.tabs', defaultContourParams.tabs, { group: 'linking', visible: closed }),
  length('params.tabWidth', DEFAULT_CONTOUR_TABS.width, { group: 'linking', range: { min: 0.1 }, visible: tabbed }),
  length('params.tabHeight', DEFAULT_CONTOUR_TABS.height, { group: 'linking', range: { min: 0.1 }, visible: tabbed }),
  quantity('count', 'params.tabCount', DEFAULT_CONTOUR_TABS.count, { group: 'linking', range: { min: 1, max: 50 }, visible: tabbed }),
  choice('params.tabShape', 'tabShape', ['box', 'triangular'], 'triangular', { group: 'linking', visible: tabbed }),
  choice(CONTOUR_END, 'contourEnd', CONTOUR_END_MODES, AUTO_MODE, { group: 'heights', name: 'targetEnd', help: true }),
  length(CONTOUR_THROUGH, CONTOUR_THROUGH_MM, { group: 'heights', step: 0.1, range: { min: 0 }, name: 'pastStockBottom', visible: v => v[CONTOUR_END] === 'through_stock' }),
  length(CONTOUR_TARGET, null, { group: 'heights', name: 'targetEndWcs', visible: v => v[CONTOUR_END] === 'explicit_depth' }),
  minimizeZTravel,
]

export const CONTOUR_SCHEMA = defineOpSchema({ opType: 'contour_2d', params }, {
  absent: {
    'params.clearanceAllowanceMm': DEFAULT_CLEARANCE_ALLOWANCE_MM,
    'params.entryPolicy': 'authored',
    'params.pathType': 'closed',
    'params.openSide': 'left',
    'params.roughingStyle': 'offset',
    'params.cornerRelief': 'none',
    'params.cornerReliefGentle': false,
    'params.tabWidth': DEFAULT_CONTOUR_TABS.width,
    'params.tabHeight': DEFAULT_CONTOUR_TABS.height,
    'params.tabCount': DEFAULT_CONTOUR_TABS.count,
    'params.tabShape': 'triangular',
    'passes.floorStockToLeave': 0,
    'passes.overlapMm': 0,
  },
  storedReads: clearanceStoredRead,
  virtual: {
    [CONTOUR_END]: planParam('mode', () => AUTO_MODE, (value, op, plan) => ({
      ...(value === 'explicit_depth' && plan.mode !== 'explicit_depth' ? { explicitTargetWcsMm: bottomOf(op) } : {}),
      ...(value === 'through_stock' && plan.mode !== 'through_stock' ? { throughAllowanceMm: CONTOUR_THROUGH_MM } : {}),
    })),
    [CONTOUR_THROUGH]: planParam('throughAllowanceMm', () => CONTOUR_THROUGH_MM),
    [CONTOUR_TARGET]: planParam('explicitTargetWcsMm', () => null),
    'contour.strategy': {
      read: (op: StoredOperation) => deriveContourMode(recordOf(op.passes) as { stockToLeave?: number; finishPasses?: number },
        recordOf(op.params).contourFinishMode as 'final' | 'each_stepdown' | undefined),
      // the Properties panel's strategy select (commitContourCuttingStrategy)
      write: (value, op) => {
        const passes = recordOf(op.passes)
        const mapped = contourPassParamsForMode(value as ContourCuttingStrategy, {
          stockToLeave: Number(passes.stockToLeave ?? 0), finishPasses: Number(passes.finishPasses ?? 0),
        })
        return { 'passes.stockToLeave': mapped.stockToLeave, 'passes.finishPasses': mapped.finishPasses, 'params.contourFinishMode': mapped.contourFinishMode }
      },
    },
  },
  range: (key, { toolDiameter }) => {
    if (toolDiameter === undefined || toolDiameter <= 0) return undefined
    if (key === 'params.trochoidalWidth') return trochoidalFieldLimits(toolDiameter).width
    if (key === 'params.trochoidalAdvance') return trochoidalFieldLimits(toolDiameter).advance
    if (key === 'params.cornerReliefEngagement') return gentleEngagementLimits(toolDiameter)
    return undefined
  },
  heightAuthoring: ['params.geometryId', 'params.pathType'],
})
