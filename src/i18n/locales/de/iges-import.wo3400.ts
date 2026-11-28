// WO-3400: German, machine-translated and checked against the glossary.
import type { Translation } from '../../index'

const igesImport: Translation<'iges-import.wo3400'> = {
  endMissing: "die IGES-Datei bricht mittendrin ab (ihr Endabschnitt fehlt), sie wirkt also unvollständig oder beschädigt",
  noShapes: "aus dieser IGES-Datei konnten keine Formen gelesen werden, sie wirkt also unvollständig oder beschädigt",
  importFailed: "Import von \"{{name}}\" fehlgeschlagen: {{reason}} - exportieren Sie sie erneut aus dem Programm, mit dem sie erstellt wurde.",
  stepImportedOne: 'Importiert: „{{name}}“ (STEP - {{count}} Volumenkörper)',
  stepImportedMany: 'Importiert: „{{name}}“ (STEP - {{count}} Volumenkörper)',
}

export default igesImport
