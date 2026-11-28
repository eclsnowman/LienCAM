import { useLayoutEffect, type RefObject } from 'react'

/** WO-3421 (New UI): how the Run section's three tiles set their labels. */
export type RunLabelMode = 'one' | 'two'

/** A tile overflows when its one-line label is wider than the tile. */
export interface TileFit { readonly scrollWidth: number; readonly clientWidth: number }

/** One line when every label fits on one line, two when any would not. Decided from the
 *  measured widths only, never from a screen size, so a resized panel, another language
 *  or a larger face all land on the right mode. */
export function decideRunLabels(tiles: readonly TileFit[]): RunLabelMode {
  return tiles.some(tile => tile.scrollWidth > tile.clientWidth + 0.5) ? 'two' : 'one'
}

const TILES = ':scope > :is(.control-btn-start, .control-btn-hold, .control-btn-stop)'

/** Sets `data-run-labels` on the Run section from what its tiles measure, again whenever the
 *  section is resized or its labels change. The tiles are measured in one-line mode, so a
 *  panel that grows back wide enough returns to one line. */
export function useRunLabelFit(ref: RefObject<HTMLElement | null>, enabled: boolean): void {
  useLayoutEffect(() => {
    const section = ref.current
    if (!enabled || !section) return
    let frame = 0
    const fit = () => {
      const tiles = [...section.querySelectorAll<HTMLElement>(TILES)]
      if (tiles.length === 0) { delete section.dataset.runLabels; return }
      section.dataset.runLabels = 'one'
      section.dataset.runLabels = decideRunLabels(tiles)
    }
    // A resize settles first, then is measured once, so the row growing never re-enters the observer.
    const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(fit) }
    fit()
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(later)
    resize?.observe(section)
    const labels = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(later)
    labels?.observe(section, { childList: true, subtree: true, characterData: true })
    return () => { cancelAnimationFrame(frame); resize?.disconnect(); labels?.disconnect() }
  }, [ref, enabled])
}
