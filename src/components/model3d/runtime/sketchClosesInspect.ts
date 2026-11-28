// P1-83 (functional walk 11-22): an Inspect card (Mass, Measure, Section, Appearance, Parameters)
// left open when a sketch starts kept the Properties slot, so the sketch's Finish and Cancel were
// nowhere on screen. Starting a sketch now shuts the Inspect tool, the way starting a feature
// replaces its card: the sketch's card, with Finish and Cancel, takes the slot. An Inspect tool
// opened while the sketch is already open is the person's own choice and stays open.
import { sketchSessionStore } from '../workbench/sketchSessionStore'
import { closeInspect } from './inspectSlot'

/** Shut the open Inspect tool each time a sketch session starts. Returns the unsubscribe. */
export function closeInspectWhenSketchStarts(): () => void {
  let open = sketchSessionStore.getState().active
  return sketchSessionStore.subscribe(() => {
    const now = sketchSessionStore.getState().active
    if (now && !open) closeInspect()
    open = now
  })
}
