// WO-3378: French words of the view's corner and gap readout.
import type { Translation } from '../../index'

const ui2CornerGap: Translation<'ui2-corner-gap.wo3378'> = {
  corner: 'Coin intérieur R{{r}}',
  cornerSharp: 'Coin intérieur R0',
  noCorner: 'Aucun coin intérieur',
  gap: 'Écart {{w}}',
  noGap: 'Aucun passage étroit',
  fits: 'Outils qui passent : {{tools}}',
  noFit: 'Aucun outil de la bibliothèque ne passe pour les deux',
  toolLeavesCorners: 'laisse de la matière dans les coins (R{{r}})',
  toolTooWide: 'trop large pour le passage de {{w}}',
  selectedCorner: '{{tool}} trop grand pour le coin R{{r}}',
  selectedGap: '{{tool}} trop grand pour un écart de {{w}}',
}

export default ui2CornerGap
