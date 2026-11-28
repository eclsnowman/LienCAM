// keyframeFill.ts - fill the Simulate scrub keyframe ring in the background
// (P4-12, issue #1587).
//
// SimulationPanel keeps a ring of field snapshots ("keyframes") so a seek
// restores the nearest one at or before the target and carves only the rest.
// The ring used to grow ONLY as playback or a settle carved forward past each
// interval, so after a load the ring held just the baseline and the FIRST
// forward jump into never-played territory re-carved every move from frame 0
// (about 67 s at the end of a 156k-move rough).
//
// This filler carves the frames on a SHADOW simulator (its own field; the live
// field the viewport shows is never touched) in short idle slices, and appends
// a snapshot to the SAME ring at the same frame indices the panel's own lazy
// capture uses (idx >= nextIdx, then nextIdx += interval). The carve is
// deterministic, so a shadow keyframe is byte-identical to the one a straight
// playthrough would have captured.
//
// It shares the ring with the panel's lazy capture: during playback or a drag
// the filler waits; it keeps running beside a chunked settle (which jumps to its
// keyframes as they land, since the fill carves without redrawing). If the
// panel's own carving extended the ring past the shadow meanwhile, the filler
// restores the newest keyframe into the shadow and goes on from there. It stops when the ring
// is full or the frames run out, or for good when `alive()` turns false (a new
// toolpath, engine, or mode).

export interface Keyframe { idx: number; snap: Float32Array }

export interface KeyframeFillHost {
  /** Number of frames in the toolpath being simulated. */
  frameCount: number
  /** The live, ascending ring (the panel's keyframesRef.current; idx -1 = baseline). */
  ring: () => Keyframe[]
  /** The next frame index at which a keyframe is due (shared with the panel). */
  nextIdx: () => number
  setNextIdx: (idx: number) => void
  interval: number
  maxKeyframes: number
  /** Shadow simulator: restore a snapshot, carve frame `fi` to its end, snapshot. */
  restore: (snap: Float32Array) => void
  carve: (fi: number) => void
  snapshot: () => Float32Array
  /** True while the fill should wait (playback, drag). */
  busy: () => boolean
  /** False once this fill is superseded (toolpath/engine/mode change). */
  alive: () => boolean
}

export interface KeyframeFillScheduler {
  /** Run `slice` when the page has time; it gets a deadline (performance.now() ms). */
  idle: (slice: (deadline: number) => void) => void
  /** Run `fn` after `ms` (used to wait out a busy panel). */
  later: (fn: () => void, ms: number) => void
}

export const KEYFRAME_FILL_SLICE_MS = 12
const BUSY_RETRY_MS = 100

type IdleWindow = {
  requestIdleCallback?: (cb: (d: { timeRemaining: () => number }) => void, opts?: { timeout: number }) => number
}

/** Browser scheduler: requestIdleCallback when present (yields to orbiting/rendering), else setTimeout. */
export function browserKeyframeFillScheduler(sliceMs = KEYFRAME_FILL_SLICE_MS): KeyframeFillScheduler {
  const w = (typeof window !== 'undefined' ? window : undefined) as unknown as IdleWindow | undefined
  return {
    idle: (slice) => {
      if (w?.requestIdleCallback) {
        w.requestIdleCallback((d) => {
          // A callback forced by the timeout (no idle time: a settle or an orbit is
          // running) still gets half a slice, so the fill keeps moving.
          const left = d.timeRemaining()
          slice(performance.now() + (left > 1 ? Math.min(sliceMs, left) : sliceMs / 2))
        }, { timeout: 250 })
      } else {
        setTimeout(() => slice(performance.now() + sliceMs), 0)
      }
    },
    later: (fn, ms) => { setTimeout(fn, ms) },
  }
}

export interface KeyframeFillState {
  /** Last frame the shadow field includes (-1 = the baseline, -2 = not seeded yet). */
  shadowAt: number
  done: boolean
}

/**
 * One fill slice: carve frames on the shadow until `deadline`, appending due
 * keyframes to the ring. Returns true while more work remains. Exported so a
 * test can drive it synchronously.
 */
export function keyframeFillSlice(host: KeyframeFillHost, state: KeyframeFillState, deadline: number, now: () => number = () => performance.now()): boolean {
  if (state.done) return false
  const ring = host.ring()
  const last = host.frameCount - 1
  const full = () => ring.length >= host.maxKeyframes || host.nextIdx() > last
  if (full() || ring.length === 0) { state.done = true; return false }
  // The panel's own carving may have extended the ring past the shadow while we
  // waited: start from its newest keyframe instead of re-carving that stretch.
  const tail = ring[ring.length - 1]
  if (tail.idx > state.shadowAt) {
    host.restore(tail.snap)
    state.shadowAt = tail.idx
  }
  let fi = state.shadowAt + 1
  while (fi <= last) {
    host.carve(fi)
    state.shadowAt = fi
    if (fi >= host.nextIdx()) {
      ring.push({ idx: fi, snap: host.snapshot() })
      host.setNextIdx(host.nextIdx() + host.interval)
      if (full()) { state.done = true; return false }
    }
    fi++
    if (now() >= deadline) break
  }
  if (fi > last) { state.done = true; return false }
  return true
}

export interface KeyframeFill {
  readonly state: KeyframeFillState
  /**
   * Run one fill slice now, until `deadline`. A chunked settle whose target is
   * past the fill calls this in its own time slot instead of carving the live
   * field: the fill carves without redrawing, so it reaches the target sooner,
   * and the settle then restores the keyframe it left there.
   */
  pump: (deadline: number) => void
}

/**
 * Start filling the ring in the background. The returned handle reports
 * progress; the fill stops by itself when `alive()` turns false.
 * `onDone` runs when the ring is filled; `onStop` runs once whenever the fill
 * ends, filled OR superseded, so the caller can free the shadow field at once
 * (P4-24: a superseded fill used to keep it until the next fill started).
 */
export function startKeyframeFill(host: KeyframeFillHost, scheduler: KeyframeFillScheduler = browserKeyframeFillScheduler(), onDone?: () => void, onStop?: () => void): KeyframeFill {
  const state: KeyframeFillState = { shadowAt: -2, done: false }
  const stop = () => { state.done = true; onStop?.() }
  const step = (deadline: number) => {
    if (state.done) return
    if (!host.alive()) { stop(); return }
    if (!keyframeFillSlice(host, state, deadline)) { onDone?.(); onStop?.() }
  }
  const tick = (deadline: number) => {
    if (state.done) return
    if (!host.alive()) { stop(); return }
    if (host.busy()) { scheduler.later(() => scheduler.idle(tick), BUSY_RETRY_MS); return }
    step(deadline)
    if (!state.done) scheduler.idle(tick)
  }
  scheduler.idle(tick)
  return { state, pump: step }
}
