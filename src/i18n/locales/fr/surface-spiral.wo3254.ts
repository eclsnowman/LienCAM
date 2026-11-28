// WO-3254: French, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const surfaceSpiral: Translation<'surface-spiral.wo3254'> = {
  path: 'Trajectoire',
  parallel: 'Parallèle',
  spiral: 'Spirale de surface',
  pathTooltip: 'Parallèle usine des passes droites selon l’angle de passe. Spirale de surface usine un seul trajet continu du bord de la zone jusqu’à son centre.',
  stepoverTooltip: 'Écart entre deux tours voisins de la spirale, vu de dessus.',
  overrunNone: 'aucun',
  overrunTooltip: 'Distance dont le centre de l’outil dépasse le contour. Vide, une spirale de surface reste sur le contour.',
}

export default surfaceSpiral
