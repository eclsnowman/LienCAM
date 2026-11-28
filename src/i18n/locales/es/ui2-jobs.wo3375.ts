// WO-3375: Spanish words of the one progress card every long job shows.
import type { Translation } from '../../index'

const ui2Jobs: Translation<'ui2-jobs.wo3375'> = {
  card: 'Tareas en curso',
  cancel: 'Cancelar',
  cancelTip: 'Detener y dejar el proyecto como estaba',
  stopping: 'Deteniendo…',
  generating: 'Generando {{name}}',
  generatingMany: 'Generando trayectorias',
  generatingCount: '{{done}} de {{total}} listas',
  waitingFor: 'Esperando a {{name}}',
  saving: 'Guardando {{name}}',
}

export default ui2Jobs
