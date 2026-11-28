// WO-3376: German words of the New UI's keyboard shortcut page.
import type { Translation } from '../../index'

const ui2Shortcuts: Translation<'ui2-shortcuts.wo3376'> = {
  hint: 'Jeder Befehl kann eine Taste bekommen. Tastenfeld anklicken, Tasten drücken, dann Übernehmen. Eine Taste wirkt in ihrem Arbeitsbereich; Tippen-, Totmann- und Stopp-Tasten werden in Steuerung eingestellt.',
  filter: 'Befehl suchen',
  place_global: 'Überall',
  place_setup: 'Einrichten',
  place_sketch: 'Skizze',
  place_model: 'Konstruktion',
  place_toolpath: 'Werkzeugweg',
  place_simulate: 'Simulation',
  place_control: 'Steuerung',
  keyBox: 'Taste für {{command}}',
  none: 'Keine',
  press: 'Taste drücken',
  apply: 'Übernehmen',
  clear: 'Löschen',
  restore: 'Standard',
  restoreAll: 'Alle Standards wiederherstellen',
  conflict: '{{key}} ist hier schon mit {{command}} belegt. Andere Taste wählen oder zuerst jene ändern.',
  letterOnly: 'Dieser Befehl nimmt einen Buchstaben, mit oder ohne Umschalt.',
  shift: 'Das Zeichen selbst angeben statt Umschalt dazu.',
  changed: 'geändert',
  count: '{{n}} Befehle',
}

export default ui2Shortcuts
