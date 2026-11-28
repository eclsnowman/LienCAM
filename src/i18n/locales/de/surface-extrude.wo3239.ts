// WO-3239: German, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const surfaceExtrude: Translation<'surface-extrude.wo3239'> = {
  output: 'Ergebnis',
  outputSolid: 'Volumenkörper',
  outputSurface: 'Fläche (ohne Deckel)',
  surfaceSource: 'Fläche aus',
  surfaceSourceRegions: 'Geschlossene Skizzenränder',
  surfaceSummary: 'Eine offene Fläche: jede gewählte Kurve wird eine Fläche, ohne Boden, ohne Deckel und ohne Volumen.',
  surfaceNewBodyOnly: 'Eine Fläche ist immer ein neuer Körper: Hinzufügen, Entfernen und Schneiden sind Volumen-Boolesche Operationen, und eine Fläche hat kein Volumen.',
  orSurface: 'Oder Ergebnis Fläche wählen, um die Kette als offene Fläche zu extrudieren.',
  unknownOutput: 'Unbekanntes Extrusionsergebnis "{{output}}" - solid oder surface verwenden.',
  newBodyOnly: 'Eine Flächenextrusion erzeugt nur einen neuen Körper; {{mode}} ist eine Volumen-Boolesche Operation, und eine Fläche hat kein Volumen.',
  notThin: 'Eine Fläche hat keine Wandstärke - Dünnwandig ausschalten oder Ergebnis Volumenkörper wählen.',
}

export default surfaceExtrude
