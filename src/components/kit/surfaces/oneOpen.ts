// Fit Setup and Toolpath cards (owner 11-18, no scroll at 1680 x 979): a card whose sections all
// started open grew past the screen (the Setup card by 203 px, the Contour card by 94 px, Bore by
// 199 px). In such a card ONE section is open at a time: opening a section folds the one that was
// open, and every folded section keeps its summary in its header (COLLAPSED PANELS KEEP A LIVE
// READOUT). The section the operator opened last stays the open one on the next card of the same
// kind, so editing Passes on four operations in a row does not mean four extra clicks. A section
// the caller forces open (an issue inside it) opens as well, so a reason is never hidden.
import { useState } from 'react'

/** The section last opened per card kind, for this session (null: the operator folded them all). */
const remembered = new Map<string, string | null>()

export interface OneOpenSection {
  readonly open: boolean
  readonly onToggle: (open: boolean) => void
}

/**
 * One open section per card. `keys` are the card's sections in order; `first` is the one a card
 * of this kind opens on before the operator has picked one (default: the first key). Returns the
 * `open` / `onToggle` props for a kit Section; `force` opens it whatever is remembered.
 */
export function useOneOpenSection(card: string, keys: readonly string[], first?: string): (key: string, force?: boolean) => OneOpenSection {
  const [open, setOpen] = useState<string | null>(() => (remembered.has(card) ? remembered.get(card) ?? null : first ?? keys[0] ?? null))
  // a remembered section this card does not have (Passes on a Drill) opens the card's first one
  const current = open === null ? null : keys.includes(open) ? open : (first !== undefined && keys.includes(first) ? first : keys[0] ?? null)
  return (key, force = false) => ({
    open: force || current === key,
    onToggle: next => {
      const value = next ? key : null
      remembered.set(card, value)
      setOpen(value)
    },
  })
}

/** Tests: start every card kind on its first section again. */
export function resetOneOpenSections(): void {
  remembered.clear()
}
