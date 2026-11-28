// WO-3372: Spanish, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const toolpathStockMiss: Translation<'toolpath-stock-miss.wo3372'> = {
  above: 'No corta nada: cada corte está por encima del material en bruto. Revise sus alturas.',
  outside: 'No corta nada: cada corte está fuera del material en bruto. Revise su geometría o el material en bruto.',
  removed: 'No corta nada: las operaciones anteriores ya quitaron este material.',
  noCut: 'No corta nada: no se generó ninguna pasada de corte. Revise su geometría y sus alturas.',
  // the operations list: the row's tooltip, two words; the reason is on the card
  rowTip: 'No corta nada',
}

export default toolpathStockMiss
