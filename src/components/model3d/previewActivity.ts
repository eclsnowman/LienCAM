// P2-18 (the owner 11-22 19:36Z: drag handles "slow and choppy ... If people feel like they are waiting on software they
// feel it is bad or buggy"). Two facts a drag handle needs about the kernel previews, as module state (no React):
//   - whether a preview is being computed right now: every feature preview session (featurePreviewSession.ts) and the
//     Push/Pull preview mark their work here, so a handle sends its next value the moment the kernel is free instead
//     of only when the pointer rests (inview/restGate.ts);
//   - whether a handle drag is running: while it is, a preview paints its coarse tessellation only and its fine pass
//     is owed (deferRefine), so the kernel worker is free for the next value at once; the owed fine pass of each
//     preview body runs when the pointer rests or the drag ends without a new value (refineNow), and is dropped when
//     the drag ends with a new value (that value's preview paints both passes).

let running = 0
let dragging = false
/** When a handle last sent a value whose preview has not started yet (the card renders, then the dialog asks). */
let sentAt: number | null = null
/** A sent value that starts no preview (the same value, a refused one) stops counting as busy after this long. */
export const SENT_WAIT_MS = 1000
const owed = new Map<string, () => Promise<void>>()
/** P2-31: one-shot calls run when the running drag ends (runtime/previewStatus.ts). */
const atDragEnd: Array<() => void> = []

export const previewActivity = {
  /** A preview started computing; call the returned function once it has painted (or given up). */
  begin(): () => void {
    running += 1
    sentAt = null
    let done = false
    return () => {
      if (done) return
      done = true
      running = Math.max(0, running - 1)
    }
  },
  /** A handle sent a value: busy until its preview starts (or SENT_WAIT_MS pass), so nothing else is sent or
   *  refined in between. */
  sent(now = performance.now()): void {
    sentAt = now
  },
  /** True when no preview is being computed or about to start. */
  idle(now = performance.now()): boolean {
    if (sentAt !== null && now - sentAt >= SENT_WAIT_MS) sentAt = null
    return running === 0 && sentAt === null
  },
  /** True while a handle drag runs. */
  dragging(): boolean {
    return dragging
  },
  beginDrag(): void {
    dragging = true
    owed.clear()
    atDragEnd.length = 0
  },
  /** Run `fn` once when the running drag ends (before its owed fine passes). */
  whenDragEnds(fn: () => void): void {
    if (dragging) atDragEnd.push(fn)
    else fn()
  },
  /** The drag ended. `refine`: no new value follows, so paint the owed fine passes now; else drop them. */
  endDrag(refine: boolean): void {
    dragging = false
    for (const fn of atDragEnd.splice(0)) fn()
    if (refine) this.refineNow()
    else owed.clear()
  },
  /** Called by a preview paint after its coarse pass: during a drag the fine pass `refine` is kept for later (the
   *  latest per body) and true is returned (skip it now); otherwise false (paint it now, as always). */
  deferRefine(bodyId: string, refine: () => Promise<void>): boolean {
    if (!dragging) return false
    owed.set(bodyId, refine)
    return true
  },
  /** Paint the owed fine passes (the pointer rests, or the drag ended with no new value). A stale one (its preview
   *  was replaced or closed) fails its own guard and is ignored. */
  refineNow(): void {
    const jobs = [...owed.values()]
    owed.clear()
    for (const job of jobs) {
      const finished = this.begin()
      void job().catch(() => undefined).finally(finished)
    }
  },
  /** Tests only. */
  reset(): void {
    running = 0
    sentAt = null
    dragging = false
    owed.clear()
    atDragEnd.length = 0
  },
}
