// Owner 11-13 (c): a roughing Pocket whose square corners stay over the normal cutter load
// even at the slowest corner feed says so in one line on its card, with an optional Switch
// to Adaptive Clearing. A hint only: nothing switches by itself.
import { useCamStore } from '../../store'
import { textFor } from '../../i18n'
import type { PocketParams } from '../../lib/cam/types'
import { units } from '../../lib/units'
import { adaptiveParamsFromPocket } from '../../store/pocketToAdaptive'
import type { Operation } from '../../types'
import { defaultOperationName, numberedOperationName } from '../../store/slices/toolpaths'

/** A cut at least this many stepovers wide (a full-width corner or first ring) earns the hint,
 *  measured before the load feed slows for it: a 2x corner slowed to half feed still reads 1.0x
 *  load, and is still the shape Adaptive avoids. */
export const CORNER_HINT_MIN_WIDTH = 2

/** The hint's line for this operation, or null. */
export function cornerLoadText(op: Pick<Operation, 'type' | 'status' | 'cornerLoad'>): string | null {
  const width = op.cornerLoad?.maxWidthRatio
  if (op.type !== 'pocket_2d' || op.status !== 'ready' || !(typeof width === 'number' && width >= CORNER_HINT_MIN_WIDTH)) return null
  return textFor('pocket-corner-load')('line', { width: units.format('none', width, { precision: 1, withUnit: false }) })
}

export { adaptiveParamsFromPocket }

/** Switch: the operation becomes Adaptive Clearing in place (one undo step); it then needs Generate. */
export function switchPocketToAdaptive(setupId: string, op: Operation): void {
  const store = useCamStore.getState()
  const setup = store.project.setups.find(s => s.id === setupId)
  // A default name ("Pocket 2") follows the type; a name the operator typed stays.
  const n = Number(/(\d+)$/.exec(op.name)?.[1])
  const renamed = setup && n > 0 && op.name === numberedOperationName('pocket_2d', n)
  const intent = op.smartHeight?.intent as { policy?: Record<string, unknown> } | undefined
  const retyped = op.smartHeight && intent?.policy
    ? { ...op.smartHeight, intent: { ...intent, policy: { ...intent.policy, operationType: 'adaptive_clearing_2d' } } }
    : undefined
  store.executeCamCommands([{ kind: 'operation.update', setupId, operationId: op.id, patch: {
    type: 'adaptive_clearing_2d',
    ...(renamed ? { name: defaultOperationName('adaptive_clearing_2d', setup) } : {}),
    // Pocket and Adaptive share the same Smart Height variants: the authored heights carry over.
    ...(retyped ? { smartHeight: retyped } : {}),
    params: adaptiveParamsFromPocket(op.params as unknown as PocketParams) as unknown as Operation['params'],
    status: 'pending', toolpathMoves: undefined, estimatedCutTimeMs: undefined, cornerLoad: undefined,
  } }])
}
