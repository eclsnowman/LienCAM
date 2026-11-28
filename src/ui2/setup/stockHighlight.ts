// M3 B1: selecting a stock lights the parts it holds in the view (the classic tree's Member parts,
// seen in place), through the view's whole-part highlight; selecting anything else clears them.
// A part pick session (a nest's part picker) owns that highlight while it runs and resets it.
import { useCamStore } from '../../store'
import { getViewport } from '../../store/slices/setup'
import { stockMembersOf } from './stockMembers'

type HighlightView = { setPartPickSelection?: (ids: readonly string[]) => void }

let lit: readonly string[] = []

function sync(): void {
  const s = useCamStore.getState()
  const id = s.viewer.selectedStockId
  const next = id === null || id === undefined ? [] : stockMembersOf(s.project, id).map(g => g.id)
  if (next.length === lit.length && next.every((x, i) => x === lit[i])) return
  lit = next
  ;(getViewport() as HighlightView | null)?.setPartPickSelection?.(next)
}

let started = false
/** Start following the stock selection (once; the New UI's Setup registration calls it). */
export function followStockSelection(): void {
  if (started) return
  started = true
  useCamStore.subscribe((s, prev) => {
    if (s.viewer.selectedStockId !== prev.viewer.selectedStockId || (s.viewer.selectedStockId != null && s.project.geometry !== prev.project.geometry)) sync()
  })
}
