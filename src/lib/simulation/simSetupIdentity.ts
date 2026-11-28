import type { Operation, Setup } from '../../types'

/**
 * P4-23 (issue #1667): the fields an operation writes many times a second while it
 * regenerates (the live progress bar and its phase label). They change nothing
 * Simulate plays, so a setup whose only difference is these keeps its identity.
 */
const LIVE_PROGRESS_KEYS: ReadonlySet<string> = new Set(['progress', 'progressPhase'])

function sameExceptProgress(a: Operation, b: Operation): boolean {
  if (a === b) return true
  const ra = a as unknown as Record<string, unknown>
  const rb = b as unknown as Record<string, unknown>
  for (const key of new Set([...Object.keys(ra), ...Object.keys(rb)])) {
    if (LIVE_PROGRESS_KEYS.has(key)) continue
    if (ra[key] !== rb[key]) return false
  }
  return true
}

/** True when `next` differs from `prev` only in its operations' live progress fields. */
export function setupDiffersOnlyInProgress(prev: Setup, next: Setup): boolean {
  if (prev === next) return true
  const ra = prev as unknown as Record<string, unknown>
  const rb = next as unknown as Record<string, unknown>
  for (const key of new Set([...Object.keys(ra), ...Object.keys(rb)])) {
    if (key === 'operations') continue
    if (ra[key] !== rb[key]) return false
  }
  if (prev.operations.length !== next.operations.length) return false
  return prev.operations.every((op, i) => sameExceptProgress(op, next.operations[i]))
}

/**
 * The setup Simulate rebuilds from: `next`, unless it differs from `prev` only in
 * live progress, in which case `prev` (same identity, so nothing re-fires).
 */
export function stableSimSetup(prev: Setup | undefined, next: Setup | undefined): Setup | undefined {
  if (prev && next && setupDiffersOnlyInProgress(prev, next)) return prev
  return next
}
