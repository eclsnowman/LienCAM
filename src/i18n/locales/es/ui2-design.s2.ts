// Design redo step 2 (one part on screen): es, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const ui2DesignPartBar: Translation<'ui2-design.s2'> = {
  switchPart: 'Cambiar de pieza',
  noPartOpen: 'Abre primero una pieza',
  revert: 'Revertir pieza',
  tipRevert: 'Dejar la pieza como estaba al abrirla',
  revertTitle: '¿Revertir {{name}}?',
  revertBody: 'Se pierde todo lo cambiado desde que la abrió.',
  revertNewTitle: '¿Eliminar la pieza nueva {{name}}?',
  revertNewBody: 'La pieza se elimina.',
  revertedLine: '{{name}}: revertida.',
  removedNewLine: '{{name}} eliminada.',
  partSection: 'Pieza',
  usedIn: 'Usada en',
  none: 'ninguna',
  tipOpenSetup: 'Ir a {{name}}',
  setupWord: 'Configuración',
  configuration: 'Configuración',
  nothingToRevert: 'No hay cambios que revertir.',
  keepEditing: 'Seguir editando',
  askTitleSketch: '¿Terminar primero el boceto?',
  askTitleTool: '¿Terminar primero {{tool}}?',
  askBody: 'Terminar lo conserva; {{cancel}} lo descarta. Luego se abre {{name}}.',
  askFinish: 'Terminar',
  askCancelSketch: 'Cancelar boceto',
  askCancelTool: 'Cancelar {{tool}}',
  theForm: 'Forma',
  theRelief: 'Relieve',
  goesInto: 'Va en {{place}}',
  tipGoesInto: 'Dónde va esta pieza cuando tenga contenido. Puedes cambiarlo hasta entonces.',
  goesIntoChoice: '{{setup}} · {{stock}}',
  goesIntoNewAuto: '{{setup}} · Nuevo material automático',
  goesIntoNone: 'Sin configuración aún',
  doesNotFit: '{{name}} ({{size}}) no cabe en {{stock}} ({{stockSize}}).',
}

export default ui2DesignPartBar
