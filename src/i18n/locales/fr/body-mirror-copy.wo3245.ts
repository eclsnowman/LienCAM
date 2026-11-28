// WO-3245: French, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const bodyMirrorCopy: Translation<'body-mirror-copy.wo3245'> = {
  railTip: 'Symétriser un corps par rapport à un plan. Le symétrique remplace l\'original ou est ajouté comme nouveau corps.',
  keepOriginal: 'Conserver l\'original (nouveau corps)',
  keepOriginalTip: 'Conserver le corps d\'origine et ajouter le symétrique comme corps distinct. Des corps qui se chevauchent restent séparés jusqu\'à ce que vous les réunissiez par une opération booléenne.',
  newBody: 'Nouveau corps',
  newBodyTip: 'L\'original reste tel quel ; le symétrique est un corps distinct avec sa propre ligne, sa couleur, son export et son usinage.',
}

export default bodyMirrorCopy
