// WO-3371: French, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const projectOpenGuard: Translation<'project-open-guard.wo3371'> = {
  openTwiceTitle: 'Déjà ouvert',
  openTwiceTab: 'Ce projet est déjà ouvert dans un autre onglet.',
  openAnyway: 'Ouvrir quand même',
  cancel: 'Annuler',
  readOnly: 'Lecture seule',
  readOnlyTip: 'Ouvert en lecture seule. Enregistrer demande avant d’écraser le fichier.',
  machineSwitched: 'Machine changée pour {{name}}',
}

export default projectOpenGuard
