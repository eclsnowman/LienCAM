// WO-3309: which of this lane's cards is open. A card is a running command, so it shows in the
// Properties card; the open card is the store's active modal id, which the shell's Properties
// selector already reads (one store, no second subscription), and Escape/closeModal closes it.
import { useCamStore } from '../../store'
import { importAsNewPart } from '../../store/slices/parts'
import { enterWorkspace, workspaceIdFor } from '../shell/workspaces'

export const CARD_MODAL_IDS = {
  import: 'ui2.sketch-import',
  fitArcs: 'ui2.sketch-fit-arcs',
  derive: 'ui2.sketch-derive',
  export: 'ui2.sketch-export',
} as const
export type SketchCard = keyof typeof CARD_MODAL_IDS

const MINE: ReadonlySet<string> = new Set(Object.values(CARD_MODAL_IDS))

export function openCard(card: SketchCard): void {
  useCamStore.getState().openModal(CARD_MODAL_IDS[card])
}

/** Close the open card of this lane; another window's modal is left alone. */
export function closeCard(): void {
  const s = useCamStore.getState()
  if (s.activeModal !== null && MINE.has(s.activeModal)) s.closeModal()
}

/** The files the Import card takes. */
export const SKETCH_IMPORT_ACCEPT = '.dxf,.svg,.png,.jpg,.jpeg'

/** Review A-23: a file chosen before the Import card opened; the card reads it once on mount. */
let pendingFile: File | null = null
export function takePendingImport(): File | null {
  const file = pendingFile
  pendingFile = null
  return file
}

/** Open the Import card from anywhere (the `sketch.import` command). With a sketch open, the card
 *  opens in it. With none, the file picker opens first (review A-23): only once a file is chosen does
 *  the drawing become a new part (Design D1: imports are parts), whose sketch opens with the card
 *  already reading that file. Cancelling the picker makes nothing. */
export function openImportFromAnywhere(): void {
  const s = useCamStore.getState()
  if (s.activeSketch !== null || s.activeModal !== null) { openFromAnywhere('import'); return }
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = SKETCH_IMPORT_ACCEPT
  input.addEventListener('change', () => {
    const file = input.files?.[0]
    if (!file) return
    pendingFile = file
    const now = useCamStore.getState()
    if (workspaceIdFor(now.workspace, now.viewer.mode) !== 'sketch') enterWorkspace('sketch')
    if (useCamStore.getState().activeSketch === null && useCamStore.getState().activeModal === null) importAsNewPart()
    openFromAnywhere('import')
  })
  input.click()
}

/** Open one of this lane's cards from anywhere: enter Sketch first; when entering asks which sketch
 *  to open, the card opens once that choice is made. */
export function openFromAnywhere(card: SketchCard): void {
  const inSketch = () => { const s = useCamStore.getState(); return workspaceIdFor(s.workspace, s.viewer.mode) === 'sketch' }
  if (!inSketch()) enterWorkspace('sketch')
  const after = useCamStore.getState()
  if (after.activeModal === null || MINE.has(after.activeModal)) { openCard(card); return }
  const stop = useCamStore.subscribe((next) => {
    if (next.activeModal !== null) return
    stop()
    if (inSketch()) openCard(card)
  })
}
