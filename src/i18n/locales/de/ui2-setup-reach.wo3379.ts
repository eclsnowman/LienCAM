// WO-3379: German words of the Setup card's reach check (faces the cutter cannot reach from this side).

import type { Translation } from '../../index'

const ui2SetupReach: Translation<'ui2-setup-reach.wo3379'> = {
  section: 'Erreichbarkeit',
  show: 'Unerreichbare Flächen zeigen',
  count_one: '{{count}} Fläche braucht eine andere Seite',
  count_other: '{{count}} Flächen brauchen eine andere Seite',
  none: 'Alle Flächen von oben erreichbar',
  explanation: 'Markiert Flächen, die ein Fräser von oben nicht erreicht: Hinterschneidungen oder Flächen zum Wenden.',
}

export default ui2SetupReach
