// WO-3297: the one door between the playback engine and the New UI. SimulationPanel owns the
// clock, the frames and the stock carve (imperative, refs and rAF); it publishes what a screen
// needs to draw (position, speed, trail settings, the engine note) and hands over the handlers
// it already has. The Simulate ribbon, the Simulation card and the playback strip read this and
// call these; none of them runs a second clock. With no panel mounted the snapshot is idle.
import { useSyncExternalStore } from 'react'

export interface SimWorkPosition { readonly x: number; readonly y: number; readonly z: number }

/** The words an engine or resolution notice already uses, as the panel logs them to the console. */
export interface SimNote {
  readonly kind: 'engine' | 'resolution'
  readonly text: string
}

/** One operation's stretch of the playback timeline, for the strip's segments. */
export interface SimOpSegment {
  readonly id: string
  readonly name: string
  readonly startMs: number
  readonly endMs: number
}

/** M3 B12: the move under the playhead, as the shipped panel's "CUT @ 1200 mm/min" badge reads it. */
export interface SimMove {
  /** The move's role ('cut', 'rapid', 'plunge', ...). */
  readonly role: string
  readonly speedMmPerMin: number
}

/** What the workholding contact check found over the played program (it never stops playback). */
/** One workholding contact, where the playhead goes to show it (Simulate audit: the hits only
 *  reached the console, with no way to see one). */
export interface SimContactHit {
  readonly opName: string
  /** Program time of the first contacting move. */
  readonly atMs: number
  /** The console's sentence for it (what touches, where). */
  readonly text: string
}

export interface SimContact {
  /** The check ran: there was workholding and a tool to check against. */
  readonly checked: boolean
  readonly hits: number
  readonly list?: readonly SimContactHit[]
}

export interface SimSnapshot {
  /** A SimulationPanel is mounted and answering. */
  readonly armed: boolean
  /** Nothing generated yet: there is nothing to play back. */
  readonly idle: boolean
  readonly playing: boolean
  readonly speedIdx: number
  readonly speeds: readonly number[]
  readonly positionMs: number
  readonly totalMs: number
  /** The tool's work-coordinate position, null before the first frame. */
  readonly work: SimWorkPosition | null
  readonly trailMode: boolean
  readonly trailSeconds: number
  readonly leadSeconds: number
  readonly trailLimitSeconds: number
  readonly frameError: string | null
  readonly opName: string | null
  /** Engine and resolution notices, in the order the panel logged them (stock-sim plan P1:
   *  the heightmap can need both at once, so one slot would drop one). Empty when none. */
  readonly notes: readonly SimNote[]
  readonly ops: readonly SimOpSegment[]
  readonly contact: SimContact
  /** M3 B12: the move under the playhead, null before the first frame. */
  readonly move: SimMove | null
  /** M3 B12: how far a long stock carve has got (0 to 100), null when none is running; the
   *  shipped panel's "Simulating n%" bar. */
  readonly carvePct: number | null
}

export interface SimActions {
  play(): void
  pause(): void
  rewind(): void
  skipEnd(): void
  seek(ms: number): void
  /** P1-92: a playbar drag starts. Until scrubEnd every seek moves the tool and the drawn path at
   *  once and shows the stock from the nearest saved state, instead of starting a full carve per
   *  pointer move (which kept the page too busy to follow the pointer). */
  scrubStart?(): void
  /** P1-92: the drag ended: carve the stock exactly to where the playhead stopped. */
  scrubEnd?(): void
  setSpeedIdx(index: number): void
  setTrailMode(on: boolean): void
  setTrailSeconds(side: 'recent' | 'upcoming', seconds: number): void
  setStockSim(enabled: boolean): void
}

export const IDLE_SIM: SimSnapshot = Object.freeze({
  armed: false,
  idle: true,
  playing: false,
  speedIdx: 2,
  speeds: Object.freeze([0.1, 0.5, 1, 5, 10, 50, 100]) as readonly number[],
  positionMs: 0,
  totalMs: 0,
  work: null,
  trailMode: false,
  trailSeconds: 0,
  leadSeconds: 0,
  trailLimitSeconds: 0,
  frameError: null,
  opName: null,
  notes: Object.freeze([]) as readonly SimNote[],
  ops: Object.freeze([]) as readonly SimOpSegment[],
  contact: Object.freeze({ checked: false, hits: 0 }),
  move: null,
  carvePct: null,
})

let snapshot: SimSnapshot = IDLE_SIM
let actions: SimActions | null = null
const listeners = new Set<() => void>()

function emit(): void { for (const listener of [...listeners]) listener() }

export function getSimSnapshot(): SimSnapshot { return snapshot }

export function subscribeSim(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** The panel's handlers, or null when it unmounts (the snapshot goes back to idle). */
export function publishSimActions(next: SimActions | null): void {
  actions = next
  snapshot = next === null ? IDLE_SIM : { ...snapshot, armed: true }
  emit()
}

export function simActions(): SimActions | null { return actions }

/** Merge a change into the snapshot; nothing is emitted when no field differs. */
export function publishSimState(patch: Partial<SimSnapshot>): void {
  const next = { ...snapshot, ...patch }
  const changed = (Object.keys(patch) as (keyof SimSnapshot)[]).some(key => !Object.is(snapshot[key], next[key]))
  if (!changed) return
  snapshot = next
  emit()
}

// Playback moves the position 60 times a second; a screen needs a handful.
const POSITION_INTERVAL_MS = 50
let lastPositionAt = Number.NEGATIVE_INFINITY
let trailing: ReturnType<typeof setTimeout> | null = null
let pending: { positionMs: number; work: SimWorkPosition | null; move: SimMove | null } | null = null

/** The playback position, at most every 50 ms; the last one always arrives. */
export function publishSimPosition(positionMs: number, work: SimWorkPosition | null, move: SimMove | null = null): void {
  const now = Date.now()
  pending = { positionMs, work, move }
  if (now - lastPositionAt >= POSITION_INTERVAL_MS) {
    flushPosition(now)
    return
  }
  trailing ??= setTimeout(() => { trailing = null; flushPosition(Date.now()) }, POSITION_INTERVAL_MS)
}

function flushPosition(now: number): void {
  if (pending === null) return
  lastPositionAt = now
  const { positionMs, work, move } = pending
  pending = null
  const same = move !== null && snapshot.move !== null && move.role === snapshot.move.role && move.speedMmPerMin === snapshot.move.speedMmPerMin
  publishSimState({ positionMs, work, move: same ? snapshot.move : move })
}

/** The engine's clock went back to zero (rebuild or clear): publish it at once, with the tool's work position at the start (null when there are no frames), and drop any throttled position still waiting. */
export function publishSimReset(work: SimWorkPosition | null): void {
  if (trailing !== null) clearTimeout(trailing)
  trailing = null
  pending = null
  lastPositionAt = Number.NEGATIVE_INFINITY
  publishSimState({ positionMs: 0, work, move: null })
}

/** Back to nothing mounted (tests; the panel's own unmount goes through publishSimActions). */
export function resetSimController(): void {
  if (trailing !== null) clearTimeout(trailing)
  trailing = null
  pending = null
  lastPositionAt = Number.NEGATIVE_INFINITY
  actions = null
  snapshot = IDLE_SIM
  emit()
}

export function useSimSnapshot(): SimSnapshot {
  return useSyncExternalStore(subscribeSim, getSimSnapshot, getSimSnapshot)
}
