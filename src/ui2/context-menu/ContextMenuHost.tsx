// M3 (B3): draws the open right-click menu. Mounted once at the New UI root (a registered window).
// It asks the registry which object commands apply to the target's kind in the active workspace,
// keeps the ones `present` for this object, and draws them in the kit ContextMenu. An entry that
// cannot run now is dimmed with its reason; the menu never invents one (rule 11).
import { useMemo } from 'react'
import { ContextMenu } from '../../components/kit'
import { resolveMessage } from '../../notices'
import { useCamStore } from '../../store'
import { useRegistryVersion, useWorkspaceRegistry } from '../registry'
import type { ObjectCommandContext } from '../registry/types'
import { useActiveWorkspaceId } from '../shell/workspaces'
import { contextMenu, useOpenMenu, type OpenMenu } from './menuState'
import { menuTitle, objectKeyOf } from './targets'
import { useQuickAccessPins } from './quickAccessPins'
import { menuItems } from './menuItems'

function OpenContextMenu({ open }: { open: OpenMenu }) {
  const registry = useWorkspaceRegistry()
  const version = useRegistryVersion()
  const workspace = useActiveWorkspaceId()
  // the menu reads the project as it is when it opens and on every change while it is open
  const project = useCamStore(s => s.project)
  const pins = useQuickAccessPins(open.target.kind === 'ribbon-action' ? open.target.workspace : workspace)
  const built = useMemo(() => {
    const state = useCamStore.getState()
    const title = menuTitle(state, open.target, registry)
    if (title === null) return null
    const ctx: ObjectCommandContext = { workspace, target: open.target }
    const name = title.nameKey !== undefined ? resolveMessage(title.nameKey) : undefined
    return { title: resolveMessage(title.key, { ...title.params, ...(name === undefined ? {} : { name }) }), icon: title.icon, items: menuItems(registry, ctx) }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version, project and pins mark the inputs that change
  }, [registry, version, workspace, project, pins, open])
  if (built === null || built.items.length === 0) return null
  return (
    <ContextMenu
      title={built.title}
      titleIcon={built.icon}
      items={built.items}
      at={open.at}
      onClose={contextMenu.close}
      returnFocus={open.opener}
      testId={`ui2-context-menu-${objectKeyOf(open.target)}`}
    />
  )
}

export function ContextMenuHost() {
  const open = useOpenMenu()
  return open === null ? null : <OpenContextMenu key={`${objectKeyOf(open.target)}@${open.at.x},${open.at.y}`} open={open} />
}
