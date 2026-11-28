import { useSyncExternalStore } from 'react'
import { getUpdateOffer, subscribeUpdateOffer, type UpdateOffer } from '../../lib/update/updateOffer'

/** WO-3365: the one update offer store (src/lib/update/updateOffer.ts) for React surfaces. */
export function useUpdateOffer(): UpdateOffer {
  return useSyncExternalStore(subscribeUpdateOffer, getUpdateOffer, getUpdateOffer)
}
