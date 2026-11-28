// B-07 (review 11-03): the Form and Relief palettes in the New UI. The old page docks them as a
// column beside its rail; the New UI's view is a column, so a docked palette stacked under the view
// and squeezed it to a strip. The New UI's Properties card hands the runtime an element while a
// mode is open, and the runtime draws the mode's palette there through SlotFill, filling the card.
import { createContext, createElement, useSyncExternalStore, type ReactElement, type ReactNode } from 'react'

/** The id of the Properties card's element for a mode's palette; the runtime fills it through
 *  SlotFill (the one shell-slot host). Absent (the old page): the palette docks beside the rail. */
export const MODE_SLOT_ID = 'ui2-model-mode-slot'

/** True inside the card's slot: a docked palette fills the card (no fixed width, no fold). */
export const InModeCardContext = createContext(false)

/** True under a host whose Properties card holds a mode's palette (the New UI): the palette waits
 *  for the card's slot and is never docked into the view's column, where it squeezes the view. */
export const ModeCardHostContext = createContext(false)

/** The palette inside the card's slot. */
export function InModeCard({ children }: { children: ReactNode }): ReactElement {
  return createElement(InModeCardContext.Provider, { value: true }, children)
}

/** The New UI's scene runtime: its mode palettes go to the Properties card. */
export function ModeCardHost({ children }: { children: ReactNode }): ReactElement {
  return createElement(ModeCardHostContext.Provider, { value: true }, children)
}

// Review side finding (zoom audit, 11-04): the reference image's panel docked under the view, where
// the view cube covered it at 1920 and the bottom was cut off at 3840. Under the New UI it goes in
// the same Properties card slot as Form and Relief: the runtime says a panel is open, the card
// hands it the slot.
// One Finish (11-05): a tool's own panel (DialogShell, Draft, Defeature) goes in the same slot
// (dialogs/inCardTool.tsx), never floating over the view.
export type CardPanel = 'reference-image' | 'tool'

let cardPanel: CardPanel | null = null
const cardPanelListeners = new Set<() => void>()

/** Which runtime panel wants the Properties card slot (outside Form and Relief), or null. */
export function cardPanelNow(): CardPanel | null {
  return cardPanel
}

export function setCardPanel(next: CardPanel | null): void {
  if (cardPanel === next) return
  cardPanel = next
  for (const l of [...cardPanelListeners]) l()
}

export function subscribeCardPanel(listener: () => void): () => void {
  cardPanelListeners.add(listener)
  return () => { cardPanelListeners.delete(listener) }
}

export function useCardPanel(): CardPanel | null {
  return useSyncExternalStore(subscribeCardPanel, cardPanelNow, cardPanelNow)
}
