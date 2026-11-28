// Owner 11-05: "New setup asks: fixed, from part with a way to select that part, or autostock (which
// would start blank if there is no part to define it)." The New setup card makes the stock the
// moment its kind is chosen, so the work origin can sit on its corner while the card is open. A stock
// the card made and the card then drops (another choice, or Cancel) is removed again; OK keeps it.
import { removeAutoStockRow, removeFixedStockRow, addFixedStockRow, addAutoStockRow } from '../../store/slices/setup'
import { useCamStore } from '../../store'
import { wcsBoundStockId } from '../../lib/post/workOffsets'
import { textFor } from '../../i18n'
import { autoStockAroundPart, placeNewFixedStock, type PartRef } from './setupWorkflow'
import { freshStockName, nextSetupPlace } from './stockNames'
import { cardCheckpoint } from '../../store/cardCreation'

export type CardStockKind = 'fixed' | 'part' | 'auto'

let made: { id: string; kind: CardStockKind } | null = null
let before: ReturnType<typeof cardCheckpoint> | null = null

/** The stock the open New setup card made, if any. */
export function cardStock(): { id: string; kind: CardStockKind } | null { return made }

/** Make the card's stock of `kind` (the one it made before is dropped). Returns its id. */
export function makeCardStock(kind: CardStockKind, part?: PartRef): string | null {
  discardCardStock()
  before = cardCheckpoint()
  const words = textFor('ui2-setup.m3b8')
  const id = kind === 'fixed'
    ? addFixedStockRow(freshStockName(n => words('stockNewFixed', { n }), nextSetupPlace()))
    : kind === 'part'
      ? (part ? autoStockAroundPart(part) : null)
      : addAutoStockRow(freshStockName(n => textFor('ui2-setup.wo3294')('autoStockName', { n }), nextSetupPlace()))
  if (id !== null && kind === 'fixed') placeNewFixedStock(id)
  made = id === null ? null : { id, kind }
  return id
}

/** Remove the stock the card made, unless a setup already cuts it. */
export function discardCardStock(): void {
  const was = made
  made = null
  if (was === null) return
  const project = useCamStore.getState().project
  if (project.setups.some(s => wcsBoundStockId(s.wcs) === was.id)) return
  if (before && before.project.id === project.id) {
    useCamStore.setState(before)
    before = null
    return
  }
  if ((project.sceneStock.fixedStocks ?? []).some(f => f.id === was.id)) removeFixedStockRow(was.id)
  else removeAutoStockRow(was.id)
}

/** The card was saved: its stock stays. */
export function keepCardStock(): void { made = null; before = null }
