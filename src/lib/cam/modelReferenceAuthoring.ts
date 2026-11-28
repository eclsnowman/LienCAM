// WO-3388 follow-up slice 3: the one author of an operation's durable model references, moved
// unchanged from the New Operation window (NewOperationModalBody.tsx, which re-exports it) so the
// Operation card writes the same references for the same picks.
import { LEGACY_MODEL_ITEM_ID } from '../../doc/documentHolder'
import type { ModelReference, ModelReferenceRole } from './types'

/** Every newly authored keyed-item reference carries the compound Model
 *  Item/body identity. Omission remains the persisted spelling for the legacy
 *  item only; it is never emitted for a non-legacy source. */
export function authorModelReference(
  modelItemId: string,
  bodyId: string,
  stableIds: readonly string[],
  role: ModelReferenceRole,
): ModelReference {
  return {
    ...(modelItemId === LEGACY_MODEL_ITEM_ID ? {} : { modelItemId }),
    bodyId,
    stableIds: [...stableIds],
    role,
  }
}
