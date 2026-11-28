// WO-3375: German words of the one progress card every long job shows.
import type { Translation } from '../../index'

const ui2Jobs: Translation<'ui2-jobs.wo3375'> = {
  card: 'Laufende Aufgaben',
  cancel: 'Abbrechen',
  cancelTip: 'Anhalten und das Projekt lassen, wie es war',
  stopping: 'Wird angehalten…',
  generating: '{{name}} wird berechnet',
  generatingMany: 'Werkzeugwege werden berechnet',
  generatingCount: '{{done}} von {{total}} fertig',
  waitingFor: 'Wartet auf {{name}}',
  saving: '{{name}} wird gespeichert',
}

export default ui2Jobs
