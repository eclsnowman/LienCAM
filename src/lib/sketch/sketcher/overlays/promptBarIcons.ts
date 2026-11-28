// The sketch prompt bar's icons can be drawn by the host. The New UI registers one so the bar shows
// the ribbon's own kit icons (icon audit follow-up, ICON-AUDIT-2 #1). With nothing registered, or when
// the registered renderer answers undefined, the bar draws the stock icons it always has, so Classic
// does not change. Additive: nothing here changes what the bar does.
import type { ReactNode } from 'react'
import type { SketchToolId } from '../../tools/toolMachine'

/** An armed tool's icon, the idle bar's pointer, or the Confirm / Cancel buttons' marks. */
export type PromptBarIconSlot = { readonly kind: 'tool'; readonly tool: SketchToolId } | { readonly kind: 'idle' | 'confirm' | 'cancel' }

/** Draws the slot, given the stock icon to fall back to (the renderer decides per UI, at render time). */
export type PromptBarIconRenderer = (slot: PromptBarIconSlot, stock: ReactNode) => ReactNode

let renderer: PromptBarIconRenderer | null = null

export function setPromptBarIconRenderer(next: PromptBarIconRenderer | null): void {
  renderer = next
}

export function promptBarIcon(slot: PromptBarIconSlot, stock: ReactNode): ReactNode {
  return renderer === null ? stock : renderer(slot, stock)
}
