// WO-3376: French words of the New UI's keyboard shortcut page.
import type { Translation } from '../../index'

const ui2Shortcuts: Translation<'ui2-shortcuts.wo3376'> = {
  hint: 'Chaque commande peut avoir une touche. Cliquez une case, appuyez sur les touches, puis Appliquer. Une touche agit dans son propre espace ; les touches de déplacement, homme mort et arrêt se règlent dans Commande.',
  filter: 'Chercher une commande',
  place_global: 'Partout',
  place_setup: 'Préparation',
  place_sketch: 'Esquisse',
  place_model: 'Conception',
  place_toolpath: 'Parcours',
  place_simulate: 'Simulation',
  place_control: 'Commande',
  keyBox: 'Touche pour {{command}}',
  none: 'Aucune',
  press: 'Appuyez sur une touche',
  apply: 'Appliquer',
  clear: 'Effacer',
  restore: 'Par défaut',
  restoreAll: 'Tout rétablir',
  conflict: '{{key}} est déjà utilisée ici par {{command}}. Choisissez une autre touche ou changez d’abord celle-là.',
  letterOnly: 'Cette commande prend une lettre, avec ou sans Maj.',
  shift: 'Écrivez le caractère lui-même plutôt que Maj avec.',
  changed: 'modifiée',
  count: '{{n}} commandes',
}

export default ui2Shortcuts
