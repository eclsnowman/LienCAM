// Design tree gaps (11-01): the view toolbar's View style button opens the Show card, so the view
// styles the cube's Display menu used to hold are one click from the view again. The Show card
// stays the one place for view options; this is only a second way to open it.
type Listener = () => void
const listeners = new Set<Listener>()

/** Open the mounted Show card (or shut it when it is open). */
export function toggleShowCard(): void {
  for (const l of [...listeners]) l()
}

/** The Show card listens here. Returns the undo. */
export function onShowCardToggle(l: Listener): () => void {
  listeners.add(l)
  return () => { listeners.delete(l) }
}
