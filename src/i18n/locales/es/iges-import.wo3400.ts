// WO-3400: Spanish, machine-translated and checked against the glossary.
import type { Translation } from '../../index'

const igesImport: Translation<'iges-import.wo3400'> = {
  endMissing: "el archivo IGES se corta a mitad (falta su sección final), así que parece incompleto o dañado",
  noShapes: "no se pudo leer ninguna forma de este archivo IGES, así que parece incompleto o dañado",
  importFailed: "No se pudo importar \"{{name}}\": {{reason}} - vuelva a exportarlo desde el programa que lo creó.",
  stepImportedOne: 'Importado "{{name}}" (STEP - {{count}} sólido)',
  stepImportedMany: 'Importado "{{name}}" (STEP - {{count}} sólidos)',
}

export default igesImport
