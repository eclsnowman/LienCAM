// Owner 11-05 (item 4): "catered to hobby users: one WCS/Setup, one Stock, one or more parts from the
// stock." An import goes into the active setup's stock by default, and the part's card then offers
// the other stocks the setups cut and "New stock" (a new auto stock with its own new setup), in
// place and never blocking (the team's no-blocking-modals rule). Which setup cuts which stock is read in ONE place,
// importStockOf, so a setup that later spans several stocks changes only that function.
import type { Project, Setup } from '../../types'
import { wcsBoundStockId } from '../../lib/post/workOffsets'

/** "New stock": a new auto stock with its own new setup. */
export const NEW_STOCK = 'new-stock'

export interface ImportWhereOption {
  /** The setup that cuts the stock; the import is linked into it. */
  readonly setupId: string
  readonly stockId: string
  readonly stockName: string
  readonly setupName: string
}

/** The stock an import into `setup` joins: the one it cuts. The one place the import reads which
 *  stock a setup cuts. */
export function importStockOf(project: Pick<Project, 'stocks'>, setup: Setup): string | null {
  const id = wcsBoundStockId(setup.wcs)
  return id !== undefined && (project.stocks ?? []).some(s => s.id === id) ? id : null
}

/** The stocks an import can go into: one per stock a setup cuts, `first` (the setup the import
 *  would land in) at the top. */
export function importStockChoices(project: Project, first: string | null): ImportWhereOption[] {
  const out: ImportWhereOption[] = []
  const setups = [...project.setups].sort((a, b) => (a.id === first ? -1 : b.id === first ? 1 : 0))
  for (const setup of setups) {
    const stockId = importStockOf(project, setup)
    const stock = stockId === null ? undefined : (project.stocks ?? []).find(s => s.id === stockId)
    if (!stock || out.some(o => o.stockId === stock.id)) continue
    out.push({ setupId: setup.id, stockId: stock.id, stockName: stock.name, setupName: setup.name })
  }
  return out
}
