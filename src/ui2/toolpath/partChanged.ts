// W5 (workflow plan step 8): an operation whose part was edited in Design says "Part changed:
// regenerate". The store records why an operation went out of date; 'parts' is the reason it
// records when a part the operation is computed against changed (a model edit, a sketch edit, a
// part moved), and 'configuration' when a placed copy switched configuration (B-05). Nothing here decides WHEN an operation is out of date: it only reads that reason.
import type { Operation } from '../../types'

/** True when the operation is out of date because a part it cuts changed. */
export function partChanged(op: Pick<Operation, 'status' | 'outdatedReason'>): boolean {
  const kind = op.outdatedReason?.kind
  return op.status === 'outdated' && (kind === 'parts' || kind === 'configuration')
}
