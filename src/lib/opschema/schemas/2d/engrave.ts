// WO-3295: Engrave. The mode (trace or V-engrave), the trace style with its trochoidal slot, the
// V-engrave depth from a line width, the stepdown and axial offset, the curves it follows, the
// tool position and its offset, the travel direction and the lead arcs - the old dialog's fields.
// The depth, the line width and the axial offset author the height plan, and so do the curves
// it follows, so on a stored engrave they change through the height editor (as the Properties
// panel has them). A new engrave takes its explicit depth here, as the dialog's Heights tab
// asks for it.
import { defaultEngraveParams, defaultLinking, defaultPasses } from '../../../../kernel/parameterDefaults'
import { trochoidalFieldLimits } from '../../../cam/trochoidal2d'
import { defineOpSchema, type ParamDecl, type ParamValues } from '../..'
import {
  DEFAULT_CLEARANCE_ALLOWANCE_MM, choice, clearanceAllowance, clearanceStoredRead, geometrySlot, length, DATUM_KEY, datumVirtual, planeOffset, referencePlane, todayHelp, toggle,
  toolSlot, minimizeZTravel,
} from './shared'
import { engraveSmartHeightDraftFromIntent } from '../../../cam/smartHeights'
import { currentHeightPlan, planParam, registerHeightPlan } from './heightPlan'

/** WO-3388 slice 6: the window's Flat depth / Follow the surface, in the height plan. */
const FOLLOW_SURFACE = 'heightPlan.followSurface'
registerHeightPlan('engrave', intent => {
  const draft = engraveSmartHeightDraftFromIntent(intent)
  return { followSurface: draft.followSurface === true, ...(draft.depth.kind === 'explicit' ? { explicitDepthMm: draft.depth.depthMm } : {}) }
})

/** The explicit depth of a new engrave (the dialog's Heights tab field). It lives in the new
 *  operation's draft: creating moves it into the height plan. A stored engrave reads it back from
 *  its formula's explicit depth, as the window's edit does (WO-3388 quick fix: it read empty), and
 *  is empty only when its depth is not an explicit one (from the line width). */
export const ENGRAVE_DEPTH_KEY = 'draft.engraveDepth'
const recordOf = (v: unknown): Readonly<Record<string, unknown>> => (v !== null && typeof v === 'object' ? v as Record<string, unknown> : {})

const onLine = (v: ParamValues) => v['params.mode'] === 'trace' && v['params.side'] === 'center'
const trochoidal = (v: ParamValues) => onLine(v) && v['params.engraveStyle'] === 'trochoidal'
const vEngrave = (v: ParamValues) => v['params.mode'] === 'engrave'
const widthDepth = (v: ParamValues) => vEngrave(v) && v['params.useWidthForDepth'] === true

const params: readonly ParamDecl[] = [
  toolSlot,
  clearanceAllowance,
  geometrySlot(),
  toggle('params.includeOpen', defaultEngraveParams.includeOpen, { group: 'geometry', name: 'includeOpen', help: todayHelp('open') }),
  toggle('params.includeClosed', defaultEngraveParams.includeClosed, { group: 'geometry', name: 'includeClosed', help: todayHelp('closed') }),
  referencePlane(defaultEngraveParams.heightReference ?? 'stock_top'),
  planeOffset,
  toggle(FOLLOW_SURFACE, false, { group: 'heights', name: 'followSurface' }),
  length(ENGRAVE_DEPTH_KEY, null, { group: 'heights', step: 0.1, range: { min: 0.01 }, name: 'engraveDepth', help: todayHelp('depth'), visible: v => !widthDepth(v) }),
  choice('params.mode', 'engraveMode', ['trace', 'engrave'], defaultEngraveParams.mode, { name: 'engraveMode', help: todayHelp('mode') }),
  choice('params.engraveStyle', 'engraveStyle', ['plain', 'trochoidal'], 'plain', { name: 'engraveStyle', help: todayHelp('style'), visible: onLine }),
  length('params.trochoidalWidth', null, { name: 'slotWidth', help: todayHelp('slotWidth'), visible: trochoidal }),
  length('params.trochoidalAdvance', null, { step: 0.1, name: 'advancePerOrbit', help: todayHelp('advance'), visible: trochoidal }),
  toggle('params.useWidthForDepth', defaultEngraveParams.useWidthForDepth, { name: 'useWidthForDepth', help: todayHelp('widthDepth'), visible: vEngrave }),
  length('params.targetLineWidth', defaultEngraveParams.targetLineWidth, { step: 0.1, range: { min: 0.05, max: 20 }, help: todayHelp('lineWidth'), visible: widthDepth }),
  length('passes.stepdown', defaultPasses.stepdown, { range: { min: 0.01 }, help: todayHelp('stepdown') }),
  length('params.axialOffset', defaultEngraveParams.axialOffset, { step: 0.05, range: { min: -50, max: 50 }, help: todayHelp('axial') }),
  choice('params.side', 'engraveSide', ['center', 'left', 'right'], defaultEngraveParams.side, { name: 'toolPosition', help: todayHelp('side'), advanced: true }),
  length('params.sideOffset', defaultEngraveParams.sideOffset, { step: 0.1, range: { min: 0, max: 50 }, help: todayHelp('sideOffset'), advanced: true, visible: v => v['params.side'] !== 'center' }),
  choice('params.direction', 'engraveDirection', ['as_drawn', 'climb', 'conventional'], defaultEngraveParams.direction, { group: 'linking', name: 'travelDirection', help: todayHelp('direction') }),
  length('linking.leadInRadius', defaultLinking.leadInRadius, { group: 'linking', range: { min: 0, max: 50 }, name: 'leadInRadius', help: todayHelp('leadIn'), advanced: true }),
  length('linking.leadOutRadius', defaultLinking.leadOutRadius, { group: 'linking', range: { min: 0, max: 50 }, name: 'leadOutRadius', help: todayHelp('leadOut'), advanced: true }),
  minimizeZTravel,
]

export const ENGRAVE_SCHEMA = defineOpSchema({ opType: 'engrave', params }, {
  absent: { 'params.clearanceAllowanceMm': DEFAULT_CLEARANCE_ALLOWANCE_MM, 'params.engraveStyle': 'plain' },
  storedReads: clearanceStoredRead,
  virtual: {
    ...datumVirtual,
    [FOLLOW_SURFACE]: planParam('followSurface', () => false),
    [ENGRAVE_DEPTH_KEY]: {
      read: op => {
        const entered = recordOf(op.draft).engraveDepth
        if (typeof entered === 'number') return entered
        const planned = op.smartHeight === undefined ? undefined : currentHeightPlan(op).explicitDepthMm
        return typeof planned === 'number' ? planned : null
      },
      write: value => ({ [ENGRAVE_DEPTH_KEY]: value }),
    },
  },
  range: (key, { toolDiameter }) => {
    if (toolDiameter === undefined || toolDiameter <= 0) return undefined
    if (key === 'params.trochoidalWidth') return trochoidalFieldLimits(toolDiameter).width
    if (key === 'params.trochoidalAdvance') return trochoidalFieldLimits(toolDiameter).advance
    return undefined
  },
  heightAuthoring: [
    'params.geometryId', 'params.includeOpen', 'params.includeClosed', ENGRAVE_DEPTH_KEY,
    'params.useWidthForDepth', 'params.targetLineWidth', 'params.axialOffset',
    'params.heightReference', 'params.planeOffset', DATUM_KEY, FOLLOW_SURFACE,
  ],
})
