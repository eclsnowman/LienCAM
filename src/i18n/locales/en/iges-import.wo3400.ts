// WO-3400 (A-09): what the operator reads when an IGES file cannot be read.
// One sentence: the reason the file itself gives, then the one thing that
// fixes it. Only a file that is really incomplete reaches these words - a
// surface-only or wireframe IGES imports and is labelled, never refused.
const igesImport = {
  endMissing: 'the IGES file stops partway through (its end section is missing), so it looks incomplete or damaged',
  noShapes: 'no shapes could be read from this IGES file, so it looks incomplete or damaged',
  importFailed: 'Import failed for "{{name}}": {{reason}} - re-export it from the program that made it.',
  // A-29: a good STEP import says so in the console, like every other format
  stepImportedOne: 'Imported "{{name}}" (STEP - {{count}} solid)',
  stepImportedMany: 'Imported "{{name}}" (STEP - {{count}} solids)',
} as const

export default igesImport

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'iges-import.wo3400': typeof igesImport
  }
}
