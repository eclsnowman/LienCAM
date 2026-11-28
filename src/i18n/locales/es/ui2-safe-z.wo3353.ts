// WO-3353: machine-translated, checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const ui2SafeZ: Translation<'ui2-safe-z.wo3353'> = {
  title: 'Sin Z segura.',
  body: 'Los programas empiezan y se reanudan a la altura de despeje de la pieza.',
  setIt: 'Definir',
  setItTip: 'Definir la Z segura de esta máquina',
  field: 'Z segura (máquina)',
  whyGantry: 'Recomendado: {{below}} bajo el tope del recorrido Z, arriba y fuera del camino.',
  whyColumn: 'Recomendado: Z elevada a {{below}} bajo el tope del recorrido.',
  whyNone: 'Sin recomendación para esta máquina. Introduzca una altura Z de máquina.',
  save: 'Guardar',
  saveTip: 'Guardar esta Z segura en la máquina',
  cancel: 'Cancelar',
  cancelTip: 'Cerrar sin guardar',
  needValue: 'Introduzca primero una altura Z de máquina (no 0).',
}

export default ui2SafeZ
