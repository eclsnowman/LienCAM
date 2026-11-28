// The popovers that close on Escape wherever focus is. A popover registers while it is open; the New UI
// shell's one key listener asks takeEscapeClose first, so an open popover closes before the selection
// clears, and the popover adds no keydown listener of its own. (Each also closes on its own onKeyDown,
// for the places the shell is not mounted.) The most recently opened closes first.
export type EscapeCloser = () => void

const open: EscapeCloser[] = []

/** Register an open popover's close; returns the unregister (call it when the popover closes). */
export function onEscapeClose(close: EscapeCloser): () => void {
  open.push(close)
  return () => { const i = open.lastIndexOf(close); if (i >= 0) open.splice(i, 1) }
}

/** Close the most recently opened popover. True when there was one (the key is then taken). */
export function takeEscapeClose(): boolean {
  const close = open[open.length - 1]
  if (close === undefined) return false
  close()
  return true
}
