// WO-3372: German, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const toolpathStockMiss: Translation<'toolpath-stock-miss.wo3372'> = {
  above: 'Schneidet nichts: Jeder Schnitt liegt über dem Rohteil. Höhen prüfen.',
  outside: 'Schneidet nichts: Jeder Schnitt liegt außerhalb des Rohteils. Geometrie oder Rohteil prüfen.',
  removed: 'Schneidet nichts: Frühere Operationen haben dieses Material bereits entfernt.',
  noCut: 'Schneidet nichts: Es wurde kein Schnittdurchgang erzeugt. Geometrie und Höhen prüfen.',
  // the operations list: the row's tooltip, two words; the reason is on the card
  rowTip: 'Schneidet nichts',
}

export default toolpathStockMiss
