import { create } from 'zustand'
import { useCamStore } from './index'

export interface PostAccessoryChoice { noSpindle: boolean; noCoolant: boolean }
export const DEFAULT_POST_ACCESSORIES: PostAccessoryChoice = { noSpindle: false, noCoolant: false }

// Owner 2026-11-11 F31: air-cut omissions belong to this open project only.
// Keep per-machine choices across Post remounts, but never restore installation preferences.
export const usePostAccessoryChoices = create<Record<string, PostAccessoryChoice>>(() => ({}))
useCamStore.subscribe((state, previous) => {
  if (state.project.id !== previous.project.id ||
    (state.projectOpen?.phase === 'installing-project' && previous.projectOpen?.phase !== 'installing-project')) {
    usePostAccessoryChoices.setState({}, true)
  }
})

export function readPostAccessoryChoices(): Record<string, PostAccessoryChoice> {
  return usePostAccessoryChoices.getState()
}
export function savePostAccessoryChoice(machineId: string, choice: PostAccessoryChoice): void {
  usePostAccessoryChoices.setState({ [machineId]: choice })
}
