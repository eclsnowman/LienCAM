// WO-3298: French, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const ui2Control: Translation<'ui2-control.wo3298'> = {
  module: {
    machine: 'Machine',
    position: 'Position',
    offsets: 'Origines pièce',
    tool: 'Outil',
    program: 'Programme',
    run: 'Exécution',
    console: 'Console',
    jog: 'Déplacement',
    overrides: 'Corrections',
    spindle: 'Broche et arrosage',
    macros: 'Macros',
    cycleLog: 'Journal des cycles',
    simulatedPart: 'Pièce simulée',
  },
  /** The right column's tab stack: one short word per tab. */
  tab: {
    spindle: 'Broche',
  },
  loadedSetup: '{{bed}} · {{setup}}',
  loadedSetupTip: 'Programme chargé : plateau et montage',
  gcodeList: 'Liste du code G',
  gcodeShort: 'Code G',
  fold: 'Replier sur une ligne',
  open: 'Ouvrir',
  offsets: { active: 'Actif', all: 'Tous {{count}}' },
  resize: {
    left: 'Largeur de la colonne gauche (double-clic : par défaut)',
    right: 'Largeur de la colonne droite (double-clic : par défaut)',
    gcode: 'Largeur de la liste de code G (double-clic : par défaut)',
    console: 'Hauteur de la console (double-clic : par défaut)',
  },
  runLocked: 'Verrouillé : toujours affiché',
  more: 'Autres actions',
}

export default ui2Control
