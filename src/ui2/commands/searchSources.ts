// WO-3373: what the app bar's command search finds besides commands.
// - With nothing typed it lists the commands last run from it, most recent first, kept on this
//   computer across restarts (a damaged value reads as none).
// - Typing also finds the open project's operations (by name) and the library's tools (by name, or
//   by diameter: "6", "Ø6", "6 mm"). Choosing one opens it: an operation in the Toolpath tab with
//   its card, a tool in the Tool library with that tool selected.
// Command matching itself is RibbonBand's own and unchanged.
import { create } from 'zustand'
import { useCamStore } from '../../store'
import { units } from '../../lib/units'
import { readRegisteredLocalData, writeRegisteredLocalData } from '../../store/persistedKeys'
import type { Operation, Project, Tool } from '../../types'
import './search.css'

/** How many recent commands the empty search lists. */
export const RECENT_LIMIT = 5
/** How many operations and tools a search lists in each group. */
export const FOUND_LIMIT = 6

function readRecent(): string[] {
  try {
    const parsed: unknown = JSON.parse(readRegisteredLocalData('ui2RecentCommands') ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string').slice(0, RECENT_LIMIT) : []
  } catch { return [] }
}

/** The recent commands (ribbon action ids), most recent first. */
export const useRecentCommands = create<{ ids: readonly string[]; remember: (id: string) => void; reload: () => void }>((set, get) => ({
  ids: readRecent(),
  remember: (id) => {
    const ids = [id, ...get().ids.filter(other => other !== id)].slice(0, RECENT_LIMIT)
    set({ ids })
    try { writeRegisteredLocalData('ui2RecentCommands', JSON.stringify(ids)) } catch { /* private window: this run only */ }
  },
  reload: () => set({ ids: readRecent() }),
}))

export interface FoundOperation { readonly setupId: string; readonly setupName: string; readonly op: Operation }

/** The open project's operations whose name holds the query, in run order. */
export function findOperations(project: Pick<Project, 'setups'>, query: string): FoundOperation[] {
  const q = query.trim().toLowerCase()
  if (q === '') return []
  const found: FoundOperation[] = []
  for (const setup of project.setups) {
    for (const op of setup.operations) {
      if (op.name.toLowerCase().includes(q)) found.push({ setupId: setup.id, setupName: setup.name, op })
      if (found.length === FOUND_LIMIT) return found
    }
  }
  return found
}

/** A query that names a diameter ("6", "Ø6", "6 mm", "1/4 in" ...), in mm, read in the operator's
 *  length unit as every length field reads it; else null. */
function diameterOf(query: string): number | null {
  const text = query.trim().replace(/^(?:ø|⌀)\s*/i, '')
  if (!/^\d/.test(text)) return null
  const parsed = units.parseLength(text)
  return parsed.ok && parsed.value > 0 ? parsed.value : null
}

/** Library tools whose name holds the query, or whose diameter it names. */
export function findTools(tools: readonly Tool[], query: string): Tool[] {
  const q = query.trim().toLowerCase()
  if (q === '') return []
  const d = diameterOf(q)
  return tools.filter(t => t.name.toLowerCase().includes(q) || (d !== null && Math.abs(t.diameter - d) < 1e-3)).slice(0, FOUND_LIMIT)
}

/** The tool the Tool library selects when it opens next (then forgotten). */
let toolToSelect: string | null = null
export function takeToolToSelect(): string | null {
  const id = toolToSelect
  toolToSelect = null
  return id
}

/** Opens the Tool library with this tool selected. */
export function openTool(toolId: string): void {
  toolToSelect = toolId
  useCamStore.getState().openModal('tool-library')
}
