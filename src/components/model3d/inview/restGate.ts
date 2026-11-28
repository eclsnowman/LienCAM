// In-view handles: run a drag's real (costly) preview only once the pointer rests, or on release.
// While the pointer moves, only cheap feedback follows it (a proxy, the arrow, the readout); the
// kernel preview, whose result is painted on the main thread, waits. "Rests" means REST_MS since
// the last pointer move AND REST_FRAMES painted frames: a busy thread that paints no frames is never
// mistaken for a resting pointer (that mistake chains preview after preview on a slow machine).
// Measured on B2: a 60-move drag on a real GPU went from 23.1 ms mean / 107.9 ms worst frames to
// 17.7 / 18.8 (vsync) once the per-move preview stopped.
//
// P2-18 (the owner 11-22: "slow and choppy"): measured on Full Suite, a hand drag (moves, a 500 ms pause, moves) showed
// the part only after each pause: ~200 ms waiting for the rest, ~250 ms kernel rebuild, then the first picture, and
// nothing at all while the pointer kept moving. Given `idle` (previewActivity.ts), the gate also sends the latest
// value mid-move as soon as no preview is computing and IDLE_FRAMES frames have painted since the last send, so the
// part follows the drag at the kernel's own pace; one preview at a time, never a chain, and a busy thread that
// paints no frames still sends nothing.
import { useEffect, useState } from 'react'
import { previewActivity } from '../previewActivity'

export const REST_MS = 150
export const REST_FRAMES = 6
/** Painted frames after a send before the next mid-move send (lets the new preview's request start and paint). */
export const IDLE_FRAMES = 3

interface Clock {
  now(): number
  frame(cb: (t: number) => void): number
  cancelFrame(id: number): void
}

const browserClock: Clock = {
  now: () => performance.now(),
  frame: (cb) => requestAnimationFrame(cb),
  cancelFrame: (id) => cancelAnimationFrame(id),
}

export class RestGate {
  private pending: (() => void) | null = null
  private at = 0
  private frames = 0
  private loop: number | null = null
  private sinceSend = 0
  private readonly clock: Clock
  private readonly ms: number
  private readonly minFrames: number
  private readonly idle: (() => boolean) | null
  private readonly idleFrames: number
  /** `idle`: when given, the job also runs while the pointer moves, once it says the kernel is free. */
  constructor(clock: Clock = browserClock, ms = REST_MS, minFrames = REST_FRAMES, idle: (() => boolean) | null = null, idleFrames = IDLE_FRAMES) {
    this.clock = clock
    this.ms = ms
    this.minFrames = minFrames
    this.idle = idle
    this.idleFrames = idleFrames
  }

  /** The pointer moved: the rest starts over. */
  moved(): void {
    this.at = this.clock.now()
    this.frames = 0
  }

  /** The job to run at the next rest (replaces a waiting one: latest wins). */
  set(job: () => void): void {
    this.pending = job
    if (this.loop === null) this.loop = this.clock.frame(this.tick)
  }

  /** Run the waiting job now (release, Enter). */
  flush(): void {
    const job = this.pending
    this.stop()
    if (job !== null) this.sinceSend = 0
    job?.()
  }

  /** Drop the waiting job (unmount, cancel). */
  cancel(): void {
    this.stop()
  }

  get waiting(): boolean {
    return this.pending !== null
  }

  private stop(): void {
    this.pending = null
    if (this.loop !== null) this.clock.cancelFrame(this.loop)
    this.loop = null
  }

  private readonly tick = (t: number): void => {
    this.loop = null
    if (this.pending === null) return
    this.frames += 1
    this.sinceSend += 1
    const rested = this.frames >= this.minFrames && t - this.at >= this.ms
    const free = this.idle !== null && this.sinceSend >= this.idleFrames && this.idle()
    if (rested || free) {
      this.flush()
      return
    }
    this.loop = this.clock.frame(this.tick)
  }
}

/** A RestGate for one component; its waiting job is dropped on unmount. It sends mid-move whenever no kernel
 *  preview is computing (P2-18). */
export function useRestGate(): RestGate {
  const [gate] = useState(() => new RestGate(browserClock, REST_MS, REST_FRAMES, () => previewActivity.idle()))
  useEffect(() => () => gate.cancel(), [gate])
  return gate
}
