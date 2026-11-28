// TOOLPATH-SPEC E-NOTICE: the operator-facing report of a switched or skipped entry. The pure
// fallback ladder and entry geometry stay in kernel/entry/fallback.ts (WO-3031: kernel entry adds
// no operator text); the shared linkers and every CAM family report through this one module.
import { ENTRY_SKIP_ADVICE as SKIP_ADVICE, type AutomaticEntryKind } from '../entry/fallback'
export * from '../entry/fallback'

/**
 * Owner 2026-11-14 (TOOLPATH-SPEC E-NOTICE): an entry other than the one the
 * operator chose is never used silently. Every site records the switch with
 * entrySwitchNotice; aggregateEntryNotices folds an operation's switches into
 * ONE console line. An explicit Plunge is never switched, so it never records.
 */
/** 'Straight descent' is a linker's planned vertical re-entry (not an operator
 * choice); any automatic replacement of it is reported. */
export type EntryChoiceName = 'Helix' | 'Ramp' | 'Profile ramp' | 'Plunge' | 'Auto' | 'Arc' | 'Straight descent'
/** 'slow-descent': a straight descent at the plunge feed kept only for a rim sliver of remaining stock (LATER-5). */
export type EntryUsed = AutomaticEntryKind | 'skip' | 'slow-descent'
export interface EntrySwitch {
  /** The operator's chosen entry, as the operation card names it. */
  chosen: EntryChoiceName
  /** What was used instead, or 'skip' when the region was left uncut. */
  used: EntryUsed
  /** Where: a cutter position, or a region label when there is none. */
  at: { x: number; y: number } | string
  /** Why the chosen entry did not fit, in shop words (no trailing period). */
  reason: string
  /** The chosen helix was used, but smaller than set: still a switch. */
  smaller?: boolean
}

const USED_LABEL: Record<EntryUsed, string> = {
  helix: 'a smaller helix', ramp: 'Ramp', side: 'Side entry from cleared space', void: 'an existing cleared void', skip: 'skipped',
  'slow-descent': 'a slow straight descent at the plunge feed',
}
const SWITCH_PREFIX = 'Entry switched: '
const SWITCH_LINE = /^Entry switched: (.+?) chosen; (used .+?|skipped) at (.+?) - (.+)\.$/

const whereText = (at: EntrySwitch['at']) => typeof at === 'string' ? at : `X${at.x.toFixed(1)} Y${at.y.toFixed(1)}`

/** One switch, readable on its own; aggregateEntryNotices folds these per operation. */
export function entrySwitchNotice(s: EntrySwitch): string {
  const used = s.used === 'skip' ? 'skipped' : `used ${s.used === 'helix' && !s.smaller && s.chosen !== 'Helix' ? 'Helix' : USED_LABEL[s.used]}`
  const reason = s.used === 'skip' ? `${s.reason}; ${SKIP_ADVICE}` : s.reason
  return `${SWITCH_PREFIX}${s.chosen} chosen; ${used} at ${whereText(s.at)} - ${reason}.`
}

/** True when the used entry is the one chosen (no line): Auto picks the best fit,
 * so only a skip is news there, and an explicit Plunge is never switched. */
export function entryMatchesChoice(chosen: EntryChoiceName, used: EntryUsed): boolean {
  if (used === 'skip') return false
  if (chosen === 'Auto' || chosen === 'Plunge') return true
  return (chosen === 'Helix' && used === 'helix') || ((chosen === 'Ramp' || chosen === 'Profile ramp') && used === 'ramp')
    || (chosen === 'Arc' && used === 'side')
}

/** The operation card's entry setting, as a notice names it. No setting is Auto. */
export function entryChoiceName(entryType: string | undefined): EntryChoiceName {
  switch (entryType) {
    case 'plunge': return 'Plunge'
    case 'ramp_helical': case 'helix': return 'Helix'
    case 'ramp_linear': case 'ramp': return 'Ramp'
    case 'arc': return 'Arc'
    default: return 'Auto'
  }
}

/** Report a switch through `say` unless the used entry is the chosen one. */
export function reportEntry(say: ((message: string) => void) | undefined, s: EntrySwitch): void {
  if (s.smaller || !entryMatchesChoice(s.chosen, s.used)) (say ?? console.warn)(entrySwitchNotice(s))
}

/**
 * Fold every switch line of ONE operation into a single line, in the order the
 * switches happened: "Helix chosen; used Ramp at 3 places (first X12.0 Y40.5)
 * - no room for a 6 mm helix." Other notices pass through untouched.
 */
export function aggregateEntryNotices(notices: readonly string[]): string[] {
  const out: string[] = []
  const groups = new Map<string, Map<string, { count: number; first: string }>>()
  const reasons = new Map<string, string[]>()
  const skips = new Set<string>()
  let slot = -1
  for (const notice of notices) {
    const m = SWITCH_LINE.exec(notice)
    if (!m) { out.push(notice); continue }
    if (slot < 0) { slot = out.length; out.push('') }
    const [, chosen, used, at, said] = m
    const skipped = said.endsWith(`; ${SKIP_ADVICE}`)
    const reason = skipped ? said.slice(0, -SKIP_ADVICE.length - 2) : said
    if (skipped) skips.add(chosen)
    if (!groups.has(chosen)) { groups.set(chosen, new Map()); reasons.set(chosen, []) }
    const byUsed = groups.get(chosen)!
    const entry = byUsed.get(used)
    if (entry) entry.count++
    else byUsed.set(used, { count: 1, first: at })
    if (!reasons.get(chosen)!.includes(reason)) reasons.get(chosen)!.push(reason)
  }
  if (slot < 0) return out
  const parts = [...groups].map(([chosen, byUsed]) => {
    const uses = [...byUsed].map(([used, { count, first }]) =>
      `${used} at ${count === 1 ? first : `${count} places (first ${first})`}`)
    return `${chosen} chosen; ${uses.join('; ')} - ${reasons.get(chosen)!.join('; ')}${skips.has(chosen) ? `; ${SKIP_ADVICE}` : ''}.`
  })
  out[slot] = parts.join(' ')
  return out
}

/** A 3D strategy carries its entry notices on its result (`meta.params.entryNotices`,
 * present only when there are any); the operation forwards them to its notices. */
export function forwardEntryNotices(params: Record<string, unknown> | undefined, say: (message: string) => void): void {
  const notices = params?.entryNotices
  if (Array.isArray(notices)) for (const message of notices) if (typeof message === 'string') say(message)
}
