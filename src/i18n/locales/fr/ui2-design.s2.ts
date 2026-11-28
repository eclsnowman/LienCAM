// Design redo step 2 (one part on screen): fr, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const ui2DesignPartBar: Translation<'ui2-design.s2'> = {
  switchPart: 'Changer de pièce',
  noPartOpen: 'Ouvrez d’abord une pièce',
  revert: 'Rétablir la pièce',
  tipRevert: 'Remettre la pièce comme à son ouverture',
  revertTitle: 'Rétablir {{name}} ?',
  revertBody: 'Tout ce qui a changé depuis son ouverture est perdu.',
  revertNewTitle: 'Supprimer la nouvelle pièce {{name}} ?',
  revertNewBody: 'La pièce est supprimée.',
  revertedLine: '{{name}} : rétablie.',
  removedNewLine: '{{name}} supprimée.',
  partSection: 'Pièce',
  usedIn: 'Utilisée dans',
  none: 'aucune',
  tipOpenSetup: 'Aller à {{name}}',
  setupWord: 'Montage',
  configuration: 'Configuration',
  nothingToRevert: 'Aucune modification à rétablir.',
  keepEditing: 'Continuer',
  askTitleSketch: "Terminer d'abord l'esquisse ?",
  askTitleTool: "Terminer d'abord {{tool}} ?",
  askBody: 'Terminer garde le travail ; {{cancel}} le supprime. Puis {{name}} s’ouvre.',
  askFinish: 'Terminer',
  askCancelSketch: "Annuler l'esquisse",
  askCancelTool: 'Annuler {{tool}}',
  theForm: 'Forme',
  theRelief: 'Relief',
  goesInto: 'Va dans {{place}}',
  tipGoesInto: 'Où va cette pièce dès qu’elle contient quelque chose. Modifiable jusque-là.',
  goesIntoChoice: '{{setup}} · {{stock}}',
  goesIntoNewAuto: '{{setup}} · Nouveau brut automatique',
  goesIntoNone: 'Pas encore de montage',
  doesNotFit: '{{name}} ({{size}}) ne tient pas dans {{stock}} ({{stockSize}}).',
}

export default ui2DesignPartBar
