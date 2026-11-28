/**
 * While a Material or Appearance panel is open the part's orange selection
 * highlight is hidden, so the machinist sees the real material look. Each open
 * panel takes one hold; the highlight returns when the last panel closes.
 */
let holds = 0
const listeners = new Set<() => void>()
const emit = () => listeners.forEach(l => l())

export function holdSelectionHighlightHidden(): () => void {
  holds++
  emit()
  let released = false
  return () => {
    if (released) return
    released = true
    holds--
    emit()
  }
}

export function selectionHighlightHidden(): boolean { return holds > 0 }

export function subscribeSelectionHighlightHold(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
