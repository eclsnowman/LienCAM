// WO-3294: Setup > Import. One file picker for Part, STEP / STL and DXF / SVG; the chosen file goes
// through the importer the tree's "+" uses, a vise or clamp file through the workholding reuse path.
import { importErrorReported, importGeometryFile } from '../../lib/import/importGeometryFile'
import { useCamStore } from '../../store'
import { useUiPrefs } from '../../store/uiPrefs'
import { importWorkholdingFromFile, isWorkholdingFileName } from '../../components/workholding/WorkholdingReuse'
import { importIntoSetup } from './setupWorkflow'

export const IMPORT_ACCEPT = {
  part: '.stl,.obj,.dxf,.svg,.step,.stp,.igs,.iges,.json',
  solid: '.stl,.obj,.step,.stp,.igs,.iges',
  flat: '.dxf,.svg',
} as const
export type ImportKind = keyof typeof IMPORT_ACCEPT

/** Import a part file. W1: the part lands in the active setup (its auto stock grows to fit); with
 *  no setup yet, the import makes Setup A around it. */
export async function importPartFile(file: File): Promise<void> {
  if (isWorkholdingFileName(file.name)) { await importWorkholdingFromFile(file); return }
  const s = useCamStore.getState()
  await importIntoSetup(() => importGeometryFile(file, { importBrepGeometry: s.importBrepGeometry, addGeometry: s.addGeometry }, { keepOrigin: useUiPrefs.getState().dxfKeepOrigin }))
}

/** Review A-09: a failed import the importer has not already said goes to the console. */
export function reportImportError(error: unknown): void {
  if (importErrorReported(error)) return
  useCamStore.getState().addConsoleEvent({ source: 'import', severity: 'error', message: error instanceof Error ? error.message : String(error) })
}

/** Open the system file picker for `kind` and import what is chosen. */
export function pickAndImport(kind: ImportKind): void {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = IMPORT_ACCEPT[kind]
  input.addEventListener('change', () => {
    const file = input.files?.[0]
    // review A-09: a refused file is said in the console; the picker never throws it at the page
    if (file) importPartFile(file).catch(reportImportError)
  })
  input.click()
}
