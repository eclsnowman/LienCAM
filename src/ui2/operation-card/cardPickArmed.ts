// A "Pick on part" click on the card arms a pick in the viewport. While one is armed, a click that lands on
// empty space (a missed face, a side wall) is a missed pick, not "leave the selection": it must not close
// the new operation card and lose its draft. Esc and Cancel still end the pick as before.
let armed = 0

/** Marks a card pick armed; the returned call marks it ended (safe to call twice). */
export function markCardPickArmed(): () => void {
  armed += 1
  let ended = false
  return () => { if (!ended) { ended = true; armed -= 1 } }
}

export const cardPickArmed = (): boolean => armed > 0
