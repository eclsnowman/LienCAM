// Design tree (11-01): fr, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const ui2DesignDocViews: Translation<'ui2-design.docviews'> = {
  sectionDocument: 'Document',
  documentTip: 'Unités, tolérance et valeurs par défaut',
  units: 'Unités',
  unitsHelp: "S'applique à tous les projets. Les modèles sont stockés en mm.",
  grid: 'Grille',
  meshTolerance: 'Tolérance du maillage',
  meshToleranceHelp: 'Précision avec laquelle les maillages exportés suivent les courbes',
  material: 'Matériau',
  materialHelp: 'Les propriétés de masse partent de lui',
  sectionViews: 'Vues nommées',
  noViews: 'Aucune vue enregistrée',
  saveView: 'Enregistrer la vue',
  viewName: 'Vue {{n}}',
  goToView: 'Aller à {{name}}',
  renameView: 'Renommer {{name}}',
  deleteView: 'Supprimer {{name}}',
  viewNameField: 'Nom de la vue',
}

export default ui2DesignDocViews
