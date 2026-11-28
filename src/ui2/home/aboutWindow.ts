// WO-3304: whether the About window is open. The shell kept this in its own state; the Help menu and
// the Help center both open it, so it lives in one small store here.
import { create } from 'zustand'

export const useAboutWindow = create<{ open: boolean; show(): void; hide(): void }>((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
}))
