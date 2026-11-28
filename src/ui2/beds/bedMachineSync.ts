// Keeps each bed's machine and the project's machine agreeing (src/lib/project/bedMachines.ts):
// the project's machine is always the machine of the active setup's bed, so Post, Simulate and
// Send to Control use the right machine, and editing it in the Machine window edits only that bed.
import { useCamStore } from '../../store'
import { activeBedOf, syncBedMachines } from '../../lib/project/bedMachines'
import { bedById } from '../../lib/project/beds'
import { projectOnBed } from '../../lib/project/bedWorkspace'
import { bedSwitchPatch } from '../../store/bedWorkspace'

let installed = false

/** Start keeping beds and the project's machine in step. Safe to call more than once. */
export function installBedMachineSync(): void {
  if (installed) return
  installed = true
  useCamStore.subscribe((s, prev) => {
    if (s.project === prev.project) return
    const fixed = syncBedMachines(prev.project, s.project)
    if (!fixed) return
    if (fixed.beds !== s.project.beds) useCamStore.setState(st => ({ project: { ...st.project, beds: fixed.beds } }))
    // through the store's own setter, so the machine document is adopted and Control's names follow
    if (fixed.machine !== s.project.machine) useCamStore.getState().setProjectMachine(fixed.machine)
  })
}

/** Activate a bed, including an empty one, restoring its own last active setup. */
export function focusBed(bedId: string): boolean {
  if (!canFocusBed(bedId)) return false
  let s = useCamStore.getState()
  if (activeBedOf(s.project).id === bedId) return true
  const mode = s.workspace === 'part' ? 'sketch' : s.viewer.mode
  // Use the same finish path as leaving Design: preserve authored sketch
  // edits and invalidate its deferred solver work before swapping documents.
  if (s.activeSketch) {
    s.finishSketch()
    if (useCamStore.getState().activeSketch) return false
  }
  // The navigation setter invalidates pending model opens and ends STL visits.
  s.setWorkspace(s.workspace === 'part' ? 'cam' : s.workspace)
  s = useCamStore.getState()
  const project = projectOnBed(s.project, bedId)
  if (project) {
    useCamStore.setState(st => {
      const patch = bedSwitchPatch(st, project)
      return { ...patch, viewer: { ...patch.viewer!, mode } }
    })
    useCamStore.getState().setProjectMachine(project.machine)
  }
  return true
}

/** Every existing bed can be focused, even before its first setup exists. */
export function canFocusBed(bedId: string): boolean {
  const p = useCamStore.getState().project
  return bedById(p, bedId) !== null
}
