// WO-3304: how this lane reads the WO-3306 workspace registry: the app bar items other lanes
// registered, and a command another lane declared (else today's action).
import { useCamStore } from '../../store'
import { useRegistryVersion, useWorkspaceRegistry, type AppBarItemRegistration } from '../registry'
import { workspaceIdFor } from '../shell/workspaces'

/** The app bar items other lanes registered for `area`, redrawn when a registration changes. */
export function useAppBarItems(area: 'status' | 'actions'): readonly AppBarItemRegistration[] {
  const registry = useWorkspaceRegistry()
  useRegistryVersion()
  return registry.appBarItems(area)
}

/** A function that runs the command `id` when some lane registered it, else `fallback`. */
export function useRunCommandOr(): (id: string, fallback: () => void) => void {
  const registry = useWorkspaceRegistry()
  return (id, fallback) => {
    const spec = registry.commandRegistry.get(id as `${string}.${string}`)
    if (!spec) { fallback(); return }
    const s = useCamStore.getState()
    void registry.commandRegistry.run(spec.id, { workspace: workspaceIdFor(s.workspace, s.viewer.mode) })
  }
}
