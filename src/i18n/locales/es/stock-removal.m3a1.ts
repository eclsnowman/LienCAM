// M3 (A1): Spanish, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const stockRemoval: Translation<'stock-removal.m3a1'> = {
  partsMoved: 'Se quitó {{stock}}: {{parts}} pasaron a {{target}}. Deshacer lo restablece.',
  partsWithoutStock: 'Se quitó {{stock}}: {{parts}} ya no tienen material en bruto. Deshacer lo restablece.',
}

export default stockRemoval
