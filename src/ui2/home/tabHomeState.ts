// Optional workspace homes. The app bar opens Main Home directly (Owner 2026-11-08 C3).
// Workspace-specific routes can still open a tab home.
import { create } from 'zustand'
import { showStartPage } from './homeModel'
import { useCamStore } from '../../store'
import { tabOf, workspaceIdFor } from '../shell/workspaces'
import { goDesignHome } from '../model/designHomeActions'
import { openPartId } from '../model/openPart'

export const useTabHome = create<{ open: boolean; show(): void; hide(): void }>((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
}))

/** This tab's home. Design redo step 3: Design's home is the Design home itself
 *  (the part open is kept, as Done does); pressed on the Design home, Main Home is the next click. */
export function openTabHome(): void {
  const s = useCamStore.getState()
  if (tabOf(workspaceIdFor(s.workspace, s.viewer.mode)) === 'design') {
    if (openPartId() !== null) void goDesignHome()
    else showStartPage('recent')
    return
  }
  useTabHome.getState().show()
}

/** The tab home's Main Home button: the tab home gives way to Main Home. */
export function openMainHome(): void {
  useTabHome.getState().hide()
  showStartPage('recent')
}
