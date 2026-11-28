// WO-3239: French, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const surfaceExtrude: Translation<'surface-extrude.wo3239'> = {
  output: 'Résultat',
  outputSolid: 'Solide',
  outputSurface: 'Surface (sans couvercles)',
  surfaceSource: 'Surface depuis',
  surfaceSourceRegions: 'Contours fermés de l\'esquisse',
  surfaceSummary: 'Une surface ouverte : chaque courbe choisie devient une face, sans fond, sans couvercle et sans volume.',
  surfaceNewBodyOnly: 'Une surface est toujours un nouveau corps : Ajouter, Retirer et Intersection sont des booléennes de solides, et une feuille n\'a pas de volume.',
  orSurface: 'Ou choisissez le résultat Surface pour extruder la chaîne en feuille sans couvercles.',
  unknownOutput: 'Résultat d\'extrusion inconnu "{{output}}" - utilisez solid ou surface.',
  newBodyOnly: 'Une extrusion de surface crée seulement un nouveau corps ; {{mode}} est une booléenne de solides et une feuille n\'a pas de volume.',
  notThin: 'Une surface n\'a pas d\'épaisseur de paroi - désactivez Mince ou choisissez le résultat Solide.',
}

export default surfaceExtrude
