// M3 File/Help: whether the console card above the strip is open. One small store, so Help >
// Messages opens the same card the console pill opens.
import { create } from 'zustand'
import { useCamStore } from '../../store'

export const useConsoleCard = create<{ open: boolean; setOpen(open: boolean): void }>(set => ({
  open: false,
  setOpen: open => set({ open }),
}))

/** Help > Messages: the console card, every message of this run, read. */
export function openConsoleCard(): void {
  useCamStore.getState().markConsoleRead()
  useConsoleCard.getState().setOpen(true)
}
