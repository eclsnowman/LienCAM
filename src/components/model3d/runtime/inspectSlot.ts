// Design tree gaps (11-01): the Inspect tools of the New UI's Design ribbon (Measure, Section,
// Mass, Appearance, Parameters). The ribbon command picks one; the Inspect card hands the runtime
// the element it draws into; the runtime draws that tool's panel there (the same panels the old
// page's Inspect section draws). Nothing here decides anything: it carries the choice and the slot.
import { useSyncExternalStore } from 'react'

export const INSPECT_TOOLS = ['measure', 'section', 'mass', 'appearance', 'parameters'] as const
export type InspectTool = (typeof INSPECT_TOOLS)[number]

interface InspectState {
  readonly tool: InspectTool | null
  readonly slot: Element | null
}

let state: InspectState = { tool: null, slot: null }
const listeners = new Set<() => void>()
const emit = () => { for (const l of [...listeners]) l() }

export function inspectState(): InspectState {
  return state
}

/** Open a tool's panel, or shut it when it is the one open. */
export function toggleInspectTool(tool: InspectTool): void {
  state = { ...state, tool: state.tool === tool ? null : tool }
  emit()
}

export function closeInspect(): void {
  if (state.tool === null) return
  state = { ...state, tool: null }
  emit()
}

export function setInspectSlot(slot: Element | null): void {
  if (state.slot === slot) return
  state = { ...state, slot }
  emit()
}

export function subscribeInspect(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useInspectState(): InspectState {
  return useSyncExternalStore(subscribeInspect, inspectState, inspectState)
}
