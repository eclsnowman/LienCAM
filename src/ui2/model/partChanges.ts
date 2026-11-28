// Architect order B (the owner 11-03: the part bar's Discard and Done "don't match the UI feel"):
// Discard asks first only when there is something to lose. This says whether the open part has
// changed since it opened. It errs towards "changed": any doubt keeps the confirm.
import { useCamStore } from '../../store'
import { collectDocumentArchive, modelDocumentEditCount } from '../../doc/documentHolder'
import { openPartVisit, rowsOfOpenPart, subscribeOpenPart, type PartVisit } from './openPart'

let watched: PartVisit | null = null
let editsAtOpen = 0
let sketchEdited = false
/** The model's document as the editor had it once the open finished (its load is not an edit). */
let archiveLoaded: Uint8Array | undefined

function follow(): void {
  const v = openPartVisit()
  if (v === watched) return
  watched = v
  editsAtOpen = modelDocumentEditCount()
  sketchEdited = false
  archiveLoaded = undefined
}

/** The open part's model has finished opening (the opening bar's "ready"). Loading the document
 *  into the editor counts as a document edit and re-reads its bytes, so what the part is "as it
 *  opened" is taken again here. Nothing can be edited before this: the opening bar is up. */
export function noteOpenPartLoaded(partId: string): void {
  follow()
  const v = watched
  if (v === null || v.partId !== partId || sketchEdited) return
  editsAtOpen = modelDocumentEditCount()
  if (v.record === undefined) return
  try {
    const now = collectDocumentArchive(v.partId)
    archiveLoaded = now === undefined ? undefined : new Uint8Array(now)
  } catch {
    archiveLoaded = undefined
  }
}

subscribeOpenPart(follow)
useCamStore.subscribe((s, prev) => {
  follow()
  // an edit replaces the open sketch with a new one; opening or closing it is not an edit
  if (prev.activeSketch !== null && s.activeSketch !== null && s.activeSketch !== prev.activeSketch) sketchEdited = true
})
follow()

function sameBytes(a: Uint8Array | undefined, b: Uint8Array | undefined): boolean {
  if (a === undefined || b === undefined) return a === b
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** True unless the open part is provably as it was when it opened. */
export function openPartChanged(v: PartVisit | null = openPartVisit()): boolean {
  if (v === null) return false
  if (v !== watched) return true
  if (sketchEdited) return true
  // part editor audit (11-04): entering a sketch counts as a document edit, so with the part's
  // saved bytes to compare, the bytes decide; without them any edit counts
  const edited = modelDocumentEditCount() !== editsAtOpen
  if (edited && v.record === undefined) return true
  const s = useCamStore.getState()
  const rows = rowsOfOpenPart(s.project, v.partId)
  if (rows.length !== v.rows.length || rows.some((r, i) => r !== v.rows[i])) return true
  if (v.record !== undefined) {
    let now: Uint8Array | undefined
    try { now = collectDocumentArchive(v.partId) } catch { return true }
    const bytes = now === undefined ? undefined : new Uint8Array(now)
    if (!sameBytes(bytes, v.archive) && (archiveLoaded === undefined || !sameBytes(bytes, archiveLoaded))) return true
  }
  return false
}
