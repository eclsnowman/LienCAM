// W2 (workflow plan step 6): the way back from Design. A part opened from Setup (right-click > Edit
// in Design) remembers the setup it came from, so Design's panel offers "Back to Setup A". Leaving
// Design by any other way forgets it.
import { useSyncExternalStore } from 'react'
import { useCamStore } from '../../store'
import { tabOf, workspaceIdFor } from '../shell/workspaces'

let fromSetupId: string | null = null
const listeners = new Set<() => void>()
const notify = () => { for (const l of listeners) l() }

const inDesign = () => {
  const s = useCamStore.getState()
  return tabOf(workspaceIdFor(s.workspace, s.viewer.mode)) === 'design'
}
const inSetup = () => {
  const s = useCamStore.getState()
  return tabOf(workspaceIdFor(s.workspace, s.viewer.mode)) === 'setup'
}

/** Called as Design opens a part: from the Setup tab, Design remembers the active setup. */
export function noteDesignTrip(): void {
  if (!inSetup()) return
  const id = useCamStore.getState().project.activeSetupId ?? null
  if (id === fromSetupId) return
  fromSetupId = id
  notify()
}

/** The setup Design was entered from, or null. */
export function designTripSetupId(): string | null {
  return fromSetupId
}

export function forgetDesignTrip(): void {
  if (fromSetupId === null) return
  fromSetupId = null
  notify()
}

// Design was left (by a tab, a key, or Back): the trip is over. The part opens asynchronously, so
// the trip is only forgotten once Design has been shown and then left. Switching parts inside
// Design passes through the CAM workspace for a moment (a 2D part opens in the sketch editor), so
// a leave counts only if Design is still not showing once that switch has settled.
let wasDesign = inDesign()
useCamStore.subscribe(() => {
  const now = inDesign()
  if (wasDesign && !now) setTimeout(() => { if (!inDesign()) forgetDesignTrip() }, 0)
  wasDesign = now
})

export function useDesignTripSetupId(): string | null {
  return useSyncExternalStore(
    l => { listeners.add(l); return () => { listeners.delete(l) } },
    () => fromSetupId,
    () => null,
  )
}
