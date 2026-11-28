// WO-3375: French words of the one progress card every long job shows.
import type { Translation } from '../../index'

const ui2Jobs: Translation<'ui2-jobs.wo3375'> = {
  card: 'Tâches en cours',
  cancel: 'Annuler',
  cancelTip: 'Arrêter et laisser le projet tel qu’il était',
  stopping: 'Arrêt…',
  generating: 'Calcul de {{name}}',
  generatingMany: 'Calcul des parcours',
  generatingCount: '{{done}} sur {{total}} prêts',
  waitingFor: 'En attente de {{name}}',
  saving: 'Enregistrement de {{name}}',
}

export default ui2Jobs
