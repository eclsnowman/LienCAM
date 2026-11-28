// M3 (B3): the entries of a right-click menu, worked out from the registry and the store: the object
// commands that apply to the target's kind in the workspace, those `present` for this object, each
// with its shortcut (from the command it names) and, when it cannot run now, its reason.
import type { ContextMenuItem } from '../../components/kit'
import { resolveMessage } from '../../notices'
import type { ObjectCommandContext, WorkspaceRegistry } from '../registry/types'

/** The entries of a menu, worked out now from the store and the registry. */
export function menuItems(registry: WorkspaceRegistry, ctx: ObjectCommandContext): ContextMenuItem[] {
  const out: ContextMenuItem[] = []
  for (const spec of registry.objectMenu(ctx.target, ctx.workspace)) {
    if (spec.present !== undefined && !spec.present(ctx)) continue
    const submenu = spec.submenu?.(ctx)
    if (submenu !== undefined && submenu.length === 0) continue
    const availability = spec.availability?.(ctx) ?? { ready: true }
    const shortcut = spec.shortcutOf === undefined ? undefined : registry.commandRegistry.get(spec.shortcutOf)?.shortcut
    out.push({
      id: spec.id,
      label: resolveMessage(spec.labelKey),
      icon: spec.icon,
      shortcut,
      band: spec.section,
      danger: spec.danger,
      reason: availability.ready ? undefined : resolveMessage(availability.reason, availability.params),
      submenu: submenu?.map(e => ({ id: `${spec.id}.${e.id}`, label: e.label, run: e.run })),
      run: () => { void spec.run(ctx) },
    })
  }
  return out
}

