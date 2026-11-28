// M3 (A1): French, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const stockRemoval: Translation<'stock-removal.m3a1'> = {
  partsMoved: '{{stock}} supprimé : {{parts}} déplacées vers {{target}}. Annuler les remet en place.',
  partsWithoutStock: '{{stock}} supprimé : {{parts}} n’ont plus de brut. Annuler les remet en place.',
}

export default stockRemoval
