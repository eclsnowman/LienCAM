// WO-3295: V-carve. The carve depth (the bit's own limit or a flat depth), the start depth, the
// stepdown, how flat floors are cleared (with the V-bit, or left) and the ring stepover, the
// outline allowance and the tolerance - the old dialog's fields. A depth edit on a stored carve
// re-authors its height formula as the Properties panel does (commitVCarveParams). Clearing the
// floors with a separate end mill adds a second operation, so that choice stays in the full editor.
import { defaultPasses, defaultVCarveParams } from '../../../../kernel/parameterDefaults'
import { rebuildVCarveSmartHeightIntent, validatePersistedSmartHeightState } from '../../../cam/smartHeights'
import type { VCarveFlatClearing } from '../../../cam/types'
import { defineOpSchema, type ParamDecl, type ParamValues, type StoredOperation } from '../..'
import {
  DEFAULT_CLEARANCE_ALLOWANCE_MM, choice, clearanceAllowance, clearanceStoredRead, geometrySlot, length, todayHelp, toolSlot, minimizeZTravel, planeOffset, referencePlane, DATUM_KEY, datumVirtual,
} from './shared'

export const VCARVE_DEPTH_MODE_KEY = 'vcarve.depthMode'
export const VCARVE_FLOORS_KEY = 'vcarve.floors'
export const VCARVE_FLOOR_STEPOVER_KEY = 'vcarve.floorStepover'
/** The flat depth a carve takes when the operator first asks for one (both old editors use 2). */
export const VCARVE_FIRST_FLAT_DEPTH_MM = 2

const recordOf = (v: unknown): Readonly<Record<string, unknown>> => (v !== null && typeof v === 'object' ? v as Record<string, unknown> : {})
const flatClearingOf = (op: StoredOperation): VCarveFlatClearing =>
  ({ ...defaultVCarveParams.flatClearing, ...recordOf(recordOf(op.params).flatClearing) }) as VCarveFlatClearing
const flatDepthOf = (op: StoredOperation): number | undefined => {
  const v = recordOf(op.params).flatDepthMm
  return typeof v === 'number' ? v : undefined
}
const flat = (v: ParamValues) => v[VCARVE_DEPTH_MODE_KEY] === 'flat'

const params: readonly ParamDecl[] = [
  toolSlot,
  clearanceAllowance,
  geometrySlot(),
  choice(VCARVE_DEPTH_MODE_KEY, 'carveDepth', ['tool_limit', 'flat'], 'tool_limit', { group: 'heights', name: 'carveDepth', help: true }),
  length('params.flatDepthMm', VCARVE_FIRST_FLAT_DEPTH_MM, { group: 'heights', step: 0.1, range: { min: 0.05, max: 50 }, name: 'flatDepth', help: todayHelp('flatDepth'), visible: flat }),
  length('params.startDepthMm', defaultVCarveParams.startDepthMm, { group: 'heights', step: 0.1, range: { min: 0, max: 50 }, name: 'startDepth', help: todayHelp('startDepth') }),
  length('passes.stepdown', defaultPasses.stepdown, { range: { min: 0 }, help: todayHelp('stepdown') }),
  choice(VCARVE_FLOORS_KEY, 'carveFloors', ['vbit', 'tool', 'none'], 'vbit', { name: 'carveFloors', help: true }),
  length(VCARVE_FLOOR_STEPOVER_KEY, defaultVCarveParams.flatClearing.stepoverMm, {
    step: 0.1, range: { min: 0.05, max: 20 }, name: 'floorStepover', help: todayHelp('floorStep'), visible: v => v[VCARVE_FLOORS_KEY] !== 'none',
  }),
  length('params.allowanceMm', defaultVCarveParams.allowanceMm, { step: 0.05, range: { min: -10, max: 10 }, name: 'allowance', help: todayHelp('allowance'), advanced: true }),
  length('params.tolerance', defaultVCarveParams.tolerance, { step: 0.005, range: { min: 0.001, max: 1 }, help: todayHelp('tolerance'), advanced: true }),
  referencePlane(defaultVCarveParams.heightReference ?? 'stock_top'), planeOffset,
  minimizeZTravel,
]

