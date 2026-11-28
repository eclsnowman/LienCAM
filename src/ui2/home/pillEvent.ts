// M3 B7 round 4: which console line the pill shows in a tab.
import type { Tab } from '../../commands'
import type { Project } from '../../types'
import type { ConsoleEvent } from '../../store'

/** M3 B7: the sources whose info lines are a Design tool's hints ("Fillet: select edges in the
 *  viewport."). The pill shows them only in Design; elsewhere it shows the latest line that belongs
 *  to every workspace. The console card still lists them all. */
const DESIGN_HINT_SOURCES: ReadonlySet<string> = new Set(['workbench', 'sketch', 'boolean', 'model'])

/** The line the pill shows in a tab: the latest event, skipping another workspace's tool hints and
 *  (11-04) the hint lines of tools that have ended. */
export function pillEvent(events: readonly ConsoleEvent[], tab: Tab, endedHints: ReadonlySet<number> = new Set(), project?: Pick<Project, 'setups'>): ConsoleEvent | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]
    if (tab !== 'design' && e.severity === 'info' && DESIGN_HINT_SOURCES.has(e.source)) continue
    if (endedHints.has(e.id)) continue
    if (project && e.regenerationOpIds?.length) {
      const pending = project.setups.flatMap(s => s.operations)
        .some(op => e.regenerationOpIds!.includes(op.id) && op.status !== 'ready')
      if (!pending) continue
    }
    if (project && e.source === 'compute' && e.severity === 'error' && e.entityRef?.kind === 'op') {
      const id = e.entityRef.id
      const op = project.setups.flatMap(s => s.operations).find(o => o.id === id)
      if (!op || op.status === 'ready') return null
    }
    return e
  }
  return null
}
