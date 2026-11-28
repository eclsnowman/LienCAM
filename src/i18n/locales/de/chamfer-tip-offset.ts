// P7 (the owner 11-25): German, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const chamferTipOffset: Translation<'chamfer-tip-offset'> = {
  auto: 'Auf {{value}} begrenzt, damit das Werkzeug Abstand zu {{what}} hält.',
  typed: 'Bei diesem Spitzenversatz kommt das Werkzeug {{what}} zu nahe, daher endet der Schnitt dort vorzeitig. Mit {{clear}} oder weniger wird die ganze Kante geschnitten.',
  wall: 'der Wand neben dieser Kante',
  floor: 'dem Boden unter dieser Kante',
  part: 'dem Teil',
  workholding: 'der Spannvorrichtung',
  stock: 'dem Rohteil neben dieser Kante',
  and: ' und ',
}

export default chamferTipOffset
