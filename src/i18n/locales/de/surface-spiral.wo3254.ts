// WO-3254: German, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const surfaceSpiral: Translation<'surface-spiral.wo3254'> = {
  path: 'Bahn',
  parallel: 'Parallel',
  spiral: 'Flächenspirale',
  pathTooltip: 'Parallel fräst gerade Bahnen im Bahnwinkel. Die Flächenspirale fräst einen durchgehenden Zug vom Rand des Bereichs bis zu seiner Mitte.',
  stepoverTooltip: 'Abstand zwischen benachbarten Umläufen der Spirale, von oben gesehen.',
  overrunNone: 'keiner',
  overrunTooltip: 'Wie weit die Werkzeugmitte über die Kontur hinausfährt. Leer hält eine Flächenspirale auf der Kontur.',
}

export default surfaceSpiral