/** The stored smart height after a depth edit (commitVCarveParams): re-authored when the carve has
 *  a valid Smart Height v2 formula, else left as it is. */
function rebuiltSmartHeight(op: StoredOperation, setupId: string | undefined, patch: { startDepthMm?: number; flatDepthMm?: number | null }) {
  const validated = op.smartHeight === undefined ? undefined : validatePersistedSmartHeightState(op.smartHeight as never)
  if (!validated?.ok || validated.state.intent.policy.operationType !== 'vcarve' || setupId === undefined) return op.smartHeight
  return {
    kind: 'smart_v2' as const,
    intent: rebuildVCarveSmartHeightIntent({
      intent: validated.state.intent,
      setupId,
      patch: {
        ...(patch.startDepthMm !== undefined ? { startDepthMm: patch.startDepthMm } : {}),
        ...('flatDepthMm' in patch
          ? { flatDepth: typeof patch.flatDepthMm === 'number' ? { kind: 'explicit' as const, depthMm: patch.flatDepthMm } : { kind: 'tool_limit' as const } }
          : {}),
      },
    }),
  }
}

export const VCARVE_SCHEMA = defineOpSchema({ opType: 'vcarve', params }, {
  absent: { 'params.clearanceAllowanceMm': DEFAULT_CLEARANCE_ALLOWANCE_MM },
  storedReads: clearanceStoredRead,
  virtual: {
    ...datumVirtual,
    [VCARVE_DEPTH_MODE_KEY]: {
      read: op => (flatDepthOf(op) === undefined ? 'tool_limit' : 'flat'),
      write: (value, op) => ({ 'params.flatDepthMm': value === 'flat' ? flatDepthOf(op) ?? VCARVE_FIRST_FLAT_DEPTH_MM : undefined }),
    },
    // unset flat depth reads as the depth the carve takes when it is asked for one
    'params.flatDepthMm': {
      read: op => flatDepthOf(op) ?? VCARVE_FIRST_FLAT_DEPTH_MM,
      write: value => ({ 'params.flatDepthMm': value }),
    },
    [VCARVE_FLOORS_KEY]: {
      read: op => flatClearingOf(op).mode,
      write: (value, op) => ({ 'params.flatClearing': { ...flatClearingOf(op), mode: value } }),
    },
    [VCARVE_FLOOR_STEPOVER_KEY]: {
      read: op => flatClearingOf(op).stepoverMm,
      write: (value, op) => ({ 'params.flatClearing': { ...flatClearingOf(op), stepoverMm: value } }),
    },
  },
  // a separate clearing end mill adds an operation, so it is chosen in the full editor; a carve
  // that has one still shows it
  choices: key => (key === VCARVE_FLOORS_KEY ? ['vbit', 'none'] : undefined),
  linked: (key, value, _before, op, context) => {
    if (context.creating) return {}
    if (key === 'params.startDepthMm' && typeof value === 'number') {
      return { smartHeight: rebuiltSmartHeight(op, context.setupId, { startDepthMm: value }) }
    }
    if (key === 'params.flatDepthMm' && typeof value === 'number') {
      return { smartHeight: rebuiltSmartHeight(op, context.setupId, { flatDepthMm: value }) }
    }
    if (key === VCARVE_DEPTH_MODE_KEY) {
      const flatDepthMm = value === 'flat' ? flatDepthOf(op) ?? VCARVE_FIRST_FLAT_DEPTH_MM : null
      return { smartHeight: rebuiltSmartHeight(op, context.setupId, { flatDepthMm }) }
    }
    return {}
  },
  heightAuthoring: ['params.geometryId', 'params.heightReference', 'params.planeOffset', DATUM_KEY],
})
