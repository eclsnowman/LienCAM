// P7-16: the seam Undo asks before stepping a history: "is an editor open? close it instead".
// The New UI shell installs the check (ui2/shell/editorFirst); this module holds only the slot, so
// the Undo command (ui2/home/commands) and the store tests that drive it load nothing more.
let guard: (() => boolean) | null = null

/** Install the check; returns the uninstall. */
export function setEditorUndoGuard(next: () => boolean): () => void {
  guard = next
  return () => { if (guard === next) guard = null }
}

/** True when an editor was open and Undo stops there (nothing installed: false). */
export function editorTakesUndo(): boolean {
  return guard?.() ?? false
}
