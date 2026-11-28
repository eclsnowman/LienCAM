// WO-3295: Chamfer. The chamfer width and tip offset (an edit on a stored chamfer re-authors its
// height formula, as the Properties panel does), the overlap, the direction, the entry policy
// and, for an authored entry, the plunge or ramp. Which side of each loop is cut and the datum
// plane are picked with the edges, in the geometry picker and the height editor.
import { profileLinking } from './profileLinking'
import { defaultChamferParams } from '../../../../kernel/parameterDefaults'
import { rebuildChamferSmartHeightFormulaIntent, validatePersistedSmartHeightState } from '../../../cam/smartHeights'
import { defineOpSchema, type ParamDecl, type StoredOperation, type VirtualParam } from '../..'
import {
  DEFAULT_CLEARANCE_ALLOWANCE_MM, choice, clearanceAllowance, clearanceStoredRead, geometrySlot, length, DATUM_KEY, datumVirtual, planeOffset, referencePlane, toolSlot,
  minimizeZTravel,
} from './shared'

const params: readonly ParamDecl[] = [
  toolSlot,
  clearanceAllowance,
  geometrySlot(),
  length('params.chamferWidth', defaultChamferParams.chamferWidth, { step: 0.1, range: { min: 0.05, max: 50 }, help: true }),
  // P7 (the owner 11-25): empty = Auto (the Chamfer picks it when it generates, then shows the value
  // it used); a typed value wins. Clearing it goes back to Auto.
  { ...length('params.tipOffset', null, { step: 0.05, range: { min: 0, max: 50 }, help: true }),
    placeholderKey: 'ui2-operation-card.wo3295:choice.profileSize.auto' },
  choice('params.direction', 'direction', ['climb', 'conventional'], defaultChamferParams.direction),
  ...profileLinking({ key: 'params.overlapMm', default: defaultChamferParams.overlapMm, max: 20 }),
  // WO-3388 slice 6: the window's chamfer reference plane and its Z offset
  referencePlane(defaultChamferParams.heightReference ?? 'geometry_face'),
  planeOffset,
  minimizeZTravel,
]

/** The stored smart height after a width or tip edit (commitChamferParams): re-authored when the
 *  chamfer has a valid Smart Height v2 formula, else left as it is. */
function rebuiltSmartHeight(op: StoredOperation, patch: { chamferWidthMm?: number; tipOffsetMm?: number }) {
  const validated = op.smartHeight === undefined ? undefined : validatePersistedSmartHeightState(op.smartHeight as never)
  if (!validated?.ok || validated.state.intent.policy.operationType !== 'chamfer') return op.smartHeight
  return { kind: 'smart_v2' as const, intent: rebuildChamferSmartHeightFormulaIntent({ intent: validated.state.intent, patch }) }
}

const recordOf = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' ? v as Record<string, unknown> : {})

/** P7: the tip offset field. Auto shows the value the last generate used (empty before one);
 *  a chamfer saved before Auto existed has no flag and shows its stored value. */
const tipOffsetVirtual: VirtualParam = {
  read: op => {
    const p = recordOf(op.params)
    if (p.tipOffsetAuto === true) {
      const used = recordOf(op.chamferTipOffset).usedMm
      return typeof used === 'number' && recordOf(op.chamferTipOffset).auto === true ? used : null
    }
    return typeof p.tipOffset === 'number' ? p.tipOffset : defaultChamferParams.tipOffset
  },
  write: value => (typeof value === 'number'
    ? { 'params.tipOffset': value, 'params.tipOffsetAuto': false }
    : { 'params.tipOffsetAuto': true }),
}

export const CHAMFER_SCHEMA = defineOpSchema({ opType: 'chamfer', params }, {
  absent: { 'params.clearanceAllowanceMm': DEFAULT_CLEARANCE_ALLOWANCE_MM, 'params.entryPolicy': 'authored' },
  storedReads: clearanceStoredRead,
  virtual: { ...datumVirtual, 'params.tipOffset': tipOffsetVirtual },
  linked: (key, value, _before, op, context) => {
    if (context.creating || typeof value !== 'number') return {}
    if (key === 'params.chamferWidth') return { smartHeight: rebuiltSmartHeight(op, { chamferWidthMm: value }) }
    if (key === 'params.tipOffset') return { smartHeight: rebuiltSmartHeight(op, { tipOffsetMm: value }) }
    return {}
  },
  heightAuthoring: ['params.geometryId', 'params.heightReference', 'params.planeOffset', DATUM_KEY],
})
