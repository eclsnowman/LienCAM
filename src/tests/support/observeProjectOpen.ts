import { useCamStore } from '../../store'

/** Observe completion of the production replacement lifecycle, including reopening the same id. */
export function observeProjectOpen(opened: (id: string) => void): () => void {
  let before = useCamStore.getState().project
  return useCamStore.subscribe((state, previous) => {
    if (state.projectOpen && state.projectOpen.requestId !== previous.projectOpen?.requestId) before = previous.project
    if (previous.projectOpen && !state.projectOpen && state.project !== before) opened(state.project.id)
  })
}
