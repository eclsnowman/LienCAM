// WO-3298: Spanish, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const ui2Control: Translation<'ui2-control.wo3298'> = {
  module: {
    machine: 'Máquina',
    position: 'Posición',
    offsets: 'Orígenes de trabajo',
    tool: 'Herramienta',
    program: 'Programa',
    run: 'Ejecución',
    console: 'Consola',
    jog: 'Desplazamiento',
    overrides: 'Ajustes en marcha',
    spindle: 'Husillo y refrigerante',
    macros: 'Macros',
    cycleLog: 'Registro de ciclos',
    simulatedPart: 'Pieza simulada',
  },
  /** The right column's tab stack: one short word per tab. */
  tab: {
    spindle: 'Husillo',
  },
  loadedSetup: '{{bed}} · {{setup}}',
  loadedSetupTip: 'Programa cargado: cama y configuración',
  gcodeList: 'Lista de código G',
  gcodeShort: 'C\u00f3digo G',
  fold: 'Plegar a una línea',
  open: 'Abrir',
  offsets: { active: 'Activo', all: 'Todos {{count}}' },
  resize: {
    left: 'Ancho de la columna izquierda (doble clic: predeterminado)',
    right: 'Ancho de la columna derecha (doble clic: predeterminado)',
    gcode: 'Ancho de la lista de código G (doble clic: predeterminado)',
    console: 'Altura de la consola (doble clic: predeterminada)',
  },
  runLocked: 'Bloqueado: siempre visible',
  more: 'Más acciones',
}

export default ui2Control
