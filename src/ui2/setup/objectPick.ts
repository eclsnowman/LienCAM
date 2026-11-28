// M3 B8: which tree object the Setup Properties card is showing when the store has no selection of
// its own for it. A bed has none (selecting a bed row makes its first setup active), and a placed
// clamp or vise is selected in the clamp editor's own store, which the shell's card choice does not
// listen to. Both changes nudge the cam store so the shell picks its card again.
import { useSyncExternalStore } from 'react'
import { useCamStore } from '../../store'
import { useClampUi } from '../../components/workholding/ClampEditor'
import { workholdingRoleOf } from '../../lib/project/beds'
import type { Project, WorkholdingInstance } from '../../types'
import type { WorkholdingRole } from '../../types/beds'

let bedId: string | null = null
const listeners = new Set<() => void>()

/** The shell chooses the Properties card from the cam store; this re-runs that choice. */
const nudge = (): void => { useCamStore.setState({}) }

export const objectPick = {
  bed: (): string | null => bedId,
  /** Show a bed's card (the strip's bed label, the bed row). Null clears it. */
  pickBed(id: string | null): void {
    if (id === bedId) return
    bedId = id
    if (id !== null) {
      const s = useCamStore.getState()
      if (s.viewer.selectedGeometryId !== null) s.setSelectedGeometry(null)
      if (s.viewer.selectedStockId !== null) s.setSelectedStock(null)
      if (s.viewer.selectedFolderId !== null) s.setSelectedFolder(null)
      if (s.viewer.selectedLayerId !== null) s.setSelectedLayer(null)
      if (useClampUi.getState().selectedClampId !== null) useClampUi.getState().selectClamp(null)
    }
    for (const l of [...listeners]) l()
    nudge()
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
}

export function usePickedBed(): string | null {
  return useSyncExternalStore(objectPick.subscribe, objectPick.bed, objectPick.bed)
}

// a clamp or vise picked in the clamp store shows its card; picking anything else drops the bed
useClampUi.subscribe((s, prev) => {
  if (s.selectedClampId === prev.selectedClampId) return
  if (s.selectedClampId !== null && bedId !== null) { bedId = null; for (const l of [...listeners]) l() }
  nudge()
})
useCamStore.subscribe((s, prev) => {
  if (bedId === null) return
  const v = s.viewer, w = prev.viewer
  const other = (v.selectedGeometryId !== null && v.selectedGeometryId !== w.selectedGeometryId)
    || (v.selectedStockId !== null && v.selectedStockId !== w.selectedStockId)
    || (v.selectedFolderId !== null && v.selectedFolderId !== w.selectedFolderId)
    || (v.selectedLayerId !== null && v.selectedLayerId !== w.selectedLayerId)
    || s.project.activeSetupId !== prev.project.activeSetupId
    || (s.project.activeOperationId !== null && s.project.activeOperationId !== prev.project.activeOperationId)
  if (other) { bedId = null; for (const l of [...listeners]) l() }
})

/** The workholding instance a selection stands for: the clamp store's pick, else the instance whose
 *  shape rows the selected body is (a vise or fixture is selected through its fixed body). */
export function pickedInstance(project: Pick<Project, 'workholding'>, selectedGeometryId: string | null): WorkholdingInstance | null {
  const model = project.workholding
  if (!model) return null
  const clampId = useClampUi.getState().selectedClampId
  if (clampId !== null) return model.instances.find(i => i.id === clampId) ?? null
  if (selectedGeometryId === null) return null
  const defs = new Set(model.definitions.filter(d => d.components.some(c => c.geometryId === selectedGeometryId)).map(d => d.id))
  return model.instances.find(i => defs.has(i.definitionId)) ?? null
}

/** The picked instance when its role is `role`. */
export function pickedGear(project: Pick<Project, 'workholding'>, selectedGeometryId: string | null, role: WorkholdingRole): WorkholdingInstance | null {
  const i = pickedInstance(project, selectedGeometryId)
  return i !== null && workholdingRoleOf(project, i) === role ? i : null
}
