// W1: French, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const ui2SetupW1: Translation<'ui2-setup.w1'> = {
  setupNamed: 'Montage {{letter}}',
  importPastBedEdge: 'Plus de place sur la table : la pièce est posée au-delà du bord. Déplacez-la ou imbriquez les pièces.',
  importPastStockEdge: 'Pas de place dans {{stock}} : {{parts}} posé à l’extérieur.',
  newSetupFromPart: 'Nouveau montage avec cette pièce',
  newSetupFromPicked: 'Nouveau montage avec les pièces choisies',
  addPart: 'Ajouter une pièce',
  addPartFromFile: 'Depuis un fichier…',
  newBedOn: 'Nouveau plateau sur…',
}

export default ui2SetupW1
