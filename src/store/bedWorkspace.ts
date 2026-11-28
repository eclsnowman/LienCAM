import type { CamStore } from './index'
import type { Project } from '../types'
import { activeBedOf } from '../lib/project/bedMachines'
import { bedsOf } from '../lib/project/beds'

export type BedDiagnostics = Pick<CamStore, 'consoleEvents' | 'consoleReadThroughId' | 'brepImportError' | 'brepImportStatus'>
export type BedDiagnosticsCache = { projectId: string; lastEventId: number; beds: Record<string, BedDiagnostics> } | null

export const emptyBedDiagnostics = (): BedDiagnostics => ({
  consoleEvents: [], consoleReadThroughId: 0, brepImportError: null, brepImportStatus: null,
})

/** Async diagnostics retain the workspace that started the work. */
export function bedDiagnosticPatch(state: CamStore, projectId: string, bedId: string, patch: Partial<BedDiagnostics>): Partial<CamStore> {
  if (state.project.id !== projectId) return {}
  if (activeBedOf(state.project).id === bedId) return patch
  if (!state.project.beds?.some(b => b.id === bedId)) return {}
  const beds = state.bedDiagnostics && state.bedDiagnostics.projectId === projectId ? state.bedDiagnostics.beds : {}
  return { bedDiagnostics: { projectId, lastEventId: Math.max(state.bedDiagnostics?.lastEventId ?? 0, state.consoleEvents.at(-1)?.id ?? 0), beds: { ...beds, [bedId]: { ...(beds[bedId] ?? emptyBedDiagnostics()), ...patch } } } }
}

/** Batch work may finish in the background; its progress belongs to its bed. */
export function activeBedBatch(state: Pick<CamStore, 'project' | 'toolpathBatch'>): CamStore['toolpathBatch'] {
  const batch = state.toolpathBatch
  return batch?.bedId && batch.bedId !== activeBedOf(state.project).id ? null : batch
}

/** Also used by snapshot restores, which can change beds without tab navigation. */
export function bedDiagnosticsSwitchPatch(state: CamStore, project: Project): Partial<CamStore> {
  const from = activeBedOf(state.project).id
  const to = activeBedOf(project).id
  const beds = state.bedDiagnostics && state.bedDiagnostics.projectId === project.id ? { ...state.bedDiagnostics.beds } : {}
  if (from !== to) beds[from] = {
    consoleEvents: state.consoleEvents, consoleReadThroughId: state.consoleReadThroughId,
    brepImportError: state.brepImportError, brepImportStatus: state.brepImportStatus,
  }
  // Retain the high-water mark even when a bed/log is removed: ended tool
  // hints name ids, and must never suppress a later bed's new event.
  const lastEventId = Math.max(0, state.bedDiagnostics?.lastEventId ?? 0,
    state.consoleEvents.at(-1)?.id ?? 0, ...Object.values(beds).map(b => b.consoleEvents.at(-1)?.id ?? 0))
  // Removed beds cannot retain diagnostics, even if their id is later reused.
  const ids = new Set(bedsOf(project).map(b => b.id))
  for (const id of Object.keys(beds)) if (!ids.has(id)) delete beds[id]
  const diagnostics = from === to ? {} : beds[to] ?? emptyBedDiagnostics()
  return {
    ...diagnostics,
    bedDiagnostics: { projectId: project.id, lastEventId, beds },
    // The footer's short-lived text is also in the bed's console history.
    ...(from !== to ? { sketchNotice: null } : {}),
  }
}

/** Transient picks never name objects on the bed just left. Hardware session
 * pins remain truthful; idle Control follows the selected workspace. */
export function bedSwitchPatch(state: CamStore, project: Project): Partial<CamStore> {
  return {
    ...bedDiagnosticsSwitchPatch(state, project),
    sketchNotice: null,
    project, activeModelItemId: null, modelStlGeoId: null, editingSetupId: null, editingOpPayload: null,
    viewer: { ...state.viewer, selectedGeometryId: null, selectedStockId: null, selectedNestId: null,
      selectedFaceIds: [], selectedEdgeIds: [], brepSelections: [],
      ...(state.workspace === 'part' ? { mode: 'sketch' as const } : {}),
    },
    ...(state.workspace === 'part' ? { workspace: 'cam' as const } : {}),
    control: state.control.sessionMachine ? state.control : { ...state.control, activeMachineId: null },
    viewportRefreshTrigger: state.viewportRefreshTrigger + 1,
  }
}
