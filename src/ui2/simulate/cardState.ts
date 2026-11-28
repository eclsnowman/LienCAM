// WO-3297: which sections of the Simulation card are open. The ribbon's Check > Deviation and
// Report > Cycle time open their section; the card reads this and nothing else is stored.
import { useSyncExternalStore } from 'react'

// M3 B12: Now (the live readout) leads; speed and the display settings moved to the ribbon, the
// strip and the Show card
export type SimSection = 'now' | 'results' | 'deviation' | 'section' | 'feed'

let open: Readonly<Record<SimSection, boolean>> = { now: true, results: true, deviation: false, section: false, feed: false }
const listeners = new Set<() => void>()

export function getOpenSections(): Readonly<Record<SimSection, boolean>> { return open }

export function setSectionOpen(section: SimSection, next: boolean): void {
  if (open[section] === next) return
  open = { ...open, [section]: next }
  for (const listener of [...listeners]) listener()
}

export function useOpenSections(): Readonly<Record<SimSection, boolean>> {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, getOpenSections, getOpenSections)
}
