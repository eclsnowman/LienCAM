// Design redo step 3: what the Design home and the part switcher do. New part on a bed makes the part
// and links it into that bed's setup once it holds something (a part made a moment ago has no rows
// yet, and Discard removes it, so an empty part is never linked). Import on a bed makes that bed's
// setup the active one first, so the import lands there (W1: an import lands in the active setup).
// The Recent row lists the parts opened in this project, newest first, for this session.
import { useSyncExternalStore } from 'react'
import { useCamStore } from '../../store'
import { importPart, newPart } from './newPart'
import { openPartId, subscribeOpenPart } from './openPart'
import { forgetDesignTrip } from './designTrip'
import { closePart } from './partActions'
import { chooseDestination, pendingDestination, planDestination, settleDestinations } from './partDestination'

// ---------------------------------------------------------------- New part / Import on a bed

/** The setup a part made here waits to be linked into, or null (see partDestination). */
export function waitingSetupOf(partId: string): string | null {
  return pendingDestination(partId)?.dest?.setupId ?? null
}

/** Link each waiting part that now holds rows and join its stock (see partDestination). */
export function settleWaitingLinks(): void {
  settleDestinations()
}

/** New part, on the setup `setupId` (null: in no setup). The part opens and asks for its plane.
 *  A new part joins a stock: made on a setup it goes into that setup and its stock, unasked. */
export function newPartIn(setupId: string | null): string {
  const id = newPart()
  if (setupId === null) chooseDestination(id, null, false)
  else planDestination(id, setupId)
  return id
}

/** Import a part file into the setup `setupId` (null: the active setup, as Setup's Import). */
export function importPartIn(setupId: string | null): void {
  const s = useCamStore.getState()
  if (setupId !== null && s.project.activeSetupId !== setupId && s.project.setups.some(x => x.id === setupId)) s.setActiveSetup(setupId)
  importPart()
}

/** The Design home from an open part: Done (the changes are kept), then Design with no part open. */
export async function goDesignHome(): Promise<boolean> {
  if (openPartId() === null) return true
  forgetDesignTrip()
  return closePart()
}

// ---------------------------------------------------------------- Recent

const RECENT_MAX = 6
let recentProject: string | null = null
let recent: readonly string[] = []
const listeners = new Set<() => void>()

function noteOpened(): void {
  const id = openPartId()
  const projectId = useCamStore.getState().project.id
  if (projectId !== recentProject) { recentProject = projectId; recent = [] }
  if (id === null || recent[0] === id) return
  recent = [id, ...recent.filter(x => x !== id)].slice(0, RECENT_MAX)
  for (const l of [...listeners]) l()
}
subscribeOpenPart(noteOpened)

/** The parts opened in this project, newest first (this session). */
export function recentPartIds(): readonly string[] {
  return useCamStore.getState().project.id === recentProject ? recent : []
}

/** Forget the Recent row (tests). */
export function clearRecentParts(): void {
  recent = []
  recentProject = null
  for (const l of [...listeners]) l()
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
export function useRecentPartIds(): readonly string[] {
  const ids = useSyncExternalStore(subscribe, () => recent, () => recent)
  const projectId = useCamStore(s => s.project.id)
  return projectId === recentProject ? ids : []
}
