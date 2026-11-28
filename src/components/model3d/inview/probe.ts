// In-view handles (B1): a drag's own numbers, for the batch's timing evidence and the tests: how
// long each pointer move took to handle, the frame gaps while dragging, and how many card writes
// (each one preview request at most) the drag made. Read-only to the app; nothing acts on it.

interface DragRecord {
  moves: number
  writes: number
  /** Worst and mean handler time per pointer move (ms). */
  worstMoveMs: number
  meanMoveMs: number
  /** Worst and mean gap between painted frames while dragging (ms). */
  worstFrameMs: number
  meanFrameMs: number
  durationMs: number
  /** Main-thread tasks over 50 ms during the drag, and the longest (ms), where the browser reports them. */
  longTasks: number
  worstLongTaskMs: number
}

let started = 0
let moveTotal = 0
let frames: number[] = []
let frameLoop = 0
let longTasks: number[] = []
let longObserver: PerformanceObserver | null = null

export const inViewProbe = {
  writes: 0,
  moves: 0,
  worstMoveMs: 0,
  last: null as DragRecord | null,
  beginDrag(): void {
    started = performance.now()
    this.writes = 0
    this.moves = 0
    this.worstMoveMs = 0
    moveTotal = 0
    frames = []
    let prev = performance.now()
    const tick = (now: number): void => {
      frames.push(now - prev)
      prev = now
      frameLoop = requestAnimationFrame(tick)
    }
    frameLoop = requestAnimationFrame(tick)
    longTasks = []
    try {
      longObserver = new PerformanceObserver((list) => { for (const e of list.getEntries()) longTasks.push(e.duration) })
      longObserver.observe({ type: 'longtask' })
    } catch { longObserver = null }
  },
  moveCost(ms: number): void {
    this.moves += 1
    moveTotal += ms
    if (ms > this.worstMoveMs) this.worstMoveMs = ms
  },
  endDrag(): void {
    cancelAnimationFrame(frameLoop)
    longObserver?.disconnect()
    longObserver = null
    const gaps = frames.slice(1)
    this.last = {
      moves: this.moves,
      writes: this.writes,
      worstMoveMs: this.worstMoveMs,
      meanMoveMs: this.moves === 0 ? 0 : moveTotal / this.moves,
      worstFrameMs: gaps.length === 0 ? 0 : Math.max(...gaps),
      meanFrameMs: gaps.length === 0 ? 0 : gaps.reduce((a, b) => a + b, 0) / gaps.length,
      durationMs: performance.now() - started,
      longTasks: longTasks.length,
      worstLongTaskMs: longTasks.length === 0 ? 0 : Math.max(...longTasks),
    }
  },
}

if (import.meta.env.DEV) (globalThis as { __inViewProbe?: typeof inViewProbe }).__inViewProbe = inViewProbe
