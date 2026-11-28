// WO-3379: French words of the Setup card's reach check (faces the cutter cannot reach from this side).

import type { Translation } from '../../index'

const ui2SetupReach: Translation<'ui2-setup-reach.wo3379'> = {
  section: 'Accès',
  show: 'Afficher les faces inaccessibles',
  count_one: '{{count}} face demande un autre côté',
  count_other: '{{count}} faces demandent un autre côté',
  none: 'Toutes les faces accessibles par le dessus',
  explanation: 'Teinte les faces inaccessibles par une fraise depuis le haut : contre-dépouilles ou faces demandant un retournement.',
}

export default ui2SetupReach
