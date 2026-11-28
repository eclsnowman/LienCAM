// M3 (A1): German, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const stockRemoval: Translation<'stock-removal.m3a1'> = {
  partsMoved: '{{stock}} entfernt: {{parts}} verschoben nach {{target}}. Rückgängig stellt es wieder her.',
  partsWithoutStock: '{{stock}} entfernt: {{parts}} haben jetzt kein Rohteil. Rückgängig stellt es wieder her.',
}

export default stockRemoval
