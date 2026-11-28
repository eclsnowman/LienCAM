// WO-3297: the stock deviation check stays in DeviationPanel (it owns the comparison and its
// overlay in the view); it publishes what a screen needs to draw and hands over its setters, the
// same way the playback engine does through simController. The New UI's Simulation card draws the
// Deviation section from this and never runs a second comparison.
import { useSyncExternalStore } from 'react'

export interface DeviationLegendRow {
  readonly kind: 'gouge' | 'residual' | 'match' | 'possible-residual' | 'unknown'
  readonly label: string
  readonly amount: string
  readonly color: string
}

export interface DeviationSnapshot {
  readonly armed: boolean
  /** The simulation has reached its end, so the check can run. */
  readonly atEnd: boolean
  readonly enabled: boolean
  readonly toleranceMm: number
  readonly cellMm: number
  readonly scaleMm: number
  readonly opacity: number
  /** Already-worded status line, empty when there is none. */
  readonly status: string
  readonly progress: number | null
  readonly checkedLine: string
  /** Hover words for the warning icon when operations are left out of the check; empty when none are. */
  readonly skippedText: string
  /** Least stock left above the part (mm, signed) from the last check; null before one has run. */
  readonly minRemainingMm: number | null
  readonly summaryLines: readonly string[]
  readonly legend: readonly DeviationLegendRow[]
}

export interface DeviationActions {
  setEnabled(on: boolean): void
  setTolerance(mm: number): void
  setCell(mm: number): void
  setScale(mm: number): void
  setOpacity(value: number): void
  compareAgain(): void
  cancel(): void
}

export const IDLE_DEVIATION: DeviationSnapshot = Object.freeze({
  armed: false, atEnd: false, enabled: false, toleranceMm: 0.1, cellMm: 0.5, scaleMm: 2, opacity: 1,
  status: '', progress: null, checkedLine: '', skippedText: '', minRemainingMm: null, summaryLines: Object.freeze([]) as readonly string[],
  legend: Object.freeze([]) as readonly DeviationLegendRow[],
})

let snapshot: DeviationSnapshot = IDLE_DEVIATION
let actions: DeviationActions | null = null
const listeners = new Set<() => void>()
function emit(): void { for (const listener of [...listeners]) listener() }

export function getDeviationSnapshot(): DeviationSnapshot { return snapshot }
export function deviationActions(): DeviationActions | null { return actions }
export function subscribeDeviation(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function publishDeviationActions(next: DeviationActions | null): void {
  actions = next
  snapshot = next === null ? IDLE_DEVIATION : { ...snapshot, armed: true }
  emit()
}

/** Merge a change; nothing is emitted when no field differs (arrays compare by content). */
export function publishDeviationState(patch: Partial<DeviationSnapshot>): void {
  const next = { ...snapshot, ...patch }
  const same = (a: unknown, b: unknown) => Object.is(a, b) || (Array.isArray(a) && Array.isArray(b) && JSON.stringify(a) === JSON.stringify(b))
  if ((Object.keys(patch) as (keyof DeviationSnapshot)[]).every(key => same(snapshot[key], next[key]))) return
  snapshot = next
  emit()
}

export function resetDeviationController(): void {
  actions = null
  snapshot = IDLE_DEVIATION
  emit()
}

export function useDeviationSnapshot(): DeviationSnapshot {
  return useSyncExternalStore(subscribeDeviation, getDeviationSnapshot, getDeviationSnapshot)
}
