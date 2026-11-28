// WO-3295: the state the Operation card's header pill shows, with the operation's own reason.
import type { PillProps } from '../../components/kit'
import { isDepthShort, isValidReachShortfall, reachShortfallMessage } from '../../components/cam/ReachShortfallNotice'
import { resolveMessage, type MessageKey } from '../../notices'
import type { Operation } from '../../types'
import { outdatedReasonText } from '../../store'
import { partChanged } from '../toolpath/partChanged'
import { cutsNothing } from '../toolpath/resultState'
import { plainReason } from './plainReason'

const word = (key: string) => resolveMessage(`ui2-operation-card.wo3295:${key}` as MessageKey)

/** The state the header pill shows, with the operation's own reason (never a new one). */
/** `missesStock`: the card's own "Cuts nothing" line is showing for this operation (WO-3372: every cut
 *  above or outside the stock). The pill then reads the same state as the line, never a green Ready. */
export function operationState(op: Operation, missesStock = false): { readonly pill: PillProps; readonly reason?: string } {
  const pill = (tone: PillProps['tone'], key: string): PillProps => ({ tone, label: word(`state.${key}`), testId: 'operation-card-state' })
  if (op.status === 'error') return { pill: pill('err', 'error'), reason: plainEngineError(op.errorMessage) }
  if (op.status === 'degraded') return { pill: pill('err', 'degraded'), reason: op.errorMessage }
  if (op.status === 'unsupported') return { pill: pill('warn', 'unsupported'), reason: op.errorMessage }
  if (op.status === 'computing') return { pill: pill('neutral', 'computing') }
  // W5: out of date because the part it cuts was edited. B-05: a placed copy switched to another
  // configuration says which part and from what to what ("Project Model switched from Standard to Short").
  if (partChanged(op)) return { pill: pill('warn', 'partChanged'), ...(op.outdatedReason?.kind === 'configuration' ? { reason: outdatedReasonText(op.outdatedReason) } : {}) }
  // W2d (WO-3386): the tree row no longer has "Why?"; an out-of-date operation's reason is here
  if (op.status === 'outdated') return { pill: pill('warn', 'outdated'), reason: op.modelReferenceNote ?? (op.outdatedReason ? outdatedReasonText(op.outdatedReason) : undefined) }
  if (op.status === 'pending') return { pill: pill('warn', 'outdated') }
  // Picture review S1: a result with no cutting move is not a green Ready. Its one line (why) is
  // the note under the header, the same one its row in the tree shows (stockMissNote).
  if (cutsNothing(op) || (missesStock && op.status === 'ready')) return { pill: pill('warn', 'nothingToCut') }
  const shortfall = (op as { reachShortfall?: unknown }).reachShortfall
  // C-08: the Stopped short pill only when the depth asked was not reached; a trim that kept the
  // depth is Ready, with its plain "path left uncut" line. Rule 11 (11-14): a result that left path
  // uncut is warn, as its row in the tree is (isPartialResult), so one operation shows one state.
  if (isValidReachShortfall(shortfall)) return { pill: isDepthShort(shortfall) ? pill('warn', 'stoppedShort') : pill(shortfall.uncutMm > 0 ? 'warn' : 'ok', 'ready'), reason: reachShortfallMessage(shortfall) }
  return { pill: pill('ok', 'ready') }
}

// M3 B11 (audit A1): the 3D Rough engine stops a path that would load the tool past its steady
// engagement limit, in its own test words ("side-entry path exceeded the sustained engagement cap:
// peak 114.0% of a full slot; ... over the 75% cap (worst near X.. Y.. Z..)"). The card says the same
// stop in plain words, with the settings that lower the load. The stop itself is the engine's
// (on the audit's tray neither scope nor a smaller stepover gets past it yet; that is the engine's fix).
const ENGAGEMENT_STOP = /(side-entry|interior-entry) path exceeded the sustained engagement cap: peak ([\d.]+)% of a full slot;.*?over the ([\d.]+)% cap(?: \(worst near (X-?[\d.]+ Y-?[\d.]+) Z(-?[\d.]+)\))?/

export function plainEngineError(message: string | undefined): string | undefined {
  const m = message ? ENGAGEMENT_STOP.exec(message) : null
  // review C-13: an engine refusal the card has plain words for is said in them
  if (!m) return plainReason(message)
  const [, , peak, cap, at, z] = m
  const p = { peak: String(Math.round(Number(peak))), cap: String(Math.round(Number(cap))), at: at ?? '', z: z ?? '' }
  const stop = resolveMessage(`ui2-operation-card.wo3295:engine.${at ? 'engagementAt' : 'engagement'}` as MessageKey, p)
  const next = resolveMessage('ui2-operation-card.wo3295:engine.next' as MessageKey)
  return `${stop} ${next}`
}
