// P7 (the owner 11-25): Spanish, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const chamferTipOffset: Translation<'chamfer-tip-offset'> = {
  auto: 'Limitado a {{value}} para que la herramienta no toque {{what}}.',
  typed: 'Con este desfase de punta la herramienta se acerca demasiado a {{what}}, así que el corte se detiene antes allí. Con {{clear}} o menos se corta todo el borde.',
  wall: 'la pared junto a este borde',
  floor: 'el suelo bajo este borde',
  part: 'la pieza',
  workholding: 'la sujeción',
  stock: 'el material junto a este borde',
  and: ' y ',
}

export default chamferTipOffset
