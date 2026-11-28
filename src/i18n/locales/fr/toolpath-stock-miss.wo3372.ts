// WO-3372: French, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const toolpathStockMiss: Translation<'toolpath-stock-miss.wo3372'> = {
  above: 'Ne coupe rien : chaque coupe est au-dessus du brut. Vérifiez ses hauteurs.',
  outside: 'Ne coupe rien : chaque coupe est hors du brut. Vérifiez sa géométrie ou le brut.',
  removed: 'Ne coupe rien : les opérations précédentes ont déjà enlevé cette matière.',
  noCut: 'Ne coupe rien : aucune passe de coupe n’a été générée. Vérifiez sa géométrie et ses hauteurs.',
  // the operations list: the row's tooltip, two words; the reason is on the card
  rowTip: 'Ne coupe rien',
}

export default toolpathStockMiss
