// WO-3400: French, machine-translated and checked against the glossary.
import type { Translation } from '../../index'

const igesImport: Translation<'iges-import.wo3400'> = {
  endMissing: "le fichier IGES s'arrête en cours de route (sa section de fin manque), il semble donc incomplet ou endommagé",
  noShapes: "aucune forme n'a pu être lue dans ce fichier IGES, il semble donc incomplet ou endommagé",
  importFailed: "Échec de l'import de \"{{name}}\" : {{reason}} - réexportez-le depuis le programme qui l'a créé.",
  stepImportedOne: 'Importé « {{name}} » (STEP - {{count}} solide)',
  stepImportedMany: 'Importé « {{name}} » (STEP - {{count}} solides)',
}

export default igesImport
