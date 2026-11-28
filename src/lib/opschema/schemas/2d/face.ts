// WO-3295: Face. Every field the old Face editors show (the New Operation dialog's Geometry,
// Passes and Linking tabs and the Properties panel's Face rows), declared once with the limits of
// faceFieldBounds. The dialog's four strategy buttons store a pattern and a direction together;
// here the pattern is one choice and the direction shows for one-way passes, which stores the
// same two fields.
import { defaultFaceParams, defaultPasses } from '../../../../kernel/parameterDefaults'
import { defineOpSchema, type ParamDecl } from '../..'
import {
  FACE_PASS_ANGLE_BOUNDS, FACE_PASS_EXTENSION_BOUNDS, FACE_RADIAL_STOCK_BOUNDS, FACE_STEPDOWN_BOUNDS,
  FACE_STEPOVER_BOUNDS, FACE_STOCK_OFFSET_BOUNDS,
} from '../../../../components/modals/faceFieldBounds'
import {
  DEFAULT_CLEARANCE_ALLOWANCE_MM, choice, clearanceAllowance, clearanceStoredRead, geometrySlot, length, plungeOrRamp,
  quantity, toggle, toolSlot, minimizeZTravel,
} from './shared'
import { faceSmartHeightDraftFromIntent } from '../../../cam/smartHeights'
import { AUTO_MODE, bottomOf, planParam, registerHeightPlan } from './heightPlan'

/** WO-3388: the window's Finished face choices the card can make (a picked model face is the
 *  window's own pick, still to come). */
export const FACE_END_MODES = [AUTO_MODE, 'model_top', 'explicit_depth'] as const
const FACE_END = 'heightPlan.mode'
const FACE_TARGET = 'heightPlan.explicitTargetWcsMm'
registerHeightPlan('face', intent => ({ ...faceSmartHeightDraftFromIntent(intent) }))

const params: readonly ParamDecl[] = [
  toolSlot,
  clearanceAllowance,
  choice('params.boundarySource', 'faceBoundary', ['stock', 'geometry', 'rest'], defaultFaceParams.boundarySource, { group: 'geometry', name: 'faceBoundary' }),
  geometrySlot(v => v['params.boundarySource'] === 'geometry'),
  choice('params.pattern', 'facePattern', ['zigzag', 'one_way', 'offset', 'spiral'], defaultFaceParams.pattern, { name: 'facePattern', help: true }),
  choice('params.direction', 'direction', ['climb', 'conventional'], 'climb', { visible: v => v['params.pattern'] === 'one_way' }),
  length('passes.stepover', defaultPasses.stepover, { range: { min: FACE_STEPOVER_BOUNDS.min } }),
  length('passes.stepdown', defaultPasses.stepdown, { range: { min: FACE_STEPDOWN_BOUNDS.min, max: FACE_STEPDOWN_BOUNDS.max } }),
  length('passes.stockToLeave', defaultPasses.stockToLeave, { step: 0.05, range: { min: FACE_RADIAL_STOCK_BOUNDS.min } }),
  length('passes.floorStockToLeave', defaultPasses.floorStockToLeave ?? 0, { step: 0.05, range: { min: 0 } }),
  quantity('angle', 'params.passAngle', defaultFaceParams.passAngle, { step: 5, range: FACE_PASS_ANGLE_BOUNDS, advanced: true }),
  length('params.passExtension', defaultFaceParams.passExtension, { range: FACE_PASS_EXTENSION_BOUNDS, advanced: true }),
  length('params.stockOffset', defaultFaceParams.stockOffset, { range: FACE_STOCK_OFFSET_BOUNDS, advanced: true }),
  choice('params.boundaryContainment', 'containment', ['outside', 'center', 'inside'], defaultFaceParams.boundaryContainment, { advanced: true }),
  toggle('params.bothSidesPerLevel', defaultFaceParams.bothSidesPerLevel, { advanced: true }),
  toggle('params.finishPass', defaultFaceParams.finishPass, { advanced: true }),
  ...plungeOrRamp(),
  choice(FACE_END, 'faceEnd', FACE_END_MODES, AUTO_MODE, { group: 'heights', name: 'finishedFace', help: true }),
  length(FACE_TARGET, null, { group: 'heights', name: 'targetEndWcs', visible: v => v[FACE_END] === 'explicit_depth' }),
  minimizeZTravel,
]

export const FACE_SCHEMA = defineOpSchema({ opType: 'face', params }, {
  absent: { 'params.clearanceAllowanceMm': DEFAULT_CLEARANCE_ALLOWANCE_MM, 'passes.floorStockToLeave': 0 },
  storedReads: clearanceStoredRead,
  virtual: {
    [FACE_END]: planParam('mode', () => AUTO_MODE, (value, op, plan) => value === 'explicit_depth' && plan.mode !== 'explicit_depth' ? { explicitTargetWcsMm: bottomOf(op) } : {}),
    [FACE_TARGET]: planParam('explicitTargetWcsMm', () => null),
  },
  // the strategy buttons: zigzag passes go both ways, every other pattern starts climbing
  linked: (key, value) => key === 'params.pattern'
    ? { 'params.direction': value === 'zigzag' ? 'both_ways' : 'climb' }
    : {},
  // stepover and the radial stock stop at the tool's diameter in both old editors
  // (faceToolDiameterCap)
  range: (key, { toolDiameter }) => toolDiameter !== undefined && toolDiameter > 0
    && (key === 'passes.stepover' || key === 'passes.stockToLeave')
    ? { min: key === 'passes.stepover' ? FACE_STEPOVER_BOUNDS.min : FACE_RADIAL_STOCK_BOUNDS.min, max: toolDiameter }
    : undefined,
  heightAuthoring: ['params.boundarySource', 'params.geometryId'],
})
