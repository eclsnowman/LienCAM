import { useCamStore } from '../../store'
import { subscribeProjectSaveChanges } from '../../store/projectSaveEvents'
import { hasUnsavedChanges } from './projectWindow'

/** Title display only; project close safety lives in projectWindow. */
export function installProjectTitle(): () => void {
  let disposed = false
  let queued = false
  const update = () => {
    document.title = `${useCamStore.getState().project.name}${hasUnsavedChanges() ? ' *' : ''} - LienCAM`
  }
  // Coalesce an action's writes and avoid serializing a project for hover,
  // selection, machine telemetry, and other changes outside the saved file.
  const schedule = () => {
    if (queued) return
    queued = true
    queueMicrotask(() => { queued = false; if (!disposed) update() })
  }
  const unsubscribeStore = useCamStore.subscribe((state, before) => {
    if (state.project !== before.project || state.activeSketch !== before.activeSketch
      || state.toolLibrary !== before.toolLibrary || state.toolLibraries !== before.toolLibraries
      || state.holders !== before.holders) schedule()
  })
  const unsubscribeSave = subscribeProjectSaveChanges(schedule)
  update()
  return () => {
    disposed = true
    unsubscribeStore()
    unsubscribeSave()
  }
}
