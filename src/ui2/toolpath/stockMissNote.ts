// WO-3372: the one line an operation shows when its cutting moves never touch the stock: what
// happened and the likely reason. The operation card draws it under its header. The operations list
// shows a warn dot only, with a two-word tooltip (Owner 11-18: no text under a row).
// A note only: nothing is refused, regenerated or changed.
import { useCamStore } from '../../store'
import { textFor } from '../../i18n'
import { operationStockMiss, type StockMiss } from '../../store/slices/toolpaths'
import type { Operation } from '../../types'

/** The note's words for a miss. */
function stockMissText(miss: Exclude<StockMiss, null>): string {
  const t = textFor('toolpath-stock-miss.wo3372')
  return t(miss === 'no-cut' ? 'noCut' : miss)
}

/** The note for this operation, or null. */
export function useStockMissNote(setupId: string, op: Operation): string | null {
  const project = useCamStore(s => s.project)
  const tools = useCamStore(s => s.toolLibrary)
  const miss = operationStockMiss(project, tools, setupId, op)
  return miss === null ? null : stockMissText(miss)
}
