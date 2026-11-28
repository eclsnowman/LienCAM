// WO-3372: the note an operation shows when its cutting moves never touch the stock.
const toolpathStockMiss = {
  above: 'Cuts nothing: every cut is above the stock. Check its heights.',
  outside: 'Cuts nothing: every cut is outside the stock. Check its geometry or the stock.',
  removed: 'Cuts nothing: earlier operations already removed this material.',
  noCut: 'Cuts nothing: no cutting pass was made. Check its geometry and heights.',
  // the operations list: the row's tooltip, two words; the reason is on the card
  rowTip: 'Cuts nothing',
} as const

export default toolpathStockMiss

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'toolpath-stock-miss.wo3372': typeof toolpathStockMiss
  }
}
