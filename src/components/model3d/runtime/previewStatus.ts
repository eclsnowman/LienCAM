// P2-31 (follow-up of P2-18): a Fillet/Chamfer preview's pending/ready status is page state of the Model screen,
// so each change re-renders the whole screen (scene, browser, band, card), ~100 ms of page thread per drag
// picture. During a handle drag the part already shows the last ready preview and the next one replaces it in
// place, so a request that follows a ready preview does not announce 'pending', and a 'ready' that is already
// shown is not announced again: no Model screen render per drag picture. When the drag ends with a request still
// computing, 'pending' is announced then, so Apply (and Enter's apply-when-ready) waits for that preview.
// Outside a drag nothing changes, except that 'pending' over 'pending' (typing while one computes) is skipped too.
import { previewActivity } from '../previewActivity'

export type PreviewStatusState =
  | { status: 'idle' | 'pending' | 'ready' }
  | { status: 'refused'; message: string }

export const PREVIEW_PENDING = Object.freeze({ status: 'pending' as const })
export const PREVIEW_READY = Object.freeze({ status: 'ready' as const })

/** The status as last published (read synchronously) and its publisher. */
export interface PreviewStatusChannel {
  shown(): PreviewStatusState['status']
  set(next: PreviewStatusState): void
}

/** Announce one preview request on `channel`. Returns the function that publishes its result; `stillCurrent`
 *  says whether this request's session and intent are still the open ones (a drag-end 'pending' is for them). */
export function announcePreviewRequest(
  channel: PreviewStatusChannel,
  stillCurrent: () => boolean,
): (result: { status: string; reason?: string }) => void {
  let settled = false
  if (previewActivity.dragging() && channel.shown() === 'ready') {
    previewActivity.whenDragEnds(() => { if (!settled && stillCurrent()) channel.set(PREVIEW_PENDING) })
  } else if (channel.shown() !== 'pending') {
    channel.set(PREVIEW_PENDING)
  }
  return (result) => {
    settled = true
    if (result.status === 'ready') {
      if (channel.shown() !== 'ready') channel.set(PREVIEW_READY)
    } else if (result.status === 'refused' || result.status === 'error') {
      channel.set({ status: 'refused', message: result.reason ?? '' })
    }
  }
}
