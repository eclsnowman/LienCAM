// WO-3376: Spanish words of the New UI's keyboard shortcut page.
import type { Translation } from '../../index'

const ui2Shortcuts: Translation<'ui2-shortcuts.wo3376'> = {
  hint: 'Cada comando puede tener una tecla. Haga clic en un cuadro, pulse las teclas y luego Aplicar. Una tecla funciona en su propio espacio; las de Avance, Hombre muerto y Parada se ajustan en Control.',
  filter: 'Buscar un comando',
  place_global: 'En todas partes',
  place_setup: 'Preparación',
  place_sketch: 'Croquis',
  place_model: 'Diseño',
  place_toolpath: 'Trayectoria',
  place_simulate: 'Simulación',
  place_control: 'Control',
  keyBox: 'Tecla para {{command}}',
  none: 'Ninguna',
  press: 'Pulse una tecla',
  apply: 'Aplicar',
  clear: 'Quitar',
  restore: 'Predeterminada',
  restoreAll: 'Restaurar todo',
  conflict: '{{key}} ya la usa {{command}} aquí. Elija otra tecla o cambie primero esa.',
  letterOnly: 'Este comando usa una letra, con o sin Mayús.',
  shift: 'Escriba el carácter en lugar de Mayús con él.',
  changed: 'cambiada',
  count: '{{n}} comandos',
}

export default ui2Shortcuts
