import { textFor, useText } from '../../i18n'
const tx = textFor('cam-operations-new-operation')
// WO-1683: the fact that the reach trim (WO-1565/1678) stopped this operation
// short of full depth, shown on the operation itself - never a refusal, never
// a modal or banner (COHESION-STANDARD sections 13 and 17).

import { positionNumber } from '../../lib/machine/positionFrames'
import type { OperationReachShortfall } from '../../lib/cam/holderClearanceGate'
import { isDepthShort } from '../../store'

export { isDepthShort }

/** This field is never user-authored, but it round-trips through a saved
 *  project like any other operation field, so a hand-edited or corrupted file
 *  can hand it a malformed value - read it as absent rather than throw. */
export function isValidReachShortfall(value: unknown): value is OperationReachShortfall {
  const v = value as Partial<OperationReachShortfall> | null | undefined
  return !!v && Number.isFinite(v.reachedZ) && Number.isFinite(v.askedZ) && Number.isFinite(v.uncutMm)
}

/** C-08: "Stopped short" only when the depth asked was not reached; a trim that left the depth
 *  reached but cut some path out says just that, in one plain line. */
export function reachShortfallMessage(shortfall: OperationReachShortfall): string {
  const uncut = shortfall.uncutMm.toFixed(1)
  // rule 11: the remedy is the console line's, from what stopped the first cut (an older result
  // without a blocker reads as reach, the words it always showed) - depth reached or not
  if (!isDepthShort(shortfall)) {
    const trimmed = shortfall.blocker === 'fit' ? 'ReachShortfallNotice.trimmedFit'
      : shortfall.blocker === 'workholding' ? 'ReachShortfallNotice.trimmedWorkholding' : 'ReachShortfallNotice.trimmed'
    return tx(trimmed, { uncut })
  }
  const key = shortfall.blocker === 'fit' ? 'ReachShortfallNotice.messageFit'
    : shortfall.blocker === 'workholding' ? 'ReachShortfallNotice.messageWorkholding' : 'ReachShortfallNotice.message'
  return tx(key, { reached: positionNumber(shortfall.reachedZ), asked: positionNumber(shortfall.askedZ), uncut })
}

export interface ReachShortfallNoticeProps {
  readonly shortfall: OperationReachShortfall
}

export function ReachShortfallNotice({ shortfall }: ReachShortfallNoticeProps) {
  useText('cam-operations-new-operation')
  const message = reachShortfallMessage(shortfall)
  return (
    <div className="props-group props-error-msg" data-testid="op-reach-shortfall">
      <div className="props-label">{tx('ReachShortfallNotice.Reach')}</div>
      <div className="props-value" data-tooltip={message}>
        {isDepthShort(shortfall) && <><span className="badge badge-warning">{tx('ReachShortfallNotice.Stopped_short')}</span>{' '}</>}{message}
      </div>
    </div>
  )
}
