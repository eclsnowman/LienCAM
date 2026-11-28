// Ribbon drop-downs (10-31): one way to turn a ribbon tool into a row of the kit menu, so every
// group drop-down in every workspace reads the same: icon, name, shortcut (when it has one), a short
// hover line, the armed tool lit, the reason when it cannot run (rule 11), and a pin that puts the
// tool on its group in the ribbon. Reset pins ends a drop-down while anything is pinned.
import type { ContextMenuItem, ContextMenuPin } from '../../components/kit'
import type { Availability, CommandContext, CommandId, CommandRegistry, CommandSpec } from '../../commands'
import { isMacPlatform, shortcutText } from '../../commands/shortcuts/spelling'
import { ENGLISH_CATALOG } from '../../i18n/catalogs'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'
import { ribbonPins } from './ribbonPins'

const AREA = 'ui2-ribbon-menu.m3'
const word = (key: string) => resolveMessage(`${AREA}:${key}` as MessageKey)

/** A hover line's key: the id with every non-letter as '_'. */
export const hintSlug = (id: string): string => id.replace(/[^A-Za-z0-9]/g, '_')

/** The short hover line of a drop-down row: its own line by the first id that has one, else its
 *  command's help line. */
export function hintFor(ids: readonly (string | undefined)[], helpKey?: MessageKey): string | undefined {
  const hints = (ENGLISH_CATALOG[AREA] as { hints?: Record<string, unknown> } | undefined)?.hints ?? {}
  for (const id of ids) {
    if (id === undefined) continue
    const slug = hintSlug(id)
    if (typeof hints[slug] === 'string') return word(`hints.${slug}`)
  }
  return helpKey === undefined ? undefined : resolveMessage(helpKey)
}

/** The pin of a row: on, the tool shows in its group in the ribbon band. */
export function pinFor(scope: string, group: string, id: string): ContextMenuPin {
  const pinned = ribbonPins.isPinned(scope, group, id)
  return { pinned, label: word(pinned ? 'unpin' : 'pin'), toggle: () => ribbonPins.toggle(scope, group, id) }
}

/** Reset pins, last, in its own band: only while the scope has a pin. */
export function resetItem(scope: string, testId: string): ContextMenuItem[] {
  if (!ribbonPins.any(scope)) return []
  return [{ id: 'reset-pins', band: 'reset-pins', label: word('reset'), hint: word('resetHint'), icon: 'reset', testId, run: () => ribbonPins.reset(scope) }]
}

const reasonOf = (a: Availability | undefined): string | undefined =>
  a === undefined || a.ready ? undefined : resolveMessage(a.reason, a.params)

/** A command's shortcut as the operator's keyboard spells it. */
export function shortcutOf(spec: Pick<CommandSpec, 'shortcut'> | undefined): string | undefined {
  return spec?.shortcut === undefined ? undefined : shortcutText(spec.shortcut, isMacPlatform())
}

export interface RowOptions {
  readonly id: string
  readonly testId: string
  readonly band?: string
  readonly caption?: string
  readonly label?: string
  readonly icon?: string
  /** Extra ids to look a hover line up by (an action id before its command id). */
  readonly hintIds?: readonly string[]
  readonly pin?: ContextMenuPin
  /** Runs before the command (a family remembers its last pick). */
  readonly before?: () => void
}

/** A row for one registered command, or null when nobody registered it. */
export function commandRow<Ctx extends CommandContext>(registry: CommandRegistry<Ctx>, commandId: CommandId, ctx: Ctx, o: RowOptions): ContextMenuItem | null {
  const spec = registry.get(commandId)
  if (spec === undefined) return null
  return {
    id: o.id,
    testId: o.testId,
    band: o.band,
    caption: o.caption,
    label: o.label ?? resolveMessage(spec.labelKey),
    icon: o.icon ?? spec.icon,
    shortcut: shortcutOf(spec),
    hint: hintFor([...(o.hintIds ?? []), commandId], spec.helpKey),
    reason: reasonOf(spec.availability(ctx)),
    on: spec.isOn?.(ctx) === true || undefined,
    pin: o.pin,
    run: () => { o.before?.(); void registry.run(commandId, ctx) },
  }
}
