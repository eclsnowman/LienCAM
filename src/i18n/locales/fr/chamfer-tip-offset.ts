// P7 (the owner 11-25): French, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const chamferTipOffset: Translation<'chamfer-tip-offset'> = {
  auto: 'Limité à {{value}} pour que l’outil reste à distance de {{what}}.',
  typed: 'Avec ce décalage de pointe, l’outil s’approche trop de {{what}}, donc la coupe s’arrête avant à cet endroit. Avec {{clear}} ou moins, toute l’arête est coupée.',
  wall: 'la paroi à côté de cette arête',
  floor: 'le fond sous cette arête',
  part: 'la pièce',
  workholding: 'le bridage',
  stock: 'le brut à côté de cette arête',
  and: ' et ',
}

export default chamferTipOffset
