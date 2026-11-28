// WO-3379: Spanish words of the Setup card's reach check (faces the cutter cannot reach from this side).

import type { Translation } from '../../index'

const ui2SetupReach: Translation<'ui2-setup-reach.wo3379'> = {
  section: 'Alcance',
  show: 'Mostrar caras inalcanzables',
  count_one: '{{count}} cara necesita otro lado',
  count_other: '{{count}} caras necesitan otro lado',
  none: 'Todas las caras alcanzables desde arriba',
  explanation: 'Colorea caras inaccesibles para una fresa desde arriba: socavados o caras que requieren voltear la pieza.',
}

export default ui2SetupReach
